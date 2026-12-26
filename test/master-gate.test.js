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
