// GLASS LEDGER — Architectural fluted glass ribs + stepped material data bars.
// Supports both light limestone + cobalt/teal glass fins and dark graphite + anodized bars.
// Pure deterministic draw(g, t). Frame 0 opens strong. Vertical phone-safe aware.
import * as K from '../../src/kit/index.js';
import { drawFit } from '../../src/kit/media.js';

export default {
  id: 'glass-ledger',
  version: '1.0.0',
  name: 'Glass Ledger',
  description: 'Architectural fluted glass ribs and colored glass fins above stepped animated data bars with crisp labels and numbers. Supports both light stone and dark graphite palettes; phone-safe vertical layout.',
  tags: ['editorial', 'architecture', 'data', 'b2b', 'brand', 'vertical'],
  formats: ['vertical', 'portrait', 'square', 'landscape'],
  bpm: 96,
  duration: 4.8,
  loop: false,
  palette: {
    bg: '#f4f7fb',
    slab: '#e2e9f2',
    ink: '#0B1733',
    muted: '#334155',
    accent: '#1D4ED8',
    accent2: '#0F766E',
    glass: '#cbd5e1',
  },
  paletteRoles: {
    bg: 'matte stone/limestone ground',
    slab: 'architectural sill and bar track',
    ink: 'headline and primary metric values',
    muted: 'kicker, labels, and footer source line',
    accent: 'primary glass fin, italic swap word, and accent bars',
    accent2: 'secondary glass fin and secondary bars',
    glass: 'fluted architectural glass rib highlight tint',
  },
  fonts: {
    serif: { family: 'Instrument Serif', weight: 400 },
    italic: { family: 'Instrument Serif', weight: 400, style: 'italic' },
    sans: { family: 'Inter Tight', weight: 700 },
    mono: { family: 'IBM Plex Mono', weight: 500 },
  },
  params: { grain: 0.025, outFade: false },
  schema: {
    content: {
      type: 'object',
      additionalProperties: false,
      required: ['headline', 'bars'],
      properties: {
        kicker: { type: 'string', maxLength: 38 },
        headline: { type: 'string', maxLength: 60 },
        swap: { type: 'string', maxLength: 20 },
        bars: {
          type: 'array',
          minItems: 2,
          maxItems: 4,
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['label', 'value', 'pct'],
            properties: {
              label: { type: 'string', maxLength: 22 },
              value: { type: 'string', maxLength: 18 },
              pct: { type: 'number', minimum: 0.02, maximum: 1 },
              tone: { enum: ['accent', 'accent2', 'ink'] },
            },
          },
        },
        footer: { type: 'string', maxLength: 56 },
        photo: { type: 'string', description: 'Optional spec.media id shown inside the top architectural showcase window' },
      },
    },
    params: {
      type: 'object',
      additionalProperties: false,
      properties: {
        grain: { type: 'number', minimum: 0, maximum: 0.08 },
        outFade: { type: 'boolean' },
      },
    },
  },
  example: {
    template: 'glass-ledger',
    format: 'vertical',
    duration: 4.8,
    bpm: 96,
    content: {
      kicker: 'CIVIC LEDGER · LIVE FEED',
      headline: '4,711 open notices.',
      swap: 'open',
      bars: [
        { label: '7 DAYS OR LESS', value: '371  8%', pct: 0.18, tone: 'accent' },
        { label: '8 TO 21 DAYS', value: '1,846  39%', pct: 0.87, tone: 'accent' },
        { label: '22 TO 45 DAYS', value: '2,123  45%', pct: 1.0, tone: 'accent2' },
        { label: '46+ DAYS', value: '371  8%', pct: 0.18, tone: 'accent2' },
      ],
      footer: 'ledger.example · 11 regions',
    },
  },
  notes: 'Pure procedural architectural glass ribs + real stepped data bars; vertical phone-safe aware (rootRules.phoneSafeArea === "fail").',

  build(ctx) {
    const { W, H, params, content: C, palette: P, fonts, qa } = ctx;
    const vert = H >= W * 1.4;
    const ps = vert && ctx.rootRules?.phoneSafeArea === 'fail';
    const D = ctx.spec.duration ?? 4.8;
    const u = Math.min(W, H) / 1080;

    const padL = vert ? Math.round(W * (ps ? 0.115 : 0.075)) : Math.round(W * 0.07);
    const padR = vert ? Math.round(W * (ps ? 0.115 : 0.075)) : Math.round(W * 0.07);
    const colW = W - padL - padR;
    const topSafe = Math.round(vert ? H * (ps ? 0.105 : 0.065) : H * 0.08);
    const botSafe = H - Math.round(vert ? H * (ps ? 0.165 : 0.065) : H * 0.08);

    const fS = fonts.get('serif');
    const fI = fonts.get('italic');
    const fSans = fonts.get('sans');
    const fM = fonts.get('mono');
    const sz = (f, cap) => (cap * f.upm) / f.capHeight;

    // Subtle stone grain speckles
    const r = K.rng(ctx.seed ?? 7, 'stone-grain');
    const specks = Array.from({ length: 1200 }, () => ({
      x: r() * W,
      y: r() * H,
      s: (0.8 + r() * 1.5) * u,
      dark: r() > 0.5,
      a: (params.grain ?? 0.025) * (0.4 + r() * 1.1),
    }));

    // Architectural showcase frame: real photo/UI plate when provided, else sleek crown (never an empty box)
    const hasPhoto = Boolean(C.photo && ctx.media?.src?.[C.photo]);
    const artTop = topSafe;
    const pmGl = hasPhoto ? ctx.media.src[C.photo] : null;
    const barCnt = (C.bars || []).length;
    const maxArtH = vert ? H * (barCnt <= 3 ? 0.29 : 0.22) : H * 0.28;
    const minArtH = vert ? H * 0.115 : H * 0.16;
    const fitArtH = pmGl && pmGl.w > 0 && pmGl.h > 0
      ? Math.min(maxArtH, Math.max(minArtH, colW * (pmGl.h / pmGl.w)))
      : maxArtH;
    const artH = Math.round(hasPhoto ? fitArtH : (vert ? H * 0.048 : H * 0.08));
    const ribCount = vert ? 14 : 22;

    // Kicker + Headline (with orphan balancing and colW clamp so kickers stay inside phone safe insets)
    let kCap = Math.round((vert ? 24 : 18) * u);
    let kTrack = 120;
    let kRun = C.kicker ? K.shape(fM, C.kicker.toUpperCase(), { size: sz(fM, kCap), tracking: kTrack }) : null;
    if (kRun && kRun.advance > colW) {
      kTrack = 50;
      kRun = K.shape(fM, C.kicker.toUpperCase(), { size: sz(fM, kCap), tracking: kTrack });
      while (kCap > 16 * u && kRun.advance > colW) {
        kCap = Math.max(16 * u, kCap - 1 * u);
        kRun = K.shape(fM, C.kicker.toUpperCase(), { size: sz(fM, kCap), tracking: kTrack });
      }
    }

    const words = C.headline.trim().split(/\s+/);
    const swapTarget = (C.swap || '').trim().toLowerCase();
    const buildHead = (cap) => {
      const size = sz(fS, cap);
      const sp = Math.max(size * 0.22, K.shape(fS, 'a a', { size }).advance - 2 * K.shape(fS, 'a', { size }).advance);
      const lines = [];
      let cur = [], curW = 0;
      for (const w of words) {
        const isSwap = swapTarget && w.toLowerCase() === swapTarget;
        const face = isSwap ? fI : fS;
        const run = K.shape(face, w, { size: sz(face, cap), tracking: -10 });
        const need = (cur.length ? sp : 0) + run.advance;
        if (cur.length && curW + need > colW) {
          lines.push({ items: cur, width: curW });
          cur = [{ w, run, isSwap }];
          curW = run.advance;
        } else {
          cur.push({ w, run, isSwap });
          curW += need;
        }
      }
      if (cur.length) lines.push({ items: cur, width: curW });
      while (lines.length >= 2 && lines[lines.length - 1].items.length === 1 && lines[lines.length - 2].items.length >= 2) {
        const prev = lines[lines.length - 2];
        const last = lines[lines.length - 1];
        const moved = prev.items[prev.items.length - 1];
        const candW = moved.run.advance + sp + last.width;
        if (candW <= colW) {
          prev.items.pop();
          prev.width = prev.items.reduce((acc, it, idx) => acc + it.run.advance + (idx ? sp : 0), 0);
          last.items.unshift(moved);
          last.width = candW;
        } else break;
      }
      return { cap, sp, lines };
    };
    let head = buildHead(Math.round((vert ? 92 : 70) * u));
    for (let c = Math.round((vert ? 92 : 70) * u); c >= 50 * u && (head.lines.length > 2 || head.lines.some((l) => l.width > colW)); c -= 4 * u) {
      head = buildHead(c);
    }
    const headLH = head.cap * 1.38;

    const kTopY = artTop + artH + Math.round((vert ? (hasPhoto ? 42 : 64) : 36) * u);
    const headTopY = kTopY + (kRun ? kCap + Math.round(34 * u) : 0);

    // Bars layout
    const bars = C.bars || [];
    const barLabelCap = Math.round((vert ? 22 : 17) * u);
    const barValCap = Math.round((vert ? 26 : 20) * u);
    const barH = Math.round((vert ? 30 : 22) * u);
    const rowStep = Math.round((vert ? (hasPhoto ? 100 : 116) : 74) * u);
    const barsTopY = headTopY + head.lines.length * headLH + Math.round((vert ? (hasPhoto ? 44 : 62) : 34) * u);
    let fCap = Math.round((vert ? 22 : 17) * u);
    let fTrack = 40;
    let fRun = C.footer ? K.shape(fM, C.footer, { size: sz(fM, fCap), tracking: fTrack }) : null;
    if (fRun && fRun.advance > colW) {
      fTrack = 10;
      fRun = K.shape(fM, C.footer, { size: sz(fM, fCap), tracking: fTrack });
      while (fCap > 16 * u && fRun.advance > colW) {
        fCap = Math.max(16 * u, fCap - 1 * u);
        fRun = K.shape(fM, C.footer, { size: sz(fM, fCap), tracking: fTrack });
      }
    }
    const footerY = Math.min(botSafe - fCap, barsTopY + bars.length * rowStep + Math.round((vert ? 26 : 16) * u));

    const barItems = bars.map((b, i) => ({
      ...b,
      lRun: K.shape(fM, b.label.toUpperCase(), { size: sz(fM, barLabelCap), tracking: 70 }),
      vRun: K.shape(fSans, b.value, { size: sz(fSans, barValCap), tracking: 0 }),
      y: barsTopY + i * rowStep,
      fillCol: b.tone === 'accent2' ? P.accent2 : b.tone === 'ink' ? P.ink : P.accent,
    }));

    // Register QA boxes
    if (kRun) qa.text('kicker', { box: { x0: padL, y0: kTopY, x1: padL + kRun.advance, y1: kTopY + kCap * 1.15 }, size: kCap, fg: P.muted, bg: P.bg });
    qa.text('headline', {
      box: { x0: padL, y0: headTopY, x1: padL + Math.max(...head.lines.map((l) => l.width)), y1: headTopY + head.lines.length * headLH },
      size: head.cap, fg: P.ink, bg: P.bg,
      lines: head.lines.map((l) => l.items.map((it) => it.w).join(' ')),
    });
    barItems.forEach((b, i) => {
      qa.text(`bar-label-${i}`, { box: { x0: padL, y0: b.y, x1: padL + b.lRun.advance, y1: b.y + barLabelCap * 1.2 }, size: barLabelCap, fg: P.muted, bg: P.bg });
      qa.text(`bar-val-${i}`, { box: { x0: padL + colW - b.vRun.advance, y0: b.y - 4 * u, x1: padL + colW, y1: b.y + barValCap * 1.2 }, size: barValCap, fg: P.ink, bg: P.bg });
    });
    if (fRun) qa.text('footer', { box: { x0: padL, y0: footerY, x1: padL + fRun.advance, y1: footerY + fCap * 1.2 }, size: fCap, fg: P.muted, bg: P.bg });

    qa.hit(0.12, 'glass-fins');
    qa.hit(0.42, 'headline-swap');
    barItems.forEach((_, i) => qa.hit(0.65 + i * 0.22, `bar-${i}`));
    qa.keyframe(0.05, 'open');
    qa.keyframe(Math.min(D - 0.5, 1.8), 'mid');
    qa.keyframe(Math.max(0.2, D - 0.25), 'settled');

    const [bR, bG, bB] = K.hexToRgb(P.bg);
    const isLight = (0.299 * bR + 0.587 * bG + 0.114 * bB) > 128;

    return {
      duration: D,
      ...(hasPhoto ? { qaExempt: () => [{ x: padL, y: artTop, w: colW, h: artH }] } : {}),
      draw(g, t) {
        // 1. Stone / limestone ground
        g.fillStyle = P.bg;
        g.fillRect(0, 0, W, H);
        for (const sp of specks) {
          g.fillStyle = sp.dark ? `rgba(0,0,0,${sp.a.toFixed(3)})` : `rgba(255,255,255,${sp.a.toFixed(3)})`;
          g.fillRect(sp.x, sp.y, sp.s, sp.s);
        }

        // 2. Showcase frame: real product/site plate when provided, else sleek fluted glass crown
        const pArt = K.clamp(0.55 + 0.45 * K.springStep(t, 1.8, 0.96), 0, 1);
        const sillH = Math.round(10 * u);
        const sillY = artTop + artH - sillH;
        const winH = artH - sillH;
        const bmp = hasPhoto && ctx.media ? ctx.media.frame(C.photo, t) : null;
        if (bmp) {
          const rad = Math.round(16 * u);
          g.save();
          g.globalAlpha = 0.88 + 0.12 * pArt;
          g.beginPath();
          g.roundRect(padL, artTop, colW, winH, rad);
          g.clip();
          g.fillStyle = isLight ? '#ffffff' : '#0f1318';
          g.fillRect(padL, artTop, colW, winH);
          const sc = 1.0 + 0.025 * K.clamp(t / D, 0, 1);
          g.translate(padL + colW / 2, artTop + winH / 2);
          g.scale(sc, sc);
          g.translate(-(padL + colW / 2), -(artTop + winH / 2));
          drawFit(g, bmp, { x: padL, y: artTop, w: colW, h: winH }, 'contain', 0.5, 0.5);
          g.restore();
          g.save();
          g.strokeStyle = isLight ? 'rgba(15,23,42,0.14)' : 'rgba(255,255,255,0.16)';
          g.lineWidth = Math.max(1.5, 2 * u);
          g.beginPath();
          g.roundRect(padL, artTop, colW, winH, rad);
          g.stroke();
          g.restore();
        } else {
          const ribW = colW / ribCount;
          for (let i = 0; i < ribCount; i++) {
            const rx = padL + i * ribW;
            const phase = K.clamp(0.5 + 0.5 * Math.sin(t * 0.9 + i * 0.42), 0, 1);
            const grad = g.createLinearGradient(rx, artTop, rx + ribW, artTop);
            if (isLight) {
              grad.addColorStop(0, `rgba(255,255,255,${((0.62 + 0.22 * phase) * pArt).toFixed(3)})`);
              grad.addColorStop(0.48, `rgba(203,213,225,${((0.26 + 0.14 * phase) * pArt).toFixed(3)})`);
              grad.addColorStop(1, 'rgba(15,23,42,0.08)');
            } else {
              grad.addColorStop(0, `rgba(255,255,255,${((0.14 + 0.09 * phase) * pArt).toFixed(3)})`);
              grad.addColorStop(0.5, 'rgba(255,255,255,0.03)');
              grad.addColorStop(1, 'rgba(0,0,0,0.28)');
            }
            g.fillStyle = grad;
            g.fillRect(rx, artTop, ribW - 1.5 * u, winH);
          }
          g.fillStyle = P.ink;
          g.fillRect(padL, artTop, Math.round(4 * u), winH);
        }
        g.fillStyle = P.slab;
        g.fillRect(padL, sillY, colW, sillH);
        g.fillStyle = P.ink;
        g.globalAlpha = 0.18;
        g.fillRect(padL, sillY, colW, Math.max(1.5, 2 * u));
        g.globalAlpha = 1;

        // 3. Kicker + Headline (Frame 0 opens strong!)
        const pH = K.clamp(0.75 + 0.25 * K.springStep(t, 2.2, 0.96), 0, 1);
        const pSwap = K.clamp(K.springStep(t - 0.42, 2.6, 0.90), 0, 1);
        if (kRun) {
          g.save();
          g.globalAlpha = 0.85 + 0.15 * pH;
          K.drawRun(g, kRun, padL, kTopY + kCap, { align: 'left', fill: P.muted });
          g.restore();
        }
        head.lines.forEach((line, li) => {
          let x = padL;
          const ly = headTopY + li * headLH + head.cap + (1 - pH) * 10 * u;
          for (const it of line.items) {
            if (it.isSwap) {
              g.save();
              g.globalAlpha = 0.35 + 0.65 * pSwap;
              K.drawRun(g, it.run, x, ly - (1 - pSwap) * 6 * u, { align: 'left', fill: P.accent });
              g.restore();
            } else {
              K.drawRun(g, it.run, x, ly, { align: 'left', fill: P.ink });
            }
            x += it.run.advance + head.sp;
          }
        });

        // 4. Stepped anodized data bars (animated on beat)
        barItems.forEach((b, i) => {
          const bp = K.clamp(K.springStep(t - (0.35 + i * 0.20), 2.1, 0.94), 0, 1);
          const op = K.clamp(0.25 + 0.75 * bp, 0, 1);
          g.save();
          g.globalAlpha = op;
          K.drawRun(g, b.lRun, padL, b.y + barLabelCap, { align: 'left', fill: P.muted });
          K.drawRun(g, b.vRun, padL + colW - b.vRun.advance, b.y + barValCap - 2 * u, { align: 'left', fill: P.ink });
          // Track
          const trackY = b.y + barLabelCap + Math.round(20 * u);
          g.fillStyle = P.slab;
          g.fillRect(padL, trackY, colW, barH);
          // Stepped active bar + bright hairline top bevel
          const bw = Math.max(8 * u, Math.round(colW * b.pct * bp));
          g.fillStyle = b.fillCol;
          g.fillRect(padL, trackY, bw, barH);
          g.fillStyle = isLight ? 'rgba(255,255,255,0.28)' : 'rgba(255,255,255,0.18)';
          g.fillRect(padL, trackY, bw, Math.max(2, 3 * u));
          g.restore();
        });

        // 5. Footer URL / source attribution
        if (fRun) {
          g.save();
          g.globalAlpha = 0.85;
          K.drawRun(g, fRun, padL, footerY + fCap, { align: 'left', fill: P.muted });
          g.restore();
        }

        if (params.outFade && t > D - 0.45) {
          g.fillStyle = P.bg;
          g.globalAlpha = K.clamp((t - (D - 0.45)) / 0.45, 0, 1);
          g.fillRect(0, 0, W, H);
          g.globalAlpha = 1;
        }
      },
    };
  },
};
