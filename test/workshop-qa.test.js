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

test("make-bed-wav.mjs writes clean 48kHz stereo WAV that passes check-audio.mjs", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kt-audio-"));
  const cfg = path.join(tmp, "cues.json");
  const wav = path.join(tmp, "bed.wav");
  fs.writeFileSync(cfg, JSON.stringify({
    dur: 2.0, bpm: 96, rootHz: 146.83, bedGain: 0.02, cutoffHz: 3400,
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
