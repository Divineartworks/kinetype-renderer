#!/usr/bin/env node
// Sample-level audio QA gate (PCM 16-bit WAV): peak dBFS, RMS dBFS, clips, max |Δ²x| click spikes.
import fs from 'node:fs';
const files = process.argv.slice(2);
if (!files.length) {
  console.error('Usage: node scripts/check-audio.mjs <file.wav> [...]');
  process.exit(2);
}
let bad = 0;
for (const f of files) {
  const buf = fs.readFileSync(f);
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    console.log(JSON.stringify({ file: f, status: 'FAIL', reason: 'not WAV' }));
    bad++; continue;
  }
  let off = 12, sr = 48000, ch = 2, bits = 16, dataOff = -1, dataLen = 0;
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4);
    const sz = buf.readUInt32LE(off + 4);
    if (id === 'fmt ') {
      ch = buf.readUInt16LE(off + 10);
      sr = buf.readUInt32LE(off + 12);
      bits = buf.readUInt16LE(off + 22);
    } else if (id === 'data') {
      dataOff = off + 8; dataLen = Math.min(sz, buf.length - dataOff); break;
    }
    off += 8 + sz + (sz % 2);
  }
  if (dataOff < 0 || bits !== 16) {
    console.log(JSON.stringify({ file: f, status: 'FAIL', reason: `unsupported bits=${bits}` }));
    bad++; continue;
  }
  const nFrames = Math.floor(dataLen / (ch * 2));
  let peak = 0, sumSq = 0, clips = 0, maxD2 = 0, spikes = 0;
  const prev = new Float64Array(ch), prev2 = new Float64Array(ch);
  for (let i = 0; i < nFrames; i++) {
    for (let c = 0; c < ch; c++) {
      const s = buf.readInt16LE(dataOff + (i * ch + c) * 2) / 32768;
      const a = Math.abs(s);
      if (a > peak) peak = a;
      if (a >= 0.999) clips++;
      sumSq += s * s;
      if (i >= 2) {
        const d2 = Math.abs(s - 2 * prev[c] + prev2[c]);
        if (d2 > maxD2) maxD2 = d2;
        if (d2 > 0.25) spikes++;
      }
      prev2[c] = prev[c]; prev[c] = s;
    }
  }
  const nSamp = nFrames * ch;
  const peakDb = peak > 0 ? +(20 * Math.log10(peak)).toFixed(2) : -Infinity;
  const rmsDb = sumSq > 0 ? +(20 * Math.log10(Math.sqrt(sumSq / nSamp))).toFixed(2) : -Infinity;
  const ok = clips === 0 && spikes === 0 && peak <= 0.95;
  if (!ok) bad++;
  console.log(JSON.stringify({
    file: f.split('/').slice(-2).join('/'),
    status: ok ? 'PASS' : 'FAIL',
    sr, ch, sec: +(nFrames / sr).toFixed(2),
    peak: +peak.toFixed(4), peakDb, rmsDb, clips,
    max_d2: +maxD2.toFixed(4), spikes
  }));
}
process.exit(bad ? 1 : 0);
