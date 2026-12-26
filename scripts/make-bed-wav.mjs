#!/usr/bin/env node
// Pure-Node 48 kHz 16-bit stereo warm felt harmonic bed + Kinetype SFX cue writer.
// Zero ffmpeg threads, zero stock samples, zero dead air on holding cards.
// Usage: node scripts/make-bed-wav.mjs --spec cues.json --out out.wav
// cues.json: { dur: 15, bpm: 96, rootHz: 146.83, fifthHz: 220, octaveHz: 293.66, cutoffHz: 3400, bedGain: 0.022, cues: [{ t, sound, seed, gain, pan, opts }] }
import fs from 'node:fs';
import path from 'node:path';
import { SOUNDS, SR } from '../src/audio/sfx/synth.js';

const args = process.argv.slice(2);
const arg = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const specPath = arg('--spec');
const outPath = arg('--out');
if (!specPath || !outPath) {
  console.error('Usage: node scripts/make-bed-wav.mjs --spec cues.json --out out.wav');
  process.exit(2);
}
const cfg = JSON.parse(fs.readFileSync(specPath, 'utf8'));
const DUR = Number(cfg.dur ?? 15);
const BPM = Number(cfg.bpm ?? 96);
const N = Math.round(DUR * SR);
const L = new Float32Array(N), R = new Float32Array(N);

const f1 = Number(cfg.rootHz ?? 146.83);
const f2 = Number(cfg.fifthHz ?? f1 * 1.4983);
const f3 = Number(cfg.octaveHz ?? f1 * 2);
const bg = Number(cfg.bedGain ?? 0.090);
const targetRmsDb = cfg.targetRmsDb != null ? Number(cfg.targetRmsDb) : -17.5;
const maxPeakDb = cfg.maxPeakDb != null ? Number(cfg.maxPeakDb) : -1.5;
const breathHz = BPM / 60 / Number(cfg.breathBeats ?? 2);

if (bg > 0) {
  for (let i = 0; i < N; i++) {
    const t = i / SR;
    const env = Math.min(1, t / 0.45) * Math.min(1, Math.max(0, (DUR - t) / 0.75));
    const pulse = 0.70 + 0.30 * Math.sin(2 * Math.PI * breathHz * t - Math.PI / 2);
    const bed = (
      Math.sin(2 * Math.PI * f1 * t) * bg +
      Math.sin(2 * Math.PI * f2 * t + 0.35) * (bg * 0.64) +
      Math.sin(2 * Math.PI * f3 * t + 0.9) * (bg * 0.32 * pulse)
    ) * env;
    const stereo = Math.sin(2 * Math.PI * 0.16 * t) * (bg * 0.14) * env;
    L[i] += bed + stereo;
    R[i] += bed - stereo;
  }
}

for (const c of cfg.cues || []) {
  const def = SOUNDS[c.sound];
  if (!def) throw new Error(`Unknown Kinetype sound: ${c.sound}`);
  const buf = def.gen(c.seed ?? 1, c.opts ?? {});
  const pan = Math.max(-1, Math.min(1, Number(c.pan ?? 0)));
  const th = (pan + 1) * Math.PI / 4;
  const g = def.gain * Number(c.gain ?? 0.3);
  const i0 = Math.round(Number(c.t) * SR);
  for (let i = 0; i < buf.length; i++) {
    const j = i0 + i;
    if (j < 0 || j >= N) continue;
    L[j] += buf[i] * g * Math.cos(th) * Math.SQRT2;
    R[j] += buf[i] * g * Math.sin(th) * Math.SQRT2;
  }
}

const fc = Number(cfg.cutoffHz ?? 3400);
const alpha = 1 - Math.exp(-2 * Math.PI * fc / SR);
let yL = 0, yR = 0;
for (let i = 0; i < N; i++) {
  yL += alpha * (L[i] - yL); L[i] = yL;
  yR += alpha * (R[i] - yR); R[i] = yR;
}

// Normalize to mobile-audible RMS target with peak ceiling + soft tanh limiter (0 clips, 0 clicks).
let sumSq = 0, peak = 0;
for (let i = 0; i < N; i++) {
  sumSq += L[i] * L[i] + R[i] * R[i];
  const a = Math.max(Math.abs(L[i]), Math.abs(R[i]));
  if (a > peak) peak = a;
}
if (N > 0 && sumSq > 0 && Number.isFinite(targetRmsDb)) {
  const rms = Math.sqrt(sumSq / (2 * N));
  const wantRms = Math.pow(10, targetRmsDb / 20);
  const maxPeak = Math.pow(10, maxPeakDb / 20);
  const gain = Math.min(wantRms / rms, peak > 0 ? maxPeak / peak : 1, 24);
  for (let i = 0; i < N; i++) {
    const l = L[i] * gain, r = R[i] * gain;
    L[i] = Math.abs(l) > maxPeak ? Math.tanh(l / maxPeak) * maxPeak : l;
    R[i] = Math.abs(r) > maxPeak ? Math.tanh(r / maxPeak) * maxPeak : r;
  }
}

fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
const hdr = Buffer.alloc(44);
hdr.write('RIFF', 0); hdr.writeUInt32LE(36 + N * 4, 4); hdr.write('WAVE', 8);
hdr.write('fmt ', 12); hdr.writeUInt32LE(16, 16); hdr.writeUInt16LE(1, 20);
hdr.writeUInt16LE(2, 22); hdr.writeUInt32LE(SR, 24); hdr.writeUInt32LE(SR * 4, 28);
hdr.writeUInt16LE(4, 32); hdr.writeUInt16LE(16, 34);
hdr.write('data', 36); hdr.writeUInt32LE(N * 4, 40);
const pcm = Buffer.allocUnsafe(N * 4);
for (let i = 0; i < N; i++) {
  pcm.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(L[i] * 32767))), i * 4);
  pcm.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(R[i] * 32767))), i * 4 + 2);
}
fs.writeFileSync(outPath, Buffer.concat([hdr, pcm]));
console.log(`BED WAV OK: ${outPath} (${DUR}s, ${BPM} BPM, fc=${fc}Hz)`);
