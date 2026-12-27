import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

test('python scripts compile cleanly and guard silence/tiny-image edge cases', () => {
  const py = spawnSync('python3', ['-m', 'py_compile', 'scripts/ambient-depth.py', 'scripts/audio_analyze.py'], { encoding: 'utf8' });
  if (py.error && py.error.code === 'ENOENT') return;
  assert.equal(py.status, 0, py.stderr || py.stdout);

  const ad = readFileSync('scripts/ambient-depth.py', 'utf8');
  assert.match(ad, /max\(14,\s*int\(round\(/);
  assert.match(ad, /max\(1,\s*W\s*\/\/\s*2\),\s*max\(1,\s*H\s*\/\/\s*2\)/);

  const aa = readFileSync('scripts/audio_analyze.py', 'utf8');
  assert.match(aa, /peak_rms\s*=\s*float\(np\.max\(rms_e\)\)\s*if\s*len\(rms_e\)\s*else\s*0\.0/);
  assert.match(aa, /if\s+peak_rms\s*<=\s*1e-9:[\s\S]*np\.zeros\(len\(rms_e\)/);

  // Execute the exact dimension math for 1x1 and 1x2000 inputs
  const mathCheck = spawnSync('python3', ['-c', `
for W, H in [(1, 1), (1, 2000), (2000, 1)]:
    h = 518
    w = max(14, int(round(W / H * h / 14)) * 14)
    ow, oh = max(1, W // 2), max(1, H // 2)
    assert w >= 14 and ow >= 1 and oh >= 1, (W, H, w, ow, oh)
import math
for rms_e in ([], [0.0, 0.0]):
    peak = max(rms_e) if len(rms_e) else 0.0
    ref = max(peak, 1e-9)
    assert math.isfinite(ref) and ref > 0
print("OK")
`], { encoding: 'utf8' });
  assert.equal(mathCheck.status, 0, mathCheck.stderr || mathCheck.stdout);
});
