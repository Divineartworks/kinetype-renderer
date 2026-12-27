#!/usr/bin/env node
// Workshop Pre-Flight Gate: runs validate + layout QA + honesty/claim check + brand-lock check
// on ANY vertical Kinetype film spec before spending render time.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const KINETYPE_BIN = path.resolve(__dirname, '..', 'bin', 'kinetype.js');

const INVISIBLE_RE = /[\p{Cf}\u034f\u115f\u1160\u17b4\u17b5\u180b-\u180f\u3164\ufe00-\ufe0f\uffa0\u{e0100}-\u{e01ef}]+/gu;
const stripInvisible = (s) => s.replace(INVISIBLE_RE, '');

const argv = process.argv.slice(2);
const bannedFonts = [];
const positional = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--ban-font') {
    const val = argv[++i];
    if (!val || !stripInvisible(val).trim()) {
      console.log(JSON.stringify({ spec: null, status: 'FAIL', warnings: [], failures: ['Missing value for --ban-font'] }));
      process.exit(2);
    }
    bannedFonts.push(stripInvisible(val).trim());
  } else if (argv[i].startsWith('--ban-font=')) {
    const val = stripInvisible(argv[i].slice('--ban-font='.length)).trim();
    if (!val) {
      console.log(JSON.stringify({ spec: null, status: 'FAIL', warnings: [], failures: ['Empty value for --ban-font'] }));
      process.exit(2);
    }
    bannedFonts.push(val);
  } else {
    positional.push(argv[i]);
  }
}

const specPath = positional[0];
const brandHint = stripInvisible(positional[1] || '').toLowerCase();
if (!specPath || !fs.existsSync(specPath)) {
  console.error('Usage: node scripts/check-brand-film.mjs <spec.json> [brand-or-domain] [--ban-font <name> ...]');
  process.exit(2);
}

const fullText = fs.readFileSync(specPath, 'utf8');
let spec;
try {
  spec = JSON.parse(fullText);
} catch (err) {
  console.log(JSON.stringify({ spec: specPath, status: 'FAIL', warnings: [], failures: [`Invalid JSON: ${err.message}`] }));
  process.exit(1);
}
const cleanSpecText = stripInvisible(JSON.stringify(spec));
const rawText = stripInvisible(JSON.stringify(spec.content || {})).toLowerCase();

const failures = [];
const warnings = [];

// 1. Require explicit vertical phoneSafeArea: "fail" on upright specs
const fmtW = Number(spec.format?.width ?? spec.size?.width ?? spec.width);
const fmtH = Number(spec.format?.height ?? spec.size?.height ?? spec.height);
const isVert =
  spec.format === 'vertical' ||
  (Number.isFinite(fmtW) && Number.isFinite(fmtH) && fmtW > 0 && fmtH >= fmtW * 1.5);
if (isVert && spec.rules?.phoneSafeArea !== 'fail') {
  warnings.push('rules.phoneSafeArea is not set to "fail" (TikTok/Reels/Shorts edges may warn only)');
}

// 1b. Optional banned-font guard (checks the entire parsed spec JSON, case-insensitive, stripped of invisible/bidi chars)
for (const fontName of bannedFonts) {
  const esc = fontName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (new RegExp(`\\b${esc}\\b`, 'i').test(cleanSpecText)) {
    failures.push(`Banned font hit: "${fontName}"`);
  }
}

// 2. Honesty / health-claim / fake-proof guard (per-match negation window so one disclaimer cannot mask another claim)
const banned = [
  [/\b(cure|cures|curing|heal|heals|healing|treats|treatment\s+for|anxiety\s+relief|insomnia\s+cure)\b/gi, 'medical/health claim'],
  [/\b(guaranteed|promise[ds]?|100%\s+roi|risk[-\s]?free\s+income)\b/gi, 'income guarantee'],
  [/\b(trusted\s+by\s+\d+\s+clients|our\s+clients\s+love)\b/gi, 'unverified client claim'],
];
for (const [re, label] of banned) {
  for (const m of rawText.matchAll(re)) {
    const idx = m.index ?? 0;
    const before = rawText.slice(Math.max(0, idx - 24), idx);
    const word = m[0].toLowerCase();
    // Allow local negation only immediately before that specific match (e.g., "not a treatment", "not a promise")
    if ((word === 'treatment for' || word === 'promise') && /\bnot\s+a\s+$|\bno\s+$/.test(before)) continue;
    failures.push(`Claim guard hit (${label}): "${m[0]}"`);
    break;
  }
}

// 3. Swap-test brand-lock check
if (brandHint && !rawText.includes(brandHint)) {
  failures.push(`Swap-test risk: brand/domain "${brandHint}" never appears in spec.content`);
}

// 4. Validate via Kinetype CLI (resolved relative to this script so any cwd works)
try {
  execFileSync(process.execPath, [KINETYPE_BIN, 'validate', path.resolve(specPath)], { stdio: 'pipe' });
} catch (e) {
  failures.push(`Schema validation failed: ${(e.stdout?.toString() || e.stderr?.toString() || e.message).trim()}`);
}

// 5. Inspect latest layout-qa.json if passed as env QA_FILE (fail-closed on missing/invalid file)
const qaFile = process.env.QA_FILE;
if (qaFile) {
  if (!fs.existsSync(qaFile)) {
    failures.push(`QA_FILE not found: ${qaFile}`);
  } else {
    let qa;
    try {
      qa = JSON.parse(fs.readFileSync(qaFile, 'utf8'));
    } catch (err) {
      failures.push(`Invalid QA_FILE JSON: ${err.message}`);
    }
    if (qa && typeof qa === 'object') {
      for (const c of qa.checks || qa.qa?.layout?.checks || []) {
        if (c.status === 'fail') failures.push(`QA FAIL ${c.id}: ${c.detail}`);
        else if (c.status === 'warn') warnings.push(`QA WARN ${c.id}: ${c.detail}`);
      }
    }
  }
}

const status = failures.length ? 'NO-GO' : 'GO';
console.log(JSON.stringify({ spec: path.basename(specPath), status, brand: brandHint || null, failures, warnings }, null, 2));
process.exit(failures.length ? 1 : 0);
