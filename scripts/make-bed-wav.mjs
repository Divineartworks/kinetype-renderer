#!/usr/bin/env node
// Pure-Node 48 kHz 16-bit stereo musical bed + Kinetype SFX cue writer.
// Zero ffmpeg threads, zero dead air. Supports EITHER:
//   --music <48kHz-16bit-stereo.wav> : mix a real cleared music stem with Kinetype SFX cues
//   (no --music)                     : warm 4-bar chord progression + felt-key arpeggio + optional soft pulse
// Usage: node scripts/make-bed-wav.mjs --spec cues.json --out out.wav [--music stem.wav]
import fs from 'node:fs';
import path from 'node:path';
import { SOUNDS, SR } from '../src/audio/sfx/synth.js';

const args = process.argv.slice(2);
const arg = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const specPath = arg('--spec');
const outPath = arg('--out');
const musicPath = arg('--music', null);
if (!specPath || !outPath) {
  console.error('Usage: node scripts/make-bed-wav.mjs --spec cues.json --out out.wav [--music stem.wav]');
  process.exit(2);
}

const cfg = JSON.parse(fs.readFileSync(specPath, 'utf8'));
const DUR = Number(cfg.dur ?? 15);
const BPM = Number(cfg.bpm ?? 96);
if (!Number.isFinite(DUR) || DUR <= 0 || DUR > 3600) {
  throw new Error(`Invalid dur=${cfg.dur}: expected finite number in (0, 3600]`);
}
if (!Number.isFinite(BPM) || BPM <= 0 || BPM > 400) {
  throw new Error(`Invalid bpm=${cfg.bpm}: expected finite number in (0, 400]`);
}
const N = Math.round(DUR * SR);
const L = new Float32Array(N), R = new Float32Array(N);

function readWav48Stereo(file) {
  const b = fs.readFileSync(file);
  if (b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error(`Not a RIFF/WAVE file: ${file}`);
  }
  let off = 12, fmt = null, dataOff = -1, dataLen = 0;
  while (off + 8 <= b.length) {
    const id = b.toString('ascii', off, off + 4);
    const sz = b.readUInt32LE(off + 4);
    const body = off + 8;
    if (id === 'fmt ') {
      if (sz < 16 || body + sz > b.length) {
        throw new Error(`Truncated fmt chunk in WAV: ${file}`);
      }
      fmt = {
        audioFormat: b.readUInt16LE(body),
        channels: b.readUInt16LE(body + 2),
        sampleRate: b.readUInt32LE(body + 4),
        bitsPerSample: b.readUInt16LE(body + 14),
      };
    } else if (id === 'data') {
      dataOff = body;
      dataLen = Math.min(sz, b.length - body);
    }
    off = body + sz + (sz % 2);
  }
  if (!fmt || dataOff < 0) throw new Error(`Missing fmt/data chunk in WAV: ${file}`);
  if (fmt.audioFormat !== 1 || fmt.bitsPerSample !== 16 || fmt.sampleRate !== SR || (fmt.channels !== 1 && fmt.channels !== 2)) {
    throw new Error(`Expected 48kHz 16-bit PCM mono/stereo WAV, got ${JSON.stringify(fmt)}`);
  }
  const frameBytes = fmt.channels * 2;
  const frames = Math.floor(dataLen / frameBytes);
  const ml = new Float32Array(frames), mr = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    const p = dataOff + i * frameBytes;
    const lv = b.readInt16LE(p) / 32768;
    const rv = fmt.channels === 2 ? b.readInt16LE(p + 2) / 32768 : lv;
    ml[i] = lv;
    mr[i] = rv;
  }
  return { ml, mr, frames };
}

// Deterministic tiny PRNG for soft brushed shaker pulse
let rng = (Number(cfg.seed ?? 1337) >>> 0) || 1;
const rand = () => { rng ^= rng << 13; rng ^= rng >>> 17; rng ^= rng << 5; return ((rng >>> 0) / 4294967296) * 2 - 1; };

const stemFile = musicPath || cfg.music || null;
const mustFinite = (name, val, { min = -Infinity, max = Infinity } = {}) => {
  const n = Number(val);
  if (!Number.isFinite(n) || n < min || n > max) {
    throw new Error(`Invalid ${name}=${val}: expected finite number in [${min}, ${max}]`);
  }
  return n;
};
const fadeInS = mustFinite('fadeIn', cfg.fadeIn ?? 0.45, { min: 0, max: 3600 });
const fadeOutS = mustFinite('fadeOut', cfg.fadeOut ?? 0.75, { min: 0, max: 3600 });

if (stemFile) {
  const { ml, mr, frames } = readWav48Stereo(path.resolve(stemFile));
  if (frames === 0) throw new Error(`Empty WAV stem: ${stemFile}`);
  const stemGain = mustFinite('musicGain', cfg.musicGain ?? 1.0, { min: 0, max: 64 });
  const musicOffsetS = mustFinite('musicOffset', cfg.musicOffset ?? 0, { min: -36000, max: 36000 });
  const startOff = ((Math.round(musicOffsetS * SR) % frames) + frames) % frames;
  // Equal-power crossfade across loop wrap boundary (starts xfade BEFORE end so every transition is continuous)
  const loopXfadeS = mustFinite('loopCrossfade', cfg.loopCrossfade ?? 2.0, { min: 0, max: 60 });
  const xfade = Math.min(Math.floor(SR * loopXfadeS), Math.floor(frames * 0.25));
  const loopPeriod = xfade > 0 && frames > xfade ? frames - xfade : frames;
  const effStart = startOff >= loopPeriod ? startOff % loopPeriod : startOff;
  for (let i = 0; i < N; i++) {
    const t = i / SR;
    const env = Math.min(1, t / Math.max(0.01, fadeInS)) * Math.min(1, Math.max(0, (DUR - t) / Math.max(0.01, fadeOutS)));
    let sl, sr;
    const pos = effStart + i;
    if (loopPeriod < frames && pos >= loopPeriod) {
      const p = (pos - loopPeriod) % loopPeriod;
      if (p < xfade) {
        const u = p / xfade;
        const gOut = Math.cos(u * Math.PI * 0.5);
        const gIn = Math.sin(u * Math.PI * 0.5);
        sl = ml[loopPeriod + p] * gOut + ml[p] * gIn;
        sr = mr[loopPeriod + p] * gOut + mr[p] * gIn;
      } else {
        sl = ml[p]; sr = mr[p];
      }
    } else {
      const idx = pos % frames;
      sl = ml[idx]; sr = mr[idx];
    }
    L[i] += sl * stemGain * env;
    R[i] += sr * stemGain * env;
  }
} else {
  const root = mustFinite('rootHz', cfg.rootHz ?? 220.0, { min: 20, max: 20000 });
  const mode = cfg.mode === 'major' ? 'major' : 'minor';
  const sem = (n) => root * Math.pow(2, n / 12);
  // Warm 4-bar progressions shifted cleanly into phone-speaker-audible range (200-1000 Hz)
  const defaultChords = mode === 'major'
    ? [
        [sem(0), sem(4), sem(7), sem(11)],   // Imaj7
        [sem(-3), sem(0), sem(4), sem(7)],   // vi7
        [sem(5), sem(9), sem(12), sem(16)],  // IVmaj7
        [sem(7), sem(11), sem(14), sem(17)], // V7
      ]
    : [
        [sem(0), sem(3), sem(7), sem(10)],   // i7
        [sem(-4), sem(0), sem(3), sem(7)],   // bVImaj7
        [sem(-2), sem(2), sem(5), sem(9)],   // bVII6/9
        [sem(-5), sem(-1), sem(2), sem(5)],  // v7
      ];
  const chords = Array.isArray(cfg.chords) && cfg.chords.length > 0 ? cfg.chords : defaultChords;
  const bg = mustFinite('bedGain', cfg.bedGain ?? 0.090, { min: 0, max: 4 });
  const beatS = 60 / BPM;
  const barS = beatS * 4;
  const arpSubdiv = Number(cfg.arpSubdiv ?? 2);
  if (!Number.isFinite(arpSubdiv) || arpSubdiv <= 0 || arpSubdiv > 16) {
    throw new Error(`Invalid arpSubdiv=${cfg.arpSubdiv}: expected finite number in (0, 16]`);
  }
  const arpStepS = beatS / arpSubdiv; // eighth-note felt pluck pulse
  const pluckGain = mustFinite('pluckGain', cfg.pluckGain ?? bg * 1.15, { min: 0, max: 4 });
  const pulseAmt = mustFinite('pulse', cfg.pulse ?? bg * 0.28, { min: 0, max: 4 });

  if (bg > 0) {
    // 1. Warm Rhodes-like harmonic chord pad (evolves every bar; zero static single-freq hum)
    for (let i = 0; i < N; i++) {
      const t = i / SR;
      const masterEnv = Math.min(1, t / Math.max(0.01, fadeInS)) * Math.min(1, Math.max(0, (DUR - t) / Math.max(0.01, fadeOutS)));
      const ci = Math.floor(t / barS) % chords.length;
      const barPos = (t % barS) / barS;
      // Smooth per-bar crossfade/swell so chord changes breathe cleanly with zero clicks
      const chordEnv = Math.min(1, barPos / 0.08) * Math.min(1, (1 - barPos) / 0.12);
      const ch = chords[ci];
      let padL = 0, padR = 0;
      for (let v = 0; v < ch.length; v++) {
        const f = Number(ch[v]);
        const ph = v * 0.7;
        const w = v === 0 ? 0.42 : v === 1 ? 0.28 : v === 2 ? 0.24 : 0.14;
        const tone = (Math.sin(2 * Math.PI * f * t + ph) + 0.22 * Math.sin(2 * Math.PI * f * 2 * t + ph) + 0.07 * Math.sin(2 * Math.PI * f * 3 * t)) * w;
        const pan = ((v / Math.max(1, ch.length - 1)) * 2 - 1) * 0.35;
        padL += tone * (1 - pan * 0.5);
        padR += tone * (1 + pan * 0.5);
      }
      L[i] += padL * bg * chordEnv * masterEnv;
      R[i] += padR * bg * chordEnv * masterEnv;
    }

    // 2. Soft felt-key / marimba melodic arpeggio synced to BPM (mid-range presence on phones)
    const arpOrder = [0, 2, 1, 3, 2, 1, 3, 0];
    const totalSteps = Math.floor(DUR / arpStepS);
    const noteLen = Math.round(arpStepS * 2.2 * SR);
    for (let s = 0; s < totalSteps; s++) {
      const t0 = s * arpStepS;
      const ci = Math.floor(t0 / barS) % chords.length;
      const ch = chords[ci];
      const deg = arpOrder[s % arpOrder.length] % ch.length;
      const oct = (s % 4 === 3) ? 2 : 1;
      const freq = Number(ch[deg]) * oct;
      const vel = (s % 4 === 0 ? 1.0 : s % 2 === 0 ? 0.72 : 0.48) * (0.9 + 0.1 * Math.sin(s * 1.7));
      const pan = Math.sin(s * 1.1) * 0.35;
      const lg = Math.cos((pan + 1) * Math.PI / 4) * Math.SQRT2;
      const rg = Math.sin((pan + 1) * Math.PI / 4) * Math.SQRT2;
      const i0 = Math.round(t0 * SR);
      for (let k = 0; k < noteLen; k++) {
        const j = i0 + k;
        if (j >= N) break;
        const dt = k / SR;
        const atk = Math.min(1, dt / 0.009);
        const dec = Math.exp(-dt * (oct === 2 ? 7.5 : 4.8));
        const val = (Math.sin(2 * Math.PI * freq * dt) + 0.18 * Math.sin(2 * Math.PI * freq * 2 * dt) * Math.exp(-dt * 12)) * atk * dec * pluckGain * vel;
        L[j] += val * lg;
        R[j] += val * rg;
      }
    }

    // 3. Soft brushed quarter-note rhythmic pulse on beats 2 & 4 (light editorial momentum)
    if (pulseAmt > 0) {
      const totalBeats = Math.floor(DUR / beatS);
      const hitLen = Math.round(0.055 * SR);
      for (let b = 0; b < totalBeats; b++) {
        if (b % 2 !== 1) continue;
        const i0 = Math.round(b * beatS * SR);
        let lp = 0;
        for (let k = 0; k < hitLen; k++) {
          const j = i0 + k;
          if (j >= N) break;
          const dt = k / SR;
          const env = Math.min(1, dt / 0.004) * Math.exp(-dt * 65);
          const n = rand();
          lp += 0.25 * (n - lp);
          const s = (n - lp) * env * pulseAmt * 0.45;
          L[j] += s * 0.9;
          R[j] += s * 1.1;
        }
      }
    }
  }
}

// Mix beat-matched Kinetype SFX cues on top
const sfxScale = Number(cfg.sfxGain ?? (stemFile ? 0.55 : 1.0));
for (const c of cfg.cues || []) {
  const def = SOUNDS[c.sound];
  if (!def) throw new Error(`Unknown Kinetype sound: ${c.sound}`);
  const buf = def.gen(c.seed ?? 1, c.opts ?? {});
  const pan = Math.max(-1, Math.min(1, Number(c.pan ?? 0)));
  const th = (pan + 1) * Math.PI / 4;
  const g = def.gain * Number(c.gain ?? 0.3) * sfxScale;
  const i0 = Math.round(Number(c.t) * SR);
  for (let i = 0; i < buf.length; i++) {
    const j = i0 + i;
    if (j < 0 || j >= N) continue;
    L[j] += buf[i] * g * Math.cos(th) * Math.SQRT2;
    R[j] += buf[i] * g * Math.sin(th) * Math.SQRT2;
  }
}

// Gentle 1-pole low-pass (skipped on pre-mastered music stems so highs stay crisp)
const fc = Number(cfg.cutoffHz ?? (stemFile ? 18000 : 4200));
if (!stemFile || cfg.cutoffHz != null) {
  const alpha = 1 - Math.exp(-2 * Math.PI * fc / SR);
  let yL = 0, yR = 0;
  for (let i = 0; i < N; i++) {
    yL += alpha * (L[i] - yL); L[i] = yL;
    yR += alpha * (R[i] - yR); R[i] = yR;
  }
}

// Optional gentle soft-knee boost before RMS normalization (lifts quiet acoustic stems cleanly without harsh clipping)
const softBoost = Number(cfg.softBoost ?? 1.0);
if (softBoost > 1.001) {
  const norm = Math.tanh(softBoost);
  for (let i = 0; i < N; i++) {
    L[i] = Math.tanh(L[i] * softBoost) / norm;
    R[i] = Math.tanh(R[i] * softBoost) / norm;
  }
}

function softLimit(x, ceiling) {
  const ax = Math.abs(x);
  const knee = 0.85 * ceiling;
  if (ax <= knee) return x;
  const span = ceiling - knee;
  const y = knee + span * Math.tanh((ax - knee) / span);
  return x < 0 ? -y : y;
}

// Remove per-channel DC offset after mixing/filtering so DC-biased input stems cannot trip audio QA.
if (N > 0) {
  let sumL = 0, sumR = 0;
  for (let i = 0; i < N; i++) { sumL += L[i]; sumR += R[i]; }
  const meanL = sumL / N, meanR = sumR / N;
  if (Math.abs(meanL) > 1e-6 || Math.abs(meanR) > 1e-6) {
    for (let i = 0; i < N; i++) { L[i] -= meanL; R[i] -= meanR; }
  }
}

// Normalize to mobile-audible RMS target with safe peak ceiling + soft tanh limiter (0 clips, 0 clicks)
const targetRmsDb = cfg.targetRmsDb != null ? mustFinite('targetRmsDb', cfg.targetRmsDb, { min: -96, max: 0 }) : -16.5;
const maxPeakDb = mustFinite('maxPeakDb', cfg.maxPeakDb ?? -1.5, { min: -60, max: 0 });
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
    L[i] = softLimit(l, maxPeak);
    R[i] = softLimit(r, maxPeak);
  }
}

// Ensure clean fade-in/out on final normalized mix (prevents stem-edge pops & guarantees >=100ms silence tail)
const edgeIn = Math.round(0.02 * SR);
const postFadeOutS = Math.max(0.24, mustFinite('tailFadeOut', cfg.tailFadeOut ?? Math.min(fadeOutS, DUR * 0.4), { min: 0, max: 3600 }));
const edgeOut = Math.round(postFadeOutS * SR);
const fadeOutExp = (cfg.fadeOutCurve ?? 'exp') === 'linear' ? 1.0 : mustFinite('fadeOutPower', cfg.fadeOutPower ?? 3.0, { min: 0.1, max: 12 });
for (let i = 0; i < Math.min(edgeIn, N); i++) {
  const g = i / edgeIn;
  L[i] *= g; R[i] *= g;
}
const tailHold = Math.min(Math.round(0.11 * SR), Math.floor(N * 0.2));
for (let i = 0; i < tailHold; i++) {
  const idx = N - 1 - i;
  L[idx] = 0; R[idx] = 0;
}
const rampEndIdx = N - 1 - tailHold;
const effRamp = Math.max(0, Math.min(Math.max(Math.round(0.12 * SR), edgeOut - tailHold), rampEndIdx + 1));
for (let i = 0; i < effRamp; i++) {
  const u = i / Math.max(1, effRamp - 1);
  const g = Math.pow(u, fadeOutExp);
  const idx = rampEndIdx - i;
  L[idx] *= g; R[idx] *= g;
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
  if (!Number.isFinite(L[i]) || !Number.isFinite(R[i])) {
    throw new Error(`Non-finite audio sample at frame ${i}`);
  }
  const sl = L[i];
  const sr = R[i];
  pcm.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(sl * 32767))), i * 4);
  pcm.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(sr * 32767))), i * 4 + 2);
}
fs.writeFileSync(outPath, Buffer.concat([hdr, pcm]));
console.log(`BED WAV OK: ${outPath} (${DUR}s, ${stemFile ? 'stem=' + path.basename(stemFile) : BPM + ' BPM 4-bar chord+arp'})`);
