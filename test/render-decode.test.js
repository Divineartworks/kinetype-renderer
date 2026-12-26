import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { verdict, verifyDecode } from '../src/cli/render.js';

const baseReceipt = () => ({
  determinism: [{ frame: 0, identical: true }],
  runtime_errors: [],
  missing_glyphs: {},
  qa: { layout: { checks: [] }, pixels: { checks: [] } },
});

test('verdict fails on probe error, missing video pix_fmt, or decode errors', () => {
  const clean = {
    ...baseReceipt(),
    outputs: [{ format: 'mp4', file: 'ok.mp4', probe: { duration: 1, streams: [{ codec_name: 'h264', width: 64, height: 64, pix_fmt: 'yuv420p' }] }, decode: { ok: true, errors: 0 } }],
  };
  assert.equal(verdict(clean).status, 'pass');

  const noPixFmt = {
    ...baseReceipt(),
    outputs: [{ format: 'mp4', file: 'bad-hdr.mp4', probe: { duration: 20.4, streams: [{ codec_name: 'h264', width: 1080, height: 1920 }] }, decode: { ok: true, errors: 0 } }],
  };
  assert.equal(verdict(noPixFmt).status, 'fail');
  assert.match(verdict(noPixFmt).fails.join(' '), /pix_fmt/);

  const badDecode = {
    ...baseReceipt(),
    outputs: [{ format: 'mp4', file: 'bad-nal.mp4', probe: { duration: 20.4, streams: [{ codec_name: 'h264', width: 1080, height: 1920, pix_fmt: 'yuv420p' }] }, decode: { ok: false, errors: 12, sample: 'Invalid NAL unit size' } }],
  };
  assert.equal(verdict(badDecode).status, 'fail');
  assert.match(verdict(badDecode).fails.join(' '), /decode errors/);

  const probeErr = {
    ...baseReceipt(),
    outputs: [{ format: 'mp4', file: 'broken.mp4', probe: { error: 'moov atom not found' } }],
  };
  assert.equal(verdict(probeErr).status, 'fail');
  assert.match(verdict(probeErr).fails.join(' '), /probe failed/);
});

test('verifyDecode passes valid mp4 and catches corrupt bitstream', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-dec-'));
  try {
    const good = path.join(tmp, 'good.mp4');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=black:s=64x64:r=10:d=0.5', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', good]);
    assert.deepEqual(verifyDecode(good), { ok: true, errors: 0 });

    const bad = path.join(tmp, 'bad.mp4');
    const buf = Buffer.from(fs.readFileSync(good));
    for (let i = Math.floor(buf.length * 0.4); i < Math.min(buf.length, Math.floor(buf.length * 0.4) + 128); i++) buf[i] ^= 0xff;
    fs.writeFileSync(bad, buf);
    const res = verifyDecode(bad);
    assert.equal(res.ok, false);
    assert.ok(res.errors >= 1);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
