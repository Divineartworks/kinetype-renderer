#!/usr/bin/env node
// Fail-closed broadcast master MP4 verification gate.
// Checks: (1) yuv420p + triple bt709 SPS VUI tags, (2) full-stream decode with 0 errors,
// (3) A/V duration sync, (4) left-edge 2px YUV xfade green chroma stripe across 100% of frames,
// (5) sample-level audio QA + silent tail via sibling check-audio.mjs --require-tail.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CHECK_AUDIO = path.join(__dirname, 'check-audio.mjs');

function probeStreams(filePath) {
  const p = spawnSync(
    'ffprobe',
    [
      '-v', 'error',
      '-show_entries', 'format=duration:stream=index,codec_type,pix_fmt,color_space,color_transfer,color_primaries,width,height,duration,nb_frames',
      '-of', 'json',
      filePath,
    ],
    { encoding: 'utf8' },
  );
  if (p.error) return { ok: false, error: `ffprobe spawn failed: ${p.error.message}` };
  if (p.status !== 0) return { ok: false, error: (p.stderr || 'ffprobe failed').trim().slice(0, 300) };
  try {
    return { ok: true, data: JSON.parse(p.stdout) };
  } catch (err) {
    return { ok: false, error: `ffprobe JSON parse failed: ${err.message}` };
  }
}

function verifyDecode(filePath) {
  const p = spawnSync(
    'ffmpeg',
    ['-v', 'error', '-xerror', '-i', filePath, '-f', 'null', '-'],
    { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 },
  );
  if (p.error) return { ok: false, error: `ffmpeg spawn failed: ${p.error.message}` };
  const errText = (p.stderr || '').trim();
  const ok = p.status === 0 && errText.length === 0;
  return { ok, exitCode: p.status, error: errText ? errText.slice(0, 400) : null };
}

function scanLeftEdgeChromaStripe(filePath, width, height, threshold = 16) {
  return new Promise((resolve) => {
    const stripW = Math.min(12, width);
    if (stripW < 8 || height < 2) {
      resolve({ ok: false, reason: `frame too small for stripe scan (${width}x${height})` });
      return;
    }
    const frameBytes = stripW * height * 3;
    const bandH = Math.max(1, Math.floor(height / 10));
    const args = [
      '-v', 'error',
      '-i', filePath,
      '-vf', `crop=${stripW}:${height}:0:0,format=rgb24`,
      '-f', 'rawvideo',
      '-pix_fmt', 'rgb24',
      'pipe:1',
    ];
    const child = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let buf = Buffer.alloc(0);
    let errText = '';
    let frames = 0;
    let maxExcess = -Infinity;
    let maxBandExcess = -Infinity;
    let worstFrame = -1;

    function processFrame(frame, frameIdx) {
      let edgeSum = 0;
      let baseSum = 0;
      let bandEdge = 0;
      let bandBase = 0;
      let bandRows = 0;
      const baseCols = stripW - 4;
      for (let y = 0; y < height; y++) {
        const rowOff = y * stripW * 3;
        let rowEdge = 0;
        for (let x = 0; x < 2; x++) {
          const o = rowOff + x * 3;
          rowEdge += frame[o + 1] - Math.max(frame[o], frame[o + 2]);
        }
        rowEdge /= 2;
        let rowBase = 0;
        for (let x = 4; x < stripW; x++) {
          const o = rowOff + x * 3;
          rowBase += frame[o + 1] - Math.max(frame[o], frame[o + 2]);
        }
        rowBase /= baseCols;
        edgeSum += rowEdge;
        baseSum += rowBase;
        bandEdge += rowEdge;
        bandBase += rowBase;
        bandRows++;
        if (bandRows === bandH || y === height - 1) {
          const bEx = (bandEdge - bandBase) / bandRows;
          if (bEx > maxBandExcess) maxBandExcess = bEx;
          bandEdge = 0;
          bandBase = 0;
          bandRows = 0;
        }
      }
      const excess = (edgeSum - baseSum) / height;
      if (excess > maxExcess) {
        maxExcess = excess;
        worstFrame = frameIdx;
      }
    }

    child.stdout.on('data', (chunk) => {
      buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
      while (buf.length >= frameBytes) {
        processFrame(buf.subarray(0, frameBytes), frames);
        frames++;
        buf = buf.subarray(frameBytes);
      }
    });
    child.stderr.on('data', (c) => { errText += c.toString('utf8'); });
    child.on('error', (err) => resolve({ ok: false, reason: `ffmpeg pipe error: ${err.message}` }));
    child.on('close', (code) => {
      if (code !== 0 || frames === 0) {
        resolve({ ok: false, frames, reason: errText.trim().slice(0, 300) || `ffmpeg exited ${code} (frames=${frames})` });
        return;
      }
      const ex = Number(maxExcess.toFixed(2));
      const bEx = Number(maxBandExcess.toFixed(2));
      resolve({
        ok: ex < threshold && bEx < Math.max(threshold * 1.25, 22),
        frames,
        maxEdgeGreenExcess: ex,
        maxBandGreenExcess: bEx,
        worstFrame,
        threshold,
      });
    });
  });
}

function checkAudioViaScript(filePath) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-master-aud-'));
  const wavPath = path.join(tmpDir, 'audio.wav');
  try {
    const ex = spawnSync(
      'ffmpeg',
      ['-y', '-v', 'error', '-i', filePath, '-vn', '-ac', '2', '-ar', '48000', '-c:a', 'pcm_s16le', wavPath],
      { encoding: 'utf8' },
    );
    if (ex.status !== 0 || !fs.existsSync(wavPath)) {
      return { status: 'FAIL', reason: (ex.stderr || 'audio extract failed').trim().slice(0, 300) };
    }
    const qa = spawnSync(process.execPath, [CHECK_AUDIO, '--require-tail', wavPath], { encoding: 'utf8' });
    const line = (qa.stdout || '').trim().split('\n').filter(Boolean).pop() || '';
    try {
      const parsed = JSON.parse(line);
      delete parsed.file;
      return parsed;
    } catch {
      return { status: 'FAIL', reason: `check-audio parse error: ${(qa.stdout + qa.stderr).trim().slice(0, 260)}` };
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export async function checkMasterMp4(filePath, opts = {}) {
  const allowMissingColor = Boolean(opts.allowMissingColor);
  const noAudio = Boolean(opts.noAudio);
  const stripeThreshold = Number.isFinite(opts.stripeThreshold) ? opts.stripeThreshold : 16;
  const maxAvSkew = Number.isFinite(opts.maxAvSkew) ? opts.maxAvSkew : 0.12;

  const failures = [];
  const checks = {};

  if (!fs.existsSync(filePath)) {
    return { file: filePath, status: 'FAIL', checks, failures: ['file_missing'] };
  }

  const probe = probeStreams(filePath);
  if (!probe.ok) {
    return { file: filePath, status: 'FAIL', checks: { probe }, failures: [`probe:${probe.error}`] };
  }
  const streams = probe.data.streams || [];
  const v = streams.find((s) => s.codec_type === 'video');
  const a = streams.find((s) => s.codec_type === 'audio');
  if (!v) {
    return { file: filePath, status: 'FAIL', checks, failures: ['no_video_stream'] };
  }

  const colorOk =
    v.pix_fmt === 'yuv420p' &&
    v.color_space === 'bt709' &&
    v.color_transfer === 'bt709' &&
    v.color_primaries === 'bt709';
  checks.color = {
    ok: allowMissingColor ? v.pix_fmt === 'yuv420p' : colorOk,
    pix_fmt: v.pix_fmt || null,
    color_space: v.color_space || null,
    color_transfer: v.color_transfer || null,
    color_primaries: v.color_primaries || null,
  };
  if (!checks.color.ok) failures.push('color_tags');

  const dec = verifyDecode(filePath);
  checks.decode = dec;
  if (!dec.ok) failures.push('decode_error');

  const parseFiniteDur = (raw) => { const n = Number(raw); return Number.isFinite(n) && n >= 0 ? n : null; };
  const fmtDur = parseFiniteDur(probe.data.format?.duration);
  const vDur = parseFiniteDur(v.duration) ?? fmtDur;
  const aDur = a ? (parseFiniteDur(a.duration) ?? fmtDur) : null;
  if (!noAudio) {
    if (!a) {
      checks.avSync = { ok: false, reason: 'missing_audio_stream' };
      failures.push('missing_audio');
    } else {
      const skew = (vDur !== null && aDur !== null) ? Number(Math.abs(vDur - aDur).toFixed(4)) : NaN;
      checks.avSync = { ok: Number.isFinite(skew) && skew <= maxAvSkew, vDur, aDur, skew: Number.isFinite(skew) ? skew : null, maxAvSkew };
      if (!checks.avSync.ok) failures.push('av_sync');
    }
  } else {
    checks.avSync = { ok: true, skipped: true, vDur };
  }

  const stripe = await scanLeftEdgeChromaStripe(filePath, Number(v.width), Number(v.height), stripeThreshold);
  checks.chromaStripe = stripe;
  if (!stripe.ok) failures.push('chroma_stripe');

  if (!noAudio && a) {
    const aud = checkAudioViaScript(filePath);
    checks.audio = aud;
    if (aud.status !== 'PASS') failures.push('audio_qa');
  } else {
    checks.audio = { status: 'SKIP' };
  }

  return {
    file: filePath,
    status: failures.length === 0 ? 'PASS' : 'FAIL',
    checks,
    failures,
  };
}

function parseCli(argv) {
  const opts = { files: [], allowMissingColor: false, noAudio: false, stripeThreshold: 16, maxAvSkew: 0.12 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--allow-missing-color') opts.allowMissingColor = true;
    else if (a === '--no-audio') opts.noAudio = true;
    else if (a === '--stripe-threshold') opts.stripeThreshold = Number(argv[++i]);
    else if (a === '--max-av-skew') opts.maxAvSkew = Number(argv[++i]);
    else if (a.startsWith('-')) return { error: `Unknown flag: ${a}` };
    else opts.files.push(a);
  }
  if (!Number.isFinite(opts.stripeThreshold) || opts.stripeThreshold <= 0) return { error: `Invalid --stripe-threshold: ${opts.stripeThreshold}` };
  if (!Number.isFinite(opts.maxAvSkew) || opts.maxAvSkew <= 0) return { error: `Invalid --max-av-skew: ${opts.maxAvSkew}` };
  if (!opts.files.length) return { error: 'No MP4 file provided' };
  return opts;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const opts = parseCli(process.argv.slice(2));
  if (opts.error) {
    console.error('Usage: node scripts/check-master-mp4.mjs [--allow-missing-color] [--no-audio] [--stripe-threshold 16] [--max-av-skew 0.12] <file.mp4> [...]');
    console.error(opts.error);
    process.exit(2);
  }
  let bad = 0;
  for (const f of opts.files) {
    const res = await checkMasterMp4(f, opts);
    console.log(JSON.stringify(res));
    if (res.status !== 'PASS') bad++;
  }
  process.exit(bad ? 1 : 0);
}
