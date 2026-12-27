import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { checkMasterMp4 } from '../scripts/check-master-mp4.mjs';
import { stitchScenes } from '../scripts/stitch-scenes.mjs';

function ff(args) {
  const p = spawnSync('ffmpeg', ['-y', '-v', 'error', ...args], { encoding: 'utf8' });
  assert.equal(p.status, 0, `ffmpeg failed: ${p.stderr}`);
}

function makeFixture(dir) {
  const clipA = path.join(dir, 'a.mp4');
  const clipB = path.join(dir, 'b.mp4');
  const wav = path.join(dir, 'bed.wav');
  ff(['-f', 'lavfi', '-i', 'color=c=#141820:s=160x90:r=10:d=1.0', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', clipA]);
  ff(['-f', 'lavfi', '-i', 'color=c=#e8e1d5:s=160x90:r=10:d=1.0', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', clipB]);
  ff(['-f', 'lavfi', '-i', 'sine=frequency=220:duration=2.0', '-ar', '48000', '-ac', '2', '-af', 'volume=0.18', '-c:a', 'pcm_s16le', wav]);
  return { clipA, clipB, wav };
}

test('stitch-scenes produces RGB24 xfade bt709 silence-tail master passing check-master-mp4', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-mg-ok-'));
  try {
    const { clipA, clipB, wav } = makeFixture(dir);
    const out = path.join(dir, 'master.mp4');
    const res = await stitchScenes({
      clips: [clipA, clipB],
      out,
      audio: wav,
      transition: 'slideleft',
      transDur: 0.4,
      fadeOut: 0.4,
      fps: 10,
      crf: 20,
      preset: 'ultrafast',
      gate: true,
    });
    assert.equal(res.gate.status, 'PASS', JSON.stringify(res.gate));
    assert.equal(res.gate.checks.color.color_space, 'bt709');
    assert.equal(res.gate.checks.color.color_transfer, 'bt709');
    assert.equal(res.gate.checks.color.color_primaries, 'bt709');
    assert.equal(res.gate.checks.decode.ok, true);
    assert.ok(res.gate.checks.chromaStripe.maxEdgeGreenExcess < 8, JSON.stringify(res.gate.checks.chromaStripe));
    assert.equal(res.gate.checks.audio.status, 'PASS', JSON.stringify(res.gate.checks.audio));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('check-master-mp4 refuses missing bt709 color tags', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-mg-col-'));
  try {
    const untagged = path.join(dir, 'untagged.mp4');
    ff(['-f', 'lavfi', '-i', 'color=c=#222222:s=160x90:r=10:d=0.6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', untagged]);
    const res = await checkMasterMp4(untagged, { noAudio: true });
    assert.equal(res.status, 'FAIL');
    assert.ok(res.failures.includes('color_tags'), JSON.stringify(res));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('check-master-mp4 refuses planted 2px left-edge green chroma stripe', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-mg-stripe-'));
  try {
    const bad = path.join(dir, 'stripe.mp4');
    ff([
      '-f', 'lavfi', '-i', 'color=c=#181818:s=160x90:r=10:d=0.6',
      '-vf', 'drawbox=x=0:y=0:w=2:h=ih:color=#008800:t=fill,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      '-color_range', 'tv', '-colorspace', 'bt709', '-color_trc', 'bt709', '-color_primaries', 'bt709',
      '-bsf:v', 'h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1',
      bad,
    ]);
    const res = await checkMasterMp4(bad, { noAudio: true });
    assert.equal(res.status, 'FAIL');
    assert.ok(res.failures.includes('chroma_stripe'), JSON.stringify(res));
    assert.ok(res.checks.chromaStripe.maxEdgeGreenExcess >= 16, JSON.stringify(res.checks.chromaStripe));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('check-master-mp4 refuses abrupt non-silent audio tail', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-mg-tail-'));
  try {
    const loudTail = path.join(dir, 'loud-tail.mp4');
    ff([
      '-f', 'lavfi', '-i', 'color=c=#181818:s=160x90:r=10:d=0.8',
      '-f', 'lavfi', '-i', 'sine=frequency=220:duration=0.8',
      '-af', 'volume=0.25',
      '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      '-color_range', 'tv', '-colorspace', 'bt709', '-color_trc', 'bt709', '-color_primaries', 'bt709',
      '-bsf:v', 'h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1',
      '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2',
      loudTail,
    ]);
    const res = await checkMasterMp4(loudTail);
    assert.equal(res.status, 'FAIL');
    assert.ok(res.failures.includes('audio_qa'), JSON.stringify(res));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('check-master-mp4 refuses A/V duration skew', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-mg-skew-'));
  try {
    const skewed = path.join(dir, 'skew.mp4');
    ff([
      '-f', 'lavfi', '-i', 'color=c=#181818:s=160x90:r=10:d=1.4',
      '-f', 'lavfi', '-i', 'sine=frequency=220:duration=0.6',
      '-af', 'volume=0.15,afade=t=out:st=0.3:d=0.2:curve=qsin,volume=enable=\'gte(t,0.5)\':volume=0',
      '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      '-color_range', 'tv', '-colorspace', 'bt709', '-color_trc', 'bt709', '-color_primaries', 'bt709',
      '-bsf:v', 'h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1',
      '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2',
      skewed,
    ]);
    const res = await checkMasterMp4(skewed);
    assert.equal(res.status, 'FAIL');
    assert.ok(res.failures.includes('av_sync'), JSON.stringify(res));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('stitch-scenes handles short fadeOut (0.12s) without hard-cut click', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-mg-shortfade-'));
  try {
    const { clipA, clipB, wav } = makeFixture(dir);
    const out = path.join(dir, 'shortfade.mp4');
    const res = await stitchScenes({
      clips: [clipA, clipB],
      out,
      audio: wav,
      transition: 'fade',
      transDur: 0.3,
      fadeOut: 0.12,
      fps: 10,
      crf: 20,
      preset: 'ultrafast',
      gate: true,
    });
    assert.equal(res.gate.status, 'PASS', JSON.stringify(res.gate));
    assert.equal(res.gate.checks.audio.spikes, 0, JSON.stringify(res.gate.checks.audio));
    assert.ok(res.gate.checks.audio.tailDb <= -50, JSON.stringify(res.gate.checks.audio));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('stitch-scenes stitches 3 mismatched-resolution clips cleanly to clip-0 geometry', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-mg-3clip-'));
  try {
    const c1 = path.join(dir, 'c1.mp4');
    const c2 = path.join(dir, 'c2.mp4');
    const c3 = path.join(dir, 'c3.mp4');
    const out = path.join(dir, 'three.mp4');
    ff(['-f', 'lavfi', '-i', 'color=c=#141820:s=160x90:r=10:d=0.9', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', c1]);
    ff(['-f', 'lavfi', '-i', 'color=c=#d6cbb8:s=90x160:r=10:d=0.9', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', c2]);
    ff(['-f', 'lavfi', '-i', 'color=c=#2a3a35:s=120x120:r=10:d=0.9', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', c3]);
    const res = await stitchScenes({
      clips: [c1, c2, c3],
      out,
      transition: 'slideleft',
      transDur: 0.3,
      fps: 10,
      crf: 20,
      preset: 'ultrafast',
      gate: true,
    });
    assert.equal(res.width, 160);
    assert.equal(res.height, 90);
    assert.ok(Math.abs(res.duration - 2.1) < 0.08, `expected ~2.1s got ${res.duration}`);
    assert.equal(res.gate.status, 'PASS', JSON.stringify(res.gate));
    assert.ok(res.gate.checks.chromaStripe.maxEdgeGreenExcess < 8, JSON.stringify(res.gate.checks.chromaStripe));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('check-master-mp4 refuses inverted-stereo mono-canceling audio', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-mg-phase-'));
  try {
    const clip = path.join(dir, 'v.mp4');
    const wav = path.join(dir, 'inv.wav');
    const out = path.join(dir, 'inv.mp4');
    ff(['-f', 'lavfi', '-i', 'color=c=#181818:s=160x90:r=10:d=1.2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', clip]);
    const sr = 48000, frames = Math.round(sr * 1.2);
    const b = Buffer.alloc(44 + frames * 4);
    b.write('RIFF', 0); b.writeUInt32LE(36 + frames * 4, 4); b.write('WAVE', 8);
    b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22);
    b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34);
    b.write('data', 36); b.writeUInt32LE(frames * 4, 40);
    for (let i = 0; i < frames; i++) {
      const s = Math.sin((2 * Math.PI * 220 * i) / sr) * 0.22;
      b.writeInt16LE(Math.round(s * 32767), 44 + i * 4);
      b.writeInt16LE(Math.round(-s * 32767), 44 + i * 4 + 2);
    }
    fs.writeFileSync(wav, b);
    const res = await stitchScenes({ clips: [clip], out, audio: wav, fadeOut: 0.35, fps: 10, crf: 20, preset: 'ultrafast', gate: true });
    assert.equal(res.gate.status, 'FAIL', JSON.stringify(res.gate));
    assert.ok(res.gate.failures.includes('audio_qa'), JSON.stringify(res.gate));
    assert.ok(res.gate.checks.audio.phaseCorr < -0.9, JSON.stringify(res.gate.checks.audio));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('stitch-scenes rejects invalid numeric/transition CLI flags and handles short clips', async () => {
  const { execFileSync } = await import('node:child_process');
  const badFlags = [
    ['--out', '/tmp/x.mp4', '--clip', '/tmp/a.mp4', '--trans-dur', 'NaN'],
    ['--out', '/tmp/x.mp4', '--clip', '/tmp/a.mp4', '--trans-dur', '-0.5'],
    ['--out', '/tmp/x.mp4', '--clip', '/tmp/a.mp4', '--fade-out', '-1'],
    ['--out', '/tmp/x.mp4', '--clip', '/tmp/a.mp4', '--fps', '0'],
    ['--out', '/tmp/x.mp4', '--clip', '/tmp/a.mp4', '--crf', '99'],
    ['--out', '/tmp/x.mp4', '--clip', '/tmp/a.mp4', '--transition', 'fade;evil'],
  ];
  for (const args of badFlags) {
    assert.throws(() => execFileSync('node', ['scripts/stitch-scenes.mjs', ...args], { stdio: 'pipe' }), `expected fail for ${args.join(' ')}`);
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-mg-short-'));
  const clip = path.join(dir, 's.mp4');
  const wav = path.join(dir, 's.wav');
  const out = path.join(dir, 'out.mp4');
  ff(['-f', 'lavfi', '-i', 'color=c=#181818:s=160x90:r=20:d=0.15', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', clip]);
  ff(['-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.15', '-ar', '48000', '-ac', '2', wav]);
  const res = await stitchScenes({ clips: [clip], out, audio: wav, fadeOut: 0.35, fps: 20, crf: 20, preset: 'ultrafast', gate: false });
  assert.ok(fs.existsSync(out) && fs.statSync(out).size > 0, JSON.stringify(res));
  assert.equal(res.width, 160);
  assert.equal(res.height, 90);
});

test('check-master-mp4 rejects non-finite or non-positive threshold/skew flags', async () => {
  const { execFileSync } = await import('node:child_process');
  for (const args of [
    ['--stripe-threshold', 'NaN', '/tmp/a.mp4'],
    ['--stripe-threshold', '-5', '/tmp/a.mp4'],
    ['--max-av-skew', '0', '/tmp/a.mp4'],
    ['--max-av-skew', 'NaN', '/tmp/a.mp4'],
  ]) {
    assert.throws(() => execFileSync('node', ['scripts/check-master-mp4.mjs', ...args], { stdio: 'pipe' }), `expected fail for ${args.join(' ')}`);
  }
});

test('stitch-scenes falls back to format.duration when stream.duration is N/A (MKV)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-mg-mkv-'));
  try {
    const mkv = path.join(dir, 'clip.mkv');
    const out = path.join(dir, 'out.mp4');
    ff(['-f', 'lavfi', '-i', 'color=c=#181818:s=160x90:r=10:d=1.0', '-c:v', 'ffv1', mkv]);
    const pr = JSON.parse(spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=duration:format=duration', '-of', 'json', mkv], { encoding: 'utf8' }).stdout);
    assert.equal(pr.streams[0].duration, undefined);
    const res = await stitchScenes({ clips: [mkv], out, fps: 10, crf: 20, preset: 'ultrafast', gate: true });
    assert.equal(res.gate.status, 'PASS', JSON.stringify(res.gate));
    assert.ok(Math.abs(res.duration - 1.0) < 0.08, `expected ~1.0s got ${res.duration}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
