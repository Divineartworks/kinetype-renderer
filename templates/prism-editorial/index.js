// PRISM EDITORIAL — Nocturnal listening-room title card built toward our
// flagship target (05-prism-horizon.jpg): deep matte obsidian ground, giant
// high-contrast serif headline with italic beat-swap, and an animated optical
// smoked-glass prism resting on dark smoked walnut refracting warm copper and
// pale frequency-blue beams across a deckle-edge slip of bone cotton paper.
// Pure deterministic draw(g, t). Frame 0 opens strong (no blank open).
import * as K from '../../src/kit/index.js';

export default {
  id: 'prism-editorial',
  version: '1.0.0',
  name: 'Prism Editorial',
  description: 'Nocturnal editorial title card: matte obsidian ground, serif headline with italic beat-swap, and a smoked-glass prism on walnut splitting copper and cool frequency-blue light across bone cotton stock. Vertical-safe.',
  tags: ['editorial', 'music', 'calm', 'serif', 'prism', 'vertical', 'brand'],
  formats: ['vertical', 'portrait', 'square', 'landscape'],
  bpm: 90,
  duration: 5.2,
  loop: false,
  palette: {
    bg: '#0d0b09',
    walnut: '#2c1f16',
    walnutDark: '#17100b',
    paper: '#f1e9dc',
    ink: '#f1e9dc',
    muted: '#b3a796',
    copper: '#d58c55',
    amber: '#eeb07c',
    hz: '#9fb6ff',
  },
  paletteRoles: {
    bg: 'obsidian matte ground',
    walnut: 'smoked walnut ledge highlight',
    walnutDark: 'smoked walnut shadow',
    paper: 'bone cotton slip under refracted light',
    ink: 'headline text',
    muted: 'kicker, standfirst, footer',
    copper: 'hairline rule and glass rim warmth',
    amber: 'italic swap word and warm refracted band',
    hz: 'pale frequency-blue refracted band',
  },
  fonts: {
    serif: { family: 'Instrument Serif', weight: 400 },
    italic: { family: 'Instrument Serif', weight: 400, style: 'italic' },
    sans: { family: 'Inter', weight: 500 },
    mono: { family: 'IBM Plex Mono', weight: 500 },
  },
  params: { grain: 0.032, outFade: false },
  schema: {
    content: {
      type: 'object',
      additionalProperties: false,
      required: ['headline'],
      properties: {
        kicker: { type: 'string', maxLength: 40 },
        headline: { type: 'string', maxLength: 72 },
        swap: { type: 'string', maxLength: 24 },
        standfirst: { type: 'string', maxLength: 140 },
        footer: { type: 'string', maxLength: 48 },
        badge: { type: 'string', maxLength: 16 },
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
    template: 'prism-editorial',
    format: 'vertical',
    duration: 5.0,
    bpm: 90,
    content: {
      kicker: 'NOCTURNE · EDITORIAL TITLE',
      headline: 'Quiet hours, sharp editorial type.',
      swap: 'type.',
      standfirst: 'Procedural prism bands, instant frame-0 legibility.',
      badge: '9:16 · 30 FPS',
      footer: 'studio.example',
    },
  },
  notes: 'Vertical-first nocturnal title card designed to respect TikTok/Reels/Shorts safe margins while opening immediately at frame 0 with prism light and headline visible.',

  build(ctx) {
    const { W, H, params, content: C, palette: P, fonts, beat, qa } = ctx;
    const vert = H >= W * 1.4;
    const D = ctx.spec.duration ?? 5.2;
    const u = Math.min(W, H) / 1080;

    // Platform-safe text column (clears TikTok/Reels/Shorts UI chrome)
    const padL = vert ? Math.round(W * 0.075) : Math.round(W * 0.08);
    const padR = vert ? Math.round(W * 0.125) : Math.round(W * 0.08);
    const topY = vert ? Math.round(H * 0.13) : Math.round(H * 0.12);
    const colW = W - padL - padR;

    const fS = fonts.get('serif');
    const fI = fonts.get('italic');
    const fSans = fonts.get('sans');
    const fM = fonts.get('mono');
    const sz = (f, cap) => (cap * f.upm) / f.capHeight;

    // Deterministic grain speckle table
    const r = K.rng(ctx.seed ?? 1, 'prism-grain');
    const specks = Array.from({ length: 1600 }, () => ({
      x: r() * W, y: r() * H, s: (0.7 + r() * 1.4) * u,
      a: (r() > 0.5 ? 1 : -1) * (0.02 + r() * 0.06),
    }));

    const kickerCap = Math.round((vert ? 22 : 18) * u);
    const kickRun = C.kicker ? K.shape(fM, C.kicker.toUpperCase(), { size: sz(fM, kickerCap), tracking: 130 }) : null;
    const badgeCap = Math.round((vert ? 20 : 16) * u);
    const badgeRun = C.badge ? K.shape(fM, C.badge.toUpperCase(), { size: sz(fM, badgeCap), tracking: 120 }) : null;

    const words = C.headline.trim().split(/\s+/);
    const swapTarget = (C.swap || '').trim().toLowerCase();
    const headCap = Math.round((vert ? 116 : 82) * u);
    const maxLines = 3;
    const buildHeadLines = (cap) => {
      const size = sz(fS, cap);
      const sp = Math.max(size * 0.22, K.shape(fS, 'a a', { size }).advance - 2 * K.shape(fS, 'a', { size }).advance);
      const lines = [];
      let cur = [];
      let curW = 0;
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
      return { cap, size, sp, lines };
    };
    let head = buildHeadLines(headCap);
    for (let c = headCap; c >= 48 * u && (head.lines.length > maxLines || head.lines.some((l) => l.advance > colW)); c -= 4 * u) {
      head = buildHeadLines(c);
    }

    const headLH = head.cap * 1.44;
    const headTopY = topY + (kickRun ? kickerCap + 56 * u : 0);

    const subCap = Math.round((vert ? 30 : 22) * u);
    const subLines = [];
    if (C.standfirst) {
      const sWords = C.standfirst.trim().split(/\s+/);
      const sSize = sz(fSans, subCap);
      let line = '';
      for (const w of sWords) {
        const cand = line ? `${line} ${w}` : w;
        if (line && K.shape(fSans, cand, { size: sSize, tracking: -4 }).advance > colW) {
          subLines.push(K.shape(fSans, line, { size: sSize, tracking: -4 }));
          line = w;
        } else line = cand;
      }
      if (line) subLines.push(K.shape(fSans, line, { size: sSize, tracking: -4 }));
    }
    const subTopY = headTopY + head.lines.length * headLH + 52 * u;

    const footCap = Math.round((vert ? 20 : 16) * u);
    const footRun = C.footer ? K.shape(fM, C.footer, { size: sz(fM, footCap), tracking: 40 }) : null;
    const footY = subTopY + subLines.length * (subCap * 1.72) + (subLines.length ? 46 * u : 0);

    if (kickRun) {
      qa.text('kicker', { box: { x0: padL, y0: topY, x1: padL + kickRun.advance, y1: topY + kickerCap }, size: kickerCap, fg: P.amber, bg: P.bg });
    }
    qa.text('headline', {
      box: { x0: padL, y0: headTopY, x1: padL + Math.max(...head.lines.map((l) => l.advance)), y1: headTopY + (head.lines.length - 1) * headLH + head.cap },
      size: head.cap, fg: P.ink, bg: P.bg, lines: head.lines.map((l) => l.items.map((x) => x.w).join(' ')),
    });
    if (subLines.length) {
      qa.text('standfirst', {
        box: { x0: padL, y0: subTopY, x1: padL + Math.max(...subLines.map((rr) => rr.advance)), y1: subTopY + (subLines.length - 1) * subCap * 1.72 + subCap },
        size: subCap, fg: P.muted, bg: P.bg,
      });
    }
    if (footRun) {
      qa.text('footer', { box: { x0: padL, y0: footY, x1: padL + footRun.advance, y1: footY + footCap }, size: footCap, fg: P.muted, bg: P.bg });
    }
    if (badgeRun) {
      const bY = vert ? Math.round(H * 0.625) : Math.round(H * 0.84);
      qa.text('badge', { box: { x0: padL, y0: bY - badgeCap, x1: padL + badgeRun.advance, y1: bY }, size: badgeCap, fg: P.hz, bg: P.bg });
    }

    const tSwap = Math.min(D - 1.2, beat.t(2));
    const tSub = Math.min(D - 0.9, beat.t(1.2));
    qa.hit(0, 'prism open');
    qa.hit(tSwap, 'italic swap');
    qa.hit(tSub, 'standfirst settle');
    qa.keyframe(0, 'open');
    qa.keyframe(Math.min(D, 0.8), 'title-settle');
    qa.keyframe(Math.min(D, tSwap + 0.35), 'italic-swap');
    qa.keyframe(Math.max(0, D - 0.3), 'hold');

    const ruleTr = new K.Track(0.32).spring(0.0, 1, { f: 2.1, z: 0.95 });
    const headTr = new K.Track(0.72).spring(0.0, 1, { f: 2.1, z: 0.95 });
    const subTr = new K.Track(0.0).ease(tSub * 0.55, 0.55, 1, K.expoOut);
    const swapTr = new K.Track(0.0).ease(tSwap, 0.45, 1, K.expoOut);

    return {
      duration: D,
      draw(g, t) {
        const wProg = headTr.at(t);
        const rProg = ruleTr.at(t);
        const sProg = subTr.at(t);
        const swProg = swapTr.at(t);
        const breath = 0.5 + 0.5 * Math.sin((t / 3.6) * Math.PI * 2);

        // 1. Matte obsidian void with subtle warm overhead falloff
        g.fillStyle = P.bg;
        g.fillRect(0, 0, W, H);
        const bgGrad = g.createRadialGradient(W * 0.42, H * 0.25, W * 0.08, W * 0.46, H * 0.38, H * 0.72);
        bgGrad.addColorStop(0, 'rgba(38, 28, 20, 0.42)');
        bgGrad.addColorStop(0.55, 'rgba(13, 11, 9, 0.0)');
        bgGrad.addColorStop(1, 'rgba(6, 5, 4, 0.65)');
        g.fillStyle = bgGrad;
        g.fillRect(0, 0, W, H);

        // 2. Vertical copper margin hairline
        g.fillStyle = 'rgba(213, 140, 85, 0.18)';
        g.fillRect(Math.round(padL * 0.42), Math.round(topY * 0.85), Math.max(1.5, 2 * u), Math.round(H * 0.50 * rProg));

        // 3. Smoked-walnut slab table (front thickness + shadow drop + copper under-lip, echoing 05-prism-horizon)
        const tableY = Math.round(H * (vert ? 0.67 : 0.71));
        const slabBot = tableY + Math.round(235 * u);
        // Deep abyss below the walnut slab
        g.fillStyle = '#070605';
        g.fillRect(0, slabBot, W, H - slabBot);
        // Subtle copper under-shelf lip beneath table slab
        const lipGrad = g.createLinearGradient(0, slabBot + 28 * u, W * 0.72, slabBot + 28 * u);
        lipGrad.addColorStop(0, 'rgba(130, 82, 48, 0.25)');
        lipGrad.addColorStop(0.55, 'rgba(213, 140, 85, 0.52)');
        lipGrad.addColorStop(1, 'rgba(42, 28, 18, 0.0)');
        g.fillStyle = lipGrad;
        g.fillRect(0, slabBot + Math.round(22 * u), Math.round(W * 0.70), Math.round(14 * u));
        // Slab front bevel shadow
        const edgeGrad = g.createLinearGradient(0, slabBot - 38 * u, 0, slabBot);
        edgeGrad.addColorStop(0, '#231710');
        edgeGrad.addColorStop(0.5, '#17100b');
        edgeGrad.addColorStop(1, '#0b0806');
        g.fillStyle = edgeGrad;
        g.fillRect(0, slabBot - Math.round(38 * u), W, Math.round(38 * u));

        // Walnut top surface
        const walGrad = g.createLinearGradient(0, tableY, 0, slabBot - 38 * u);
        walGrad.addColorStop(0, '#1f160f');
        walGrad.addColorStop(0.42, P.walnut);
        walGrad.addColorStop(1, '#1a120c');
        g.fillStyle = walGrad;
        g.fillRect(0, tableY, W, slabBot - tableY - Math.round(38 * u));

        // Warm raking low-amber lamp cone hitting left walnut
        const pool = g.createRadialGradient(W * 0.04, tableY + 52 * u, 16 * u, W * 0.24, tableY + 86 * u, W * 0.70);
        pool.addColorStop(0, `rgba(238, 176, 124, ${(0.34 + 0.06 * breath).toFixed(3)})`);
        pool.addColorStop(0.45, 'rgba(213, 140, 85, 0.10)');
        pool.addColorStop(1, 'rgba(0, 0, 0, 0)');
        g.fillStyle = pool;
        g.fillRect(0, tableY, W, slabBot - tableY);

        // Organic wood grain striations (darker + lighter alternating ribbons)
        g.save();
        for (let i = 0; i < 28; i++) {
          const gy = tableY + 8 * u + i * 7.2 * u;
          g.strokeStyle = i % 2 === 0 ? 'rgba(238, 176, 124, 0.055)' : 'rgba(10, 6, 4, 0.22)';
          g.lineWidth = (1.1 + (i % 3) * 0.9) * u;
          g.beginPath();
          g.moveTo(0, gy);
          g.bezierCurveTo(W * 0.3, gy + Math.sin(i * 1.4) * 5 * u, W * 0.65, gy - Math.cos(i * 0.9) * 5 * u, W, gy + 1.5 * u);
          g.stroke();
        }
        g.restore();

        // Soft upper horizon fade (no harsh wireframe line across table back!)
        const horG = g.createLinearGradient(0, tableY - 2, 0, tableY + 26 * u);
        horG.addColorStop(0, 'rgba(13, 11, 9, 0.92)');
        horG.addColorStop(1, 'rgba(13, 11, 9, 0.0)');
        g.fillStyle = horG;
        g.fillRect(0, tableY - 2, W, 28 * u);

        // 4. Bone cotton slip with subtle deckle micro-edges + soft directional shadow
        const prngPaper = K.rng(ctx.seed ?? 1, 'deckle');
        const poly = [];
        const corners = [
          [W * 0.35, tableY + 46 * u],
          [W * 0.71, tableY + 26 * u],
          [W * 0.92, tableY + 132 * u],
          [W * 0.50, tableY + 162 * u],
        ];
        for (let e = 0; e < 4; e++) {
          const a = corners[e], b = corners[(e + 1) % 4];
          const steps = 16;
          for (let k = 0; k < steps; k++) {
            const f = k / steps;
            const jit = (prngPaper() - 0.5) * 3.2 * u;
            poly.push([a[0] + (b[0] - a[0]) * f + jit, a[1] + (b[1] - a[1]) * f + jit * 0.6]);
          }
        }
        g.save();
        g.shadowColor = 'rgba(0, 0, 0, 0.85)';
        g.shadowBlur = 18 * u;
        g.shadowOffsetX = 6 * u;
        g.shadowOffsetY = 9 * u;
        g.fillStyle = P.paper;
        g.beginPath();
        g.moveTo(poly[0][0], poly[0][1]);
        for (let i = 1; i < poly.length; i++) g.lineTo(poly[i][0], poly[i][1]);
        g.closePath();
        g.fill();
        g.restore();

        // 5. Soft Gaussian-feathered optical dispersion beams (ZERO flat marker stripes!)
        g.save();
        g.beginPath();
        g.moveTo(poly[0][0], poly[0][1]);
        for (let i = 1; i < poly.length; i++) g.lineTo(poly[i][0], poly[i][1]);
        g.closePath();
        g.clip();
        // Paper warm-to-cool falloff & grain
        const pg = g.createLinearGradient(W * 0.35, tableY + 30 * u, W * 0.92, tableY + 150 * u);
        pg.addColorStop(0, 'rgba(30, 22, 16, 0.34)');
        pg.addColorStop(0.55, 'rgba(20, 16, 12, 0.04)');
        pg.addColorStop(1, 'rgba(13, 11, 9, 0.24)');
        g.fillStyle = pg;
        g.fillRect(W * 0.28, tableY, W * 0.72, 220 * u);
        // Subtle cotton tooth speckles inside paper
        const prngTooth = K.rng(ctx.seed ?? 1, 'tooth');
        for (let i = 0; i < 420; i++) {
          g.fillStyle = prngTooth() > 0.5 ? 'rgba(60, 48, 36, 0.05)' : 'rgba(255, 250, 240, 0.08)';
          g.fillRect(W * 0.33 + prngTooth() * W * 0.62, tableY + 18 * u + prngTooth() * 155 * u, 2 * u, 1.5 * u);
        }
        // Feathered caustic light beams using canvas blur filter!
        const shift = Math.sin(t * 0.85) * 4 * u;
        const softBeam = (yOff, w0, rgbaOuter, rgbaCore) => {
          g.save();
          g.filter = `blur(${Math.round(7 * u)}px)`;
          g.strokeStyle = rgbaOuter;
          g.lineWidth = w0;
          g.lineCap = 'round';
          g.beginPath();
          g.moveTo(W * 0.36, tableY + (62 + yOff) * u);
          g.lineTo(W * 0.98, tableY + (114 + yOff + shift * 0.45) * u);
          g.stroke();
          g.filter = `blur(${Math.round(2.5 * u)}px)`;
          g.strokeStyle = rgbaCore;
          g.lineWidth = w0 * 0.38;
          g.beginPath();
          g.moveTo(W * 0.36, tableY + (62 + yOff) * u);
          g.lineTo(W * 0.98, tableY + (114 + yOff + shift * 0.45) * u);
          g.stroke();
          g.restore();
        };
        softBeam(-12, 24 * u, 'rgba(218, 146, 86, 0.58)', `rgba(255, 224, 180, ${(0.72 + 0.18 * breath).toFixed(3)})`);
        softBeam(18, 22 * u, 'rgba(130, 162, 245, 0.45)', `rgba(205, 222, 255, ${(0.62 + 0.18 * breath).toFixed(3)})`);
        g.restore();

        // Warm beam spill beyond right edge of paper onto smoked walnut
        g.save();
        g.filter = `blur(${Math.round(9 * u)}px)`;
        g.strokeStyle = `rgba(238, 176, 124, ${(0.18 + 0.05 * breath).toFixed(3)})`;
        g.lineWidth = 14 * u;
        g.beginPath(); g.moveTo(W * 0.80, tableY + 92 * u); g.lineTo(W * 1.02, tableY + 124 * u); g.stroke();
        g.strokeStyle = `rgba(159, 182, 255, ${(0.14 + 0.04 * breath).toFixed(3)})`;
        g.beginPath(); g.moveTo(W * 0.78, tableY + 114 * u); g.lineTo(W * 1.02, tableY + 148 * u); g.stroke();
        g.restore();

        // 6. Smoked-glass triangular prism — opaque lower shadow contact + internal caustics + crisp bevel gleam
        const px0 = W * 0.15, py0 = tableY + 98 * u;
        const px1 = W * 0.28, py1 = tableY - 38 * u;
        const px2 = W * 0.61, py2 = tableY - 56 * u;
        const px3 = W * 0.67, py3 = tableY + 52 * u;
        const px4 = W * 0.26, py4 = tableY + 110 * u;
        g.save();
        // Contact shadow grounded hard onto walnut & paper
        g.fillStyle = 'rgba(0, 0, 0, 0.82)';
        g.filter = `blur(${Math.round(6 * u)}px)`;
        g.beginPath(); g.moveTo(px0 - 6*u, py0 + 8*u); g.lineTo(px4, py4 + 12*u); g.lineTo(px3 + 12*u, py3 + 10*u); g.lineTo(px2, py3 - 6*u); g.closePath(); g.fill();
        g.filter = 'none';

        // Main smoked glass long body (deep refractive obsidian, NOT flat transparent overlay)
        const sideG = g.createLinearGradient(px1, py1, px3, py3);
        sideG.addColorStop(0, '#0d0f12');
        sideG.addColorStop(0.32, '#22211e');
        sideG.addColorStop(0.58, '#111418');
        sideG.addColorStop(0.84, '#2f241c');
        sideG.addColorStop(1, '#0c0c0e');
        g.fillStyle = sideG;
        g.beginPath(); g.moveTo(px1, py1); g.lineTo(px2, py2); g.lineTo(px3, py3); g.lineTo(px4, py4); g.closePath(); g.fill();

        // Internal oblique amber/blue caustic ribbons clipped cleanly inside glass body
        g.save();
        g.beginPath(); g.moveTo(px1, py1); g.lineTo(px2, py2); g.lineTo(px3, py3); g.lineTo(px4, py4); g.closePath(); g.clip();
        g.filter = `blur(${Math.round(5 * u)}px)`;
        g.strokeStyle = `rgba(238, 176, 124, ${(0.55 + 0.14 * breath).toFixed(3)})`;
        g.lineWidth = 10 * u;
        g.beginPath(); g.moveTo(W * 0.42, py2 - 8*u); g.lineTo(W * 0.56, py3 + 8*u); g.stroke();
        g.strokeStyle = `rgba(159, 182, 255, ${(0.42 + 0.16 * breath).toFixed(3)})`;
        g.lineWidth = 8 * u;
        g.beginPath(); g.moveTo(W * 0.48, py2 - 4*u); g.lineTo(W * 0.36, py4 + 6*u); g.stroke();
        // Horizontal specular interior edge highlight
        g.filter = 'none';
        g.strokeStyle = 'rgba(241, 233, 220, 0.24)';
        g.lineWidth = 1.4 * u;
        g.beginPath(); g.moveTo(px1 + 10*u, py1 + 14*u); g.lineTo(px2 - 12*u, py2 + 16*u); g.stroke();
        g.restore();

        // Front dark triangle end-cap (solid refractive dark glass)
        const triG = g.createLinearGradient(px0, py0, px1, py1);
        triG.addColorStop(0, '#070708');
        triG.addColorStop(0.55, '#1d1b18');
        triG.addColorStop(1, '#3b332c');
        g.fillStyle = triG;
        g.beginPath(); g.moveTo(px0, py0); g.lineTo(px1, py1); g.lineTo(px4, py4); g.closePath(); g.fill();

        // Razor-subtle bevel glints (NOT uniform cartoon white wireframe!)
        g.strokeStyle = 'rgba(241, 233, 220, 0.52)';
        g.lineWidth = Math.max(1.0, 1.3 * u);
        g.beginPath(); g.moveTo(px0, py0); g.lineTo(px1, py1); g.lineTo(px2, py2); g.stroke();
        g.strokeStyle = 'rgba(238, 176, 124, 0.42)';
        g.beginPath(); g.moveTo(px1, py1); g.lineTo(px4, py4); g.stroke();
        g.strokeStyle = 'rgba(159, 182, 255, 0.28)';
        g.beginPath(); g.moveTo(px2, py2); g.lineTo(px3, py3); g.stroke();
        g.restore();

        // 7. Analog film grain
        if (params.grain > 0) {
          g.save();
          const amt = params.grain / 0.032;
          for (const sp of specks) {
            g.fillStyle = sp.a > 0 ? `rgba(241,233,220,${(sp.a * amt).toFixed(3)})` : `rgba(0,0,0,${(-sp.a * amt).toFixed(3)})`;
            g.fillRect(sp.x, sp.y, sp.s, sp.s);
          }
          g.restore();
        }

        // 8. Kicker + copper rule
        if (kickRun) {
          g.save();
          g.globalAlpha = 0.78 + 0.22 * wProg;
          K.drawRun(g, kickRun, padL, topY + kickerCap, { align: 'left', fill: P.amber });
          g.fillStyle = P.copper;
          g.fillRect(padL, topY + kickerCap + 20 * u, Math.round(colW * 0.45 * rProg), Math.max(1.5, 2 * u));
          g.restore();
        }

        // 9. Giant serif headline (visible at frame 0, italic copper swap on beat)
        const rise = (1 - wProg) * 24 * u;
        head.lines.forEach((line, li) => {
          const ly = headTopY + li * headLH + head.cap + rise;
          let x = padL;
          for (const it of line.items) {
            if (it.isSwap) {
              const romanRun = K.shape(fS, it.w, { size: sz(fS, head.cap), tracking: -10 });
              if (swProg < 0.999) {
                g.save();
                g.globalAlpha = (1 - swProg) * (0.82 + 0.18 * wProg);
                K.drawRun(g, romanRun, x, ly, { align: 'left', fill: P.ink });
                g.restore();
              }
              if (swProg > 0.001) {
                g.save();
                g.globalAlpha = swProg;
                K.drawRun(g, it.run, x, ly - (1 - swProg) * 8 * u, { align: 'left', fill: P.amber });
                g.restore();
              }
              x += it.run.advance + head.sp;
            } else {
              g.save();
              g.globalAlpha = 0.82 + 0.18 * wProg;
              K.drawRun(g, it.run, x, ly, { align: 'left', fill: P.ink });
              g.restore();
              x += it.run.advance + head.sp;
            }
          }
        });

        // 10. Standfirst & URL
        if (subLines.length && sProg > 0.01) {
          g.save();
          g.globalAlpha = sProg * 0.96;
          subLines.forEach((sr, i) => {
            K.drawRun(g, sr, padL, subTopY + i * subCap * 1.72 + subCap + (1 - sProg) * 14 * u, { align: 'left', fill: P.muted });
          });
          g.restore();
        }
        if (footRun && sProg > 0.05) {
          g.save();
          g.globalAlpha = sProg * 0.86;
          K.drawRun(g, footRun, padL, footY + footCap, { align: 'left', fill: P.muted });
          g.restore();
        }

        // 11. Pale-blue Hz badge cleanly above TikTok bottom margin
        if (badgeRun) {
          const bY = vert ? Math.round(H * 0.625) : Math.round(H * 0.84);
          g.save();
          g.globalAlpha = 0.72 + 0.28 * breath;
          K.drawRun(g, badgeRun, padL, bY, { align: 'left', fill: P.hz });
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
