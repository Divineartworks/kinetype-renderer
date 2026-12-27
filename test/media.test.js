import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeFilter, parseProbeMedia } from '../src/cli/media.js';

// field report 2026-10-15: the JPEG frame cache read a bt709 video with the wrong matrix and every
// kinetic window came out 7-8 darker on the speaker's face than the base it was cut from.
const base = { fr: null, lut: null, f: 30, native: false, W: 1080, H: 1920 };

test('exact colour decodes with the source matrix and writes real JFIF', () => {
  const vf = decodeFilter({ ...base, exact: true, p: { matrix: 'bt709', full: false } });
  assert.ok(vf.startsWith('scale=in_color_matrix=bt709:in_range=limited,format=rgb24,'));
  assert.ok(vf.endsWith(',scale=out_color_matrix=bt601:out_range=full,format=yuvj420p'));
});

test('a full-range bt601 source is read as such', () => {
  const vf = decodeFilter({ ...base, exact: true, p: { matrix: 'bt601', full: true } });
  assert.ok(vf.startsWith('scale=in_color_matrix=bt601:in_range=full,format=rgb24,'));
});

test('the lut is applied in RGB after the exact decode', () => {
  const vf = decodeFilter({ ...base, exact: true, p: { matrix: 'bt709', full: false }, lut: "/x/it's.cube" });
  assert.ok(vf.indexOf('format=rgb24,') < vf.indexOf('lut3d='));
  assert.ok(vf.includes("lut3d=file='/x/it'\\''s.cube'"));
});

test('KINETYPE_EXACT_COLOUR=0 keeps the old chain', () => {
  const vf = decodeFilter({ ...base, exact: false, p: { matrix: 'bt709', full: false } });
  assert.equal(vf, 'fps=30,scale=1080:1920:force_original_aspect_ratio=increase:flags=lanczos');
});

test('a bt2020 source keeps its matrix', () => {
  const vf = decodeFilter({ ...base, exact: true, p: { matrix: 'bt2020', full: false } });
  assert.ok(vf.startsWith('scale=in_color_matrix=bt2020:in_range=limited,format=rgb24,'));
});


test('parseProbeMedia falls back cleanly from N/A duration and 0/0 frame rates', () => {
  const m1 = parseProbeMedia({
    streams: [{ width: 1080, height: 1920, avg_frame_rate: '0/0', r_frame_rate: '0/0', duration: 'N/A', pix_fmt: 'yuv420p', color_space: 'bt709' }],
    format: { duration: '12.5' },
  });
  assert.equal(m1.fps, 30);
  assert.equal(m1.duration, 12.5);
  assert.equal(m1.matrix, 'bt709');
  assert.equal(m1.full, false);

  const m2 = parseProbeMedia({
    streams: [{ width: 1920, height: 1080, avg_frame_rate: '30000/1001', duration: 'bad', pix_fmt: 'yuvj420p' }],
    format: { duration: 'N/A' },
  });
  assert.ok(Math.abs(m2.fps - 29.97002997) < 1e-4);
  assert.equal(m2.duration, 0);
  assert.equal(m2.full, true);
  assert.equal(m2.matrix, 'bt601');

  const m3 = parseProbeMedia({ streams: [{ avg_frame_rate: '60', duration: '4.25' }] });
  assert.equal(m3.fps, 60);
  assert.equal(m3.duration, 4.25);
});
