// TOKEN FOLIO — Tactile archival poster built toward target 17-copper-token-poster.jpg:
// thick warm bone-ivory cotton paper framed by a razor smoked-walnut border,
// four fine corner registration marks, and a brushed oxidized-copper circular
// token disc casting a soft directional shadow above crisp dark serif typography.
// Pure deterministic draw(g, t). Frame 0 opens strong.
import * as K from '../../src/kit/index.js';

export default {
  id: 'token-folio',
  version: '1.0.0',
  name: 'Token Folio',
  description: 'Archival bone-cotton poster framed in smoked walnut with a brushed copper disc, soft directional shadow, corner crop marks, and dark editorial serif typography. Vertical-safe.',
  tags: ['editorial', 'print', 'luxury', 'brand', 'poster', 'vertical'],
  formats: ['vertical', 'portrait', 'square', 'landscape'],
  bpm: 90,
  duration: 4.8,
  loop: false,
  palette: {
    frame: '#1f150e',
    bg: '#f1e9dc',
    ink: '#1a1410',
    muted: '#5c4e41',
    copper: '#b86f3b',
    copperHi: '#eeb07c',
    copperLo: '#6e3d1d',
  },
  paletteRoles: {
    frame: 'thin smoked walnut outer border',
    bg: 'bone-ivory cotton paper ground',
    ink: 'headline and dark type',
    muted: 'secondary mono/sans copy',
    copper: 'disc body and crop marks',
    copperHi: 'metallic disc sheen highlight',
    copperLo: 'metallic disc rim shadow',
  },
  fonts: {
    serif: { family: 'Instrument Serif', weight: 400 },
    italic: { family: 'Instrument Serif', weight: 400, style: 'italic' },
    sans: { family: 'Inter', weight: 500 },
    mono: { family: 'IBM Plex Mono', weight: 500 },
  },
  params: { grain: 0.04, outFade: false },
  schema: {
    content: {
      type: 'object',
      additionalProperties: false,
      required: ['headline'],
      properties: {
        kicker: { type: 'string', maxLength: 36 },
        headline: { type: 'string', maxLength: 68 },
        swap: { type: 'string', maxLength: 24 },
        body: { type: 'string', maxLength: 140 },
        footer: { type: 'string', maxLength: 48 },
      },
    },
    params: {
      type: 'object',
      additionalProperties: false,
      properties: {
        grain: { type: 'number', minimum: 0, maximum: 0.1 },
        outFade: { type: 'boolean' },
      },
    },
  },
  example: {
    template: 'token-folio',
    format: 'vertical',
    duration: 4.8,
    bpm: 90,
    content: {
      kicker: 'ONE PAYMENT · NO SUBSCRIPTION',
      headline: 'Licensed once. Yours to keep.',
      swap: 'keep.',
      body: 'Creator from $19 · 5-track pack $59 · 10-track pack $99.',
      footer: 'studio.example',
    },
  },
  notes: 'High-contrast light editorial companion to prism-editorial; respects vertical TikTok/Reels/Shorts safe margins.',

  build(ctx) {
    const { W, H, params, content: C, palette: P, fonts, beat, qa } = ctx;
    const vert = H >= W * 1.4;
    const D = ctx.spec.duration ?? 4.8;
    const u = Math.min(W, H) / 1080;

    const border = Math.round(28 * u);
    const padL = vert ? Math.round(W * 0.09) : Math.round(W * 0.09);
    const padR = vert ? Math.round(W * 0.13) : Math.round(W * 0.09);
    const colW = W - padL - padR;

    const fS = fonts.get('serif');
    const fI = fonts.get('italic');
    const fSans = fonts.get('sans');
    const fM = fonts.get('mono');
    const sz = (f, cap) => (cap * f.upm) / f.capHeight;

    // Cotton paper tooth speckles
    const r = K.rng(ctx.seed ?? 1, 'cotton-tooth');
    const specks = Array.from({ length: 1800 }, () => ({
      x: border + r() * (W - border * 2),
      y: border + r() * (H - border * 2),
      s: (0.8 + r() * 1.6) * u,
      dark: r() > 0.45,
      a: 0.02 + r() * 0.045,
    }));

    const discCx = Math.round(W * 0.48);
    const discCy = Math.round(H * (vert ? 0.31 : 0.30));
    const discR = Math.round((vert ? 168 : 132) * u);

    const kCap = Math.round((vert ? 22 : 18) * u);
    const kRun = C.kicker ? K.shape(fM, C.kicker.toUpperCase(), { size: sz(fM, kCap), tracking: 130 }) : null;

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
      // Avoid a trailing 1-word orphan by pulling the previous line's last word down when it fits.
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
    let head = buildHead(Math.round((vert ? 98 : 74) * u));
    for (let c = Math.round((vert ? 98 : 74) * u); c >= 48 * u && (head.lines.length > 3 || head.lines.some((l) => l.width > colW)); c -= 4 * u) {
      head = buildHead(c);
    }

    const headLH = head.cap * 1.44;
    const textTopY = discCy + discR + Math.round((vert ? 110 : 68) * u);
    const headTopY = textTopY + (kRun ? kCap + 44 * u : 0);

    const bCap = Math.round((vert ? 28 : 20) * u);
    const bLines = [];
    if (C.body) {
      const bSize = sz(fSans, bCap);
      let line = '';
      for (const w of C.body.trim().split(/\s+/)) {
        const cand = line ? `${line} ${w}` : w;
        if (line && K.shape(fSans, cand, { size: bSize, tracking: -4 }).advance > colW) {
          bLines.push(K.shape(fSans, line, { size: bSize, tracking: -4 }));
          line = w;
        } else line = cand;
      }
      if (line) bLines.push(K.shape(fSans, line, { size: bSize, tracking: -4 }));
    }
    const bTopY = headTopY + head.lines.length * headLH + 42 * u;

    const fCap = Math.round((vert ? 21 : 16) * u);
    const fRun = C.footer ? K.shape(fM, C.footer, { size: sz(fM, fCap), tracking: 45 }) : null;
    const fY = bTopY + bLines.length * (bCap * 1.7) + (bLines.length ? 42 * u : 0);

    if (kRun) qa.text('kicker', { box: { x0: padL, y0: textTopY, x1: padL + kRun.advance, y1: textTopY + kCap }, size: kCap, fg: P.copperLo, bg: P.bg });
    qa.text('headline', {
      box: { x0: padL, y0: headTopY, x1: padL + Math.max(...head.lines.map((l) => l.width)), y1: headTopY + (head.lines.length - 1) * headLH + head.cap },
      size: head.cap, fg: P.ink, bg: P.bg, lines: head.lines.map((l) => l.items.map((x) => x.w).join(' ')),
    });
    if (bLines.length) qa.text('body', { box: { x0: padL, y0: bTopY, x1: padL + Math.max(...bLines.map((rr) => rr.advance)), y1: bTopY + (bLines.length - 1) * bCap * 1.7 + bCap }, size: bCap, fg: P.muted, bg: P.bg });
    if (fRun) qa.text('footer', { box: { x0: padL, y0: fY, x1: padL + fRun.advance, y1: fY + fCap }, size: fCap, fg: P.muted, bg: P.bg });

    const tSwap = Math.min(D - 1.2, beat.t(2));
    qa.hit(0, 'token open');
    qa.hit(tSwap, 'italic swap');
    qa.keyframe(0, 'open');
    qa.keyframe(Math.min(D, 1.0), 'settle');
    qa.keyframe(Math.min(D, tSwap + 0.4), 'swap');
    qa.keyframe(Math.max(0, D - 0.3), 'hold');

    const enter = new K.Track(0.75).spring(0, 1, { f: 2.1, z: 0.95 });
    const swapTr = new K.Track(0).ease(tSwap, 0.16, 1, K.expoOut);

    return {
      duration: D,
      draw(g, t) {
        const p = enter.at(t);
        const sw = swapTr.at(t);
        const sheenAng = -0.75 + Math.sin(t * 0.65) * 0.16;

        // 1. Smoked walnut outer frame
        g.fillStyle = P.frame;
        g.fillRect(0, 0, W, H);

        // 2. Heavyweight bone-cotton poster sheet
        g.save();
        g.shadowColor = 'rgba(0,0,0,0.65)';
        g.shadowBlur = 22 * u;
        g.fillStyle = P.bg;
        g.fillRect(border, border, W - border * 2, H - border * 2);
        g.restore();

        // Warm top-left studio light gradient across paper
        const lit = g.createRadialGradient(W * 0.22, H * 0.18, 40 * u, W * 0.5, H * 0.48, H * 0.78);
        lit.addColorStop(0, 'rgba(255, 248, 232, 0.45)');
        lit.addColorStop(0.55, 'rgba(241, 233, 220, 0.0)');
        lit.addColorStop(1, 'rgba(42, 30, 18, 0.14)');
        g.fillStyle = lit;
        g.fillRect(border, border, W - border * 2, H - border * 2);

        // Paper grain tooth
        if (params.grain > 0) {
          const amt = params.grain / 0.04;
          for (const sp of specks) {
            g.fillStyle = sp.dark ? `rgba(52,38,24,${(sp.a * amt).toFixed(3)})` : `rgba(255,252,245,${(sp.a * amt * 1.4).toFixed(3)})`;
            g.fillRect(sp.x, sp.y, sp.s, sp.s);
          }
        }

        // 3. Delicate corner crop marks (dark copper hairlines)
        const cm = Math.round(36 * u), ci = border + Math.round(34 * u);
        g.strokeStyle = 'rgba(110, 61, 29, 0.55)';
        g.lineWidth = Math.max(1, 1.4 * u);
        const cornerMark = (cx, cy, sx, sy) => {
          g.beginPath(); g.moveTo(cx + sx * cm, cy); g.lineTo(cx, cy); g.lineTo(cx, cy + sy * cm); g.stroke();
        };
        cornerMark(ci, ci, 1, 1);
        cornerMark(W - ci, ci, -1, 1);
        cornerMark(ci, H - ci, 1, -1);
        cornerMark(W - ci, H - ci, -1, -1);

        // 4. Long low-amber directional shadow beneath copper token disc
        g.save();
        g.filter = `blur(${Math.round(14 * u)}px)`;
        const shGrad = g.createLinearGradient(discCx, discCy, discCx + discR * 1.45, discCy + discR * 1.55);
        shGrad.addColorStop(0, 'rgba(32, 22, 14, 0.42)');
        shGrad.addColorStop(1, 'rgba(32, 22, 14, 0.0)');
        g.fillStyle = shGrad;
        g.beginPath();
        g.ellipse(discCx + discR * 0.48, discCy + discR * 0.56, discR * 1.05, discR * 0.96, 0.65, 0, Math.PI * 2);
        g.fill();
        g.restore();

        // 5. Brushed oxidized-copper circular token disc
        const curR = discR * (0.94 + 0.06 * p);
        g.save();
        g.beginPath();
        g.arc(discCx, discCy, curR, 0, Math.PI * 2);
        g.clip();
        const cg = g.createRadialGradient(discCx - curR * 0.25, discCy - curR * 0.25, curR * 0.08, discCx, discCy, curR * 1.15);
        cg.addColorStop(0, P.copperHi);
        cg.addColorStop(0.45, P.copper);
        cg.addColorStop(1, P.copperLo);
        g.fillStyle = cg;
        g.fillRect(discCx - curR, discCy - curR, curR * 2, curR * 2);
        // Conic-style dual metallic brushed butterfly highlights
        g.translate(discCx, discCy);
        g.rotate(sheenAng);
        const wedge = g.createLinearGradient(-curR, 0, curR, 0);
        wedge.addColorStop(0, 'rgba(255, 228, 198, 0.0)');
        wedge.addColorStop(0.42, 'rgba(255, 228, 198, 0.28)');
        wedge.addColorStop(0.5, 'rgba(255, 240, 220, 0.42)');
        wedge.addColorStop(0.58, 'rgba(255, 228, 198, 0.24)');
        wedge.addColorStop(1, 'rgba(255, 228, 198, 0.0)');
        g.filter = `blur(${Math.round(12 * u)}px)`;
        g.fillStyle = wedge;
        g.beginPath();
        g.moveTo(0, 0); g.lineTo(-curR * 1.1, -curR * 0.55); g.lineTo(curR * 1.1, -curR * 0.55); g.closePath();
        g.fill();
        g.beginPath();
        g.moveTo(0, 0); g.lineTo(-curR * 1.1, curR * 0.55); g.lineTo(curR * 1.1, curR * 0.55); g.closePath();
        g.fill();
        g.restore();

        // Outer beveled copper ring
        g.strokeStyle = 'rgba(110, 61, 29, 0.65)';
        g.lineWidth = Math.max(2, 4 * u);
        g.beginPath(); g.arc(discCx, discCy, curR - 2 * u, 0, Math.PI * 2); g.stroke();
        g.strokeStyle = 'rgba(255, 224, 188, 0.45)';
        g.lineWidth = Math.max(1, 1.5 * u);
        g.beginPath(); g.arc(discCx, discCy, curR - 9 * u, 0, Math.PI * 2); g.stroke();

        // 6. Kicker, serif headline + italic copper swap, body, footer
        if (kRun) {
          g.save();
          g.globalAlpha = 0.78 + 0.22 * p;
          K.drawRun(g, kRun, padL, textTopY + kCap, { align: 'left', fill: P.copperLo });
          g.restore();
        }
        const rise = (1 - p) * 20 * u;
        head.lines.forEach((ln, li) => {
          const ly = headTopY + li * headLH + head.cap + rise;
          let x = padL;
          for (const it of ln.items) {
            if (it.isSwap) {
              const roman = K.shape(fS, it.w, { size: sz(fS, head.cap), tracking: -10 });
              if (sw < 0.999) {
                g.save(); g.globalAlpha = (1 - sw) * (0.85 + 0.15 * p);
                K.drawRun(g, roman, x, ly, { align: 'left', fill: P.ink }); g.restore();
              }
              if (sw > 0.001) {
                g.save(); g.globalAlpha = sw;
                K.drawRun(g, it.run, x, ly - (1 - sw) * 6 * u, { align: 'left', fill: P.copperLo }); g.restore();
              }
            } else {
              g.save(); g.globalAlpha = 0.85 + 0.15 * p;
              K.drawRun(g, it.run, x, ly, { align: 'left', fill: P.ink }); g.restore();
            }
            x += it.run.advance + head.sp;
          }
        });
        if (bLines.length) {
          g.save(); g.globalAlpha = 0.72 + 0.28 * p;
          bLines.forEach((br, i) => K.drawRun(g, br, padL, bTopY + i * bCap * 1.7 + bCap, { align: 'left', fill: P.muted }));
          g.restore();
        }
        if (fRun) {
          g.save(); g.globalAlpha = 0.82;
          K.drawRun(g, fRun, padL, fY + fCap, { align: 'left', fill: P.muted });
          g.restore();
        }

        if (params.outFade && t > D - 0.5) {
          g.fillStyle = P.bg;
          g.globalAlpha = K.clamp((t - (D - 0.5)) / 0.5, 0, 1);
          g.fillRect(0, 0, W, H);
          g.globalAlpha = 1;
        }
      },
    };
  },
};
