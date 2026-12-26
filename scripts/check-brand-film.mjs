#!/usr/bin/env node
// Workshop Pre-Flight Gate: runs validate + layout QA + honesty/claim check + brand-lock check
// on ANY vertical Kinetype film spec before spending render time.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const specPath = process.argv[2];
const brandHint = (process.argv[3] || '').toLowerCase();
if (!specPath || !fs.existsSync(specPath)) {
  console.error('Usage: node scripts/check-brand-film.mjs <spec.json> [brand-or-domain]');
  process.exit(2);
}

const spec = JSON.parse(fs.readFileSync(specPath, 'utf8'));
const rawText = JSON.stringify(spec.content || {}).toLowerCase();

const failures = [];
const warnings = [];

// 1. Require explicit vertical phoneSafeArea: "fail" on upright specs
const isVert = spec.format === 'vertical' || (spec.format?.height >= spec.format?.width * 1.5);
if (isVert && spec.rules?.phoneSafeArea !== 'fail') {
  warnings.push('rules.phoneSafeArea is not set to "fail" (TikTok/Reels/Shorts edges may warn only)');
}

// 2. Honesty / health-claim / fake-proof guard
const banned = [
  [/\b(cure|cures|curing|heal|heals|healing|treats|treatment\s+for|anxiety\s+relief|insomnia\s+cure)\b/i, 'medical/health claim'],
  [/\b(guaranteed|promise[ds]?|100%\s+roi|risk[-\s]?free\s+income)\b/i, 'income guarantee'],
  [/\b(trusted\s+by\s+\d+\s+clients|our\s+clients\s+love)\b/i, 'unverified client claim'],
];
for (const [re, label] of banned) {
  const m = rawText.match(re);
  if (m) {
    // Allow explicit negation disclaimer "not a treatment"
    if (m[0].toLowerCase().includes('treatment') && /not\s+a\s+treatment/i.test(rawText)) continue;
    if (m[0].toLowerCase().includes('promise') && /not\s+a\s+promise/i.test(rawText)) continue;
    failures.push(`Claim guard hit (${label}): "${m[0]}"`);
  }
}

// 3. Swap-test brand-lock check
if (brandHint && !rawText.includes(brandHint)) {
  failures.push(`Swap-test risk: brand/domain "${brandHint}" never appears in spec.content`);
}

// 4. Validate via Kinetype CLI
try {
  execFileSync('node', ['bin/kinetype.js', 'validate', path.resolve(specPath)], { stdio: 'pipe' });
} catch (e) {
  failures.push(`Schema validation failed: ${e.stderr?.toString() || e.message}`);
}

// 5. Inspect latest layout-qa.json if passed as env QA_FILE
const qaFile = process.env.QA_FILE;
if (qaFile && fs.existsSync(qaFile)) {
  const qa = JSON.parse(fs.readFileSync(qaFile, 'utf8'));
  for (const c of qa.checks || qa.qa?.layout?.checks || []) {
    if (c.status === 'fail') failures.push(`QA FAIL ${c.id}: ${c.detail}`);
    else if (c.status === 'warn') warnings.push(`QA WARN ${c.id}: ${c.detail}`);
  }
}

const status = failures.length ? 'NO-GO' : 'GO';
console.log(JSON.stringify({ spec: path.basename(specPath), status, brand: brandHint || null, failures, warnings }, null, 2));
process.exit(failures.length ? 1 : 0);
