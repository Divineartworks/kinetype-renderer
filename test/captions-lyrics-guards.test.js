import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { autoExposure, loadWords } from "../src/cli/captions.js";
import { distribute } from "../src/cli/lyrics.js";

test("autoExposure returns neutral 1 for zero/negative/non-finite duration", () => {
  assert.equal(autoExposure("/nonexistent.mp4", 0), 1);
  assert.equal(autoExposure("/nonexistent.mp4", -3), 1);
  assert.equal(autoExposure("/nonexistent.mp4", NaN), 1);
  assert.equal(autoExposure("/nonexistent.mp4", Infinity), 1);
});

test("distribute handles punctuation-only and empty-word lines without NaN timestamps", () => {
  const res = distribute([
    { start: 0, end: 1, text: "", words: [] },
    { start: 1, end: 3, text: "... ---", words: [{ text: "..." }, { text: "---" }] },
    { start: 3, end: 5, text: "hello world", words: [{ text: "hello" }, { text: "world" }] },
  ]);
  for (const w of [...res[1].words, ...res[2].words]) {
    assert.ok(Number.isFinite(w.start) && Number.isFinite(w.end));
    assert.ok(w.end >= w.start);
  }
});


test("loadWords skips empty/null/non-finite/inverted timestamps and handles missing end", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kt-words-"));
  try {
    const f = path.join(dir, "w.json");
    fs.writeFileSync(f, JSON.stringify({
      words: [
        { text: "empty-start", start: "", end: 1 },
        { text: "null-start", start: null, end: 1 },
        { text: "neg-start", start: -0.5, end: 1 },
        { text: "bad-end", start: 1, end: "nope" },
        { text: "blank-end", start: 1, end: "" },
        { text: "inverted", start: 2, end: 1 },
        { text: "bool-start", start: true, end: 2 },
        { text: "ok-missing-end", start: 1.5 },
        { text: "ok-str", start: "2.25", end: "2.75" },
      ],
    }));
    const res = loadWords(f);
    assert.deepEqual(res, [
      { text: "ok-missing-end", start: 1.5, end: 1.8 },
      { text: "ok-str", start: 2.25, end: 2.75 },
    ]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
