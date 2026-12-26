import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('every template example() validates cleanly from an arbitrary directory', () => {
  const kt = path.resolve('bin/kinetype.js');
  const { templates } = JSON.parse(execFileSync(process.execPath, [kt, 'templates', '--json'], { encoding: 'utf8' }));
  assert.ok(templates.length >= 26, `expected >=26 templates, got ${templates.length}`);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kt-tpl-ex-'));
  for (const t of templates) {
    const id = typeof t === 'string' ? t : (t.id || t.name);
    const spec = execFileSync(process.execPath, [kt, 'example', id], { encoding: 'utf8', cwd: tmp });
    const fp = path.join(tmp, `${id}.json`);
    fs.writeFileSync(fp, spec);
    const out = execFileSync(process.execPath, [kt, 'validate', fp], { encoding: 'utf8', cwd: tmp });
    const parsed = JSON.parse(out);
    assert.equal(parsed.valid, true, `${id} example failed validate: ${out}`);
  }
});
