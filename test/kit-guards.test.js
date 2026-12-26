import test from "node:test";
import assert from "node:assert/strict";
import { BeatGrid } from "../src/kit/beat.js";
import { scrambleChar } from "../src/kit/fx.js";

test("BeatGrid deduplicates identical timestamps and drops non-finite beats", () => {
  const g = new BeatGrid({ beats: [1.0, NaN, 1.0, 2.0, Infinity, 1.5, 1.5] });
  assert.deepEqual(g.beats, [1.0, 1.5, 2.0]);
  assert.equal(g.bpm, 120);
  assert.equal(g.b(1.25), 0.5);
  assert.ok(Number.isFinite(g.b(1.0)));
  assert.ok(Number.isFinite(g.pulse(1.25)));
});

test("BeatGrid falls back safely on all-duplicate beats or invalid bpm", () => {
  const gDup = new BeatGrid({ beats: [1.0, 1.0, 1.0], bpm: 100 });
  assert.equal(gDup.beats, null);
  assert.equal(gDup.bpm, 100);
  const gBad = new BeatGrid({ bpm: -90, offset: NaN });
  assert.equal(gBad.bpm, 120);
  assert.equal(gBad.offset, 0);
});

test("scrambleChar never returns undefined on negative t", () => {
  for (let i = 0; i < 40; i++) {
    const ch = scrambleChar(42, i, "A", -0.5, 2);
    assert.equal(typeof ch, "string");
    assert.equal(ch.length, 1);
  }
});
