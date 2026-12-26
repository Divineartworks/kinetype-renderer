import test from "node:test";
import assert from "node:assert/strict";
import { layoutQA, beatTimes } from "../src/cli/qa.js";

test("beatTimes guards zero/negative/non-finite bpm, duration, and huge negative beatOffset", () => {
  assert.deepEqual(beatTimes({ bpm: 0 }, { duration: 10 }), []);
  assert.deepEqual(beatTimes({ bpm: -120 }, { duration: 10 }), []);
  assert.deepEqual(beatTimes({ bpm: NaN }, { duration: 10 }), []);
  assert.deepEqual(beatTimes({ bpm: 120, beatOffset: NaN }, { duration: 10 }), []);
  assert.deepEqual(beatTimes({ bpm: 120 }, { duration: Infinity }), []);
  assert.deepEqual(beatTimes({ bpm: 120 }, { duration: 0 }), []);
  // Huge negative beatOffset must not hang or emit negative timestamps
  const neg = beatTimes({ bpm: 120, beatOffset: -1000000 }, { duration: 2 });
  assert.deepEqual(neg, [0, 0.5, 1, 1.5]);
  // Non-finite audio beats filtered out
  assert.deepEqual(beatTimes({ audio: { beats: [-1, NaN, 0.25, 1.5, 5] } }, { duration: 2 }), [0.25, 1.5]);
});

test("layoutQA does not mask low-contrast readable text sharing a label with decorative text", () => {
  const info = {
    width: 1080, height: 1920, fps: 30, duration: 5,
    qa: {
      texts: [
        { label: "Caption", decorative: true, fg: "#222222", bg: "#262626", size: 20, box: { x0: 100, y0: 400, x1: 400, y1: 440 } },
        { label: "Caption", decorative: false, fg: "#222222", bg: "#262626", size: 20, box: { x0: 100, y0: 500, x1: 400, y1: 540 } },
      ],
      hits: [], warnings: [],
    },
  };
  const res = layoutQA(info, {});
  const c = res.checks.find((x) => x.id === "contrast");
  assert.equal(c.status, "fail");
  assert.equal(c.data.length, 2);
});

test("layoutQA beat-coverage guards fps=0 without crashing or matching Infinity", () => {
  const info = { width: 1080, height: 1920, fps: 0, duration: 2, qa: { texts: [], hits: [{ t: 1.9 }], warnings: [] } };
  const res = layoutQA(info, { bpm: 60, rules: { beatCoverage: { dense: 2, then: 0 } } });
  const bc = res.checks.find((x) => x.id === "beat-coverage");
  assert.equal(bc.status, "fail");
  assert.equal(bc.data.length, 2);
});
