import test from "node:test";
import assert from "node:assert/strict";
import { autoExposure } from "../src/cli/captions.js";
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
