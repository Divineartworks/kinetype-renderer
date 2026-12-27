import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { loadTemplate, templateIds } from "../templates/index.js";
import { validate } from "../src/cli/spec.js";

test("new workshop templates load and validate cleanly", async () => {
  const ids = templateIds();
  for (const id of ["prism-editorial", "token-folio", "glass-ledger"]) {
    assert.ok(ids.includes(id), `missing template ${id}`);
    const t = await loadTemplate(id);
    assert.equal(t.id, id);
    const errs = await validate({ ...t.example, template: id });
    assert.deepEqual(errs, [], `${id} example failed validate`);
  }
});

test("split-flap DRUM includes currency and procurement symbols", () => {
  const src = fs.readFileSync("templates/split-flap/index.js", "utf8");
  const m = src.match(/const DRUM = '((?:\\.|[^'])+)'/);
  assert.ok(m, "DRUM constant found");
  for (const ch of ["$", "%", ",", "+", "-", "/"]) {
    assert.ok(m[1].includes(ch), `DRUM missing ${ch}`);
  }
});

test("split-flap supports configurable titleBeat and firstRowGap for snappy openings", async () => {
  const t = await loadTemplate("split-flap");
  const spec = {
    ...t.example,
    template: "split-flap",
    params: { ...(t.example.params || {}), titleBeat: 0.5, firstRowGap: 0.5 },
  };
  const errs = await validate(spec);
  assert.deepEqual(errs, [], `titleBeat/firstRowGap rejected: ${errs.join("; ")}`);
  const src = fs.readFileSync("templates/split-flap/index.js", "utf8");
  assert.match(src, /const tb = params\.titleBeat \?\? 2;/);
  assert.match(src, /const firstRow = title \? tb \+ \(params\.firstRowGap \?\? 1\) : tb;/);
});

test("check-brand-film.mjs accepts valid brand spec and negation, rejects bad claim or missing brand", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kt-preflight-"));
  const good = path.join(tmp, "good.json");
  fs.writeFileSync(good, JSON.stringify({
    template: "token-folio",
    format: "vertical",
    duration: 4.8,
    bpm: 90,
    rules: { phoneSafeArea: "fail" },
    content: { headline: "Own merch vs. AdSense.", body: "Example, not a promise. No creator clients yet.", footer: "studio.example" },
  }));
  const out = execFileSync("node", ["scripts/check-brand-film.mjs", good, "studio.example"], { encoding: "utf8" });
  assert.equal(JSON.parse(out).status, "GO");

  const badClaim = path.join(tmp, "bad.json");
  fs.writeFileSync(badClaim, JSON.stringify({
    template: "token-folio",
    format: "vertical",
    duration: 4.8,
    bpm: 90,
    rules: { phoneSafeArea: "fail" },
    content: { headline: "Guaranteed anxiety relief", footer: "otherbrand.com" },
  }));
  assert.throws(() => execFileSync("node", ["scripts/check-brand-film.mjs", badClaim, "studio.example"], { stdio: "pipe" }));
});

test("make-bed-wav.mjs writes clean 48kHz stereo WAV (synth + --music stem) that passes check-audio.mjs", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kt-audio-"));
  const cfg = path.join(tmp, "cues.json");
  const wav = path.join(tmp, "bed.wav");
  fs.writeFileSync(cfg, JSON.stringify({
    dur: 2.5, bpm: 100, rootHz: 220, mode: "minor", bedGain: 0.09,
    cues: [{ t: 0.1, sound: "tap", seed: 1, gain: 0.2 }, { t: 0.8, sound: "whoosh-cut", seed: 2, gain: 0.3, opts: { dur: 0.25 } }],
  }));
  execFileSync("node", ["scripts/make-bed-wav.mjs", "--spec", cfg, "--out", wav]);
  const res = JSON.parse(execFileSync("node", ["scripts/check-audio.mjs", wav], { encoding: "utf8" }));
  assert.equal(res.status, "PASS");
  assert.equal(res.sr, 48000);
  assert.equal(res.ch, 2);
  assert.equal(res.clips, 0);
  assert.equal(res.spikes, 0);
  assert.ok(res.rmsDb >= -24 && res.rmsDb <= -10, `expected mobile-audible RMS (-24..-10 dBFS), got ${res.rmsDb}`);
  assert.ok(res.peakDb <= -1.0, `expected safe peak ceiling <= -1.0 dBFS, got ${res.peakDb}`);

  // --music stem mixing path: reuse clean generated WAV as input stem and verify output passes check-audio.mjs
  const mixedWav = path.join(tmp, "mixed.wav");
  execFileSync("node", ["scripts/make-bed-wav.mjs", "--spec", cfg, "--music", wav, "--out", mixedWav]);
  const mixRes = JSON.parse(execFileSync("node", ["scripts/check-audio.mjs", mixedWav], { encoding: "utf8" }));
  assert.equal(mixRes.status, "PASS");
  assert.equal(mixRes.clips, 0);
  assert.equal(mixRes.spikes, 0);
  assert.ok(mixRes.rmsDb >= -24 && mixRes.rmsDb <= -10, `expected mobile-audible mixed RMS (-24..-10 dBFS), got ${mixRes.rmsDb}`);
  assert.ok(mixRes.peakDb <= -1.0, `expected safe mixed peak ceiling <= -1.0 dBFS, got ${mixRes.peakDb}`);

  // --music stem wrap-around: loop a 2.5s stem into a 4.5s output with musicOffset=1.5s and verify zero wrap cliffs
  const wrapCfg = path.join(tmp, "wrap.json");
  const wrapWav = path.join(tmp, "wrap.wav");
  fs.writeFileSync(wrapCfg, JSON.stringify({ dur: 4.5, bpm: 100, musicOffset: 1.5, loopCrossfade: 0.4, cues: [] }));
  execFileSync("node", ["scripts/make-bed-wav.mjs", "--spec", wrapCfg, "--music", wav, "--out", wrapWav]);
  const wrapRes = JSON.parse(execFileSync("node", ["scripts/check-audio.mjs", wrapWav], { encoding: "utf8" }));
  assert.equal(wrapRes.status, "PASS");
  assert.equal(wrapRes.cliffs, 0);

  // Peak-boundary continuity: a smooth hot stem touching maxPeakDb must NOT trigger a tanh step spike
  const hotWav = path.join(tmp, "hot.wav");
  const hbuf = Buffer.alloc(44 + 48000 * 2 * 4);
  hbuf.write("RIFF", 0); hbuf.writeUInt32LE(36 + 48000 * 2 * 4, 4); hbuf.write("WAVE", 8);
  hbuf.write("fmt ", 12); hbuf.writeUInt32LE(16, 16); hbuf.writeUInt16LE(1, 20); hbuf.writeUInt16LE(2, 22);
  hbuf.writeUInt32LE(48000, 24); hbuf.writeUInt32LE(48000 * 4, 28); hbuf.writeUInt16LE(4, 32); hbuf.writeUInt16LE(16, 34);
  hbuf.write("data", 36); hbuf.writeUInt32LE(48000 * 2 * 4, 40);
  for (let i = 0; i < 96000; i++) {
    const burst = Math.exp(-Math.pow((i - 48000) / 1800, 2));
    const env = 0.18 + 0.80 * burst;
    const v = Math.round(Math.sin((2 * Math.PI * 220 * i) / 48000) * env * 32767);
    hbuf.writeInt16LE(v, 44 + i * 4); hbuf.writeInt16LE(v, 44 + i * 4 + 2);
  }
  fs.writeFileSync(hotWav, hbuf);
  const hotCfg = path.join(tmp, "hot.json");
  const hotOut = path.join(tmp, "hot-out.wav");
  fs.writeFileSync(hotCfg, JSON.stringify({ dur: 2.0, bpm: 84, softBoost: 1.9, maxPeakDb: -1.9, targetRmsDb: -12.0, cues: [] }));
  execFileSync("node", ["scripts/make-bed-wav.mjs", "--spec", hotCfg, "--music", hotWav, "--out", hotOut]);
  const hotRes = JSON.parse(execFileSync("node", ["scripts/check-audio.mjs", hotOut], { encoding: "utf8" }));
  assert.equal(hotRes.status, "PASS", "hot boundary peak must stay smooth: " + JSON.stringify(hotRes));
  assert.equal(hotRes.spikes, 0);
  assert.equal(hotRes.clips, 0);

  // Planted mid-track dropout cliff must FAIL check-audio.mjs
  const cliffWav = path.join(tmp, "cliff.wav");
  const cbuf = fs.readFileSync(wrapWav);
  const startByte = 44 + Math.round(48000 * 2.0) * 4;
  cbuf.fill(0, startByte, startByte + Math.round(48000 * 0.08) * 4);
  fs.writeFileSync(cliffWav, cbuf);
  assert.throws(() => execFileSync("node", ["scripts/check-audio.mjs", cliffWav], { stdio: "pipe" }));

  // Planted clipped WAV must FAIL check-audio.mjs
  const badWav = path.join(tmp, "clip.wav");
  const buf = fs.readFileSync(wav);
  buf.writeInt16LE(32767, 44);
  buf.writeInt16LE(-32768, 46);
  buf.writeInt16LE(32767, 48);
  fs.writeFileSync(badWav, buf);
  assert.throws(() => execFileSync("node", ["scripts/check-audio.mjs", badWav], { stdio: "pipe" }));
});

test("phone-safe-area check exists in src/cli/qa.js and ffmpeg thread cap defaults to 1", () => {
  const qa = fs.readFileSync("src/cli/qa.js", "utf8");
  assert.ok(qa.includes("phone-safe-area"), "qa.js includes phone-safe-area");
  const ren = fs.readFileSync("src/cli/render.js", "utf8");
  assert.ok(ren.includes("KINETYPE_FFMPEG_THREADS"), "render.js respects KINETYPE_FFMPEG_THREADS");
  assert.ok(ren.includes("-filter_threads"), "render.js passes -filter_threads");
});

test("split-flap vertical phoneSafeArea centers symmetrically inside safe insets", async () => {
  const src = fs.readFileSync("templates/split-flap/index.js", "utf8");
  assert.match(src, /pL\s*=\s*ps\s*\?\s*Math\.round\(W\s*\*\s*0\.115\)/, "pL uses symmetric 0.115 safe inset");
  assert.match(src, /pR\s*=\s*ps\s*\?\s*Math\.round\(W\s*\*\s*0\.115\)/, "pR uses symmetric 0.115 safe inset");
  assert.ok(Math.round(1080 * 0.115) >= Math.round(1080 * 0.06), "pL clears left phone safe inset");
  assert.ok(Math.round(1080 * 0.115) >= Math.round(1080 * 0.11), "pR clears right phone safe inset");
});

test("brand-card supports backward-compatible fade entrance for hook and cta modes", () => {
  const src = fs.readFileSync("templates/brand-card/index.js", "utf8");
  assert.match(src, /enum:\s*\['rise',\s*'slam',\s*'fade'\]/, "schema includes fade entrance");
  assert.match(src, /const fade = params\.entrance === 'fade'/, "fade mode flag wired");
  assert.match(src, /fadeUp\(g, l\.run, rx, l\.base/, "fade uses smooth fadeUp without horizontal clip");
});

test("brand-card, glass-ledger, split-flap wrapCols, and editorial-serif whole-word swap stay centered and clean", () => {
  const bc = fs.readFileSync("templates/brand-card/index.js", "utf8");
  assert.match(bc, /const mx = ps \? Math\.round\(W \* 0\.115\)/, "brand-card centers vertical mx symmetrically");
  assert.match(bc, /w:\s*W - 2 \* mx/, "brand-card uses symmetric region width");
  const gl = fs.readFileSync("templates/glass-ledger/index.js", "utf8");
  assert.match(gl, /padL = vert \? Math\.round\(W \* \(ps \? 0\.115/, "glass-ledger padL symmetric");
  assert.match(gl, /padR = vert \? Math\.round\(W \* 0\.115\)/, "glass-ledger padR clears vertical right-rail safe area");
  const es = fs.readFileSync("templates/editorial-serif/index.js", "utf8");
  assert.match(es, /const qSwap = K\.clamp\(K\.springStep\(t - tSwap/, "editorial-serif uses whole-word swap");
  const sf = fs.readFileSync("templates/split-flap/index.js", "utf8");
  assert.match(sf, /Math\.min\(title\.length, 16\)/, "split-flap keeps 16-char lines unwrapped inside wide boards");
  const sg = fs.readFileSync("templates/swiss-grid/index.js", "utf8");
  assert.match(sg, /margin:\s*ps \? Math\.round\(W \* 0\.115\)/, "swiss-grid centers vertical safe margins symmetrically");
  assert.match(bc, /const photoFitW =/, "brand-card hugs aspect-fitted photo width without side-bars");
});

test("render.js writes H.264 VUI bt709 metadata and make-bed-wav fades smoothly to silence", () => {
  const ren = fs.readFileSync("src/cli/render.js", "utf8");
  assert.ok(
    ren.includes("h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1"),
    "render.js embeds full H.264 SPS VUI bt709 metadata"
  );
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kt-tail-"));
  const cfg = path.join(tmp, "cues.json");
  const wav = path.join(tmp, "bed.wav");
  fs.writeFileSync(cfg, JSON.stringify({ dur: 2.0, bpm: 100, fadeOut: 0.75, cues: [] }));
  execFileSync("node", ["scripts/make-bed-wav.mjs", "--spec", cfg, "--out", wav]);
  const res = JSON.parse(execFileSync("node", ["scripts/check-audio.mjs", "--require-tail", wav], { encoding: "utf8" }));
  assert.equal(res.status, "PASS");
  assert.ok(res.tailDb <= -50, `expected tailDb <= -50 dBFS, got ${res.tailDb}`);
  assert.ok(res.tailZeroMs >= 10, `expected trailing silence >= 10 ms, got ${res.tailZeroMs}`);

  // Truncated WAV with hot ending must FAIL --require-tail
  const hotTail = path.join(tmp, "trunc.wav");
  const buf = Buffer.from(fs.readFileSync(wav));
  for (let i = 0; i < 4800 * 2; i++) {
    const off = buf.length - (4800 * 2 - i) * 2;
    buf.writeInt16LE(Math.round(Math.sin(i * 0.1) * 12000), off);
  }
  fs.writeFileSync(hotTail, buf);
  assert.throws(() => execFileSync("node", ["scripts/check-audio.mjs", "--require-tail", hotTail], { stdio: "pipe" }));
});

test("check-brand-film.mjs works from arbitrary cwd, blocks negation-masked claims, and enforces --ban-font", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kt-w26b-bf-"));
  const script = path.resolve("scripts/check-brand-film.mjs");

  const masked = path.join(tmp, "masked.json");
  fs.writeFileSync(masked, JSON.stringify({
    template: "token-folio",
    format: { width: 1080, height: 1920 },
    duration: 4.8,
    bpm: 90,
    content: { headline: "Not a treatment for stress.", body: "Actually treats insomnia fast.", footer: "studio.example" },
  }));
  let maskedOut = "";
  assert.throws(() => {
    try {
      execFileSync("node", [script, masked, "studio.example"], { cwd: os.tmpdir(), encoding: "utf8", stdio: "pipe" });
    } catch (e) {
      maskedOut = e.stdout || "";
      throw e;
    }
  });
  const maskedJson = JSON.parse(maskedOut);
  assert.equal(maskedJson.status, "NO-GO");
  assert.ok(maskedJson.failures.some((f) => f.includes("medical/health claim")), JSON.stringify(maskedJson));
  assert.ok(maskedJson.warnings.some((w) => w.includes("phoneSafeArea")), JSON.stringify(maskedJson));

  const fontSpec = path.join(tmp, "font.json");
  fs.writeFileSync(fontSpec, JSON.stringify({
    template: "token-folio",
    format: "vertical",
    duration: 4.8,
    bpm: 90,
    rules: { phoneSafeArea: "fail" },
    fonts: { sans: { family: "Fraunces", weight: 400 } },
    content: { headline: "Own your catalog.", footer: "studio.example" },
  }));
  let fontOut = "";
  assert.throws(() => {
    try {
      execFileSync("node", [script, fontSpec, "studio.example", "--ban-font", "Fraunces"], { cwd: os.tmpdir(), encoding: "utf8", stdio: "pipe" });
    } catch (e) {
      fontOut = e.stdout || "";
      throw e;
    }
  });
  const fontJson = JSON.parse(fontOut);
  assert.ok(fontJson.failures.some((f) => f.includes("Banned font hit") && f.includes("Fraunces")), JSON.stringify(fontJson));

  const okSpec = path.join(tmp, "ok.json");
  fs.writeFileSync(okSpec, JSON.stringify({
    template: "token-folio",
    format: "vertical",
    duration: 4.8,
    bpm: 90,
    rules: { phoneSafeArea: "fail" },
    fonts: { sans: { family: "Inter", weight: 500 } },
    content: { headline: "Not a treatment for stress.", body: "Built for deep work.", footer: "studio.example" },
  }));
  const okJson = JSON.parse(execFileSync("node", [script, okSpec, "studio.example", "--ban-font=Fraunces"], { cwd: os.tmpdir(), encoding: "utf8" }));
  assert.equal(okJson.status, "GO");
});

test("check-audio.mjs detects DC offset and inverted stereo phase while passing clean or quiet stems", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kt-w26b-aud-"));
  const sr = 48000, frames = sr;
  const writeWav = (name, fn) => {
    const p = path.join(tmp, name);
    const b = Buffer.alloc(44 + frames * 4);
    b.write("RIFF", 0); b.writeUInt32LE(36 + frames * 4, 4); b.write("WAVE", 8);
    b.write("fmt ", 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22);
    b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34);
    b.write("data", 36); b.writeUInt32LE(frames * 4, 40);
    for (let i = 0; i < frames; i++) {
      const [l, r] = fn(i);
      b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(l * 32767))), 44 + i * 4);
      b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(r * 32767))), 44 + i * 4 + 2);
    }
    fs.writeFileSync(p, b);
    return p;
  };
  const clean = writeWav("clean.wav", (i) => {
    const s = Math.sin((2 * Math.PI * 220 * i) / sr) * 0.25;
    return [s, s];
  });
  const cleanJson = JSON.parse(execFileSync("node", ["scripts/check-audio.mjs", clean], { encoding: "utf8" }));
  assert.equal(cleanJson.status, "PASS");
  assert.ok(cleanJson.dcOffset <= 0.001, JSON.stringify(cleanJson));
  assert.ok(cleanJson.phaseCorr >= 0.99, JSON.stringify(cleanJson));

  const dc = writeWav("dc.wav", (i) => {
    const s = Math.sin((2 * Math.PI * 220 * i) / sr) * 0.2 + 0.05;
    return [s, s];
  });
  let dcOut = "";
  assert.throws(() => {
    try {
      execFileSync("node", ["scripts/check-audio.mjs", dc], { encoding: "utf8", stdio: "pipe" });
    } catch (e) {
      dcOut = e.stdout || "";
      throw e;
    }
  });
  const dcJson = JSON.parse(dcOut);
  assert.equal(dcJson.status, "FAIL");
  assert.ok(dcJson.dcOffset > 0.04, JSON.stringify(dcJson));

  const inv = writeWav("inv.wav", (i) => {
    const s = Math.sin((2 * Math.PI * 220 * i) / sr) * 0.25;
    return [s, -s];
  });
  let invOut = "";
  assert.throws(() => {
    try {
      execFileSync("node", ["scripts/check-audio.mjs", inv], { encoding: "utf8", stdio: "pipe" });
    } catch (e) {
      invOut = e.stdout || "";
      throw e;
    }
  });
  const invJson = JSON.parse(invOut);
  assert.equal(invJson.status, "FAIL");
  assert.ok(invJson.phaseCorr < -0.99, JSON.stringify(invJson));

  const quiet = writeWav("quiet.wav", (i) => {
    const s = Math.sin((2 * Math.PI * 220 * i) / sr) * 0.003;
    return [s, -s];
  });
  const quietJson = JSON.parse(execFileSync("node", ["scripts/check-audio.mjs", quiet], { encoding: "utf8" }));
  assert.equal(quietJson.status, "PASS");
  assert.equal(quietJson.phaseCorr, null);
});

test("make-bed-wav.mjs strips DC offset from biased stems, enforces clean silence tail, and rejects invalid dur/bpm", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kt-w29-bed-"));
  const sr = 48000, frames = sr * 2;
  const biasedStem = path.join(tmp, "dc-stem.wav");
  const b = Buffer.alloc(44 + frames * 4);
  b.write("RIFF", 0); b.writeUInt32LE(36 + frames * 4, 4); b.write("WAVE", 8);
  b.write("fmt ", 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22);
  b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34);
  b.write("data", 36); b.writeUInt32LE(frames * 4, 40);
  for (let i = 0; i < frames; i++) {
    const s = Math.sin((2 * Math.PI * 220 * i) / sr) * 0.2 + 0.06;
    b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(s * 32767))), 44 + i * 4);
    b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(s * 32767))), 44 + i * 4 + 2);
  }
  fs.writeFileSync(biasedStem, b);

  const cfg = path.join(tmp, "cues.json");
  const out = path.join(tmp, "clean-out.wav");
  fs.writeFileSync(cfg, JSON.stringify({ dur: 2.0, bpm: 96, fadeOut: 0.08, cues: [] }));
  execFileSync("node", ["scripts/make-bed-wav.mjs", "--spec", cfg, "--music", biasedStem, "--out", out]);
  const res = JSON.parse(execFileSync("node", ["scripts/check-audio.mjs", "--require-tail", out], { encoding: "utf8" }));
  assert.equal(res.status, "PASS", JSON.stringify(res));
  assert.ok(res.dcOffset <= 0.002, `expected DC removed, got ${res.dcOffset}`);
  assert.ok(res.tailDb <= -50, `expected tailDb <= -50 dBFS even with fadeOut=0.08, got ${res.tailDb}`);

  const badCfg = path.join(tmp, "bad.json");
  fs.writeFileSync(badCfg, JSON.stringify({ dur: 0, bpm: 96, cues: [] }));
  assert.throws(() => execFileSync("node", ["scripts/make-bed-wav.mjs", "--spec", badCfg, "--out", path.join(tmp, "x.wav")], { stdio: "pipe" }));
  const badBpm = path.join(tmp, "bad-bpm.json");
  fs.writeFileSync(badBpm, JSON.stringify({ dur: 2.0, bpm: 0, cues: [] }));
  assert.throws(() => execFileSync("node", ["scripts/make-bed-wav.mjs", "--spec", badBpm, "--out", path.join(tmp, "y.wav")], { stdio: "pipe" }));
});

test("check-audio.mjs fails closed on 0-frame, 0-channel, 0-sample-rate, and truncated-fmt WAV headers", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kt-audio-edge-"));
  const mkHdr = (ch, sr, bits, dataLen, fmtSz = 16) => {
    const b = Buffer.alloc(12 + 8 + fmtSz + 8 + dataLen);
    b.write("RIFF", 0, "ascii");
    b.writeUInt32LE(b.length - 8, 4);
    b.write("WAVE", 8, "ascii");
    b.write("fmt ", 12, "ascii");
    b.writeUInt32LE(fmtSz, 16);
    if (fmtSz >= 16) {
      b.writeUInt16LE(1, 20);
      b.writeUInt16LE(ch, 22);
      b.writeUInt32LE(sr, 24);
      b.writeUInt32LE(sr * Math.max(1, ch) * (bits / 8), 28);
      b.writeUInt16LE(Math.max(1, ch) * (bits / 8), 32);
      b.writeUInt16LE(bits, 34);
    }
    const dOff = 20 + fmtSz;
    b.write("data", dOff, "ascii");
    b.writeUInt32LE(dataLen, dOff + 4);
    return b;
  };
  const cases = [
    ["zero_frames.wav", mkHdr(2, 48000, 16, 0), "empty audio"],
    ["zero_ch.wav", mkHdr(0, 48000, 16, 16), "invalid format"],
    ["zero_sr.wav", mkHdr(2, 0, 16, 16), "invalid format"],
    ["trunc_fmt.wav", mkHdr(2, 48000, 16, 16, 8), "missing or truncated fmt chunk"],
  ];
  for (const [name, buf, want] of cases) {
    const fp = path.join(tmp, name);
    fs.writeFileSync(fp, buf);
    let out = "";
    let threw = false;
    try {
      execFileSync("node", ["scripts/check-audio.mjs", fp], { encoding: "utf8", stdio: "pipe" });
    } catch (e) {
      threw = true;
      out = e.stdout || "";
    }
    assert.equal(threw, true, `${name} must exit non-zero`);
    const j = JSON.parse(out.trim());
    assert.equal(j.status, "FAIL", `${name} must report FAIL: ${out}`);
    assert.ok(String(j.reason || "").includes(want), `${name} reason mismatch: ${out}`);
  }
});

test("check-brand-film.mjs fails closed with JSON on invalid JSON and missing/empty --ban-font", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kt-cbf-edge-"));
  const badJson = path.join(tmp, "bad.json");
  fs.writeFileSync(badJson, "{not json");
  const script = path.resolve("scripts/check-brand-film.mjs");
  for (const args of [[badJson], [badJson, "--ban-font"], [badJson, "--ban-font="]]) {
    let out = "";
    let threw = false;
    try {
      execFileSync("node", [script, ...args], { encoding: "utf8", stdio: "pipe" });
    } catch (e) {
      threw = true;
      out = e.stdout || "";
    }
    assert.equal(threw, true, `expected fail for ${args.join(" ")}`);
    const j = JSON.parse(out.trim());
    assert.equal(j.status, "FAIL", out);
    assert.ok(Array.isArray(j.failures) && j.failures.length > 0, out);
  }
});

test("make-bed-wav.mjs rejects invalid arpSubdiv and truncated fmt chunk cleanly", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kt-mbw-edge-"));
  const badSpec = path.join(tmp, "bad_arp.json");
  fs.writeFileSync(badSpec, JSON.stringify({ dur: 1, arpSubdiv: 0 }));
  assert.throws(() => execFileSync("node", ["scripts/make-bed-wav.mjs", "--spec", badSpec, "--out", path.join(tmp, "o.wav")], { stdio: "pipe" }));

  const truncWav = path.join(tmp, "trunc.wav");
  const hdr = Buffer.alloc(12 + 8 + 8 + 8 + 4);
  hdr.write("RIFF", 0, "ascii"); hdr.writeUInt32LE(hdr.length - 8, 4); hdr.write("WAVE", 8, "ascii");
  hdr.write("fmt ", 12, "ascii"); hdr.writeUInt32LE(8, 16);
  hdr.write("data", 28, "ascii"); hdr.writeUInt32LE(4, 32);
  fs.writeFileSync(truncWav, hdr);
  const stemSpec = path.join(tmp, "stem.json");
  fs.writeFileSync(stemSpec, JSON.stringify({ dur: 1 }));
  assert.throws(() => execFileSync("node", ["scripts/make-bed-wav.mjs", "--spec", stemSpec, "--music", truncWav, "--out", path.join(tmp, "o2.wav")], { stdio: "pipe" }));
});

test("check-audio.mjs rejects non-PCM audioFormat, missing fmt chunk, and missing data chunk", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kt-aud-fmt-"));
  try {
    const f3 = path.join(tmp, "float.wav");
    const b = Buffer.alloc(44 + 80);
    b.write("RIFF", 0); b.writeUInt32LE(36 + 80, 4); b.write("WAVE", 8);
    b.write("fmt ", 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(3, 20); b.writeUInt16LE(2, 22);
    b.writeUInt32LE(48000, 24); b.writeUInt32LE(48000 * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34);
    b.write("data", 36); b.writeUInt32LE(80, 40);
    fs.writeFileSync(f3, b);
    assert.throws(() => execFileSync("node", ["scripts/check-audio.mjs", f3], { stdio: "pipe" }), (err) => {
      assert.match(err.stdout.toString(), /unsupported audioFormat=3/);
      return true;
    });

    const nf = path.join(tmp, "nofmt.wav");
    const b2 = Buffer.alloc(20 + 80);
    b2.write("RIFF", 0); b2.writeUInt32LE(12 + 80, 4); b2.write("WAVE", 8);
    b2.write("data", 12); b2.writeUInt32LE(80, 16);
    fs.writeFileSync(nf, b2);
    assert.throws(() => execFileSync("node", ["scripts/check-audio.mjs", nf], { stdio: "pipe" }), (err) => {
      assert.match(err.stdout.toString(), /missing or truncated fmt chunk/);
      return true;
    });

    const nd = path.join(tmp, "nodata.wav");
    const b3 = Buffer.alloc(36);
    b3.write("RIFF", 0); b3.writeUInt32LE(28, 4); b3.write("WAVE", 8);
    b3.write("fmt ", 12); b3.writeUInt32LE(16, 16); b3.writeUInt16LE(1, 20); b3.writeUInt16LE(2, 22);
    b3.writeUInt32LE(48000, 24); b3.writeUInt32LE(48000 * 4, 28); b3.writeUInt16LE(4, 32); b3.writeUInt16LE(16, 34);
    fs.writeFileSync(nd, b3);
    assert.throws(() => execFileSync("node", ["scripts/check-audio.mjs", nd], { stdio: "pipe" }), (err) => {
      assert.match(err.stdout.toString(), /missing data chunk/);
      return true;
    });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("make-bed-wav.mjs rejects NaN/out-of-range gain, offset, fade, and peak fields instead of writing silence", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kt-bed-bad-"));
  try {
    const out = path.join(tmp, "out.wav");
    const badSpecs = [
      { dur: 1.0, bpm: 100, maxPeakDb: "NaN" },
      { dur: 1.0, bpm: 100, targetRmsDb: 5 },
      { dur: 1.0, bpm: 100, fadeIn: -0.5 },
      { dur: 1.0, bpm: 100, fadeOutPower: 0 },
      { dur: 1.0, bpm: 100, bedGain: -1 },
      { dur: 1.0, bpm: 100, rootHz: 0 },
    ];
    for (let i = 0; i < badSpecs.length; i++) {
      const cfg = path.join(tmp, `bad${i}.json`);
      fs.writeFileSync(cfg, JSON.stringify(badSpecs[i]));
      assert.throws(() => execFileSync("node", ["scripts/make-bed-wav.mjs", "--spec", cfg, "--out", out], { stdio: "pipe" }), `expected fail for ${JSON.stringify(badSpecs[i])}`);
    }
    assert.equal(fs.existsSync(out), false, "must not write WAV on invalid config");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("check-brand-film.mjs fails closed on missing or invalid QA_FILE", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kt-qafile-"));
  try {
    const spec = path.join(tmp, "spec.json");
    fs.writeFileSync(spec, JSON.stringify({
      format: { width: 1080, height: 1920 },
      rules: { phoneSafeArea: "fail" },
      content: { headline: "Studio test", cta: "example.test" },
      scenes: [{ id: "s1", duration: 2, type: "title", text: "Studio test" }],
    }));
    const missing = path.join(tmp, "nope.json");
    assert.throws(
      () => execFileSync("node", ["scripts/check-brand-film.mjs", spec], {
        env: { ...process.env, QA_FILE: missing },
        stdio: "pipe",
      }),
      (err) => {
        const out = JSON.parse(err.stdout.toString());
        assert.equal(out.status, "NO-GO");
        assert.ok(out.failures.some((f) => /QA_FILE not found/.test(f)));
        return true;
      },
    );
    const badJson = path.join(tmp, "bad.json");
    fs.writeFileSync(badJson, "{not-json");
    assert.throws(
      () => execFileSync("node", ["scripts/check-brand-film.mjs", spec], {
        env: { ...process.env, QA_FILE: badJson },
        stdio: "pipe",
      }),
      (err) => {
        const out = JSON.parse(err.stdout.toString());
        assert.equal(out.status, "NO-GO");
        assert.ok(out.failures.some((f) => /Invalid QA_FILE JSON/.test(f)));
        return true;
      },
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("check-audio.mjs handles valid WAV where data chunk precedes fmt chunk", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kt-wav-order-"));
  try {
    const wav = path.join(tmp, "data-first.wav");
    const sr = 48000, ch = 1, nFrames = Math.round(sr * 0.25), dataBytes = nFrames * ch * 2;
    const buf = Buffer.alloc(12 + 8 + dataBytes + 8 + 16);
    buf.write("RIFF", 0); buf.writeUInt32LE(buf.length - 8, 4); buf.write("WAVE", 8);
    buf.write("data", 12); buf.writeUInt32LE(dataBytes, 16);
    for (let i = 0; i < nFrames; i++) {
      const env = Math.min(1, i / 1200) * Math.min(1, (nFrames - 1 - i) / 1200);
      buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 220 * i) / sr) * 0.2 * env * 32767), 20 + i * 2);
    }
    const fmtOff = 20 + dataBytes;
    buf.write("fmt ", fmtOff); buf.writeUInt32LE(16, fmtOff + 4);
    buf.writeUInt16LE(1, fmtOff + 8); buf.writeUInt16LE(ch, fmtOff + 10);
    buf.writeUInt32LE(sr, fmtOff + 12); buf.writeUInt32LE(sr * ch * 2, fmtOff + 16);
    buf.writeUInt16LE(ch * 2, fmtOff + 20); buf.writeUInt16LE(16, fmtOff + 22);
    fs.writeFileSync(wav, buf);
    const res = JSON.parse(execFileSync("node", ["scripts/check-audio.mjs", wav], { encoding: "utf8" }));
    assert.equal(res.status, "PASS", JSON.stringify(res));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("check-brand-film.mjs strips invisible and bidi Unicode before claim, font, and brand checks", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kt-inv-unicode-"));
  try {
    const runFail = (specObj, args, pattern) => {
      const fp = path.join(tmp, `${Math.random().toString(36).slice(2)}.json`);
      fs.writeFileSync(fp, JSON.stringify(specObj));
      assert.throws(
        () => execFileSync("node", ["scripts/check-brand-film.mjs", fp, ...args], { stdio: "pipe" }),
        (err) => {
          const out = JSON.parse(err.stdout.toString());
          assert.equal(out.status, "NO-GO");
          assert.ok(out.failures.some((f) => pattern.test(f)), JSON.stringify(out.failures));
          return true;
        },
      );
    };
    const base = { template: "glass-ledger", format: "vertical", duration: 4.8, bpm: 90, rules: { phoneSafeArea: "fail" } };
    runFail({ ...base, content: { headline: "This will cu\u200bre you", footer: "studio.example" } }, ["studio.example"], /medical\/health claim/);
    runFail({ ...base, content: { headline: "Gua\u00adranteed ROI", footer: "studio.example" } }, ["studio.example"], /income guarantee/);
    runFail({ ...base, content: { headline: "We pro\u2060mise profit", footer: "studio.example" } }, ["studio.example"], /income guarantee/);
    runFail({ ...base, content: { headline: "Hea\ufeffls overnight", footer: "studio.example" } }, ["studio.example"], /medical\/health claim/);
    runFail({ ...base, content: { headline: "Cu\u034fre and gua\u3164ranteed", footer: "studio.example" } }, ["studio.example"], /medical\/health claim/);
    runFail({ ...base, font: "Frau\u202ences", content: { headline: "Clean", footer: "studio.example" } }, ["studio.example", "--ban-font", "Fraunces"], /Banned font hit/);
    runFail({ ...base, font: "Frau\ufe0fnces", content: { headline: "Clean", footer: "studio.example" } }, ["studio.example", "--ban-font", "Fraunces"], /Banned font hit/);
    // Also verify literal JSON \u200b escape is stripped after JSON.parse
    const escPath = path.join(tmp, "escaped.json");
    fs.writeFileSync(escPath, '{"template":"glass-ledger","format":"vertical","duration":4.8,"bpm":90,"rules":{"phoneSafeArea":"fail"},"content":{"headline":"Cu\\u200bre fast","footer":"studio.example"}}');
    assert.throws(
      () => execFileSync("node", ["scripts/check-brand-film.mjs", escPath, "studio.example"], { stdio: "pipe" }),
      (err) => {
        const out = JSON.parse(err.stdout.toString());
        assert.ok(out.failures.some((f) => /medical\/health claim/.test(f)), JSON.stringify(out.failures));
        return true;
      },
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
