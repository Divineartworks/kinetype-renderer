// Target-aware screen zoom (S.targetCamera): zoom + pan solved jointly so every scheduled
// target stays wholly on the device screen inside its window; the zoom is lowered only as far
// as that needs; the camera is continuous across window edges. Plus balanced footnote lines.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as S from '../src/kit/x-stage.js';

const geo = { sw: 390, sh: 844, zMin: 1.25, content: { x: 0, y: 0, w: 390, h: 844 } };
const centre = () => ({ cx: 195, cy: 422, z: 1 });

test('no requirement: the base camera passes through unchanged', () => {
  const tc = S.targetCamera(centre, [], geo);
  assert.deepEqual(tc.at(1), { cx: 195, cy: 422, z: 1, capped: false });
});

test('a target near the edge is panned into view without lowering the zoom', () => {
  const box = { x: 8, y: 700, w: 120, h: 40 };
  const tc = S.targetCamera(centre, [{ t0: 1, t1: 2, box }], { ...geo, margin: 12 });
  for (const t of [1, 1.5, 2]) {
    const c = tc.at(t);
    assert.equal(c.z, 1, 'zoom kept (the target fits at the legibility zoom)');
    assert.equal(c.capped, false);
    // the margin is clipped at the content edge (the target hugs the left edge)
    assert.ok(S.camShows(c, { x: 0, y: box.y - 12, w: box.x + box.w + 12, h: box.h + 24 }, geo), `target + margin on screen at ${t}`);
  }
  // before the ramp the base camera is untouched
  assert.deepEqual(tc.at(0.2), { cx: 195, cy: 422, z: 1, capped: false });
});

test('two targets further apart than the zoomed view: zoom lowered just enough, both on screen', () => {
  const a = { x: 10, y: 60, w: 100, h: 30 }, b = { x: 280, y: 780, w: 100, h: 30 };
  const tc = S.targetCamera(() => ({ cx: 195, cy: 422, z: 1.4 }), [{ t0: 0, t1: 3, box: a }, { t0: 1, t1: 3, box: b }], { ...geo, margin: 6 });
  const c = tc.at(2);
  assert.ok(c.capped, 'zoom lowered');
  for (const bx of [a, b]) assert.ok(S.camShows(c, bx, geo), 'each target on screen');
  // "just enough": a slightly larger zoom would lose one of them (the span is the binding constraint)
  const tighter = { ...c, z: c.z * 1.02 };
  assert.ok(![a, b].every((bx) => S.camShows(tighter, { x: bx.x - 6, y: bx.y - 6, w: bx.w + 12, h: bx.h + 12 }, geo)), 'any more zoom hides a target');
  // never below the zoom that shows the whole content
  assert.ok(c.z * geo.zMin >= Math.min(1, 1) - 1e-9);
});

test('targets beyond the whole content: zoom stops at "everything visible", never lower', () => {
  const tc = S.targetCamera(centre, [{ t0: 0, t1: 1, box: { x: 0, y: 0, w: 390, h: 844 } }], { ...geo, margin: 20 });
  const c = tc.at(0.5);
  assert.ok(Math.abs(c.z * geo.zMin - 1) < 1e-9, `zoom ${c.z * geo.zMin} = whole content`);
});

test('continuous across the ramp (no jump entering or leaving a window)', () => {
  const box = { x: 8, y: 760, w: 120, h: 40 };
  const tc = S.targetCamera(centre, [{ t0: 1, t1: 2, box }], geo);
  let prev = tc.at(0);
  for (let t = 1 / 120; t <= 3; t += 1 / 120) {
    const c = tc.at(t);
    assert.ok(Math.abs(c.cx - prev.cx) < 4 && Math.abs(c.cy - prev.cy) < 4 && Math.abs(Math.log(c.z / prev.z)) < 0.02, `step at ${t.toFixed(3)}s`);
    prev = c;
  }
});

test('a wide screen narrower than its content (solo desktop): pans vertically to a low target', () => {
  const g = { sw: 1440, sh: 700, zMin: 1.1, content: { x: 0, y: 0, w: 1440, h: 900 } };
  const box = { x: 200, y: 820, w: 500, h: 50 };
  const tc = S.targetCamera(() => ({ cx: 654, cy: 318, z: 1 }), [{ t0: 0, t1: 1, box }], g);
  const c = tc.at(0.5);
  assert.ok(S.camShows(c, box, g));
  assert.equal(c.capped, false);
});

test('balanceLines: n balanced lines, sentence breaks preferred, word order kept', () => {
  const w = (s) => s.length;
  const t = 'Produktskjerm fra Bygg Vakta - demodata. Gjelder forbrukeroppdrag. Kilde: håndverkertjenesteloven §§ 7, 9 og 33.';
  for (const n of [2, 3]) {
    const lines = S.balanceLines(t, n, w);
    assert.equal(lines.length, n);
    assert.equal(lines.join(' '), t);
    assert.ok(Math.max(...lines.map(w)) <= Math.ceil(t.length / n) + 20, `balanced: ${lines.map(w)}`);
  }
  assert.deepEqual(S.balanceLines('one two', 3, w), ['one two']);
});
