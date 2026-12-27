#!/usr/bin/env node
// Sample-level audio QA gate (PCM 16-bit WAV): peak dBFS, RMS dBFS, clips, max |Δ²x| click spikes, DC offset, stereo phase correlation.
import fs from 'node:fs';
const args = process.argv.slice(2);
const requireTail = args.includes('--require-tail');
const files = args.filter((a) => a !== '--require-tail');
if (!files.length) {
  console.error('Usage: node scripts/check-audio.mjs [--require-tail] <file.wav> [...]');
  process.exit(2);
}
let bad = 0;
for (const f of files) {
  const buf = fs.readFileSync(f);
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    console.log(JSON.stringify({ file: f, status: 'FAIL', reason: 'not WAV' }));
    bad++; continue;
  }
  let off = 12, fmtFound = false, fmtCode = 0, sr = 0, ch = 0, bits = 0, dataOff = -1, dataLen = 0;
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4);
    const sz = buf.readUInt32LE(off + 4);
    if (id === 'fmt ') {
      if (sz < 16 || off + 8 + sz > buf.length) {
        fmtFound = false; fmtCode = 0; ch = 0; sr = 0; bits = 0; break;
      }
      fmtFound = true;
      fmtCode = buf.readUInt16LE(off + 8);
      ch = buf.readUInt16LE(off + 10);
      sr = buf.readUInt32LE(off + 12);
      bits = buf.readUInt16LE(off + 22);
    } else if (id === 'data') {
      dataOff = off + 8; dataLen = Math.min(sz, Math.max(0, buf.length - dataOff));
      if (fmtFound) break;
    }
    off += 8 + sz + (sz % 2);
  }
  if (!fmtFound) {
    console.log(JSON.stringify({ file: f, status: 'FAIL', reason: 'missing or truncated fmt chunk' }));
    bad++; continue;
  }
  if (fmtCode !== 1) {
    console.log(JSON.stringify({ file: f, status: 'FAIL', reason: `unsupported audioFormat=${fmtCode} (expected PCM=1)` }));
    bad++; continue;
  }
  if (dataOff < 0 || bits !== 16) {
    console.log(JSON.stringify({ file: f, status: 'FAIL', reason: dataOff < 0 ? 'missing data chunk' : `unsupported bits=${bits}` }));
    bad++; continue;
  }
  if (ch < 1 || ch > 32 || sr < 1) {
    console.log(JSON.stringify({ file: f, status: 'FAIL', reason: `invalid format ch=${ch} sr=${sr}` }));
    bad++; continue;
  }
  const nFrames = Math.floor(dataLen / (ch * 2));
  if (nFrames <= 0) {
    console.log(JSON.stringify({ file: f, status: 'FAIL', reason: 'empty audio (0 frames)' }));
    bad++; continue;
  }
  let peak = 0, sumSq = 0, clips = 0, maxD2 = 0, spikes = 0, maxCliffDb = 0, cliffs = 0, cliffAtS = null;
  const chSum = new Float64Array(ch);
  let sumL2 = 0, sumR2 = 0, sumLR = 0;
  const prev = new Float64Array(ch), prev2 = new Float64Array(ch);
  const winFrames = Math.max(1, Math.round(sr * 0.02));
  const winRms = [];
  let wSum = 0, wCnt = 0;
  for (let i = 0; i < nFrames; i++) {
    let fSq = 0;
    let s0 = 0, s1 = 0;
    for (let c = 0; c < ch; c++) {
      const s = buf.readInt16LE(dataOff + (i * ch + c) * 2) / 32768;
      if (c === 0) s0 = s;
      else if (c === 1) s1 = s;
      chSum[c] += s;
      const a = Math.abs(s);
      if (a > peak) peak = a;
      if (a >= 0.999) clips++;
      sumSq += s * s;
      fSq += s * s;
      if (i >= 2) {
        const d2 = Math.abs(s - 2 * prev[c] + prev2[c]);
        if (d2 > maxD2) maxD2 = d2;
        if (d2 > 0.25) spikes++;
      }
      prev2[c] = prev[c]; prev[c] = s;
    }
    if (ch >= 2) {
      sumL2 += s0 * s0;
      sumR2 += s1 * s1;
      sumLR += s0 * s1;
    }
    wSum += fSq / ch;
    wCnt++;
    if (wCnt === winFrames) {
      winRms.push(Math.sqrt(wSum / wCnt));
      wSum = 0; wCnt = 0;
    }
  }
  const edgeWins = Math.ceil(1.0 / 0.02);
  for (let w = Math.max(1, edgeWins); w < winRms.length - edgeWins; w++) {
    const db0 = winRms[w - 1] > 1e-6 ? 20 * Math.log10(winRms[w - 1]) : -120;
    const db1 = winRms[w] > 1e-6 ? 20 * Math.log10(winRms[w]) : -120;
    const louder = Math.max(db0, db1);
    const delta = db1 - db0;
    const drop = Math.abs(delta);
    if (louder > -30 && drop > maxCliffDb) {
      maxCliffDb = drop;
      cliffAtS = +(w * 0.02).toFixed(2);
    }
    if ((db0 > -30 && delta < -22) || (louder > -30 && drop > 30)) cliffs++;
  }
  const tailFrames = Math.min(nFrames, Math.max(1, Math.round(sr * 0.10)));
  let tailPeak = 0, tailZeroFrames = 0, countingZero = true;
  for (let i = nFrames - 1; i >= 0; i--) {
    let fAbs = 0;
    for (let c = 0; c < ch; c++) {
      const a = Math.abs(buf.readInt16LE(dataOff + (i * ch + c) * 2) / 32768);
      if (a > fAbs) fAbs = a;
    }
    if (nFrames - 1 - i < tailFrames && fAbs > tailPeak) tailPeak = fAbs;
    if (countingZero && fAbs <= 1e-4) tailZeroFrames++; else countingZero = false;
  }
  const tailDb = tailPeak > 0 ? +(20 * Math.log10(tailPeak)).toFixed(2) : -120;
  const tailZeroMs = +(tailZeroFrames * 1000 / sr).toFixed(1);
  const nSamp = nFrames * ch;
  const peakDb = peak > 0 ? +(20 * Math.log10(peak)).toFixed(2) : -Infinity;
  const rmsDb = sumSq > 0 ? +(20 * Math.log10(Math.sqrt(sumSq / nSamp))).toFixed(2) : -Infinity;
  let maxDc = 0;
  for (let c = 0; c < ch; c++) {
    const dc = Math.abs(chSum[c] / Math.max(1, nFrames));
    if (dc > maxDc) maxDc = dc;
  }
  const dcOffset = +maxDc.toFixed(5);
  const phaseCorr = (ch >= 2 && sumL2 > 0 && sumR2 > 0 && rmsDb > -40)
    ? +(sumLR / Math.sqrt(sumL2 * sumR2)).toFixed(4)
    : null;
  const dcOk = dcOffset <= 0.01;
  const phaseOk = phaseCorr === null || phaseCorr >= -0.25;
  const tailOk = !requireTail || tailDb <= -50;
  const ok = clips === 0 && spikes === 0 && cliffs === 0 && peak <= 0.892 && dcOk && phaseOk && tailOk;
  if (!ok) bad++;
  console.log(JSON.stringify({
    file: f.split('/').slice(-2).join('/'),
    status: ok ? 'PASS' : 'FAIL',
    sr, ch, sec: +(nFrames / sr).toFixed(2),
    peak: +peak.toFixed(4), peakDb, rmsDb, clips,
    max_d2: +maxD2.toFixed(4), spikes,
    maxCliffDb: +maxCliffDb.toFixed(2), cliffs, cliffAtS,
    dcOffset, phaseCorr,
    tailDb, tailZeroMs
  }));
}
process.exit(bad ? 1 : 0);
