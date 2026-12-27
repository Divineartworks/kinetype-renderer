import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  checkReferenceDiff,
  classifyDomain,
  compareStateManifests,
  deriveVisualVerdict,
} from '../scripts/check-reference-diff.mjs';

function sha256(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function runFfmpeg(args) {
  const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-threads', '1', ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, `ffmpeg failed: ${r.stderr}`);
}

function makeSolidRawFrames(dir, frameColors) {
  fs.mkdirSync(dir, { recursive: true });
  // 64x64 solid RGBA frames encoded as PPM (P6) so ffmpeg stays dependency-free.
  for (let i = 0; i < frameColors.length; i++) {
    const [r, g, b] = frameColors[i];
    const header = Buffer.from('P6\n64 64\n255\n');
    const body = Buffer.alloc(64 * 64 * 3);
    for (let p = 0; p < body.length; p += 3) {
      body[p] = r;
      body[p + 1] = g;
      body[p + 2] = b;
    }
    fs.writeFileSync(path.join(dir, `f_${String(i).padStart(3, '0')}.ppm`), Buffer.concat([header, body]));
  }
}

test('pure helpers: compareStateManifests separates missing vs equivalent vs differing', () => {
  assert.equal(compareStateManifests(null, null).status, 'UNKNOWN');
  const eq = compareStateManifests(
    { pre_encode_frame_hashes: ['aa', 'bb', 'bb'], edit_origin_indices: [0, 1, 2], render_state_ids: ['s0', 's1', 's1'] },
    { pre_encode_frame_hashes: ['aa', 'bb', 'bb'], edit_origin_indices: [0, 2, 1], render_state_ids: ['s0', 's1', 's1'] },
  );
  assert.equal(eq.status, 'EQUIVALENT');
  assert.deepEqual(eq.differing_indices, []);
  assert.deepEqual(eq.edit_origin_cand, [0, 2, 1]);

  const diff = compareStateManifests(
    { pre_encode_frame_hashes: ['aa', 'bb', 'cc'] },
    { pre_encode_frame_hashes: ['aa', 'xx', 'cc'] },
  );
  assert.equal(diff.status, 'DIFFERS');
  assert.deepEqual(diff.differing_indices, [1]);
});

test('pure helpers: deriveVisualVerdict never auto-flags visual fault', () => {
  const lossy = deriveVisualVerdict({
    byteChanged: true,
    approvedRefValid: true,
    domainStatus: 'OUT_OF_DOMAIN',
    decodedChangeStatus: 'OUT_OF_DOMAIN',
    stateEquivalenceStatus: 'EQUIVALENT',
  });
  assert.equal(lossy.status, 'UNKNOWN');
  assert.equal(lossy.auto_visual_fault, false);

  const exactDiff = deriveVisualVerdict({
    byteChanged: true,
    approvedRefValid: true,
    domainStatus: 'EXACT_REFERENCE',
    decodedChangeStatus: 'CHANGED',
    stateEquivalenceStatus: 'DIFFERS',
  });
  assert.equal(exactDiff.status, 'UNVERIFIED_CHANGE');
  assert.equal(exactDiff.auto_visual_fault, false);

  const badRef = deriveVisualVerdict({
    byteChanged: false,
    approvedRefValid: false,
    domainStatus: 'OUT_OF_DOMAIN',
    decodedChangeStatus: 'UNKNOWN',
    stateEquivalenceStatus: 'UNKNOWN',
  });
  assert.equal(badRef.status, 'UNKNOWN');
  assert.equal(badRef.auto_visual_fault, false);

  const rotBad = classifyDomain(
    { ok: true, codec: 'ffv1', pixFmt: 'rgb24', width: 64, height: 64, rotation: 0, fps: 24, rFrameRate: '24/1', framesProbed: 8, color: {} },
    { ok: true, codec: 'ffv1', pixFmt: 'rgb24', width: 64, height: 64, rotation: 90, fps: 24, rFrameRate: '24/1', framesProbed: 8, color: {} },
    true,
  );
  assert.equal(rotBad.domain_status, 'OUT_OF_DOMAIN');
  assert.equal(rotBad.geometry_match, false);

  const byteSameLossy = deriveVisualVerdict({
    byteChanged: false,
    approvedRefValid: true,
    domainStatus: 'OUT_OF_DOMAIN',
    decodedChangeStatus: 'OUT_OF_DOMAIN',
    stateEquivalenceStatus: 'UNKNOWN',
  });
  assert.equal(byteSameLossy.status, 'UNKNOWN');
  assert.match(byteSameLossy.note, /Bytes match identically/);

  const badDomain = classifyDomain(
    { ok: true, codec: 'ffv1', pixFmt: 'rgb24', width: 64, height: 64, fps: 24, rFrameRate: '24/1', framesProbed: 8, color: {} },
    { ok: true, codec: 'ffv1', pixFmt: 'rgb24', width: 64, height: 96, fps: 24, rFrameRate: '24/1', framesProbed: 8, color: {} },
    true,
  );
  assert.equal(badDomain.domain_status, 'OUT_OF_DOMAIN');
  assert.equal(badDomain.geometry_match, false);
});

test('integration: clean FFV1, single-frame diff, lossy H264, rotated geometry, bad ref hash, and identical-state swap', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-refdiff-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const colorsA = [
    [16, 16, 20], [32, 32, 36], [48, 48, 52], [64, 64, 68],
    [80, 80, 84], [96, 96, 100], [112, 112, 116], [128, 128, 132],
  ];
  const colorsB = colorsA.map((c, i) => (i === 5 ? [200, 40, 40] : c));
  const dirA = path.join(tmp, 'a');
  const dirB = path.join(tmp, 'b');
  makeSolidRawFrames(dirA, colorsA);
  makeSolidRawFrames(dirB, colorsB);

  const refMkv = path.join(tmp, 'ref.mkv');
  const copyMkv = path.join(tmp, 'copy.mkv');
  const diffMkv = path.join(tmp, 'diff.mkv');
  const rotMkv = path.join(tmp, 'rot.mkv');
  const lossyMp4 = path.join(tmp, 'lossy.mp4');

  runFfmpeg(['-framerate', '24', '-i', path.join(dirA, 'f_%03d.ppm'), '-c:v', 'ffv1', '-pix_fmt', 'rgb24', refMkv]);
  fs.copyFileSync(refMkv, copyMkv);
  runFfmpeg(['-framerate', '24', '-i', path.join(dirB, 'f_%03d.ppm'), '-c:v', 'ffv1', '-pix_fmt', 'rgb24', diffMkv]);
  runFfmpeg(['-i', refMkv, '-vf', 'transpose=1,scale=48:64', '-c:v', 'ffv1', '-pix_fmt', 'rgb24', rotMkv]);
  runFfmpeg(['-i', refMkv, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '28', lossyMp4]);

  const refHash = sha256(refMkv);

  // 1. Clean identical lossless pair
  const rClean = await checkReferenceDiff({ ref: refMkv, cand: copyMkv, approvedRefSha256: refHash, expectedFrames: 8 });
  assert.equal(rClean.clean, true);
  assert.equal(rClean.byte_integrity.byte_changed, false);
  assert.equal(rClean.decoder_domain.domain_status, 'EXACT_REFERENCE');
  assert.equal(rClean.decoded_change.status, 'UNCHANGED');
  assert.deepEqual(rClean.decoded_change.changed_frames, []);
  assert.equal(rClean.state_equivalence.status, 'UNKNOWN');
  assert.equal(rClean.visual_verdict.status, 'CLEAN_IDENTICAL');
  assert.equal(rClean.visual_verdict.auto_visual_fault, false);

  // 2. Single-frame change localized strictly at index 5
  const rDiff = await checkReferenceDiff({ ref: refMkv, cand: diffMkv, approvedRefSha256: refHash, expectedFrames: 8 });
  assert.equal(rDiff.clean, false);
  assert.equal(rDiff.byte_integrity.byte_changed, true);
  assert.equal(rDiff.decoder_domain.domain_status, 'EXACT_REFERENCE');
  assert.deepEqual(rDiff.decoded_change.changed_frames, [5]);
  assert.ok(rDiff.decoded_change.max_rgb_delta >= 100);
  assert.equal(rDiff.visual_verdict.status, 'UNVERIFIED_CHANGE');
  assert.equal(rDiff.visual_verdict.auto_visual_fault, false);

  // 3. Lossy re-encode -> OUT_OF_DOMAIN / UNKNOWN (no bogus fault indices)
  const rLossy = await checkReferenceDiff({ ref: refMkv, cand: lossyMp4, approvedRefSha256: refHash });
  assert.equal(rLossy.clean, false);
  assert.equal(rLossy.decoder_domain.domain_status, 'OUT_OF_DOMAIN');
  assert.equal(rLossy.decoded_change.status, 'OUT_OF_DOMAIN');
  assert.equal(rLossy.decoded_change.changed_frames, null);
  assert.equal(rLossy.visual_verdict.status, 'UNKNOWN');
  assert.equal(rLossy.visual_verdict.auto_visual_fault, false);

  // 4. Rotated/mismatched geometry -> OUT_OF_DOMAIN / UNKNOWN
  const rRot = await checkReferenceDiff({ ref: refMkv, cand: rotMkv, approvedRefSha256: refHash });
  assert.equal(rRot.clean, false);
  assert.equal(rRot.decoder_domain.geometry_match, false);
  assert.equal(rRot.decoder_domain.domain_status, 'OUT_OF_DOMAIN');
  assert.equal(rRot.decoded_change.changed_frames, null);

  // 5. Wrong approved reference SHA-256 -> approved_reference_valid: false
  const rBadRef = await checkReferenceDiff({
    ref: refMkv,
    cand: copyMkv,
    approvedRefSha256: '0'.repeat(64),
  });
  assert.equal(rBadRef.clean, false);
  assert.equal(rBadRef.byte_integrity.approved_reference_valid, false);
  assert.equal(rBadRef.decoder_domain.domain_status, 'OUT_OF_DOMAIN');
  assert.equal(rBadRef.visual_verdict.status, 'UNKNOWN');

  // 6. Identical pre-encode states swapped across lossy encode -> EQUIVALENT, NOT visual fault
  const refMan = path.join(tmp, 'ref-man.json');
  const candMan = path.join(tmp, 'cand-man.json');
  const sameState = ['h0', 'h1', 'h2', 'h3', 'h4', 'h4', 'h6', 'h7'];
  fs.writeFileSync(refMan, JSON.stringify({ pre_encode_frame_hashes: sameState, edit_origin_indices: [0, 1, 2, 3, 4, 5, 6, 7] }));
  fs.writeFileSync(candMan, JSON.stringify({ pre_encode_frame_hashes: sameState, edit_origin_indices: [0, 1, 2, 3, 5, 4, 6, 7] }));
  const rSwap = await checkReferenceDiff({
    ref: refMkv,
    cand: lossyMp4,
    approvedRefSha256: refHash,
    refManifest: refMan,
    candManifest: candMan,
    allowLossyDiff: true,
  });
  assert.equal(rSwap.decoder_domain.domain_status, 'OUT_OF_DOMAIN');
  assert.equal(rSwap.decoded_change.advisory_lossy_diff, true);
  assert.equal(rSwap.state_equivalence.status, 'EQUIVALENT');
  assert.deepEqual(rSwap.state_equivalence.differing_indices, []);
  assert.equal(rSwap.visual_verdict.status, 'UNKNOWN');
  assert.equal(rSwap.visual_verdict.auto_visual_fault, false);
});
