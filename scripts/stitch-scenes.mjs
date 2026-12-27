#!/usr/bin/env node
// Safe RGB24 xfade scene stitcher + triple-bt709 SPS VUI encoder + silence-floor tail fade.
// Eliminates FFmpeg's YUV xfade=slideleft 2px left-edge green chroma stripe structurally and
// runs scripts/check-master-mp4.mjs fail-closed on the finished master by default.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkMasterMp4 } from './check-master-mp4.mjs';

function probeClip(filePath) {
  const p = spawnSync(
    'ffprobe',
    ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,duration:format=duration', '-of', 'json', filePath],
    { encoding: 'utf8' },
  );
  if (p.status !== 0) throw new Error(`ffprobe failed on ${filePath}: ${(p.stderr || '').trim()}`);
  const d = JSON.parse(p.stdout);
  const v = (d.streams || [])[0];
  if (!v) throw new Error(`No video stream in ${filePath}`);
  const parseFiniteDur = (raw) => { const n = Number(raw); return Number.isFinite(n) && n > 0 ? n : null; };
  const dur = parseFiniteDur(v.duration) ?? parseFiniteDur(d.format?.duration);
  if (dur === null) throw new Error(`Invalid duration in ${filePath}: stream=${v.duration}, format=${d.format?.duration}`);
  return { width: Number(v.width), height: Number(v.height), duration: dur };
}

function parseArgs(argv) {
  const opts = {
    clips: [],
    out: null,
    audio: null,
    transition: 'slideleft',
    transDur: 0.4,
    fadeOut: 0.35,
    fps: 30,
    crf: 18,
    preset: 'medium',
    gate: true,
    allowMissingColor: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--clip') opts.clips.push(argv[++i]);
    else if (a === '--out') opts.out = argv[++i];
    else if (a === '--audio') opts.audio = argv[++i];
    else if (a === '--transition') opts.transition = argv[++i];
    else if (a === '--trans-dur') opts.transDur = Number(argv[++i]);
    else if (a === '--fade-out') opts.fadeOut = Number(argv[++i]);
    else if (a === '--fps') opts.fps = Number(argv[++i]);
    else if (a === '--crf') opts.crf = Number(argv[++i]);
    else if (a === '--preset') opts.preset = argv[++i];
    else if (a === '--no-gate') opts.gate = false;
    else if (a === '--allow-missing-color') opts.allowMissingColor = true;
    else throw new Error(`Unknown flag: ${a}`);
  }
  if (!opts.out || !opts.clips.length) {
    throw new Error('Usage: node scripts/stitch-scenes.mjs --out <out.mp4> --clip <a.mp4> [--clip <b.mp4> ...] [--transition slideleft] [--trans-dur 0.4] [--audio <mix.wav>] [--fade-out 0.35] [--fps 30] [--crf 18] [--preset medium] [--allow-missing-color] [--no-gate]');
  }
  if (!Number.isFinite(opts.transDur) || opts.transDur < 0) throw new Error(`Invalid --trans-dur: ${opts.transDur}`);
  if (!Number.isFinite(opts.fadeOut) || opts.fadeOut < 0) throw new Error(`Invalid --fade-out: ${opts.fadeOut}`);
  if (!Number.isFinite(opts.fps) || opts.fps <= 0 || opts.fps > 240) throw new Error(`Invalid --fps: ${opts.fps}`);
  if (!Number.isFinite(opts.crf) || opts.crf < 0 || opts.crf > 51) throw new Error(`Invalid --crf: ${opts.crf}`);
  if (!/^[a-z0-9_]+$/i.test(String(opts.transition))) throw new Error(`Invalid --transition: ${opts.transition}`);
  return opts;
}

export async function stitchScenes(opts) {
  const metas = opts.clips.map(probeClip);
  const targetW = metas[0].width - (metas[0].width % 2);
  const targetH = metas[0].height - (metas[0].height % 2);
  if (!Number.isFinite(targetW) || !Number.isFinite(targetH) || targetW < 2 || targetH < 2) {
    throw new Error(`Invalid video dimensions in ${opts.clips[0]}: ${metas[0].width}x${metas[0].height}`);
  }

  for (let i = 0; i < metas.length; i++) {
    if (opts.clips.length > 1 && metas[i].duration <= opts.transDur) {
      throw new Error(`Clip ${opts.clips[i]} (${metas[i].duration}s) must exceed --trans-dur (${opts.transDur}s)`);
    }
  }

  const ffArgs = ['-y', '-v', 'error'];
  for (const c of opts.clips) ffArgs.push('-i', c);
  const hasAudio = Boolean(opts.audio);
  if (hasAudio) ffArgs.push('-i', opts.audio);

  const filters = [];
  for (let i = 0; i < opts.clips.length; i++) {
    filters.push(
      `[${i}:v]scale=${targetW}:${targetH}:force_original_aspect_ratio=decrease:flags=lanczos,` +
      `pad=${targetW}:${targetH}:(ow-iw)/2:(oh-ih)/2:color=black,` +
      `fps=${opts.fps},setsar=1,format=rgb24,settb=AVTB[v${i}]`,
    );
  }

  let curLabel = 'v0';
  let totalDur = metas[0].duration;
  for (let i = 1; i < opts.clips.length; i++) {
    const offset = Math.max(0, totalDur - opts.transDur);
    const outLabel = `vx${i}`;
    filters.push(
      `[${curLabel}][v${i}]xfade=transition=${opts.transition}:duration=${opts.transDur.toFixed(4)}:offset=${offset.toFixed(4)}[${outLabel}]`,
    );
    curLabel = outLabel;
    totalDur = offset + metas[i].duration;
  }

  filters.push(`[${curLabel}]scale=out_color_matrix=bt709:out_range=tv,format=yuv420p[vout]`);

  let audioLabel = null;
  if (hasAudio) {
    const aIdx = opts.clips.length;
    const reqFade = Math.min(Math.max(0, opts.fadeOut), totalDur * 0.5);
    // Keep tailHold >= 110ms (when duration allows) so the final 100ms tail-silence gate passes, and
    // widen effFadeDur to at least tailHold + 0.06s so rampStart strictly precedes rampEnd (zero hard-cut click).
    const tailHold = Math.min(0.18, totalDur * 0.15);
    const fadeDur = reqFade > 0 ? Math.min(totalDur * 0.5, Math.max(reqFade, tailHold + 0.06)) : 0;
    const fadeStart = Math.max(0, totalDur - fadeDur);
    const rampEnd = Math.max(fadeStart, totalDur - tailHold);
    const rampDur = Math.max(0.001, rampEnd - fadeStart);
    const af = [
      'aresample=48000',
      'aformat=channel_layouts=stereo',
      `apad=whole_dur=${totalDur.toFixed(4)}`,
      `atrim=0:${totalDur.toFixed(4)}`,
    ];
    if (fadeDur > 0) {
      // Smooth cubic/sine fade to exact silence floor before the tail hold so the final 80ms is digital silence.
      af.push(`afade=t=out:st=${fadeStart.toFixed(4)}:d=${rampDur.toFixed(4)}:curve=qsin`);
      af.push(`volume=enable='gte(t,${rampEnd.toFixed(4)})':volume=0`);
    }
    filters.push(`[${aIdx}:a]${af.join(',')}[aout]`);
    audioLabel = '[aout]';
  }

  fs.mkdirSync(path.dirname(path.resolve(opts.out)), { recursive: true });
  ffArgs.push(
    '-filter_complex', filters.join(';'),
    '-map', '[vout]',
    ...(audioLabel ? ['-map', audioLabel] : []),
    '-c:v', 'libx264',
    '-preset', opts.preset,
    '-crf', String(opts.crf),
    '-pix_fmt', 'yuv420p',
    '-color_range', 'tv',
    '-colorspace', 'bt709',
    '-color_trc', 'bt709',
    '-color_primaries', 'bt709',
    '-x264-params', 'colorprim=bt709:transfer=bt709:colormatrix=bt709',
    '-bsf:v', 'h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1',
    ...(audioLabel ? ['-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2', '-t', totalDur.toFixed(4)] : []),
    '-movflags', '+faststart',
    opts.out,
  );

  const enc = spawnSync('ffmpeg', ffArgs, { encoding: 'utf8' });
  if (enc.status !== 0) {
    throw new Error(`ffmpeg stitch failed: ${(enc.stderr || '').trim().slice(0, 500)}`);
  }

  let gate = null;
  if (opts.gate !== false) {
    gate = await checkMasterMp4(opts.out, { noAudio: !hasAudio, allowMissingColor: Boolean(opts.allowMissingColor) });
  }
  return { out: opts.out, duration: Number(totalDur.toFixed(4)), width: targetW, height: targetH, gate };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    const res = await stitchScenes(opts);
    console.log(JSON.stringify(res));
    if (res.gate && res.gate.status !== 'PASS') process.exit(1);
  } catch (err) {
    console.error(err.message);
    process.exit(2);
  }
}
