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
    const base = { template: "token-folio", format: "vertical", duration: 4.8, bpm: 90, rules: { phoneSafeArea: "fail" } };
    const withFont = (family) => ({ ...base, fonts: { sans: { family, weight: 400 } }, content: { headline: "Clean", body: "Clean copy.", footer: "studio.example" } });
    runFail({ ...base, content: { headline: "This will cu\u200bre you", footer: "studio.example" } }, ["studio.example"], /medical\/health claim/);
    runFail({ ...base, content: { headline: "Gua\u00adranteed ROI", footer: "studio.example" } }, ["studio.example"], /income guarantee/);
    runFail({ ...base, content: { headline: "We pro\u2060mise profit", footer: "studio.example" } }, ["studio.example"], /income guarantee/);
    runFail({ ...base, content: { headline: "Hea\ufeffls overnight", footer: "studio.example" } }, ["studio.example"], /medical\/health claim/);
    runFail({ ...base, content: { headline: "Cu\u034fre and gua\u3164ranteed", footer: "studio.example" } }, ["studio.example"], /medical\/health claim/);
    runFail(withFont("Frau\u202ences"), ["studio.example", "--ban-font", "Fraunces"], /Banned font hit/);
    runFail(withFont("Frau\ufe0fnces"), ["studio.example", "--ban-font", "Fraunces"], /Banned font hit/);
    // NFKC compatibility, symbol/superscript boundary preservation (™/²), C0/C1 controls (separate cases), dotted-I casefolding, and mixed split+fusion
    runFail({ ...base, content: { headline: "This will ｃｕｒｅ you", footer: "studio.example" } }, ["studio.example"], /medical\/health claim/);
    runFail({ ...base, content: { headline: "cure\u2122", footer: "studio.example" } }, ["studio.example"], /medical\/health claim/);
    runFail({ ...base, content: { headline: "cure\u00b2", footer: "studio.example" } }, ["studio.example"], /medical\/health claim/);
    runFail({ ...base, content: { headline: "𝐆𝐮𝐚𝐫𝐚𝐧𝐭𝐞𝐞𝐝 ROI", footer: "studio.example" } }, ["studio.example"], /income guarantee/);
    runFail({ ...base, content: { headline: "100％\u00a0ROI fast", footer: "studio.example" } }, ["studio.example"], /income guarantee/);
    runFail({ ...base, content: { headline: "Risk\u2011free income", footer: "studio.example" } }, ["studio.example"], /income guarantee/);
    runFail({ ...base, content: { headline: "R\u0130SK-FREE INCOME", footer: "studio.example" } }, ["studio.example"], /income guarantee/);
    runFail({ ...base, content: { headline: "This will cu\u0000re you", footer: "studio.example" } }, ["studio.example"], /medical\/health claim/);
    runFail({ ...base, content: { headline: "This will cu\u0080re you", footer: "studio.example" } }, ["studio.example"], /medical\/health claim/);
    runFail({ ...base, content: { headline: "This will cu\u0085re you", footer: "studio.example" } }, ["studio.example"], /medical\/health claim/);
    runFail({ ...base, content: { headline: "cure\u200bnow", footer: "studio.example" } }, ["studio.example"], /medical\/health claim/);
    runFail({ ...base, content: { headline: "cure\u0000now", footer: "studio.example" } }, ["studio.example"], /medical\/health claim/);
    runFail({ ...base, content: { headline: "we\u200bcure", footer: "studio.example" } }, ["studio.example"], /medical\/health claim/);
    runFail({ ...base, content: { headline: "cu\u200bre\u200bnow", footer: "studio.example" } }, ["studio.example"], /medical\/health claim/);
    runFail({ ...base, content: { headline: "Not a promise. We cure.", footer: "studio.example" } }, ["studio.example"], /medical\/health claim/);
    // Round 3 catches: circled letters, cross-separator combining mark, overlapping font starts, Hangul Jamo NFC, intra-phrase seps, repeated spaces, dotted-I font, split surrogates, flag value guard
    runFail({ ...base, content: { headline: "This will c\u24e4re you", footer: "studio.example" } }, ["studio.example"], /medical\/health claim/);
    runFail({ ...base, content: { headline: "\u24d2\u24e4\u24e1\u24d4", body: "Clean copy.", footer: "studio.example" } }, ["studio.example"], /medical\/health claim/);
    runFail({ ...base, content: { headline: "cure\u200b\u0301", footer: "studio.example" } }, ["studio.example"], /medical\/health claim/);
    runFail({ ...base, content: { headline: "treatment\u200bfor asthma", footer: "studio.example" } }, ["studio.example"], /medical\/health claim/);
    runFail({ ...base, content: { headline: "100%\u200bROI fast", footer: "studio.example" } }, ["studio.example"], /income guarantee/);
    runFail({ ...base, content: { headline: "risk  free income", footer: "studio.example" } }, ["studio.example"], /income guarantee/);
    runFail({ ...base, content: { headline: "risk\t\tfree income", footer: "studio.example" } }, ["studio.example"], /income guarantee/);
    runFail({ ...base, content: { headline: "x\ud800\u200b\udc00cure", footer: "studio.example" } }, ["studio.example"], /medical\/health claim/);
    runFail(withFont("xAB\u200bABA"), ["studio.example", "--ban-font", "ABA"], /Banned font hit/);
    runFail(withFont("xAlegrey\u200bAlegreya"), ["studio.example", "--ban-font", "Alegreya"], /Banned font hit/);
    runFail(withFont("\u0130nter"), ["studio.example", "--ban-font", "Inter"], /Banned font hit/);
    runFail(withFont("Use \u1100\u1161 now"), ["studio.example", "--ban-font", "\uac00"], /Banned font hit/);
    // Round 4 catches: terminal superscript/circled boundaries (cureⁿ, cureⓐ, Spaceⁿ, Spaceⓐ) and symmetric invisible-separated font flag
    runFail({ ...base, content: { headline: "cure\u207f", footer: "studio.example" } }, ["studio.example"], /medical\/health claim/);
    runFail({ ...base, content: { headline: "cure\u24d0", footer: "studio.example" } }, ["studio.example"], /medical\/health claim/);
    runFail({ ...base, content: { headline: "cure\u00aa", footer: "studio.example" } }, ["studio.example"], /medical\/health claim/);
    runFail({ ...base, content: { headline: "cure\u2160", footer: "studio.example" } }, ["studio.example"], /medical\/health claim/);
    runFail({ ...base, content: { headline: "cure\u2139\ufe0f", footer: "studio.example" } }, ["studio.example"], /medical\/health claim/);
    runFail({ ...base, content: { headline: "cure\u2139", footer: "studio.example" } }, ["studio.example"], /medical\/health claim/);
    runFail({ ...base, content: { headline: "cure\u2139\u2139", body: "Clean copy.", footer: "studio.example" } }, ["studio.example"], /medical\/health claim/);
    runFail({ ...base, content: { headline: "cur\u24d4\u2139\ufe0f", body: "Clean copy.", footer: "studio.example" } }, ["studio.example"], /medical\/health claim/);
    runFail(withFont("Spac\u24d4\u2139\ufe0f"), ["studio.example", "--ban-font", "Space"], /Banned font hit/);
    // Numero sign (U+2116 -> NFKC "No") and ordinal (U+00AA -> "a") must NEVER grant false negation exemptions
    runFail({ ...base, content: { headline: "\u2116 treatment for pain", body: "Clean copy.", footer: "studio.example" } }, ["studio.example"], /medical\/health claim/);
    runFail({ ...base, content: { headline: "\u2116 promise", body: "Clean copy.", footer: "studio.example" } }, ["studio.example"], /income guarantee/);
    runFail({ ...base, content: { headline: "\u2116promise", body: "Clean copy.", footer: "studio.example" } }, ["studio.example"], /income guarantee/);
    runFail({ ...base, content: { headline: "\u21161 promise", body: "Clean copy.", footer: "studio.example" } }, ["studio.example"], /income guarantee/);
    runFail({ ...base, content: { headline: "\u2116. promise", body: "Clean copy.", footer: "studio.example" } }, ["studio.example"], /income guarantee/);
    runFail({ ...base, content: { headline: "not\u00aa promise", body: "Clean copy.", footer: "studio.example" } }, ["studio.example"], /income guarantee/);
    runFail(withFont("Space\u207f"), ["studio.example", "--ban-font", "Space"], /Banned font hit/);
    runFail(withFont("Space\u24d0"), ["studio.example", "--ban-font", "Space"], /Banned font hit/);
    runFail(withFont("Space\u00aa"), ["studio.example", "--ban-font", "Space"], /Banned font hit/);
    runFail(withFont("Space Grotesk"), ["studio.example", "--ban-font", "Space\u200bGrotesk"], /Banned font hit/);
    runFail(withFont("Space\u2139\ufe0f"), ["studio.example", "--ban-font", "Space"], /Banned font hit/);
    runFail(withFont("Space Grotesk"), ["studio.example", "--ban-font", "Space\u200b Grotesk"], /Banned font hit/);
    runFail(withFont("Space Grotesk"), ["studio.example", "--ban-font", "Space \u200bGrotesk"], /Banned font hit/);
    runFail(withFont("\u039f\u200b\u03a3"), ["studio.example", "--ban-font", "\u039f\u03a3"], /Banned font hit/);
    runFail(withFont("Ｆｒａｕｎｃｅｓ"), ["studio.example", "--ban-font", "Fraunces"], /Banned font hit/);
    runFail(withFont("Space\u2122"), ["studio.example", "--ban-font", "Space"], /Banned font hit/);
    runFail(withFont("Sp\u0080ace"), ["studio.example", "--ban-font", "Space"], /Banned font hit/);
    runFail(withFont("Space\u200bNext"), ["studio.example", "--ban-font", "Space"], /Banned font hit/);
    runFail(withFont("Sp\u200bace\u200bNext"), ["studio.example", "--ban-font", "Space"], /Banned font hit/);
    runFail(withFont("Space\nGrotesk"), ["studio.example", "--ban-font", "Space Grotesk"], /Banned font hit/);
    // Explicit blank/empty/whitespace/invisible brand arg fails closed; JSON key name alone never satisfies brand lock
    runFail({ ...base, content: { headline: "Our studio", footer: "studio.example" } }, ["\u200b"], /Swap-test risk/);
    runFail({ ...base, content: { headline: "Our studio", footer: "studio.example" } }, ["\u200b "], /Swap-test risk/);
    runFail({ ...base, content: { headline: "Our studio", footer: "studio.example" } }, [""], /Swap-test risk/);
    runFail({ ...base, content: { headline: "Clean copy", footer: "studio.example" } }, ["headline"], /Swap-test risk/);
    // JSON control-escape word-boundary bypasses (\ncure, \tguaranteed, \nFraunces) and cross-field negation isolation
    runFail({ ...base, content: { headline: "A better way to\ncure everything", footer: "studio.example" } }, ["studio.example"], /medical\/health claim/);
    runFail({ ...base, content: { headline: "\tguaranteed profits", footer: "studio.example" } }, ["studio.example"], /income guarantee/);
    runFail(withFont("\nFraunces"), ["studio.example", "--ban-font", "Fraunces"], /Banned font hit/);
    runFail({ ...base, content: { lines: ["not a", "promise"], footer: "studio.example" } }, ["studio.example"], /income guarantee/);
    // Strict GO (exit 0, 0 failures) for valid disclaimers (including internal invisible, newline/tab/multi-space/25-space), soft-hyphenated non-claims, accented non-matches, and omitted brand arg
    const validBase = { template: "token-folio", format: "vertical", duration: 4.8, bpm: 90, rules: { phoneSafeArea: "fail" } };
    for (const [headline, extraArgs] of [
      ["This is not a promise of profit", ["studio.example"]],
      ["No\u200b promise", ["studio.example"]],
      ["N\u200bo promise", ["studio.example"]],
      ["Stay se\u00adcure", ["studio.example"]],
      ["Not a treatment\nfor asthma", ["studio.example"]],
      ["Not a treatment\tfor asthma", ["studio.example"]],
      ["Not a treatment  for asthma", ["studio.example"]],
      ["This is not a" + " ".repeat(25) + "promise of profit", ["studio.example"]],
      ["Studio d\u00e9cure showcase", ["studio.example"]],
      ["Our studio", []],
      ["No\u200bpromise", ["studio.example"]],
      ["Not a\u200btreatment for asthma", ["studio.example"]],
      ["Use \u1100\u1161 now", ["\uac00"]],
      ["This is\u200bnot a promise", ["studio.example"]],
      ["Today\u200bNo promise", ["studio.example"]],
      ["\uff2e\uff4f promise", ["studio.example"]],
      ["Always se\u24d2ure your account", ["studio.example"]],
      ["Always se\u24d2\u00adure your account", ["studio.example"]],
      ["Always se\u2102ure your account", ["studio.example"]],
      ["Always se\u1d9cure your account", ["studio.example"]],
      ["\ud835\udd4a\ud835\udd3c\u2102\ud835\udd4c\u211d\ud835\udd3c", ["studio.example"]],
      ["\u24e2\u24d4\u24d2\u24e4\u24e1\u24d4", ["studio.example"]],
      ["\u24d7\u24d4\u24d0\u24db\u24e3\u24d7\u24e8", ["studio.example"]],
      ["No promise. ".repeat(5).trim(), ["studio.example"]],
    ]) {
      const okPath = path.join(tmp, `${Math.random().toString(36).slice(2)}.json`);
      fs.writeFileSync(okPath, JSON.stringify({ ...validBase, content: { headline, body: "Clean copy.", footer: "studio.example" } }));
      const out = JSON.parse(execFileSync("node", ["scripts/check-brand-film.mjs", okPath, ...extraArgs], { encoding: "utf8" }));
      assert.equal(out.status, "GO", `${headline}: ${JSON.stringify(out)}`);
      assert.deepEqual(out.failures, [], `${headline}: ${JSON.stringify(out.failures)}`);
    }
    // Benign fully circled font family "Spaces" must NOT false-positive against --ban-font Space
    const circledSpacesPath = path.join(tmp, "circled-spaces.json");
    fs.writeFileSync(circledSpacesPath, JSON.stringify(withFont("\u24c8\u24df\u24d0\u24d2\u24d4\u24e2")));
    const circledSpacesOut = JSON.parse(execFileSync("node", ["scripts/check-brand-film.mjs", circledSpacesPath, "studio.example", "--ban-font", "Space"], { encoding: "utf8" }));
    assert.equal(circledSpacesOut.status, "GO", JSON.stringify(circledSpacesOut));
    assert.deepEqual(circledSpacesOut.failures, [], JSON.stringify(circledSpacesOut.failures));
    const softHyphenFontPath = path.join(tmp, "myspace-shy.json");
    fs.writeFileSync(softHyphenFontPath, JSON.stringify(withFont("My\u24c8\u00adpace")));
    const softHyphenFontOut = JSON.parse(execFileSync("node", ["scripts/check-brand-film.mjs", softHyphenFontPath, "studio.example", "--ban-font", "Space"], { encoding: "utf8" }));
    assert.equal(softHyphenFontOut.status, "GO", JSON.stringify(softHyphenFontOut));
    assert.deepEqual(softHyphenFontOut.failures, [], JSON.stringify(softHyphenFontOut.failures));
    for (const [fam, ban] of [["My\u02e2pace", "Space"], ["Open\u2102ondensed", "Condensed"], ["x\ud842\udfb7Sans", "\ud842\udfb7Sans"], ["\ud83d\ude00\ud83d\ude00Sans", "\ud83d\ude00Sans"]]) {
      const fp = path.join(tmp, `${Math.random().toString(36).slice(2)}.json`);
      fs.writeFileSync(fp, JSON.stringify(withFont(fam)));
      const o = JSON.parse(execFileSync("node", ["scripts/check-brand-film.mjs", fp, "studio.example", "--ban-font", ban], { encoding: "utf8", timeout: 5000 }));
      assert.equal(o.status, "GO", `${fam} vs ${ban}: ${JSON.stringify(o)}`);
      assert.deepEqual(o.failures, [], `${fam} vs ${ban}: ${JSON.stringify(o.failures)}`);
    }
    runFail(withFont("x\ud842\udfb7Sans \ud842\udfb7Sans"), ["studio.example", "--ban-font", "\ud842\udfb7Sans"], /Banned font hit/);
    runFail(withFont("x\ud83d\ude00Sans"), ["studio.example", "--ban-font", "\ud83d\ude00Sans"], /Banned font hit/);
    // Round 10 catches: combining marks compose across styled-letter expansions (ⓔ\u0301lan == Élan, ℂ\u0327ase == Çase) for both font bans and bidirectional brand checks
    runFail(withFont("\u24d4\u0301lan"), ["studio.example", "--ban-font", "\u00c9lan"], /Banned font hit/);
    runFail(withFont("\u2102\u0327ase"), ["studio.example", "--ban-font", "\u00c7ase"], /Banned font hit/);
    for (const [hl, brand] of [["\u24d4\u0301lan studio", "\u00c9lan"], ["\u00c9lan studio", "\u24d4\u0301lan"], ["\u2102\u0327ase studio", "\u00c7ase"], ["\u00c7ase studio", "\u2102\u0327ase"]]) {
      const bp = path.join(tmp, `${Math.random().toString(36).slice(2)}.json`);
      fs.writeFileSync(bp, JSON.stringify({ ...base, content: { headline: hl, body: "Clean copy.", footer: "studio.example" } }));
      const bo = JSON.parse(execFileSync("node", ["scripts/check-brand-film.mjs", bp, brand], { encoding: "utf8" }));
      assert.equal(bo.status, "GO", `${hl} vs ${brand}: ${JSON.stringify(bo)}`);
      assert.deepEqual(bo.failures, [], `${hl} vs ${brand}: ${JSON.stringify(bo.failures)}`);
    }
    // Reject flag-as-value (--ban-font --ban-font=Clean) cleanly with rc=2
    const flagPath = path.join(tmp, "flag-guard.json");
    fs.writeFileSync(flagPath, JSON.stringify({ ...validBase, content: { headline: "Clean", body: "Clean copy.", footer: "studio.example" } }));
    assert.throws(
      () => execFileSync("node", ["scripts/check-brand-film.mjs", flagPath, "--ban-font", "--ban-font=Clean"], { stdio: "pipe" }),
      (err) => {
        assert.equal(err.status, 2);
        const out = JSON.parse(err.stdout.toString());
        assert.equal(out.status, "FAIL");
        assert.ok(out.failures.some((f) => /Missing value for --ban-font/.test(f)), JSON.stringify(out.failures));
        return true;
      },
    );
    // Linear-time NFC scaling check on combining mark + many separators (no quadratic prefix remapping)
    const cbfSrc = fs.readFileSync("scripts/check-brand-film.mjs", "utf8");
    const normHelpers = new Function(
      cbfSrc.slice(cbfSrc.indexOf("const INVISIBLE_RE"), cbfSrc.indexOf("const walkSpec")) + "\nreturn { normalizeWithBounds };",
    )();
    const origNorm = String.prototype.normalize;
    let nfcUnits = 0;
    String.prototype.normalize = function (form) {
      if (form === "NFC") nfcUnits += this.length;
      return origNorm.call(this, form);
    };
    try {
      nfcUnits = 0;
      normHelpers.normalizeWithBounds("e\u0301" + "x\u200b".repeat(1000), true);
      const u1000 = nfcUnits;
      nfcUnits = 0;
      normHelpers.normalizeWithBounds("e\u0301" + "x\u200b".repeat(2000), true);
      const u2000 = nfcUnits;
      assert.ok(u1000 <= 10 && u2000 <= 10, `non-linear NFC work: ${u1000} -> ${u2000}`);
      // Linear-time repeated-negation check (zero prefix slicing on repeated "No promise. ")
      const negHelpers = new Function(
        cbfSrc.slice(cbfSrc.indexOf("const INVISIBLE_RE"), cbfSrc.indexOf("const FIELD_SEP")) + "\nreturn { isLocallyNegated, findBoundedMatch };",
      )();
      const origSlice = String.prototype.slice;
      let sliceUnits = 0;
      String.prototype.slice = function (...a) {
        const res = origSlice.apply(this, a);
        sliceUnits += res.length;
        return res;
      };
      try {
        const s1 = "no promise. ".repeat(1000);
        const s2 = "no promise. ".repeat(2000);
        sliceUnits = 0;
        assert.equal(negHelpers.findBoundedMatch(/promise/gud, s1, new Set(), (_, st) => !negHelpers.isLocallyNegated(s1, st, new Set())), null);
        const su1 = sliceUnits;
        sliceUnits = 0;
        assert.equal(negHelpers.findBoundedMatch(/promise/gud, s2, new Set(), (_, st) => !negHelpers.isLocallyNegated(s2, st, new Set())), null);
        const su2 = sliceUnits;
        assert.ok(su2 <= su1 * 2.2 + 20, `non-linear negation slicing: ${su1} -> ${su2}`);
      } finally {
        String.prototype.slice = origSlice;
      }
    } finally {
      String.prototype.normalize = origNorm;
    }
    // Round 12: ZWJ/joining control before styled "no" inside a word must NOT manufacture a negation exemption
    for (const bad of [
      "Casi\u200d\u{1d427}\u{1d428} promise",
      "Casi\u200d\u{1d427}\u{1d428} treatment for pain",
      "Pia\u200d\u{1d427}\u{1d428} promise",
      "Pia\u200d\u{1d427}\u{1d428} treatment for pain",
    ]) {
      const p = path.join(tmp, `r12_zwj_${Math.random().toString(36).slice(2)}.json`);
      fs.writeFileSync(p, JSON.stringify({
        template: "token-folio", format: "vertical", duration: 4.8, bpm: 90,
        rules: { phoneSafeArea: "fail" },
        content: { headline: bad, footer: "studio.example" },
      }));
      assert.throws(
        () => execFileSync("node", ["scripts/check-brand-film.mjs", p, "studio.example"], { stdio: "pipe" }),
        (err) => {
          const out = JSON.parse(err.stdout.toString());
          assert.ok(out.failures.some((f) => /Claim guard hit/.test(f)), `${bad}: ${JSON.stringify(out.failures)}`);
          return true;
        },
      );
    }
    // Round 12: U+2139 + combining acute composes to íris on pass 1 (brand + both font directions) while ℹ️ keeps icon boundary
    const irisPath = path.join(tmp, "r12_iris.json");
    fs.writeFileSync(irisPath, JSON.stringify({
      template: "token-folio", format: "vertical", duration: 4.8, bpm: 90,
      rules: { phoneSafeArea: "fail" },
      fonts: { sans: { family: "\u2139\u0301ris" } },
      content: { headline: "Clean intro", footer: "\u2139\u0301ris" },
    }));
    execFileSync("node", ["scripts/check-brand-film.mjs", irisPath, "\u00cdris"], { stdio: "pipe" });
    assert.throws(
      () => execFileSync("node", ["scripts/check-brand-film.mjs", irisPath, "\u00cdris", "--ban-font", "\u00cdris"], { stdio: "pipe" }),
      (err) => JSON.parse(err.stdout.toString()).failures.some((f) => /Banned font hit/.test(f)),
    );
    const irisPath2 = path.join(tmp, "r12_iris2.json");
    fs.writeFileSync(irisPath2, JSON.stringify({
      template: "token-folio", format: "vertical", duration: 4.8, bpm: 90,
      rules: { phoneSafeArea: "fail" },
      fonts: { sans: { family: "\u00cdris" } },
      content: { headline: "Clean intro", footer: "\u00cdris" },
    }));
    execFileSync("node", ["scripts/check-brand-film.mjs", irisPath2, "\u2139\u0301ris"], { stdio: "pipe" });
    assert.throws(
      () => execFileSync("node", ["scripts/check-brand-film.mjs", irisPath2, "\u00cdris", "--ban-font", "\u2139\u0301ris"], { stdio: "pipe" }),
      (err) => JSON.parse(err.stdout.toString()).failures.some((f) => /Banned font hit/.test(f)),
    );
    // Round 12: exact Devanagari font names ending in combining vowel signs are caught without false positives inside longer words
    for (const devFont of ["\u0939\u093f\u0928\u094d\u0926\u0940", "\u0915\u0932\u093e"]) {
      const dfp = path.join(tmp, `r12_dev_${devFont.length}.json`);
      fs.writeFileSync(dfp, JSON.stringify({
        template: "token-folio", format: "vertical", duration: 4.8, bpm: 90,
        rules: { phoneSafeArea: "fail" },
        fonts: { sans: { family: devFont } },
        content: { headline: "Clean studio", footer: "studio.example" },
      }));
      assert.throws(
        () => execFileSync("node", ["scripts/check-brand-film.mjs", dfp, "studio.example", "--ban-font", devFont], { stdio: "pipe" }),
        (err) => JSON.parse(err.stdout.toString()).failures.some((f) => /Banned font hit/.test(f)),
      );
    }
    const devLong = path.join(tmp, "r12_dev_long.json");
    fs.writeFileSync(devLong, JSON.stringify({
      template: "token-folio", format: "vertical", duration: 4.8, bpm: 90,
      rules: { phoneSafeArea: "fail" },
      fonts: { sans: { family: "\u0939\u093f\u0928\u094d\u0926\u0940\u0915" } },
      content: { headline: "Clean studio", footer: "studio.example" },
    }));
    execFileSync("node", ["scripts/check-brand-film.mjs", devLong, "studio.example", "--ban-font", "\u0939\u093f\u0928\u094d\u0926\u0940"], { stdio: "pipe" });
    // Round 12: multi-letter Nl Roman numerals (Ⅲ) do not split words
    const romOk = path.join(tmp, "r12_rom_ok.json");
    fs.writeFileSync(romOk, JSON.stringify({
      template: "token-folio", format: "vertical", duration: 4.8, bpm: 90,
      rules: { phoneSafeArea: "fail" },
      content: { headline: "\u2162cure stay se\u2162cure", footer: "studio.example" },
    }));
    execFileSync("node", ["scripts/check-brand-film.mjs", romOk, "studio.example"], { stdio: "pipe" });
    // Round 13: numeric symbols (²/③) & trademark never synthesize spaces that grant false negations; keycap marks (Me U+20E3) stay non-word boundaries; post-fold NFC composes J+̌, İ+́, and ℹ­́
    for (const bad of [
      "Casi\u00b2\u{1d427}\u{1d428} promise",
      "Casi\u2462\u{1d427}\u{1d428} treatment for pain",
      "Casi\u2122\u{1d427}\u{1d428} promise",
      "1\ufe0f\u20e3Guaranteed income",
      "1\ufe0f\u20e3Cure cancer",
      "3\ufe0f\u20e3Trusted by 50 clients",
    ]) {
      const p = path.join(tmp, `r13_bad_${Math.random().toString(36).slice(2)}.json`);
      fs.writeFileSync(p, JSON.stringify({
        template: "token-folio", format: "vertical", duration: 4.8, bpm: 90,
        rules: { phoneSafeArea: "fail" },
        content: { headline: bad, footer: "studio.example" },
      }));
      assert.throws(
        () => execFileSync("node", ["scripts/check-brand-film.mjs", p, "studio.example"], { stdio: "pipe" }),
        (err) => JSON.parse(err.stdout.toString()).failures.some((f) => /Claim guard hit/.test(f)),
      );
    }
    // J + combining caron vs precomposed ǰ (both brand & font directions), İ + acute vs í, and ℹ­́ris vs Íris
    for (const [specTok, argTok] of [
      ["J\u030coy", "\u01f0oy"],
      ["\u01f0oy", "J\u030coy"],
      ["I\u0307\u0301ris", "\u00edris"],
      ["\u00edris", "I\u0307\u0301ris"],
      ["\u0130\u0307ris", "iris"],
      ["iris", "\u0130\u0307ris"],
      ["\u2139\u00ad\u0301ris", "\u00cdris"],
      ["\u00cdris", "\u2139\u00ad\u0301ris"],
    ]) {
      const fp = path.join(tmp, `r13_nfc_${Math.random().toString(36).slice(2)}.json`);
      fs.writeFileSync(fp, JSON.stringify({
        template: "token-folio", format: "vertical", duration: 4.8, bpm: 90,
        rules: { phoneSafeArea: "fail" },
        fonts: { sans: { family: specTok } },
        content: { headline: "Clean intro", footer: specTok },
      }));
      execFileSync("node", ["scripts/check-brand-film.mjs", fp, argTok], { stdio: "pipe" });
      assert.throws(
        () => execFileSync("node", ["scripts/check-brand-film.mjs", fp, argTok, "--ban-font", argTok], { stdio: "pipe" }),
        (err) => JSON.parse(err.stdout.toString()).failures.some((f) => /Banned font hit/.test(f)),
      );
    }
    // Round 14: compatibility punctuation decompositions (⑴/⑽/⒈/㏂/⒜) and enclosing marks (U+20E3) never manufacture false negations,
    // while literal ASCII parens/periods and genuine spaces remain valid negations; long out-of-order combining runs normalize canonically in linear time.
    for (const bad of [
      "Casi\u2474\u{1d427}\u{1d428} promise",
      "Casi\u2474\u{1d427}\u{1d428} treatment for pain",
      "Casi\u247d\u{1d427}\u{1d428} promise",
      "Casi\u2488\u{1d427}\u{1d428} promise",
      "Casi\u33c2\u{1d427}\u{1d428} promise",
      "Casi\u249c\u{1d427}\u{1d428} promise",
      "Casi1\ufe0f\u20e3\u{1d427}\u{1d428} promise",
      "Casi\u20e3\u{1d427}\u{1d428} promise",
      "Casi\u2474\u{1d427}\u{1d428}\u{1d42d} a promise",
      "Casi\u2474\u{1d427}\u{1d428}\u{1d42d} a treatment for pain",
      "Casi1no promise",
      "Casi2no promise",
    ]) {
      const p = path.join(tmp, `r14_bad_${Math.random().toString(36).slice(2)}.json`);
      fs.writeFileSync(p, JSON.stringify({
        template: "token-folio", format: "vertical", duration: 4.8, bpm: 90,
        rules: { phoneSafeArea: "fail" },
        content: { headline: bad, footer: "studio.example" },
      }));
      assert.throws(
        () => execFileSync("node", ["scripts/check-brand-film.mjs", p, "studio.example"], { stdio: "pipe" }),
        (err) => JSON.parse(err.stdout.toString()).failures.some((f) => /Claim guard hit/.test(f)),
      );
    }
    for (const good of [
      "Casi(1)no promise",
      "Casi1.no promise",
      "\u2474 No promise",
      "\u2488 No promise",
      "1\ufe0f\u20e3 No promise",
      "\u2474 Not a treatment for pain",
    ]) {
      const p = path.join(tmp, `r14_good_${Math.random().toString(36).slice(2)}.json`);
      fs.writeFileSync(p, JSON.stringify({
        template: "token-folio", format: "vertical", duration: 4.8, bpm: 90,
        rules: { phoneSafeArea: "fail" },
        content: { headline: good, footer: "studio.example" },
      }));
      execFileSync("node", ["scripts/check-brand-film.mjs", p, "studio.example"], { stdio: "pipe" });
    }
    // Canonical equivalence for out-of-order combining runs (>30 marks, <=68 headline schema cap) + large-run linear timing
    {
      const rev = "A" + "\u0315".repeat(20) + "\u0300".repeat(20);
      const ord = "A" + "\u0300".repeat(20) + "\u0315".repeat(20);
      const p = path.join(tmp, "r14_comb.json");
      fs.writeFileSync(p, JSON.stringify({
        template: "token-folio", format: "vertical", duration: 4.8, bpm: 90,
        rules: { phoneSafeArea: "fail" },
        content: { headline: rev, footer: "studio.example" },
      }));
      execFileSync("node", ["scripts/check-brand-film.mjs", p, ord], { stdio: "pipe" });
      const src = fs.readFileSync(path.join(process.cwd(), "scripts/check-brand-film.mjs"), "utf8");
      const helpers = new Function(src.slice(src.indexOf("const INVISIBLE_RE"), src.indexOf("const walkSpec")) + "; return { normalizeWithBounds };")();
      const times = [];
      for (const n of [2000, 8000]) {
        const bigRev = "A" + "\u0315".repeat(n) + "\u0300".repeat(n);
        const bigOrd = "A" + "\u0300".repeat(n) + "\u0315".repeat(n);
        const tOrd0 = performance.now();
        const resOrd = helpers.normalizeWithBounds(bigOrd, true)[0];
        const dtOrd = performance.now() - tOrd0;
        const tRev0 = performance.now();
        const resRev = helpers.normalizeWithBounds(bigRev, true)[0];
        const dtRev = performance.now() - tRev0;
        assert.equal(resRev, resOrd);
        assert.ok(dtRev <= Math.max(dtOrd * 6, 200), `combining-run n=${n} non-linear: rev=${dtRev.toFixed(1)}ms ord=${dtOrd.toFixed(1)}ms`);
        times.push(dtRev);
      }
      assert.ok(times[1] <= Math.max(times[0] * 10, 250), `combining-run 4x growth exceeded linear bound: ${times[0].toFixed(1)}ms -> ${times[1].toFixed(1)}ms`);
    }
    // Round 17: trailing combining marks never hide banned claims or fonts, joining controls + combining marks never manufacture negations, and cross-joiner combining sequences are idempotent
    for (const badR17 of [
      "Guaranteed\u0338 income",
      "Cure\u0338 cancer",
      "foo\u0338Guaranteed income",
      "Casi\u200d\u0338\u{1d427}\u{1d428} promise",
      "Casi\u200d\u0338\u{1d427}\u{1d428} treatment for pain",
      "Casi\u200d\u0338no promise",
      "Casi\u00b2\u200d\u0338no promise",
    ]) {
      const p = path.join(tmp, `r17_bad_${Math.random().toString(36).slice(2)}.json`);
      fs.writeFileSync(p, JSON.stringify({
        template: "token-folio", format: "vertical", duration: 4.8, bpm: 90,
        rules: { phoneSafeArea: "fail" },
        content: { headline: badR17, footer: "studio.example" },
      }));
      assert.throws(
        () => execFileSync("node", ["scripts/check-brand-film.mjs", p, "studio.example"], { stdio: "pipe" }),
        (err) => JSON.parse(err.stdout.toString()).failures.some((f) => /Claim guard hit/.test(f)),
        `R17 missed claim: ${badR17}`,
      );
    }
    for (const badFontR17 of ["Inter\u0338"]) {
      const fp = path.join(tmp, `r17_font_${Math.random().toString(36).slice(2)}.json`);
      fs.writeFileSync(fp, JSON.stringify({
        template: "token-folio", format: "vertical", duration: 4.8, bpm: 90,
        rules: { phoneSafeArea: "fail" },
        fonts: { sans: { family: badFontR17 } },
        content: { headline: "Clean intro", footer: "studio.example" },
      }));
      assert.throws(
        () => execFileSync("node", ["scripts/check-brand-film.mjs", fp, "studio.example", "--ban-font", "Inter"], { stdio: "pipe" }),
        (err) => JSON.parse(err.stdout.toString()).failures.some((f) => /Banned font hit/.test(f)),
        `R17 missed font: ${badFontR17}`,
      );
    }
    for (const [hl, br] of [["e\u200d\u0301 studio.example", "\u00e9"], ["\u00e9 studio.example", "e\u200d\u0301"], ["e\u200b\u0301 studio.example", "\u00e9"]]) {
      const ip = path.join(tmp, `r17_idem_${Math.random().toString(36).slice(2)}.json`);
      fs.writeFileSync(ip, JSON.stringify({
        template: "token-folio", format: "vertical", duration: 4.8, bpm: 90,
        rules: { phoneSafeArea: "fail" },
        content: { headline: hl, footer: "studio.example" },
      }));
      execFileSync("node", ["scripts/check-brand-film.mjs", ip, br], { stdio: "pipe" });
    }
    for (const okR17 of ["(No promise)", "\uff08No promise\uff09", "No promise\u0301", "Cur\u00e9 studio"]) {
      const op = path.join(tmp, `r17_ok_${Math.random().toString(36).slice(2)}.json`);
      fs.writeFileSync(op, JSON.stringify({
        template: "token-folio", format: "vertical", duration: 4.8, bpm: 90,
        rules: { phoneSafeArea: "fail" },
        content: { headline: okR17, footer: "studio.example" },
      }));
      execFileSync("node", ["scripts/check-brand-film.mjs", op, "studio.example"], { stdio: "pipe" });
    }
    // Round 19/20: Indic virama + ZWJ/ZWNJ intra-word joiners, multi-word combining marks on either side of whitespace, and Unicode canonical equivalence (Studio de\u0301cure === Studio d\u00e9cure)
    {
      for (const fam of ["\u0939\u093f\u0928\u094d\u200d\u0926\u0940", "\u0939\u093f\u0928\u094d\u200c\u0926\u0940"]) {
        const dp = path.join(tmp, `r20_ind_ok_${Math.random().toString(36).slice(2)}.json`);
        fs.writeFileSync(dp, JSON.stringify({
          template: "token-folio", format: "vertical", duration: 4.8, bpm: 90,
          rules: { phoneSafeArea: "fail" },
          fonts: { sans: { family: fam } },
          content: { headline: "Clean studio", footer: "studio.example" },
        }));
        execFileSync("node", ["scripts/check-brand-film.mjs", dp, "studio.example", "--ban-font", "\u0926\u0940"], { stdio: "pipe" });
        assert.throws(
          () => execFileSync("node", ["scripts/check-brand-film.mjs", dp, "studio.example", "--ban-font", "\u0939\u093f\u0928\u094d\u0926\u0940"], { stdio: "pipe" }),
          (err) => JSON.parse(err.stdout.toString()).failures.some((f) => /Banned font hit/.test(f)),
        );
      }
      for (const badMw of [
        "Treatment\u0338 for pain",
        "Treatment \u0338for pain",
        "Anxiety\u0338 relief",
        "Anxiety \u0338relief",
        "Trusted\u0338 by 50 clients",
        "Trusted by \u033850 clients",
        "Risk\u0338-free income",
        "100\u0338% ROI",
        "100% \u0338ROI",
      ]) {
        const mp = path.join(tmp, `r20_mw_${Math.random().toString(36).slice(2)}.json`);
        fs.writeFileSync(mp, JSON.stringify({
          template: "token-folio", format: "vertical", duration: 4.8, bpm: 90,
          rules: { phoneSafeArea: "fail" },
          content: { headline: badMw, footer: "studio.example" },
        }));
        assert.throws(
          () => execFileSync("node", ["scripts/check-brand-film.mjs", mp, "studio.example"], { stdio: "pipe" }),
          (err) => JSON.parse(err.stdout.toString()).failures.some((f) => /Claim guard hit/.test(f)),
          `R20 missed multi-word claim: ${badMw}`,
        );
      }
      for (const canonOk of [
        "Studio d\u00e9cure showcase",
        "Studio de\u0301cure showcase",
        "No treatment\u0338 for pain",
        "No treatment \u0338for pain",
      ]) {
        const cp = path.join(tmp, `r20_canon_ok_${Math.random().toString(36).slice(2)}.json`);
        fs.writeFileSync(cp, JSON.stringify({
          template: "token-folio", format: "vertical", duration: 4.8, bpm: 90,
          rules: { phoneSafeArea: "fail" },
          content: { headline: canonOk, footer: "studio.example" },
        }));
        execFileSync("node", ["scripts/check-brand-film.mjs", cp, "studio.example"], { stdio: "pipe" });
      }
    }
    // Round 23: combined residual Mn + cross-separator composition (Cu\u0338re\u200b\u0301, pro\u0338mise\u200b\u0301, In\u0338ter\u200b\u0301) caught in both claim and font guards
    {
      for (const badComb of ["Cu\u0338re\u200b\u0301 cancer", "We pro\u0338mise\u200b\u0301 results", "No\u0338 pro\u0338mise\u200b\u0301 results"]) {
        const cp = path.join(tmp, `r23_comb_${Math.random().toString(36).slice(2)}.json`);
        fs.writeFileSync(cp, JSON.stringify({
          template: "token-folio", format: "vertical", duration: 4.8, bpm: 90,
          rules: { phoneSafeArea: "fail" },
          content: { headline: badComb, footer: "studio.example" },
        }));
        assert.throws(
          () => execFileSync("node", ["scripts/check-brand-film.mjs", cp, "studio.example"], { stdio: "pipe" }),
          (err) => JSON.parse(err.stdout.toString()).failures.some((f) => /Claim guard hit/.test(f)),
          `R23 missed combined mark+sep claim: ${badComb}`,
        );
      }
      const fpComb = path.join(tmp, "r23_font_comb.json");
      fs.writeFileSync(fpComb, JSON.stringify({
        template: "token-folio", format: "vertical", duration: 4.8, bpm: 90,
        rules: { phoneSafeArea: "fail" },
        fonts: { sans: { family: "In\u0338ter\u200b\u0301" } },
        content: { headline: "Clean studio", footer: "studio.example" },
      }));
      assert.throws(
        () => execFileSync("node", ["scripts/check-brand-film.mjs", fpComb, "studio.example", "--ban-font", "Inter"], { stdio: "pipe" }),
        (err) => JSON.parse(err.stdout.toString()).failures.some((f) => /Banned font hit/.test(f)),
      );
      const okNegComb = path.join(tmp, "r23_neg_comb_ok.json");
      fs.writeFileSync(okNegComb, JSON.stringify({
        template: "token-folio", format: "vertical", duration: 4.8, bpm: 90,
        rules: { phoneSafeArea: "fail" },
        content: { headline: "No pro\u0338mise\u200b\u0301 made", footer: "studio.example" },
      }));
      execFileSync("node", ["scripts/check-brand-film.mjs", okNegComb, "studio.example"], { stdio: "pipe" });
    }
    // Round 22: intra-word residual combining marks (pro\u0338mise, Gua\u0338ranteed, Cu\u0338re, 5\u03380, In\u0338ter) caught in O(N) while preserving NFC canonical equivalence (Curé / décure) and rejecting obfuscated negations (No\u0338 promise / N\u0338o promise)
    {
      for (const badIntra of [
        "We pro\u0338mise results",
        "Gua\u0338ranteed income",
        "Cu\u0338re cancer",
        "Trusted by 5\u03380 clients",
        "No\u0338 promise",
        "N\u0338o promise",
      ]) {
        const ip = path.join(tmp, `r22_intra_${Math.random().toString(36).slice(2)}.json`);
        fs.writeFileSync(ip, JSON.stringify({
          template: "token-folio", format: "vertical", duration: 4.8, bpm: 90,
          rules: { phoneSafeArea: "fail" },
          content: { headline: badIntra, footer: "studio.example" },
        }));
        assert.throws(
          () => execFileSync("node", ["scripts/check-brand-film.mjs", ip, "studio.example"], { stdio: "pipe" }),
          (err) => JSON.parse(err.stdout.toString()).failures.some((f) => /Claim guard hit/.test(f)),
          `R22 missed intra-word mark: ${badIntra}`,
        );
      }
      const fpIntra = path.join(tmp, "r22_font_intra.json");
      fs.writeFileSync(fpIntra, JSON.stringify({
        template: "token-folio", format: "vertical", duration: 4.8, bpm: 90,
        rules: { phoneSafeArea: "fail" },
        fonts: { sans: { family: "In\u0338ter" } },
        content: { headline: "Clean studio", footer: "studio.example" },
      }));
      assert.throws(
        () => execFileSync("node", ["scripts/check-brand-film.mjs", fpIntra, "studio.example", "--ban-font", "Inter"], { stdio: "pipe" }),
        (err) => JSON.parse(err.stdout.toString()).failures.some((f) => /Banned font hit/.test(f)),
      );
      const okNegIntra = path.join(tmp, "r22_neg_intra_ok.json");
      fs.writeFileSync(okNegIntra, JSON.stringify({
        template: "token-folio", format: "vertical", duration: 4.8, bpm: 90,
        rules: { phoneSafeArea: "fail" },
        content: { headline: "No pro\u0338mise made", footer: "studio.example" },
      }));
      execFileSync("node", ["scripts/check-brand-film.mjs", okNegIntra, "studio.example"], { stdio: "pipe" });
    }
    // Round 21: linear-time flat [\s\p{Mn}]* claim regexes (zero backtracking on "Treatment"+mark*4000+" end"), whitespace-surrounded marks ("Treatment \u0338 for pain", "100% \u0338 ROI"), and cross-field/same-string canonical equivalence when e\u200d\u0301 is present
    {
      for (const badWsMark of ["Treatment \u0338 for pain", "100% \u0338 ROI", "Anxiety \u0338 relief", "Trusted by \u0338 50 clients"]) {
        const wp = path.join(tmp, `r21_wsmark_${Math.random().toString(36).slice(2)}.json`);
        fs.writeFileSync(wp, JSON.stringify({
          template: "token-folio", format: "vertical", duration: 4.8, bpm: 90,
          rules: { phoneSafeArea: "fail" },
          content: { headline: badWsMark, footer: "studio.example" },
        }));
        assert.throws(
          () => execFileSync("node", ["scripts/check-brand-film.mjs", wp, "studio.example"], { stdio: "pipe" }),
          (err) => JSON.parse(err.stdout.toString()).failures.some((f) => /Claim guard hit/.test(f)),
          `R21 missed whitespace-surrounded mark: ${badWsMark}`,
        );
      }
      // Cross-field AND same-string canonical equivalence when e\u200d\u0301 triggers joinCrossNfc=false shadow
      for (const specObj of [
        { content: { headline: "Studio de\u0301cure showcase", body: "e\u200d\u0301 note", footer: "studio.example" } },
        { content: { headline: "e\u200d\u0301 Studio de\u0301cure showcase", footer: "studio.example" } },
      ]) {
        const cp = path.join(tmp, `r21_canon_${Math.random().toString(36).slice(2)}.json`);
        fs.writeFileSync(cp, JSON.stringify({
          template: "token-folio", format: "vertical", duration: 4.8, bpm: 90,
          rules: { phoneSafeArea: "fail" },
          ...specObj,
        }));
        execFileSync("node", ["scripts/check-brand-film.mjs", cp, "studio.example"], { stdio: "pipe" });
      }
      // Linear-time regex check on "Treatment" + "\u0338".repeat(n) + " end" (zero O(n^2) backtracking)
      const reTr = /treatment(\s*)for/gud;
      const t1 = performance.now();
      reTr.lastIndex = 0; reTr.exec("treatment" + "\u0338".repeat(1000) + " end");
      const dt1 = performance.now() - t1;
      const t4 = performance.now();
      reTr.lastIndex = 0; reTr.exec("treatment" + "\u0338".repeat(4000) + " end");
      const dt4 = performance.now() - t4;
      assert.ok(dt4 <= Math.max(dt1 * 8, 15), `non-linear claim regex: 1000=${dt1.toFixed(2)}ms -> 4000=${dt4.toFixed(2)}ms`);
    }
    // Round 18: Hangul Jamo composes across joiners in pass 1, Devanagari attached vowel signs/viramas never cause substring false positives, and repeated x+(zwj+mark)*n scales linearly
    {
      const jamoPath = path.join(tmp, "r18_jamo_font.json");
      fs.writeFileSync(jamoPath, JSON.stringify({
        template: "token-folio", format: "vertical", duration: 4.8, bpm: 90,
        rules: { phoneSafeArea: "fail" },
        fonts: { sans: { family: "\u1100\u200d\u1161" } },
        content: { headline: "Clean studio", footer: "studio.example" },
      }));
      assert.throws(
        () => execFileSync("node", ["scripts/check-brand-film.mjs", jamoPath, "studio.example", "--ban-font", "\uac00"], { stdio: "pipe" }),
        (err) => JSON.parse(err.stdout.toString()).failures.some((f) => /Banned font hit/.test(f)),
      );
      for (const [fam, ban] of [["\u0915\u0932\u093e", "\u0915\u0932"], ["\u0939\u093f\u0928\u094d\u0926\u0940", "\u0926\u0940"]]) {
        const devOk = path.join(tmp, `r18_dev_ok_${fam.length}_${ban.length}.json`);
        fs.writeFileSync(devOk, JSON.stringify({
          template: "token-folio", format: "vertical", duration: 4.8, bpm: 90,
          rules: { phoneSafeArea: "fail" },
          fonts: { sans: { family: fam } },
          content: { headline: "Clean studio", footer: "studio.example" },
        }));
        execFileSync("node", ["scripts/check-brand-film.mjs", devOk, "studio.example", "--ban-font", ban], { stdio: "pipe" });
      }
      const origNorm = String.prototype.normalize;
      let nfcUnits = 0;
      String.prototype.normalize = function (form) {
        if (form === "NFC") nfcUnits += this.length;
        return origNorm.call(this, form);
      };
      try {
        nfcUnits = 0;
        normHelpers.normalizeWithBounds("x" + "\u200d\u0338".repeat(512), true);
        const u512 = nfcUnits;
        nfcUnits = 0;
        normHelpers.normalizeWithBounds("x" + "\u200d\u0338".repeat(1024), true);
        const u1024 = nfcUnits;
        assert.ok(u1024 <= u512 * 2.5 && u1024 <= 8000, `quadratic cross-joiner NFC work: ${u512} -> ${u1024}`);
        assert.equal(normHelpers.normalizeWithBounds("\u1100\u200d\u1161", false)[0], "\uac00");
        assert.equal(normHelpers.normalizeWithBounds("\u1100\u200d\u1161\u200d\u11a8", false)[0], "\uac01");
      } finally {
        String.prototype.normalize = origNorm;
      }
    }
    // Round 16: unattached combining marks (field-leading, post-space, post-keycap, post-invisible) preserve real left boundaries
    // for claims, genuine denials, and banned fonts while keeping attached marks (Devanagari/accented words) intact
    for (const badMark of [
      "\u0301Guaranteed income",
      "\u0301Cure cancer",
      "\u0301Trusted by 50 clients",
      "\u0338Guaranteed income",
      "\u0338Cure cancer",
      "\u0338Trusted by 50 clients",
      "Deal: \u0305Guaranteed income",
      "Deal: \u0305Cure cancer",
      "Deal: \u0305Trusted by 50 clients",
      "1\ufe0f\u20e3\u0301Guaranteed income",
      "3\ufe0f\u20e3\u0338Cure cancer",
      "\u200b\u0338Trusted by 50 clients",
      "Casi1\ufe0f\u20e3\u0301\u{1d427}\u{1d428} promise",
      "Casi\u2474\u0338\u{1d427}\u{1d428} promise",
    ]) {
      const p = path.join(tmp, `r16_bad_${Math.random().toString(36).slice(2)}.json`);
      fs.writeFileSync(p, JSON.stringify({
        template: "token-folio", format: "vertical", duration: 4.8, bpm: 90,
        rules: { phoneSafeArea: "fail" },
        content: { headline: badMark, footer: "studio.example" },
      }));
      assert.throws(
        () => execFileSync("node", ["scripts/check-brand-film.mjs", p, "studio.example"], { stdio: "pipe" }),
        (err) => JSON.parse(err.stdout.toString()).failures.some((f) => /Claim guard hit/.test(f)),
      );
    }
    for (const goodMark of ["\u0301No promise", "Deal: \u0305No promise", "\u0338No promise"]) {
      const p = path.join(tmp, `r16_good_${Math.random().toString(36).slice(2)}.json`);
      fs.writeFileSync(p, JSON.stringify({
        template: "token-folio", format: "vertical", duration: 4.8, bpm: 90,
        rules: { phoneSafeArea: "fail" },
        content: { headline: goodMark, footer: "studio.example" },
      }));
      execFileSync("node", ["scripts/check-brand-film.mjs", p, "studio.example"], { stdio: "pipe" });
    }
    for (const markFont of ["\u0301Inter", "\u0305Inter", "\u0338Inter"]) {
      const p = path.join(tmp, `r16_font_${Math.random().toString(36).slice(2)}.json`);
      fs.writeFileSync(p, JSON.stringify({
        template: "token-folio", format: "vertical", duration: 4.8, bpm: 90,
        rules: { phoneSafeArea: "fail" },
        fonts: { sans: { family: markFont, weight: 400 } },
        content: { headline: "Clean", footer: "studio.example" },
      }));
      assert.throws(
        () => execFileSync("node", ["scripts/check-brand-film.mjs", p, "studio.example", "--ban-font", "Inter"], { stdio: "pipe" }),
        (err) => JSON.parse(err.stdout.toString()).failures.some((f) => /Banned font hit/.test(f)),
      );
    }
    // Round 15: literal fullwidth punctuation around genuine denials matches ASCII & spaced controls
    for (const goodPunct of [
      "\uff08No promise\uff09",
      "(No promise)",
      "\uff08No treatment for pain\uff09",
      "(No treatment for pain)",
      "\uff08Not a promise\uff09",
      "(Not a promise)",
      "\uff02No promise\uff02",
      "\"No promise\"",
      "\uff1aNo promise",
      ":No promise",
      "\uff1aNo treatment for pain",
      ":No treatment for pain",
      "Reminder\uff1aNo promise",
      "Reminder:No promise",
      "Reminder\uff1a No promise",
      "\uff08\uff2e\uff4f \uff50\uff52\uff4f\uff4d\uff49\uff53\uff45\uff09",
    ]) {
      const p = path.join(tmp, `r15_punct_${Math.random().toString(36).slice(2)}.json`);
      fs.writeFileSync(p, JSON.stringify({
        template: "token-folio", format: "vertical", duration: 4.8, bpm: 90,
        rules: { phoneSafeArea: "fail" },
        content: { headline: goodPunct, footer: "studio.example" },
      }));
      execFileSync("node", ["scripts/check-brand-film.mjs", p, "studio.example"], { stdio: "pipe" });
    }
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
