#!/usr/bin/env node
// Workshop Pre-Flight Gate: runs validate + layout QA + honesty/claim check + brand-lock check
// on ANY vertical Kinetype film spec before spending render time.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const KINETYPE_BIN = path.resolve(__dirname, '..', 'bin', 'kinetype.js');

const INVISIBLE_RE = /[\p{Cf}\u0000-\u0008\u000e-\u001f\u007f-\u009f\u034f\u115f\u1160\u17b4\u17b5\u180b-\u180f\u2060-\u206f\u3164\ufe00-\ufe0f\uffa0\ufff0-\ufff8\u{e0000}-\u{e0fff}]/u;
const WORD_CH_RE = /[\p{L}\p{N}_]/u;
const BOUNDARY_WORD_RE = /[\p{L}\p{Mn}\p{Mc}\p{N}_]/u;
const WORD_SRC_RE = /[\p{L}\p{Mn}\p{Mc}\p{Nd}\p{Nl}_]/u;
const COMBINING_MARK_RE = /^[\p{Mn}\p{Mc}]$/u;
const INDIC_VIRAMA_RE = /[\u094d\u09cd\u0a4d\u0acd\u0b4d\u0bcd\u0c4d\u0ccd\u0d4d\u0dca\u0e3a\u1039\u103a\u17d2]/;
const ANY_MARK_RE = /^\p{M}$/u;
const ENCLOSING_MARK_RE = /^\p{Me}$/u;
const SPACE_SRC_RE = /^\p{Z}$/u;
const PUNCT_SRC_RE = /^\p{P}$/u;
const NON_ASCII_RE = /[^\x00-\x7f]/;
const SINGLE_LETTER_RE = /^\p{L}$/u;
const ALL_LETTERS_RE = /^\p{L}+$/u;
const NL_RE = /^\p{Nl}$/u;
const COMPAT_MODIFIER_LETTER_RE = /\p{Lm}/u;
const ALPHABETIC_COMPAT_RE = /^[\p{So}\p{Nl}\p{No}\u00aa\u00ba\u00b5\u2100-\u214f]$/u;

// O(N) UAX #15 canonical pre-ordering for long (>30) combining-mark runs so native ICU/V8 NFC never hits O(k^2) reordering.
const starterMarkCache = new Map();
const isStarterMark = (m) => {
  let v = starterMarkCache.get(m);
  if (v === undefined) {
    v = ('a\u0300' + m).normalize('NFD') === 'a\u0300' + m && ('a' + m + '\u0334').normalize('NFD') === 'a' + m + '\u0334';
    starterMarkCache.set(m, v);
  }
  return v;
};
const cmpCcc = (u, v) => {
  if (u === v) return 0;
  if (('a' + u + v).normalize('NFD') !== 'a' + u + v) return 1;
  if (('a' + v + u).normalize('NFD') !== 'a' + v + u) return -1;
  return 0;
};
const preOrderCombiningRuns = (s) => {
  const cps = [...s];
  const out = [];
  let i = 0;
  while (i < cps.length) {
    if (!ANY_MARK_RE.test(cps[i])) {
      out.push(cps[i++]);
      continue;
    }
    let j = i + 1;
    while (j < cps.length && ANY_MARK_RE.test(cps[j])) j++;
    if (j - i <= 30) {
      for (let k = i; k < j; k++) out.push(cps[k]);
      i = j;
      continue;
    }
    // Canonical-decompose marks in this run and split on ccc===0 starter marks; bucket-sort each non-starter sub-run in O(k)
    const sub = [];
    const flushSub = () => {
      if (sub.length <= 30) {
        for (const m of sub) out.push(m);
      } else {
        const uniq = [...new Set(sub)].sort(cmpCcc);
        const rank = new Map();
        let bCount = 0;
        for (let u = 0; u < uniq.length; u++) {
          if (u > 0 && cmpCcc(uniq[u - 1], uniq[u]) !== 0) bCount++;
          rank.set(uniq[u], bCount);
        }
        const buckets = Array.from({ length: bCount + 1 }, () => []);
        for (const m of sub) buckets[rank.get(m)].push(m);
        for (const b of buckets) {
          for (const m of b) out.push(m);
        }
      }
      sub.length = 0;
    };
    for (let k = i; k < j; k++) {
      const atoms = [...cps[k].normalize('NFD')];
      for (const a of atoms) {
        if (isStarterMark(a)) {
          flushSub();
          out.push(a);
        } else {
          sub.push(a);
        }
      }
    }
    flushSub();
    i = j;
  }
  return out.join('');
};

const foldCase = (s) => {
  const f = s.toLowerCase().replace(/i\u0307+/g, 'i').replace(/\u03c2/g, '\u03c3');
  return NON_ASCII_RE.test(f) ? f.normalize('NFC') : f;
};

// Classify alphabetic compatibility forms:
// 0 = ordinary letter, 1 = styled/alphabetic compatibility form (ⓐ/ℂ/ᶜ/ˢ/ⁿ/ª/º/µ/Ⅰ/Ⅲ, outer-edge boundary only),
// 2 = standalone emoji icon (ℹ U+2139, always preserves boundary unless followed by a non-invisible combining mark).
const compatLetterKind = (rawCh, exp) => {
  if (!ALL_LETTERS_RE.test(exp)) return 0;
  if (rawCh === '\u2139') return 2;
  if (NL_RE.test(rawCh)) return 1;
  if (!SINGLE_LETTER_RE.test(exp)) return 0;
  if (ALPHABETIC_COMPAT_RE.test(rawCh)) return 1;
  if (COMPAT_MODIFIER_LETTER_RE.test(rawCh) && exp !== rawCh.normalize('NFC')) return 1;
  return 0;
};

// Linear-time O(N), boundary-preserving NFKC+NFC normalizer:
// - Normalizes each segment between non-soft-hyphen invisible separators independently (prevents cross-separator NFC composition like cure\u200b\u0301 and guarantees O(N) offset tracking).
// - Applies NFC unconditionally to every non-ASCII segment (handles Hangul Jamo U+1100+U+1161 as well as combining marks).
// - Preserves boundaries on multi-char symbols/superscripts via blocking-only separators (zero synthesized spaces) while letting single-letter forms join inside words.
// - Replaces lone UTF-16 surrogates with U+FFFD so split surrogates across \u200b never fuse into a letter.
const HAS_COMBINING_MARK_RE = /[\p{Mn}\p{Mc}]/u;

const isNfcJoinCont = (prevCp, nextCp) => {
  if (nextCp < 0x80) return false;
  if (COMBINING_MARK_RE.test(String.fromCodePoint(nextCp))) return true;
  if (prevCp >= 0x1100 && prevCp <= 0x1112 && nextCp >= 0x1161 && nextCp <= 0x1175) return true;
  if (prevCp >= 0xac00 && prevCp <= 0xd7a3 && (prevCp - 0xac00) % 28 === 0 && nextCp >= 0x11a8 && nextCp <= 0x11c2) return true;
  return false;
};
const isJamoOrMarkCont = (ch) => {
  const cp = ch.codePointAt(0);
  if (cp < 0x80) return false;
  return COMBINING_MARK_RE.test(ch) || (cp >= 0x1161 && cp <= 0x1175) || (cp >= 0x11a8 && cp <= 0x11c2);
};
const prevCpStart = (str, idx) => {
  const cu = str.charCodeAt(idx - 1);
  if (cu >= 0xdc00 && cu <= 0xdfff && idx >= 2) {
    const hi = str.charCodeAt(idx - 2);
    if (hi >= 0xd800 && hi <= 0xdbff) return idx - 2;
  }
  return idx - 1;
};
const lastCpOf = (str) => str.codePointAt(prevCpStart(str, str.length));

// Ensure cross-boundary NFC idempotency (combining marks + Hangul Jamo) in strict O(N) time.
const nfcJoinParts = (parts, fold, seps, syms, realSeps, noExBounds) => {
  if (parts.length <= 1) return [parts.join(''), seps, syms, realSeps, noExBounds];
  let hasCross = false;
  for (let i = 1; i < parts.length; i++) {
    if (parts[i] && parts[i - 1] && isNfcJoinCont(lastCpOf(parts[i - 1]), parts[i].codePointAt(0))) {
      hasCross = true;
      break;
    }
  }
  if (!hasCross) return [parts.join(''), seps, syms, realSeps, noExBounds, false];
  const full = parts.join('');
  const partStarts = [];
  let off = 0;
  for (const p of parts) {
    partStarts.push(off);
    off += p.length;
  }
  const nextCpEnd = (str, idx) => idx + (str.codePointAt(idx) > 0xffff ? 2 : 1);
  const repls = [];
  let lastEnd = 0;
  for (let i = 1; i < parts.length; i++) {
    if (!parts[i] || !parts[i - 1] || !isNfcJoinCont(lastCpOf(parts[i - 1]), parts[i].codePointAt(0))) continue;
    const junc = partStarts[i];
    if (junc < lastEnd || junc === 0) continue;
    let cStart = junc;
    while (cStart > lastEnd) {
      const ps = prevCpStart(full, cStart);
      if (isJamoOrMarkCont(full.slice(ps, cStart))) cStart = ps;
      else break;
    }
    if (cStart > lastEnd) cStart = prevCpStart(full, cStart);
    let cEnd = junc;
    while (cEnd < full.length) {
      const ne = nextCpEnd(full, cEnd);
      if (isJamoOrMarkCont(full.slice(cEnd, ne))) cEnd = ne;
      else break;
    }
    let span = full.slice(cStart, cEnd);
    if (span.length > 31) span = preOrderCombiningRuns(span);
    let comp = span.normalize('NFC');
    if (fold) comp = foldCase(comp);
    if (comp !== full.slice(cStart, cEnd)) {
      repls.push([cStart, cEnd, comp]);
    }
    lastEnd = cEnd;
  }
  if (!repls.length) return [full, seps, syms, realSeps, noExBounds, false];
  let joined = '';
  let prev = 0;
  for (const [rs, re, comp] of repls) {
    joined += full.slice(prev, rs) + comp;
    prev = re;
  }
  joined += full.slice(prev);
  const remap = (lst) => {
    if (!lst.length) return lst;
    const res = [];
    let ri = 0;
    let shift = 0;
    for (const pos of lst) {
      while (ri < repls.length && repls[ri][1] <= pos) {
        const [rs, re, comp] = repls[ri];
        shift += comp.length - (re - rs);
        ri++;
      }
      let mapped;
      if (ri < repls.length && repls[ri][0] < pos && pos < repls[ri][1]) {
        const [rs, , comp] = repls[ri];
        mapped = rs + shift + comp.length;
      } else {
        mapped = pos + shift;
      }
      if (!res.length || res[res.length - 1] !== mapped) res.push(mapped);
    }
    return res;
  };
  return [joined, remap(seps), remap(syms), remap(realSeps), remap(noExBounds), true];
};

const normalizeWithBounds = (s, fold = false, joinCrossNfc = true) => {
  const input = String(s ?? '');
  const parts = [];
  const seps = [];
  const realSeps = [];
  const syms = [];
  const noExBounds = [];
  let totalLen = 0;
  let seg = '';
  let segNonAscii = false;
  let combRun = 0;
  let maxCombRun = 0;
  let lastCh = '';
  let needSpaceAfter = false;
  let lastBaseIsWord = false;
  let prevWasBlockedEx = false;
  let inUnattachedMark = false;
  let unattachedAfterBlocked = false;

  const flushSeg = () => {
    if (!seg) return;
    let chunk = seg;
    seg = '';
    if (segNonAscii) {
      if (maxCombRun > 30) chunk = preOrderCombiningRuns(chunk);
      chunk = chunk.normalize('NFC');
      segNonAscii = false;
    }
    combRun = 0;
    maxCombRun = 0;
    if (fold) chunk = foldCase(chunk);
    if (chunk) {
      parts.push(chunk);
      totalLen += chunk.length;
      const chars = [...chunk];
      lastCh = chars[chars.length - 1];
    }
  };

  const markSep = (real = false) => {
    if (!seps.length || seps[seps.length - 1] !== totalLen) seps.push(totalLen);
    if (real && (!realSeps.length || realSeps[realSeps.length - 1] !== totalLen)) realSeps.push(totalLen);
  };

  const rawChars = [...input];
  const classifyNeighbor = (startIdx) => {
    // Skip joining soft hyphens (\u00ad) so styled words like seⓒ\u00adure / MyⓈ\u00adpace see their true joined neighbor
    let j = startIdx;
    while (j < rawChars.length && rawChars[j].codePointAt(0) === 0x00ad) j++;
    if (j >= rawChars.length) return [false, 0];
    const c = rawChars[j];
    const cp = c.codePointAt(0);
    if (cp >= 0xd800 && cp <= 0xdfff) return [false, 0];
    if ((cp >= 0x80 || cp <= 0x1f || cp === 0x7f) && INVISIBLE_RE.test(c)) return [false, 0];
    if (cp < 0x80) return [WORD_CH_RE.test(c), 0];
    const e = c.normalize('NFKC');
    const kind = compatLetterKind(c, e);
    if (kind === 2) return [false, 2];
    if (kind === 1) return [true, 1];
    return [WORD_SRC_RE.test(c) || SINGLE_LETTER_RE.test(e), 0];
  };

  let prevWord = false;
  let prevKind = 0;
  for (let idx = 0; idx < rawChars.length; idx++) {
    const rawCh = rawChars[idx];
    const cp = rawCh.codePointAt(0);
    if (cp >= 0xd800 && cp <= 0xdfff) {
      if (inUnattachedMark) {
        flushSeg();
        if (unattachedAfterBlocked) {
          markSep(false);
          if (!noExBounds.length || noExBounds[noExBounds.length - 1] < totalLen) noExBounds.push(totalLen);
        } else {
          markSep(true);
        }
        inUnattachedMark = false;
        unattachedAfterBlocked = false;
      }
      seg += '\ufffd';
      segNonAscii = true;
      lastCh = '\ufffd';
      needSpaceAfter = false;
      prevWord = false;
      prevKind = 0;
      lastBaseIsWord = false;
      prevWasBlockedEx = false;
      continue;
    }
    if (cp >= 0x80 || cp <= 0x1f || cp === 0x7f) {
      if (INVISIBLE_RE.test(rawCh)) {
        const isIndicJoiner = (cp === 0x200d || cp === 0x200c) && Boolean(lastCh) && INDIC_VIRAMA_RE.test(lastCh);
        if (cp !== 0x00ad && !isIndicJoiner) {
          flushSeg();
          if (inUnattachedMark) {
            if (unattachedAfterBlocked) {
              markSep(false);
              if (!noExBounds.length || noExBounds[noExBounds.length - 1] < totalLen) noExBounds.push(totalLen);
            } else {
              markSep(true);
            }
            inUnattachedMark = false;
            unattachedAfterBlocked = false;
          }
          // Only explicit zero-width space (U+200B) acts as a real phrase break for negation exemptions;
          // joining controls (ZWJ/ZWNJ/WJ/FEFF/VS) still record blocking boundaries in seps without manufacturing negations inside words.
          const isRealBreak = cp === 0x200b;
          markSep(isRealBreak);
          prevWord = false;
          prevKind = 0;
          prevWasBlockedEx = !isRealBreak && (lastBaseIsWord || prevWasBlockedEx);
          lastBaseIsWord = false;
        }
        continue;
      }
    }
    let exp = rawCh;
    let nonWordSrc = false;
    let compatKind = 0;
    let curWord = false;
    if (cp < 0x80) {
      curWord = WORD_CH_RE.test(rawCh);
    } else {
      exp = rawCh.normalize('NFKC');
      compatKind = compatLetterKind(rawCh, exp);
      nonWordSrc = !WORD_SRC_RE.test(rawCh) && !SINGLE_LETTER_RE.test(exp);
      curWord = compatKind === 1 || (compatKind === 0 && !nonWordSrc);
      for (const c of exp) {
        if (c.codePointAt(0) >= 0x80) { segNonAscii = true; break; }
      }
    }
    if (!exp) continue;
    const fromSymbol = nonWordSrc || compatKind !== 0;
    let markLeft = false;
    let markRight = false;
    if (compatKind === 2) {
      // Standalone emoji icon (ℹ U+2139): preserves boundaries unless followed (ignoring joining soft hyphens) by a non-invisible combining mark (e.g. ℹ\u0301ris / ℹ\u00ad\u0301ris -> íris)
      markLeft = true;
      let jC = idx + 1;
      while (jC < rawChars.length && rawChars[jC].codePointAt(0) === 0x00ad) jC++;
      const nextCh = jC < rawChars.length ? rawChars[jC] : '';
      const nextIsComb = Boolean(nextCh) && COMBINING_MARK_RE.test(nextCh) && !INVISIBLE_RE.test(nextCh);
      markRight = !nextIsComb;
    } else if (compatKind === 1) {
      const [nextWord] = classifyNeighbor(idx + 1);
      // Alphabetic compatibility form (ⓐ/ℂ/ᶜ/ˢ/ⁿ/Ⅹ/Ⅲ): mark trailing boundary only when attached after an ordinary word
      // (preserves cureⓐ/cureⁿ/Spaceⓐ while keeping leading ⅩMen and internal seⓒ\u00adure/ⓔ\u0301lan joined)
      if (prevWord && prevKind === 0 && !nextWord) markLeft = true;
    }
    if (markLeft) {
      flushSeg();
      markSep();
    }
    // Use blocking-only separators (real=false) instead of synthesized spaces so symbols (™/²/③) preserve blocking boundaries without licensing false negations
    const first = String.fromCodePoint(exp.codePointAt(0));
    if (needSpaceAfter && WORD_CH_RE.test(first) && lastCh && WORD_CH_RE.test(lastCh)) {
      flushSeg();
      markSep(false);
    }
    needSpaceAfter = false;
    if (nonWordSrc && WORD_CH_RE.test(first) && lastCh && WORD_CH_RE.test(lastCh)) {
      flushSeg();
      markSep(false);
    }
    const expChars = [...exp];
    const expLast = expChars[expChars.length - 1];
    const isCombMark = cp >= 0x80 && COMBINING_MARK_RE.test(rawCh);
    // Track mark attachment in O(1): an Mn/Mc mark following field-start, whitespace, punctuation, invisible, or keycap
    // is unattached (not part of a word) and restores the boundary before the following word without scanning back.
    if (isCombMark) {
      if (!lastBaseIsWord && !inUnattachedMark) {
        inUnattachedMark = true;
        unattachedAfterBlocked = prevWasBlockedEx;
      }
    } else if (inUnattachedMark) {
      flushSeg();
      if (unattachedAfterBlocked) {
        markSep(false);
        if (!noExBounds.length || noExBounds[noExBounds.length - 1] < totalLen) noExBounds.push(totalLen);
      } else {
        markSep(true);
      }
      inUnattachedMark = false;
      unattachedAfterBlocked = false;
    }
    // Block negation boundaries from enclosing marks (Me, e.g. U+20E3) or non-punctuation, non-space compatibility
    // numbers/symbols whose NFKC expansion mixes word chars with punctuation (e.g. ⑴->(1), ⑽->(10), ⒈->1., 🄁->0,, ½->1⁄2, ㏂->a.m., ⒜->(a)).
    // Literal fullwidth/compatibility punctuation (P*, e.g. （/＂/：) and pure non-word symbols always preserve genuine boundaries.
    const blockExPunct =
      cp >= 0x80 &&
      !SPACE_SRC_RE.test(rawCh) &&
      !PUNCT_SRC_RE.test(rawCh) &&
      (ENCLOSING_MARK_RE.test(rawCh) ||
        (exp !== rawCh.normalize('NFC') &&
          expChars.some((c) => BOUNDARY_WORD_RE.test(c)) &&
          expChars.some((c) => !BOUNDARY_WORD_RE.test(c))));
    if (fromSymbol || blockExPunct) {
      flushSeg();
      const expStart = totalLen;
      seg += exp;
      if (cp >= 0x80 && NON_ASCII_RE.test(exp)) segNonAscii = true;
      lastCh = expLast;
      if (fromSymbol) {
        for (let k = expStart; k < expStart + exp.length; k++) syms.push(k);
      }
      if (blockExPunct) {
        let jNc = idx + 1;
        while (jNc < rawChars.length && rawChars[jNc].codePointAt(0) === 0x00ad) jNc++;
        const nextCh = jNc < rawChars.length ? rawChars[jNc] : '';
        const nextComb = Boolean(nextCh) && COMBINING_MARK_RE.test(nextCh) && !INVISIBLE_RE.test(nextCh);
        let expEnd;
        if (!nextComb || !BOUNDARY_WORD_RE.test(expLast)) {
          flushSeg();
          expEnd = totalLen;
        } else {
          expEnd = expStart + exp.length;
        }
        for (let k = expStart; k <= expEnd; k++) {
          if (!noExBounds.length || noExBounds[noExBounds.length - 1] < k) noExBounds.push(k);
        }
      }
    } else {
      seg += exp;
      if (cp >= 0x80) {
        for (const ec of expChars) {
          if (ec.codePointAt(0) >= 0x80 && ANY_MARK_RE.test(ec)) {
            combRun++;
            if (combRun > maxCombRun) maxCombRun = combRun;
          } else {
            combRun = 0;
          }
        }
      } else {
        combRun = 0;
      }
      lastCh = expLast;
    }
    if (!isCombMark) {
      lastBaseIsWord = WORD_CH_RE.test(expLast) && !blockExPunct;
      prevWasBlockedEx = blockExPunct;
    }
    if (markRight) {
      flushSeg();
      markSep();
      lastBaseIsWord = false;
      prevWasBlockedEx = false;
    }
    if (nonWordSrc && WORD_CH_RE.test(lastCh)) needSpaceAfter = true;
    prevWord = curWord;
    prevKind = compatKind;
  }
  flushSeg();
  if (joinCrossNfc) return nfcJoinParts(parts, fold, seps, syms, realSeps, noExBounds);
  return [parts.join(''), seps, syms, realSeps, noExBounds, false];
};

const normalizeText = (s) => normalizeWithBounds(s, false)[0];

const charBefore = (text, pos) => {
  const slice = [...text.slice(Math.max(0, pos - 2), pos)];
  return slice[slice.length - 1];
};

const ASCII_WORD_RE = /^[A-Za-z0-9_]$/;

const hasBoundary = (text, pos, isLeft, sepSet, blockedBounds = null) => {
  if (sepSet.has(pos)) return true;
  if (blockedBounds && blockedBounds.has(pos)) return false;
  if (isLeft) {
    if (pos === 0 || pos >= text.length) return true;
    const prevCh = charBefore(text, pos);
    const curCh = String.fromCodePoint(text.codePointAt(pos));
    if (!blockedBounds && COMBINING_MARK_RE.test(prevCh) && ASCII_WORD_RE.test(curCh)) return true;
    const prevWord = BOUNDARY_WORD_RE.test(prevCh);
    const curWord = BOUNDARY_WORD_RE.test(curCh);
    return prevWord !== curWord;
  }
  if (pos === text.length || pos === 0) return true;
  const prevCh = charBefore(text, pos);
  const nextCh = String.fromCodePoint(text.codePointAt(pos));
  if (ASCII_WORD_RE.test(prevCh) && COMBINING_MARK_RE.test(nextCh)) return true;
  const prevWord = BOUNDARY_WORD_RE.test(prevCh);
  const nextWord = BOUNDARY_WORD_RE.test(nextCh);
  return prevWord !== nextWord;
};

const gapsValid = (m, sepSet) => {
  for (let g = 1; g < m.length; g++) {
    if (m[g] !== undefined && m[g] === '' && !sepSet.has(m.indices[g][0])) return false;
  }
  return true;
};

// Boundary-aware search that advances by one full Unicode code point (1 or 2 UTF-16 code units for astral/surrogate pairs)
// on rejected matches so overlapping valid starts (e.g. xAB\u200bABA) are never skipped and supplementary chars (x𠮷Sans) always terminate.
const findBoundedMatch = (re, text, sepSet, acceptFn) => {
  let pos = 0;
  while (pos <= text.length) {
    re.lastIndex = pos;
    const m = re.exec(text);
    if (!m) return null;
    const start = m.index;
    const end = start + m[0].length;
    if (hasBoundary(text, start, true, sepSet) && hasBoundary(text, end, false, sepSet) && gapsValid(m, sepSet)) {
      if (!acceptFn || acceptFn(m, start, end)) return m;
    }
    if (start >= text.length) break;
    pos = start + (text.codePointAt(start) > 0xffff ? 2 : 1);
  }
  return null;
};

// Linear-time backward scan (bounded to adjacent whitespace per match, zero prefix slicing) for local negation ("no" or "not a") immediately before idx within the same field (never crosses \u001f).
const WS_CHAR_RE = /\s/;
const isLocallyNegated = (text, idx, sepSet, symSet = null, blockedBounds = null) => {
  let p = idx;
  while (p > 0 && text[p - 1] !== '\u001f' && WS_CHAR_RE.test(text[p - 1])) p--;
  if (p === idx && !sepSet.has(idx)) return false;
  if (
    p >= 2 &&
    text[p - 2] === 'n' &&
    text[p - 1] === 'o' &&
    !(symSet && (symSet.has(p - 2) || symSet.has(p - 1))) &&
    hasBoundary(text, p - 2, true, sepSet, blockedBounds)
  ) {
    return true;
  }
  if (p >= 1 && text[p - 1] === 'a' && !(symSet && symSet.has(p - 1))) {
    const aPos = p - 1;
    let q = aPos;
    while (q > 0 && text[q - 1] !== '\u001f' && WS_CHAR_RE.test(text[q - 1])) q--;
    if (
      (q < aPos || sepSet.has(aPos)) &&
      q >= 3 &&
      text[q - 3] === 'n' &&
      text[q - 2] === 'o' &&
      text[q - 1] === 't' &&
      !(symSet && (symSet.has(q - 3) || symSet.has(q - 2) || symSet.has(q - 1))) &&
      hasBoundary(text, q - 3, true, sepSet, blockedBounds)
    ) {
      return true;
    }
  }
  return false;
};

const FIELD_SEP = '\n\u001f\n';
const appendSegment = (parts, sepSet, offsetRef, text, seps, symSet = null, syms = null, realSepSet = null, realSeps = null, markFieldEdges = false, noExSet = null, noExBounds = null) => {
  if (parts.length) offsetRef.n += FIELD_SEP.length;
  if (markFieldEdges) {
    sepSet.add(offsetRef.n);
    sepSet.add(offsetRef.n + text.length);
  }
  for (const p of seps) sepSet.add(offsetRef.n + p);
  if (symSet && syms) {
    for (const p of syms) symSet.add(offsetRef.n + p);
  }
  if (realSepSet && realSeps) {
    for (const p of realSeps) realSepSet.add(offsetRef.n + p);
  }
  if (noExSet && noExBounds) {
    for (const p of noExBounds) noExSet.add(offsetRef.n + p);
  }
  parts.push(text);
  offsetRef.n += text.length;
};

const walkSpec = (node, inContent, isValue, out) => {
  if (typeof node === 'string') {
    const [folded, seps, syms, realSeps, noExBounds, crossComposed] = normalizeWithBounds(node, true, out.joinCrossNfc);
    if (crossComposed) out.hasCrossComposed = true;
    appendSegment(out.allParts, out.allSeps, out.allOff, folded, seps, null, null, null, null, true);
    if (inContent && isValue) {
      appendSegment(out.contentParts, out.contentSeps, out.contentOff, folded, seps, out.contentSyms, syms, out.contentRealSeps, realSeps, false, out.contentNoEx, noExBounds);
    }
  } else if (typeof node === 'number' || typeof node === 'boolean') {
    const s = String(node).toLowerCase();
    appendSegment(out.allParts, out.allSeps, out.allOff, s, [], null, null, null, null, true);
    if (inContent && isValue) {
      appendSegment(out.contentParts, out.contentSeps, out.contentOff, s, []);
    }
  } else if (Array.isArray(node)) {
    for (const item of node) walkSpec(item, inContent, true, out);
  } else if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      const [kFolded, kSeps, , , , kCross] = normalizeWithBounds(k, true, out.joinCrossNfc);
      if (kCross) out.hasCrossComposed = true;
      appendSegment(out.allParts, out.allSeps, out.allOff, kFolded, kSeps, null, null, null, null, true);
      walkSpec(v, inContent || (!isValue && k === 'content'), true, out);
    }
  }
};

const parseFontArg = (raw) => {
  const [norm, rawSeps] = normalizeWithBounds(raw, false);
  const lead = norm.length - norm.trimStart().length;
  const trimmed = norm.trim();
  const seps = rawSeps
    .filter((p) => p > lead && p < lead + trimmed.length)
    .map((p) => p - lead)
    .filter((p) => !WS_CHAR_RE.test(trimmed[p - 1]) && !WS_CHAR_RE.test(trimmed[p]));
  return { name: trimmed, seps };
};

const argv = process.argv.slice(2);
const bannedFonts = [];
const positional = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--ban-font') {
    const raw = argv[++i];
    if (!raw || raw.startsWith('--')) {
      console.log(JSON.stringify({ spec: null, status: 'FAIL', warnings: [], failures: ['Missing value for --ban-font'] }));
      process.exit(2);
    }
    const parsed = parseFontArg(raw);
    if (!parsed.name) {
      console.log(JSON.stringify({ spec: null, status: 'FAIL', warnings: [], failures: ['Missing value for --ban-font'] }));
      process.exit(2);
    }
    bannedFonts.push(parsed);
  } else if (argv[i].startsWith('--ban-font=')) {
    const parsed = parseFontArg(argv[i].slice('--ban-font='.length));
    if (!parsed.name) {
      console.log(JSON.stringify({ spec: null, status: 'FAIL', warnings: [], failures: ['Empty value for --ban-font'] }));
      process.exit(2);
    }
    bannedFonts.push(parsed);
  } else {
    positional.push(argv[i]);
  }
}

const specPath = positional[0];
const hasBrandArg = positional.length >= 2;
const brandHint = hasBrandArg ? normalizeWithBounds(positional[1], true)[0].trim() : '';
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

const makeBag = (joinCrossNfc = true) => ({
  joinCrossNfc, hasCrossComposed: false,
  allParts: [], allSeps: new Set(), allOff: { n: 0 },
  contentParts: [], contentSeps: new Set(), contentRealSeps: new Set(), contentSyms: new Set(), contentNoEx: new Set(), contentOff: { n: 0 },
});
const bag = makeBag(true);
walkSpec(spec, false, false, bag);
const cleanSpecText = bag.allParts.join(FIELD_SEP);
const rawText = bag.contentParts.join(FIELD_SEP);
let rawBag = null, rawSpecText = '', rawContentText = '';
if (bag.hasCrossComposed) {
  rawBag = makeBag(false);
  walkSpec(spec, false, false, rawBag);
  rawSpecText = rawBag.allParts.join(FIELD_SEP);
  rawContentText = rawBag.contentParts.join(FIELD_SEP);
}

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

const MN_CHAR_RE = /^\p{Mn}$/u;
const HAS_MN_RE = /\p{Mn}/u;
const PURE_ASCII_RE = /^[\x00-\x7f]+$/;

// Single-pass O(N) strip of residual post-NFC non-spacing marks (e.g. \u0338 inside pro\u0338mise, Gua\u0338ranteed, Cu\u0338re, 5\u03380,
// In\u0338ter, or between words in Treatment \u0338 for pain) while mapping matched start positions back to unstripped text so
// isLocallyNegated ALWAYS evaluates on original unstripped text and precomposed NFC letters (décure, Curé) are untouched.
const stripMnWithMap = (text, sepSet) => {
  const out = [];
  const idxMap = [];
  const sepsOut = new Set();
  let outLen = 0;
  let i = 0;
  while (i < text.length) {
    const cp = text.codePointAt(i);
    const step = cp > 0xffff ? 2 : 1;
    if (sepSet.has(i)) sepsOut.add(outLen);
    if (cp >= 0x80 && MN_CHAR_RE.test(text.slice(i, i + step))) {
      i += step;
      continue;
    }
    const ch = text.slice(i, i + step);
    out.push(ch);
    idxMap.push(i);
    if (step === 2) idxMap.push(i);
    outLen += step;
    i += step;
  }
  if (sepSet.has(text.length)) sepsOut.add(outLen);
  idxMap.push(text.length);
  return { text: out.join(''), idxMap, seps: sepsOut };
};

const mnSpecCache = HAS_MN_RE.test(cleanSpecText) ? stripMnWithMap(cleanSpecText, bag.allSeps) : null;
const mnContentCache = HAS_MN_RE.test(rawText) ? stripMnWithMap(rawText, bag.contentSeps) : null;
const mnRawSpecCache = rawBag && HAS_MN_RE.test(rawSpecText) ? stripMnWithMap(rawSpecText, rawBag.allSeps) : null;
const mnRawContentCache = rawBag && HAS_MN_RE.test(rawContentText) ? stripMnWithMap(rawContentText, rawBag.contentSeps) : null;

// 1b. Optional banned-font guard (case-folded identically to claims, overlapping-safe, symmetric separator awareness)
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '(\\s*)');
for (const { name: fontName, seps: fontSeps } of bannedFonts) {
  let esc = '';
  let prev = 0;
  for (const p of fontSeps) {
    esc += escapeRe(foldCase(fontName.slice(prev, p))) + '(?:\\s*)';
    prev = p;
  }
  esc += escapeRe(foldCase(fontName.slice(prev)));
  const fontRe = new RegExp(esc, 'gud');
  if (
    findBoundedMatch(fontRe, cleanSpecText, bag.allSeps) ||
    (rawBag && findBoundedMatch(fontRe, rawSpecText, rawBag.allSeps)) ||
    (mnSpecCache && PURE_ASCII_RE.test(fontName) && findBoundedMatch(fontRe, mnSpecCache.text, mnSpecCache.seps)) ||
    (mnRawSpecCache && PURE_ASCII_RE.test(fontName) && findBoundedMatch(fontRe, mnRawSpecCache.text, mnRawSpecCache.seps))
  ) {
    failures.push(`Banned font hit: "${fontName}"`);
  }
}

// 2. Honesty / health-claim / fake-proof guard (per-match bounded backward field-scoped negation + intra-phrase separator awareness)
const banned = [
  [['insomnia(\\s*)cure', 'anxiety(\\s*)relief', 'treatment(\\s*)for', 'curing', 'cures', 'cure', 'healing', 'heals', 'heal', 'treats'], 'medical/health claim'],
  [['risk[-\\u2010-\\u2015\\s]*free(\\s*)income', '100%(\\s*)roi', 'guaranteed', 'promises', 'promised', 'promise'], 'income guarantee'],
  [['trusted(\\s*)by(\\s*)\\d+(\\s*)clients', 'our(\\s*)clients(\\s*)love'], 'unverified client claim'],
];

for (const [terms, label] of banned) {
  let hit = null;
  for (const term of terms) {
    const re = new RegExp(term, 'gud');
    const checkHit = (txt, seps, realSeps, syms, noEx, origTxt = null, idxMap = null) =>
      findBoundedMatch(re, txt, seps, (match, start) => {
        const isTreatment = term === 'treatment(\\s*)for';
        const isPromise = term === 'promise';
        const negTxt = origTxt ?? txt;
        const negStart = idxMap ? idxMap[start] : start;
        if ((isTreatment || isPromise) && isLocallyNegated(negTxt, negStart, realSeps, syms, noEx)) return false;
        return true;
      });
    const m = checkHit(rawText, bag.contentSeps, bag.contentRealSeps, bag.contentSyms, bag.contentNoEx) ||
      (mnContentCache ? checkHit(mnContentCache.text, mnContentCache.seps, bag.contentRealSeps, bag.contentSyms, bag.contentNoEx, rawText, mnContentCache.idxMap) : null) ||
      (rawBag ? checkHit(rawContentText, rawBag.contentSeps, rawBag.contentRealSeps, rawBag.contentSyms, rawBag.contentNoEx) : null) ||
      (mnRawContentCache ? checkHit(mnRawContentCache.text, mnRawContentCache.seps, rawBag.contentRealSeps, rawBag.contentSyms, rawBag.contentNoEx, rawContentText, mnRawContentCache.idxMap) : null);
    if (m) {
      hit = m[0];
      break;
    }
  }
  if (hit) failures.push(`Claim guard hit (${label}): "${hit}"`);
}

// 3. Swap-test brand-lock check (content values only; fail closed on explicitly supplied blank/empty brand arg)
if (hasBrandArg && !brandHint) {
  failures.push('Swap-test risk: brand/domain argument is empty after normalization');
} else if (brandHint && !rawText.includes(brandHint)) {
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
