#!/usr/bin/env node
// Fail-closed reference comparison & domain-separation seam for rendered video deliverables.
// Binds: (1) approved encoded reference SHA-256, (2) decoder/geometry/rate/color domain,
// (3) streaming decoded RGBA comparison (lossless exact domain only by default),
// (4) optional producer pre-encode state hashes / edit-origin indices / render-state IDs,
// and reports byte_integrity, decoded_change, state_equivalence, and visual_verdict separately.
//
// Never treats a byte mismatch or sub-LSB lossy difference as an automatic visual fault.
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const LOSSLESS_CODECS = new Set(['ffv1', 'rawvideo', 'png', 'huffyuv', 'utvideo', 'qtrle']);
const THREADS = String(Math.max(1, parseInt(process.env.KINETYPE_FFMPEG_THREADS || '1', 10) || 1));

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  const buf = Buffer.allocUnsafe(64 * 1024);
  try {
    let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(buf.subarray(0, n));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

function getToolVersion(bin) {
  const r = spawnSync(bin, ['-version'], { encoding: 'utf8', timeout: 10_000 });
  if (r.error || r.status !== 0) return null;
  return (r.stdout || '').split('\n')[0].trim() || null;
}

function parseRationalFps(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const parts = raw.split('/');
  if (parts.length === 2) {
    const num = Number(parts[0]);
    const den = Number(parts[1]);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) return num / den;
  }
  const v = Number(raw);
  return Number.isFinite(v) && v > 0 ? v : null;
}

function probeVideo(filePath) {
  const r = spawnSync(
    'ffprobe',
    [
      '-v', 'error',
      '-count_frames',
      '-select_streams', 'v:0',
      '-show_entries',
      'stream=codec_name,pix_fmt,width,height,r_frame_rate,avg_frame_rate,nb_frames,nb_read_frames,color_space,color_transfer,color_primaries:stream_side_data=rotation',
      '-of', 'json',
      filePath,
    ],
    { encoding: 'utf8', timeout: 30_000 },
  );
  if (r.error) return { ok: false, error: `ffprobe spawn failed: ${r.error.message}` };
  if (r.status !== 0) return { ok: false, error: (r.stderr || 'ffprobe failed').trim().slice(0, 300) };
  try {
    const parsed = JSON.parse(r.stdout || '{}');
    const st = Array.isArray(parsed.streams) ? parsed.streams[0] : null;
    if (!st) return { ok: false, error: 'no video stream found' };
    const nbRead = Number.parseInt(String(st.nb_read_frames ?? ''), 10);
    const nbDeclared = Number.parseInt(String(st.nb_frames ?? ''), 10);
    return {
      ok: true,
      codec: st.codec_name || null,
      pixFmt: st.pix_fmt || null,
      width: Number.isFinite(Number(st.width)) ? Number(st.width) : null,
      height: Number.isFinite(Number(st.height)) ? Number(st.height) : null,
      rFrameRate: st.r_frame_rate || null,
      avgFrameRate: st.avg_frame_rate || null,
      fps: parseRationalFps(st.r_frame_rate || st.avg_frame_rate),
      framesProbed: Number.isInteger(nbRead) && nbRead >= 0 ? nbRead : -1,
      framesDeclared: Number.isInteger(nbDeclared) && nbDeclared >= 0 ? nbDeclared : -1,
      color: {
        space: st.color_space || null,
        transfer: st.color_transfer || null,
        primaries: st.color_primaries || null,
      },
      rotation: (() => {
        const sd = Array.isArray(st.side_data_list) ? st.side_data_list.find((d) => d && d.rotation !== undefined) : null;
        return sd ? Number(sd.rotation) : 0;
      })(),
    };
  } catch (err) {
    return { ok: false, error: `ffprobe JSON parse failed: ${err.message}` };
  }
}

export function classifyDomain(refProbe, candProbe, approvedRefValid, expectedFrames = null) {
  const reasons = [];
  if (!refProbe?.ok) reasons.push(`ref_probe_failed:${refProbe?.error || 'unknown'}`);
  if (!candProbe?.ok) reasons.push(`cand_probe_failed:${candProbe?.error || 'unknown'}`);
  if (approvedRefValid === false) reasons.push('approved_reference_sha256_mismatch');

  const geometryMatch =
    Boolean(refProbe?.ok && candProbe?.ok) &&
    refProbe.width === candProbe.width &&
    refProbe.height === candProbe.height &&
    refProbe.width > 0 &&
    refProbe.height > 0 &&
    (refProbe.rotation ?? 0) === (candProbe.rotation ?? 0);
  const pixFmtMatch = Boolean(refProbe?.ok && candProbe?.ok) && refProbe.pixFmt === candProbe.pixFmt;
  const rateMatch =
    Boolean(refProbe?.ok && candProbe?.ok && refProbe.fps !== null && candProbe.fps !== null) &&
    Math.abs(refProbe.fps - candProbe.fps) <= 1e-4;
  const frameCountMatch =
    Boolean(refProbe?.ok && candProbe?.ok) &&
    refProbe.framesProbed >= 0 &&
    candProbe.framesProbed >= 0 &&
    refProbe.framesProbed === candProbe.framesProbed &&
    (expectedFrames === null || refProbe.framesProbed === expectedFrames);
  const losslessPair =
    Boolean(refProbe?.ok && candProbe?.ok) &&
    LOSSLESS_CODECS.has(refProbe.codec) &&
    LOSSLESS_CODECS.has(candProbe.codec) &&
    refProbe.codec === candProbe.codec;

  if (refProbe?.ok && candProbe?.ok) {
    if (!geometryMatch) reasons.push(`geometry_or_rotation_mismatch:${refProbe.width}x${refProbe.height}@${refProbe.rotation ?? 0}!=${candProbe.width}x${candProbe.height}@${candProbe.rotation ?? 0}`);
    if (!pixFmtMatch) reasons.push(`pix_fmt_mismatch:${refProbe.pixFmt}!=${candProbe.pixFmt}`);
    if (!rateMatch) reasons.push(`fps_mismatch:${refProbe.rFrameRate}!=${candProbe.rFrameRate}`);
    if (!frameCountMatch) {
      reasons.push(
        `frame_count_mismatch:ref=${refProbe.framesProbed},cand=${candProbe.framesProbed}` +
          (expectedFrames !== null ? `,expected=${expectedFrames}` : ''),
      );
    }
    if (!losslessPair) reasons.push(`non_lossless_or_codec_mismatch:${refProbe.codec}!=${candProbe.codec}`);
  }

  const exactDomain =
    approvedRefValid !== false &&
    Boolean(refProbe?.ok && candProbe?.ok) &&
    geometryMatch &&
    pixFmtMatch &&
    rateMatch &&
    frameCountMatch &&
    losslessPair;

  return {
    codec_ref: refProbe?.codec ?? null,
    codec_cand: candProbe?.codec ?? null,
    pix_fmt_ref: refProbe?.pixFmt ?? null,
    pix_fmt_cand: candProbe?.pixFmt ?? null,
    width_ref: refProbe?.width ?? null,
    height_ref: refProbe?.height ?? null,
    width_cand: candProbe?.width ?? null,
    height_cand: candProbe?.height ?? null,
    rotation_ref: refProbe?.rotation ?? 0,
    rotation_cand: candProbe?.rotation ?? 0,
    fps_ref: refProbe?.rFrameRate ?? null,
    fps_cand: candProbe?.rFrameRate ?? null,
    color_ref: refProbe?.color ?? null,
    color_cand: candProbe?.color ?? null,
    frames_probed_ref: refProbe?.framesProbed ?? -1,
    frames_probed_cand: candProbe?.framesProbed ?? -1,
    geometry_match: geometryMatch,
    pix_fmt_match: pixFmtMatch,
    rate_match: rateMatch,
    frame_count_match: frameCountMatch,
    lossless_pair: losslessPair,
    domain_status: exactDomain ? 'EXACT_REFERENCE' : 'OUT_OF_DOMAIN',
    out_of_domain_reasons: reasons,
  };
}

export function compareStateManifests(refManifest, candManifest) {
  const refHashes = Array.isArray(refManifest?.pre_encode_frame_hashes) ? refManifest.pre_encode_frame_hashes : null;
  const candHashes = Array.isArray(candManifest?.pre_encode_frame_hashes) ? candManifest.pre_encode_frame_hashes : null;
  const meta = {
    edit_origin_ref: Array.isArray(refManifest?.edit_origin_indices) ? refManifest.edit_origin_indices : null,
    edit_origin_cand: Array.isArray(candManifest?.edit_origin_indices) ? candManifest.edit_origin_indices : null,
    render_state_ids_ref: Array.isArray(refManifest?.render_state_ids) ? refManifest.render_state_ids : null,
    render_state_ids_cand: Array.isArray(candManifest?.render_state_ids) ? candManifest.render_state_ids : null,
  };
  if (!refHashes || !candHashes) {
    return { status: 'UNKNOWN', basis: 'none', differing_indices: null, ...meta };
  }
  const n = Math.max(refHashes.length, candHashes.length);
  const diff = [];
  for (let i = 0; i < n; i++) {
    const a = i < refHashes.length ? refHashes[i] : null;
    const b = i < candHashes.length ? candHashes[i] : null;
    if (typeof a !== 'string' || typeof b !== 'string' || a !== b) diff.push(i);
  }
  return {
    status: diff.length === 0 ? 'EQUIVALENT' : 'DIFFERS',
    basis: 'pre_encode_frame_hashes',
    differing_indices: diff,
    ...meta,
  };
}

export function deriveVisualVerdict({ byteChanged, approvedRefValid, domainStatus, decodedChangeStatus, stateEquivalenceStatus }) {
  if (approvedRefValid === false) {
    return {
      status: 'UNKNOWN',
      auto_visual_fault: false,
      note: 'Approved reference SHA-256 mismatch; visual acceptance cannot be established.',
    };
  }
  if (!byteChanged && domainStatus === 'EXACT_REFERENCE' && decodedChangeStatus === 'UNCHANGED') {
    return {
      status: 'CLEAN_IDENTICAL',
      auto_visual_fault: false,
      note: 'Bytes and decoded frames match approved reference exactly.',
    };
  }
  if (domainStatus !== 'EXACT_REFERENCE') {
    return {
      status: 'UNKNOWN',
      auto_visual_fault: false,
      note: !byteChanged
        ? 'Bytes match identically, but codec/geometry/rate domain is outside exact lossless pixel comparison.'
        : stateEquivalenceStatus === 'EQUIVALENT'
          ? 'Out-of-domain encoded pair; producer pre-encode states are equivalent. Decoded difference does not prove a visual fault.'
          : 'Out-of-domain encoded pair (lossy/codec/geometry/rate/count); byte mismatch does not establish a visual defect.',
    };
  }
  if (decodedChangeStatus === 'UNCHANGED') {
    return {
      status: 'UNKNOWN',
      auto_visual_fault: false,
      note: 'Container/bytes differ while exact-domain decoded RGBA frames are identical.',
    };
  }
  if (decodedChangeStatus === 'CHANGED') {
    return {
      status: 'UNVERIFIED_CHANGE',
      auto_visual_fault: false,
      note:
        stateEquivalenceStatus === 'EQUIVALENT'
          ? 'Decoded pixels differ while producer pre-encode states are equivalent; requires human visual review, not auto-rejection.'
          : 'Exact-domain decoded frames differ at listed indices; reference localization is an inspection aid, not automatic visual rejection.',
    };
  }
  return { status: 'UNKNOWN', auto_visual_fault: false, note: 'Decoded comparison incomplete.' };
}

function streamRawRgbaFrames(filePath, frameBytes, onFrame) {
  return new Promise((resolve) => {
    const args = [
      '-v', 'error',
      '-threads', THREADS,
      '-filter_threads', THREADS,
      '-i', filePath,
      '-an',
      '-pix_fmt', 'rgba',
      '-f', 'rawvideo',
      '-threads', THREADS,
      'pipe:1',
    ];
    const child = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let pending = Buffer.alloc(0);
    let errText = '';
    let count = 0;

    child.stdout.on('data', (chunk) => {
      pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
      while (pending.length >= frameBytes) {
        const frame = Buffer.from(pending.subarray(0, frameBytes));
        onFrame(frame, count);
        count++;
        pending = pending.subarray(frameBytes);
      }
    });
    child.stderr.on('data', (c) => { errText += c.toString('utf8'); });
    child.on('error', (err) => resolve({ ok: false, count, remainder: pending.length, error: err.message }));
    child.on('close', (code) => {
      if (code !== 0 || pending.length !== 0) {
        resolve({
          ok: false,
          count,
          remainder: pending.length,
          error: errText.trim().slice(0, 300) || `ffmpeg exited ${code} (remainder=${pending.length})`,
        });
        return;
      }
      resolve({ ok: true, count, remainder: 0, error: null });
    });
  });
}

async function compareDecodedPair(refPath, candPath, width, height) {
  const frameBytes = width * height * 4;
  const refQueue = [];
  const candQueue = [];
  let refDone = false;
  let candDone = false;
  const changedFrames = [];
  let maxRgbDelta = 0;
  let maxMeanRgbDelta = 0;
  let compared = 0;

  function drain() {
    while (refQueue.length > 0 && candQueue.length > 0) {
      const a = refQueue.shift();
      const b = candQueue.shift();
      if (!a.equals(b)) {
        changedFrames.push(compared);
        let sum = 0;
        const pxCount = width * height;
        for (let i = 0; i < frameBytes; i += 4) {
          const dr = Math.abs(a[i] - b[i]);
          const dg = Math.abs(a[i + 1] - b[i + 1]);
          const db = Math.abs(a[i + 2] - b[i + 2]);
          const d = Math.max(dr, dg, db);
          if (d > maxRgbDelta) maxRgbDelta = d;
          sum += (dr + dg + db) / 3;
        }
        const mean = sum / pxCount;
        if (mean > maxMeanRgbDelta) maxMeanRgbDelta = mean;
      }
      compared++;
    }
  }

  const [rRes, cRes] = await Promise.all([
    streamRawRgbaFrames(refPath, frameBytes, (f) => { refQueue.push(f); drain(); }),
    streamRawRgbaFrames(candPath, frameBytes, (f) => { candQueue.push(f); drain(); }),
  ]);
  refDone = true;
  candDone = true;
  drain();

  if (!rRes.ok || !cRes.ok || rRes.count !== cRes.count || refQueue.length || candQueue.length) {
    return {
      ok: false,
      frames_decoded_ref: rRes.count,
      frames_decoded_cand: cRes.count,
      error: rRes.error || cRes.error || `decoded frame count mismatch (${rRes.count}!=${cRes.count})`,
      changed_frames: null,
      changed_count: null,
      max_rgb_delta: null,
      max_mean_rgb_delta: null,
      done: refDone && candDone,
    };
  }
  return {
    ok: true,
    frames_decoded_ref: rRes.count,
    frames_decoded_cand: cRes.count,
    changed_frames: changedFrames,
    changed_count: changedFrames.length,
    max_rgb_delta: maxRgbDelta,
    max_mean_rgb_delta: Number(maxMeanRgbDelta.toFixed(4)),
    error: null,
  };
}

function parseArgs(argv) {
  const opts = {
    ref: null,
    cand: null,
    approvedRefSha256: null,
    refManifest: null,
    candManifest: null,
    expectedFrames: null,
    allowLossyDiff: false,
    pretty: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--ref') opts.ref = argv[++i];
    else if (a === '--cand') opts.cand = argv[++i];
    else if (a === '--approved-ref-sha256') opts.approvedRefSha256 = (argv[++i] || '').toLowerCase();
    else if (a === '--ref-manifest') opts.refManifest = argv[++i];
    else if (a === '--cand-manifest') opts.candManifest = argv[++i];
    else if (a === '--expected-frames') opts.expectedFrames = Number.parseInt(argv[++i], 10);
    else if (a === '--allow-lossy-diff') opts.allowLossyDiff = true;
    else if (a === '--pretty') opts.pretty = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error(`Unknown flag: ${a}`);
  }
  return opts;
}

function readJsonOptional(filePath) {
  if (!filePath) return null;
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

export async function checkReferenceDiff(opts) {
  if (!opts.ref || !opts.cand) throw new Error('Both --ref and --cand are required.');
  if (!fs.existsSync(opts.ref)) throw new Error(`Missing --ref file: ${opts.ref}`);
  if (!fs.existsSync(opts.cand)) throw new Error(`Missing --cand file: ${opts.cand}`);

  const refSha = sha256File(opts.ref);
  const candSha = sha256File(opts.cand);
  const approvedRefValid = opts.approvedRefSha256 ? refSha === opts.approvedRefSha256 : 'UNKNOWN';
  const byteChanged = refSha !== candSha;

  const refProbe = probeVideo(opts.ref);
  const candProbe = probeVideo(opts.cand);
  const expectedFrames = Number.isInteger(opts.expectedFrames) && opts.expectedFrames >= 0 ? opts.expectedFrames : null;
  const domain = classifyDomain(refProbe, candProbe, approvedRefValid, expectedFrames);
  const domainToolInfo = {
    ffmpeg_version: getToolVersion('ffmpeg'),
    ffprobe_version: getToolVersion('ffprobe'),
    decode_pix_fmt: 'rgba',
    threads: Number(THREADS),
  };

  const stateEquivalence = compareStateManifests(
    readJsonOptional(opts.refManifest),
    readJsonOptional(opts.candManifest),
  );

  let decodedChange = {
    status: 'OUT_OF_DOMAIN',
    frames_decoded_ref: null,
    frames_decoded_cand: null,
    changed_frames: null,
    changed_count: null,
    max_rgb_delta: null,
    max_mean_rgb_delta: null,
    advisory_lossy_diff: false,
  };

  const canComparePixels =
    approvedRefValid !== false &&
    (domain.domain_status === 'EXACT_REFERENCE' || (opts.allowLossyDiff && domain.geometry_match && domain.frame_count_match));

  if (canComparePixels && refProbe.ok) {
    const cmp = await compareDecodedPair(opts.ref, opts.cand, refProbe.width, refProbe.height);
    if (!cmp.ok) {
      decodedChange = {
        status: 'UNKNOWN',
        frames_decoded_ref: cmp.frames_decoded_ref,
        frames_decoded_cand: cmp.frames_decoded_cand,
        changed_frames: null,
        changed_count: null,
        max_rgb_delta: null,
        max_mean_rgb_delta: null,
        advisory_lossy_diff: domain.domain_status !== 'EXACT_REFERENCE',
        error: cmp.error,
      };
    } else {
      decodedChange = {
        status: cmp.changed_count === 0 ? 'UNCHANGED' : 'CHANGED',
        frames_decoded_ref: cmp.frames_decoded_ref,
        frames_decoded_cand: cmp.frames_decoded_cand,
        changed_frames: cmp.changed_frames,
        changed_count: cmp.changed_count,
        max_rgb_delta: cmp.max_rgb_delta,
        max_mean_rgb_delta: cmp.max_mean_rgb_delta,
        advisory_lossy_diff: domain.domain_status !== 'EXACT_REFERENCE',
      };
    }
  } else if (approvedRefValid === false) {
    decodedChange.status = 'UNKNOWN';
  }

  const visualVerdict = deriveVisualVerdict({
    byteChanged,
    approvedRefValid,
    domainStatus: domain.domain_status,
    decodedChangeStatus: decodedChange.status,
    stateEquivalenceStatus: stateEquivalence.status,
  });

  const clean =
    approvedRefValid !== false &&
    !byteChanged &&
    domain.domain_status === 'EXACT_REFERENCE' &&
    decodedChange.status === 'UNCHANGED';

  return {
    schema: 'kinetype.reference_diff.v1',
    clean,
    byte_integrity: {
      approved_reference_valid: approvedRefValid,
      ref_sha256: refSha,
      cand_sha256: candSha,
      byte_changed: byteChanged,
    },
    decoder_domain: { ...domainToolInfo, ...domain },
    decoded_change: decodedChange,
    state_equivalence: stateEquivalence,
    visual_verdict: visualVerdict,
  };
}

async function main() {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) {
      console.log(
        'Usage: node scripts/check-reference-diff.mjs --ref <approved> --cand <candidate> ' +
          '[--approved-ref-sha256 <hex>] [--expected-frames <n>] [--ref-manifest <json>] [--cand-manifest <json>] ' +
          '[--allow-lossy-diff] [--pretty]',
      );
      process.exit(0);
    }
    const report = await checkReferenceDiff(opts);
    console.log(JSON.stringify(report, null, opts.pretty ? 2 : 0));
    process.exit(report.clean ? 0 : 1);
  } catch (err) {
    console.error(JSON.stringify({ schema: 'kinetype.reference_diff.v1', error: err.message }));
    process.exit(2);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
