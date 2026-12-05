// Ink Bleed editor: adjustments, crop & rotate, scramble, export.
// Geometry (crop / rotate / flip / scramble) is drawn by ONE canvas renderer used for both the on-screen
// preview (at device resolution) and exports. Colour adjustments are CSS filters on screen and
// ctx.filter (or an exact colour-matrix fallback) in exports.
(() => {
  const SLIDES = 4;
  const BASE_W = 1080;                 // all sizes/offsets are in 1080-wide slide units
  const FRAME_FILL = '#d0ff00';
  const STORE = 'inkbleed-edit-v2';
  const ASPECTS = { '4:5': 1350 / 1080, '3:4': 4 / 3, '1:1': 1, '9:16': 16 / 9 };

  // ---------- state ----------
  const ADJUSTMENTS = [
    { group: 'Light',   key: 'exposure',   name: 'Exposure',   min: -100, max: 100 },
    { group: 'Light',   key: 'contrast',   name: 'Contrast',   min: -100, max: 100 },
    { group: 'Color',   key: 'saturation', name: 'Saturation', min: -100, max: 100 },
    { group: 'Color',   key: 'hue',        name: 'Hue',        min: -180, max: 180, unit: '°' },
    { group: 'Color',   key: 'warmth',     name: 'Warmth',     min: -100, max: 100 },
    { group: 'Color',   key: 'bw',         name: 'Black & white', min: 0, max: 100 },
    { group: 'Color',   key: 'sepia',      name: 'Sepia',      min: 0,    max: 100 },
    { group: 'Effects', key: 'blur',       name: 'Blur',       min: 0,    max: 12, step: 0.5 },
    { group: 'Effects', key: 'vignette',   name: 'Vignette',   min: 0,    max: 100 },
    { group: 'Effects', key: 'grain',      name: 'Grain',      min: 0,    max: 100 },
  ];
  const CROP_SLIDERS = [
    { key: 'zoom',  name: 'Zoom',       min: 100, max: 400, unit: '%' },
    { key: 'angle', name: 'Straighten', min: -45, max: 45, step: 0.5, unit: '°' },
  ];
  const SCRAMBLE_SLIDERS = [
    { key: 'tiles', name: 'Tiles per row (per slide)', min: 2, max: 10 },
  ];
  const DITHER_SLIDERS = [
    { key: 'dSize',   name: 'Pixel size', min: 1, max: 12, unit: 'px' },
    { key: 'dLevels', name: 'Levels per channel', min: 2, max: 8 },
    { key: 'dMix',    name: 'Mix with image', min: 0, max: 100, unit: '%' },
  ];
  const ASCII_SLIDERS = [
    { key: 'aSize', name: 'Character size', min: 6, max: 40, unit: 'px' },
  ];
  const HALFTONE_SLIDERS = [
    { key: 'hSize',  name: 'Cell size', min: 4, max: 40, unit: 'px' },
    { key: 'hAngle', name: 'Screen angle', min: 0, max: 90, unit: '°' },
  ];
  const GLITCH_SLIDERS = [
    { key: 'gAmount', name: 'Intensity', min: 0, max: 100, unit: '%' },
  ];
  const isBaked = (s) => s.style !== 'none' || s.gStyle !== 'none';
  const ADJ_KEYS = ADJUSTMENTS.map(a => a.key);
  const DEFAULTS = {
    ...Object.fromEntries(ADJ_KEYS.map(k => [k, 0])),
    aspect: '4:5', zoom: 100, angle: 0, rot: 0, flipX: false, flipY: false, panX: 0, panY: 0,
    seed: 0, tiles: 4, scope: 'spread', tileFlip: false, tileShape: 'grid',
    style: 'none',
    hShape: 'dot', hColor: 'ink', hSize: 10, hAngle: 45,
    gStyle: 'none', gAmount: 50, gSeed: 1,
    dAlgo: 'bayer', dPalette: 'ink', dSize: 3, dLevels: 3, dMix: 100,
    aChars: 'classic', aColor: 'lime', aSize: 14, aInvert: false,
    layers: [],                          // text + stickers (overlays.js); replaced, never mutated, so history can compare by reference
  };
  const KEYS = Object.keys(DEFAULTS);
  const CROP_KEYS = ['aspect', 'zoom', 'angle', 'rot', 'flipX', 'flipY', 'panX', 'panY'];

  const PRESETS = [
    { name: 'Original', v: {} },
    { name: 'Vivid',    v: { exposure: 5, contrast: 20, saturation: 45 } },
    { name: 'Acid',     v: { hue: 120, saturation: 60, contrast: 15 } },
    { name: 'Noir',     v: { bw: 100, contrast: 35, exposure: -5, vignette: 45, grain: 25 } },
    { name: 'Faded',    v: { contrast: -25, saturation: -30, exposure: 10, sepia: 15, grain: 15 } },
    { name: 'Warm',     v: { warmth: 55, saturation: 10 } },
    { name: 'Cool',     v: { warmth: -55, exposure: 5, hue: -10 } },
    { name: 'Dream',    v: { blur: 1.5, exposure: 12, saturation: 20, vignette: 30 } },
  ].map(p => ({ ...p, v: { ...Object.fromEntries(ADJ_KEYS.map(k => [k, 0])), ...p.v } }));

  // ---------- colour effects (shared maths) ----------
  function filterCss(s, unit) {
    const f = [];
    if (s.exposure)   f.push(`brightness(${1 + s.exposure / 100})`);
    if (s.contrast)   f.push(`contrast(${1 + s.contrast / 100})`);
    if (s.saturation) f.push(`saturate(${1 + s.saturation / 100})`);
    if (s.hue)        f.push(`hue-rotate(${s.hue}deg)`);
    if (s.bw)         f.push(`grayscale(${s.bw / 100})`);
    if (s.sepia)      f.push(`sepia(${s.sepia / 100})`);
    if (s.blur)       f.push(`blur(${(s.blur * unit).toFixed(2)}px)`);
    return f.length ? f.join(' ') : 'none';
  }
  const warmthColor = (v) => v > 0 ? 'rgb(255,138,0)' : 'rgb(0,112,255)';
  const warmthAlpha = (v) => Math.abs(v) / 100 * 0.6;
  const vignetteAlpha = (v) => v / 100 * 0.85;
  const grainAlpha = (v) => v / 100 * 0.7;

  // Does this browser apply ctx.filter? (Safari historically doesn't.) If not, exports use colourMatrixFallback.
  const CTX_FILTER_OK = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 2;
    const g = c.getContext('2d');
    if (!('filter' in g)) return false;
    g.filter = 'invert(1)'; g.fillStyle = '#000'; g.fillRect(0, 0, 2, 2);
    return g.getImageData(0, 0, 1, 1).data[0] > 200;
  })();

  // CSS filter functions as sRGB colour matrices (Filter Effects spec), applied in the same order.
  function colourMatrices(s) {
    const M = [];
    const lin = (a, b) => ({ m: [a, 0, 0, 0, a, 0, 0, 0, a], o: b });  // c*a + b
    if (s.exposure)   M.push(lin(1 + s.exposure / 100, 0));
    if (s.contrast) { const a = 1 + s.contrast / 100; M.push(lin(a, 0.5 - 0.5 * a)); }
    if (s.saturation) { const v = 1 + s.saturation / 100; M.push({ o: 0, m: [
      .213 + .787 * v, .715 - .715 * v, .072 - .072 * v,
      .213 - .213 * v, .715 + .285 * v, .072 - .072 * v,
      .213 - .213 * v, .715 - .715 * v, .072 + .928 * v] }); }
    if (s.hue) { const r = s.hue * Math.PI / 180, c = Math.cos(r), n = Math.sin(r); M.push({ o: 0, m: [
      .213 + c * .787 - n * .213, .715 - c * .715 - n * .715, .072 - c * .072 + n * .928,
      .213 - c * .213 + n * .143, .715 + c * .285 + n * .140, .072 - c * .072 - n * .283,
      .213 - c * .213 - n * .787, .715 - c * .715 + n * .715, .072 + c * .928 + n * .072] }); }
    if (s.bw) { const a = 1 - s.bw / 100; M.push({ o: 0, m: [
      .2126 + .7874 * a, .7152 - .7152 * a, .0722 - .0722 * a,
      .2126 - .2126 * a, .7152 + .2848 * a, .0722 - .0722 * a,
      .2126 - .2126 * a, .7152 - .7152 * a, .0722 + .9278 * a] }); }
    if (s.sepia) { const a = 1 - s.sepia / 100; M.push({ o: 0, m: [
      .393 + .607 * a, .769 - .769 * a, .189 - .189 * a,
      .349 - .349 * a, .686 + .314 * a, .168 - .168 * a,
      .272 - .272 * a, .534 - .534 * a, .131 + .869 * a] }); }
    return M;
  }
  function colourMatrixFallback(ctx, w, h, s) {
    const M = colourMatrices(s);
    if (!M.length) return;
    const img = ctx.getImageData(0, 0, w, h), d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      let r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255;
      for (const { m, o } of M) {
        const R = m[0] * r + m[1] * g + m[2] * b + o;
        const G = m[3] * r + m[4] * g + m[5] * b + o;
        const B = m[6] * r + m[7] * g + m[8] * b + o;
        r = R < 0 ? 0 : R > 1 ? 1 : R; g = G < 0 ? 0 : G > 1 ? 1 : G; b = B < 0 ? 0 : B > 1 ? 1 : B;
      }
      d[i] = r * 255; d[i + 1] = g * 255; d[i + 2] = b * 255;
    }
    ctx.putImageData(img, 0, 0);
  }

  // grain tile, shared by preview and export
  const TILE = 256;
  const grainTile = document.createElement('canvas');
  grainTile.width = grainTile.height = TILE;
  {
    const g = grainTile.getContext('2d');
    const d = g.createImageData(TILE, TILE);
    for (let i = 0; i < d.data.length; i += 4) {
      const n = 128 + (Math.random() - 0.5) * 255;
      d.data[i] = d.data[i + 1] = d.data[i + 2] = n; d.data[i + 3] = 255;
    }
    g.putImageData(d, 0, 0);
  }

  // ---------- geometry: crop / rotate / flip ----------
  const $ = (id) => document.getElementById(id);
  const src = $('src');                       // the 8640×2700 source image
  const IW = 8640, IH = 2700;
  const aspectOf = (s) => ASPECTS[s.aspect] || ASPECTS['4:5'];
  const thetaOf = (s) => (s.rot + s.angle) * Math.PI / 180;

  // frame-rotated bounding box → smallest image scale that still covers the frame
  function cover(s, FW, FH) {
    const t = thetaOf(s), c = Math.abs(Math.cos(t)), n = Math.abs(Math.sin(t));
    const bw = FW * c + FH * n, bh = FW * n + FH * c;
    return { k: Math.max(bw / IW, bh / IH), bw, bh };
  }
  // keep the pan inside the image so no empty corners show (computed in 1080-unit space)
  function clampPan(s) {
    const FW = BASE_W * SLIDES, FH = BASE_W * aspectOf(s);
    const { k, bw, bh } = cover(s, FW, FH);
    const z = k * s.zoom / 100;
    const ax = Math.max(0, (IW * z - bw) / 2), ay = Math.max(0, (IH * z - bh) / 2);
    const t = thetaOf(s), c = Math.cos(t), n = Math.sin(t);
    let lx = s.panX * c + s.panY * n, ly = -s.panX * n + s.panY * c;     // into image axes
    lx = Math.max(-ax, Math.min(ax, lx)); ly = Math.max(-ay, Math.min(ay, ly));
    s.panX = lx * c - ly * n; s.panY = lx * n + ly * c;
  }

  // draw the cropped/rotated spread (no colour) at `scale` px per 1080-unit
  function renderBase(s, scale) {
    const sw = BASE_W * scale, sh = sw * aspectOf(s);
    const c = document.createElement('canvas');
    c.width = Math.round(sw * SLIDES); c.height = Math.round(sh);
    const ctx = c.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = FRAME_FILL;
    ctx.fillRect(0, 0, c.width, c.height);
    const { k } = cover(s, c.width, c.height);
    const z = k * s.zoom / 100;
    ctx.translate(c.width / 2 + s.panX * scale, c.height / 2 + s.panY * scale);
    ctx.rotate(thetaOf(s));
    ctx.scale(s.flipX ? -1 : 1, s.flipY ? -1 : 1);
    ctx.drawImage(src, -IW * z / 2, -IH * z / 2, IW * z, IH * z);
    return c;
  }

  // ---------- scramble ----------
  function rng(seed) {                         // mulberry32
    let a = seed >>> 0;
    return () => {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  // Tiles in output px: { x, y, w, h, kind } (bounding box + shape). perm[dest] = source tile index.
  // Tiles only swap with tiles of the same kind (e.g. up-triangles with up-triangles), so shapes always fit.
  const TILE_SHAPES = [
    { v: 'grid',     name: 'Grid',      icon: '▦' },
    { v: 'strips',   name: 'Strips',    icon: '▥' },
    { v: 'bands',    name: 'Bands',     icon: '☰' },
    { v: 'hex',      name: 'Hexagons',  icon: '⬢' },
    { v: 'tri',      name: 'Triangles', icon: '▲' },
    { v: 'circle',   name: 'Circles',   icon: '●' },
    { v: 'diamond',  name: 'Diamonds',  icon: '◆' },
  ];
  function tileLayout(s, W, H) {
    const n = s.tiles, sw = W / SLIDES, rects = [];
    const add = (x, y, w, h, kind) => rects.push({ x, y, w, h, kind });
    const shape = s.tileShape || 'grid';
    if (shape === 'grid' || shape === 'strips' || shape === 'bands') {
      const cols = shape === 'bands' ? 1 : shape === 'strips' ? n * 2 : n;
      const rows = shape === 'strips' ? 1 : Math.max(1, Math.round(n * aspectOf(s) * (shape === 'bands' ? 2 : 1)));
      for (let sl = 0; sl < SLIDES; sl++)
        for (let r = 0; r < rows; r++)
          for (let c = 0; c < cols; c++) {
            const x0 = Math.round(sl * sw + c * sw / cols), x1 = Math.round(sl * sw + (c + 1) * sw / cols);
            const y0 = Math.round(r * H / rows), y1 = Math.round((r + 1) * H / rows);
            add(x0, y0, x1 - x0, y1 - y0, 'rect');
          }
    } else if (shape === 'hex') {                 // pointy-top hexagons, offset rows
      const w = sw / n, h = w * 2 / Math.sqrt(3), step = h * 0.75;
      for (let r = 0; r * step - h / 2 < H; r++) {
        const off = (r % 2) * w / 2;
        for (let c = -1; c * w + off - w / 2 < W; c++) add(c * w + off - w / 2, r * step - h / 2, w, h, 'hex');
      }
    } else if (shape === 'tri') {                 // alternating up / down triangles
      const w = sw / n, h = w * Math.sqrt(3) / 2;
      for (let r = 0; r * h < H; r++)
        for (let i = -1; i * w / 2 < W; i++) add(i * w / 2, r * h, w, h, (i + r) % 2 ? 'tri-down' : 'tri-up');
    } else if (shape === 'circle') {
      const d = sw / n;
      for (let r = 0; r * d < H; r++) for (let c = 0; c * d < W; c++) add(c * d, r * d, d, d, 'circle');
    } else if (shape === 'diamond') {             // two interleaved lattices tile the plane
      const w = sw / n, h = w;
      for (let r = -1; r * h < H + h; r++)
        for (let c = -1; c * w < W + w; c++) {
          add(c * w - w / 2, r * h - h / 2, w, h, 'diamond');
          add(c * w, r * h, w, h, 'diamond');
        }
    }
    const N = rects.length;
    const perm = [...Array(N).keys()];
    const flips = new Array(N).fill(0);
    if (s.seed) {
      const rand = rng(s.seed);
      const groups = new Map();
      rects.forEach((t, i) => {
        const slide = Math.min(SLIDES - 1, Math.max(0, Math.floor((t.x + t.w / 2) / sw)));
        const key = t.kind + (s.scope === 'slide' ? ':' + slide : '');
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(i);
      });
      for (const idx of groups.values()) {
        const shuffled = idx.slice();
        for (let i = shuffled.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]; }
        idx.forEach((dest, k) => { perm[dest] = shuffled[k]; });
      }
      if (s.tileFlip) for (let i = 0; i < N; i++) {
        const f = Math.floor(rand() * 4);
        flips[i] = rects[i].kind.startsWith('tri') ? f & 1 : f;   // a flipped-y triangle wouldn't fit its slot
      }
    }
    return { rects, perm, flips };
  }
  function tilePath(ctx, kind, w, h) {            // centred on 0,0
    ctx.beginPath();
    if (kind === 'hex') {
      ctx.moveTo(0, -h / 2); ctx.lineTo(w / 2, -h / 4); ctx.lineTo(w / 2, h / 4);
      ctx.lineTo(0, h / 2); ctx.lineTo(-w / 2, h / 4); ctx.lineTo(-w / 2, -h / 4);
    } else if (kind === 'tri-up') {
      ctx.moveTo(0, -h / 2); ctx.lineTo(w / 2, h / 2); ctx.lineTo(-w / 2, h / 2);
    } else if (kind === 'tri-down') {
      ctx.moveTo(-w / 2, -h / 2); ctx.lineTo(w / 2, -h / 2); ctx.lineTo(0, h / 2);
    } else if (kind === 'circle') {
      ctx.arc(0, 0, Math.min(w, h) / 2, 0, Math.PI * 2);
    } else if (kind === 'diamond') {
      ctx.moveTo(0, -h / 2); ctx.lineTo(w / 2, 0); ctx.lineTo(0, h / 2); ctx.lineTo(-w / 2, 0);
    }
    ctx.closePath();
  }
  // compose tiles from `base` onto ctx. anim = { from: Map(src → rect), t, delays } for the shuffle animation
  function composeTiles(ctx, base, s, anim) {
    if (!s.seed && !anim) { ctx.drawImage(base, 0, 0); return; }
    const { rects, perm, flips } = tileLayout(s, base.width, base.height);
    ctx.fillStyle = '#0b0b0b';
    ctx.fillRect(0, 0, base.width, base.height);
    const ease = (u) => u < .5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
    perm.forEach((srcIdx, dest) => {
      const sr = rects[srcIdx];
      let d = rects[dest];
      if (anim) {
        const f = anim.from.get(srcIdx) || sr;
        const u = ease(Math.min(1, Math.max(0, (anim.t - (anim.delays[srcIdx] || 0)) / (1 - 0.35))));
        d = { x: f.x + (d.x - f.x) * u, y: f.y + (d.y - f.y) * u, w: f.w + (d.w - f.w) * u, h: f.h + (d.h - f.h) * u };
      }
      const fl = flips[dest];
      ctx.save();
      ctx.translate(d.x + d.w / 2, d.y + d.h / 2);
      if (sr.kind !== 'rect') { tilePath(ctx, rects[dest].kind, d.w, d.h); ctx.clip(); }
      ctx.scale(fl & 1 ? -1 : 1, fl & 2 ? -1 : 1);
      // clamp the source rect to the canvas (edge tiles overhang it; some browsers draw nothing otherwise)
      const kx = d.w / sr.w, ky = d.h / sr.h;
      const x0 = Math.max(0, sr.x), y0 = Math.max(0, sr.y);
      const x1 = Math.min(base.width, sr.x + sr.w), y1 = Math.min(base.height, sr.y + sr.h);
      if (x1 > x0 && y1 > y0)
        ctx.drawImage(base, x0, y0, x1 - x0, y1 - y0,
          -d.w / 2 + (x0 - sr.x) * kx, -d.h / 2 + (y0 - sr.y) * ky, (x1 - x0) * kx, (y1 - y0) * ky);
      ctx.restore();
    });
  }
  function renderScene(s, scale, anim) {
    const base = renderBase(s, scale);
    if (!s.seed && !anim) return base;
    const c = document.createElement('canvas');
    c.width = base.width; c.height = base.height;
    composeTiles(c.getContext('2d'), base, s, anim);
    return c;
  }

  // ---------- stylize: dither + ASCII (pixel effects, same code for preview and export) ----------
  const PALETTES = {
    mono:      { name: 'Mono',        c: ['#000000', '#ffffff'] },
    ink:       { name: 'Ink & lime',  c: ['#0b0b0b', '#d0ff00'] },
    bleed:     { name: 'Ink Bleed',   c: ['#0b0b0b', '#5b3df5', '#e6c8ff', '#d0ff00'] },
    gameboy:   { name: 'Game Boy',    c: ['#0f380f', '#306230', '#8bac0f', '#9bbc0f'] },
    cmy:       { name: 'CMY',         c: ['#000000', '#00ffff', '#ff00ff', '#ffff00', '#ffffff'] },
    posterize: { name: 'Posterize',   c: ['#ff0000', '#00ff00', '#0000ff', '#ffff00', '#00ffff', '#ff00ff'] },
  };
  const hexRgb = (h) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const BAYER = (() => {                       // 8×8 ordered-dither matrix, values 0..1
    let m = [[0]];
    for (let n = 1; n < 8; n *= 2) {
      const s = m.length * 2, nm = Array.from({ length: s }, () => new Array(s));
      for (let y = 0; y < m.length; y++) for (let x = 0; x < m.length; x++) {
        const v = m[y][x] * 4;
        nm[y][x] = v; nm[y][x + m.length] = v + 2; nm[y + m.length][x] = v + 3; nm[y + m.length][x + m.length] = v + 1;
      }
      m = nm;
    }
    return m.map(r => r.map(v => (v + 0.5) / 64));
  })();

  // c: canvas to modify in place. scale: px per 1080-unit. offset: x px of this canvas within the spread
  // (keeps the dither/character grid aligned between single-slide and full-spread renders).
  function stylize(c, s, scale, offset) {
    if (s.style === 'dither') dither(c, s, scale, offset);
    else if (s.style === 'halftone') InkFX.halftone(c, s, scale, offset);
    else if (s.style === 'ascii') ascii(c, s, scale, offset);
    InkFX.glitch(c, s, scale, offset);                   // glitch filters stack on top of any effect
  }

  function dither(c, s, scale, offset) {
    const cell = Math.max(1, s.dSize * scale);
    const ox = offset % cell;                  // grid phase so cells line up across slides
    const gw = Math.ceil((c.width + ox) / cell), gh = Math.ceil(c.height / cell);
    const small = document.createElement('canvas');
    small.width = gw; small.height = gh;
    const sg = small.getContext('2d', { willReadFrequently: true });
    sg.imageSmoothingQuality = 'high';
    sg.drawImage(c, -ox / cell, 0, c.width / cell, c.height / cell);
    const img = sg.getImageData(0, 0, gw, gh), d = img.data;
    const gx0 = Math.round((offset - ox) / cell);   // global cell column of this canvas's first cell

    const poster = s.dPalette === 'posterize';
    const L = s.dLevels - 1;
    const pal = poster ? null : PALETTES[s.dPalette].c.map(hexRgb);
    const nearest = (r, g, b, out) => {
      if (poster) { out[0] = Math.round(r / 255 * L) * 255 / L; out[1] = Math.round(g / 255 * L) * 255 / L; out[2] = Math.round(b / 255 * L) * 255 / L; return; }
      let best = 0, bd = Infinity;
      for (let i = 0; i < pal.length; i++) {
        const p = pal[i], dr = r - p[0], dg = g - p[1], db = b - p[2];
        const dd = dr * dr * .3 + dg * dg * .59 + db * db * .11;
        if (dd < bd) { bd = dd; best = i; }
      }
      out[0] = pal[best][0]; out[1] = pal[best][1]; out[2] = pal[best][2];
    };
    const q = [0, 0, 0];
    if (s.dAlgo === 'bayer') {
      const spread = poster ? 255 / L : Math.min(255, 255 / (pal.length - 1) * 1.1);
      for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
        const i = (y * gw + x) * 4;
        const t = (BAYER[y & 7][(x + gx0) & 7] - 0.5) * spread;
        nearest(d[i] + t, d[i + 1] + t, d[i + 2] + t, q);
        d[i] = q[0]; d[i + 1] = q[1]; d[i + 2] = q[2];
      }
    } else {
      // error diffusion: Floyd–Steinberg or Atkinson
      const buf = new Float32Array(gw * gh * 3);
      for (let i = 0, j = 0; i < d.length; i += 4, j += 3) { buf[j] = d[i]; buf[j + 1] = d[i + 1]; buf[j + 2] = d[i + 2]; }
      const kernel = s.dAlgo === 'floyd'
        ? [[1, 0, 7 / 16], [-1, 1, 3 / 16], [0, 1, 5 / 16], [1, 1, 1 / 16]]
        : [[1, 0, 1 / 8], [2, 0, 1 / 8], [-1, 1, 1 / 8], [0, 1, 1 / 8], [1, 1, 1 / 8], [0, 2, 1 / 8]];
      for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
        const j = (y * gw + x) * 3;
        const r = buf[j], g = buf[j + 1], b = buf[j + 2];
        nearest(r, g, b, q);
        const er = r - q[0], eg = g - q[1], eb = b - q[2];
        const i = (y * gw + x) * 4;
        d[i] = q[0]; d[i + 1] = q[1]; d[i + 2] = q[2];
        for (const [dx, dy, w] of kernel) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || nx >= gw || ny >= gh) continue;
          const k = (ny * gw + nx) * 3;
          buf[k] += er * w; buf[k + 1] += eg * w; buf[k + 2] += eb * w;
        }
      }
    }
    sg.putImageData(img, 0, 0);
    const ctx = c.getContext('2d');
    ctx.save();
    ctx.imageSmoothingEnabled = false;          // crisp, square dither pixels
    ctx.globalAlpha = s.dMix / 100;
    ctx.drawImage(small, -ox, 0, gw * cell, gh * cell);
    ctx.restore();
  }

  const CHARSETS = {
    classic: ' .:-=+*#%@',
    dense:   ' .\'`^",:;Il!i><~+_-?][}{1)(|/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$',
    blocks:  ' ░▒▓█',
    binary:  '  0011',
    dots:    ' ·•●',
  };
  const ASCII_COLORS = {
    lime:   { bg: '#0b0b0b', fg: '#d0ff00' },
    mono:   { bg: '#000000', fg: '#ffffff' },
    color:  { bg: '#0b0b0b', fg: null },        // each character takes its cell's colour
    paper:  { bg: '#f1eee6', fg: '#141414', dark: true },
    matrix: { bg: '#020a03', fg: '#22ff66' },
  };
  const ASCII_LOOKS = [
    { name: 'Neon',      v: { aChars: 'classic', aColor: 'lime',   aSize: 14, aInvert: false } },
    { name: 'Terminal',  v: { aChars: 'dense',   aColor: 'matrix', aSize: 10, aInvert: false } },
    { name: 'Newsprint', v: { aChars: 'classic', aColor: 'paper',  aSize: 12, aInvert: false } },
    { name: 'Colour',    v: { aChars: 'dense',   aColor: 'color',  aSize: 12, aInvert: false } },
    { name: 'Blocks',    v: { aChars: 'blocks',  aColor: 'mono',   aSize: 16, aInvert: false } },
    { name: 'Binary',    v: { aChars: 'binary',  aColor: 'matrix', aSize: 14, aInvert: false } },
  ];

  function ascii(c, s, scale, offset) {
    const ch = s.aSize * scale, cw = ch * 0.6;          // Space Mono advance = 0.6em
    const ox = offset % cw;
    const cols = Math.ceil((c.width + ox) / cw), rows = Math.ceil(c.height / ch);
    const small = document.createElement('canvas');
    small.width = cols; small.height = rows;
    const sg = small.getContext('2d', { willReadFrequently: true });
    sg.imageSmoothingQuality = 'high';
    sg.drawImage(c, -ox / cw, 0, c.width / cw, c.height / ch);
    const d = sg.getImageData(0, 0, cols, rows).data;

    const theme = ASCII_COLORS[s.aColor];
    const ramp = CHARSETS[s.aChars];
    const ctx = c.getContext('2d');
    ctx.save();
    ctx.globalAlpha = 1; ctx.filter = 'none'; ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = theme.bg;
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.font = `700 ${ch}px "Space Mono", ui-monospace, monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (theme.fg) ctx.fillStyle = theme.fg;
    for (let y = 0; y < rows; y++) {
      const cy = (y + 0.5) * ch;
      for (let x = 0; x < cols; x++) {
        const i = (y * cols + x) * 4;
        let lum = (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255;
        if (theme.dark) lum = 1 - lum;               // dark ink on paper: dark areas get dense glyphs
        if (s.aInvert) lum = 1 - lum;
        const g = ramp[Math.min(ramp.length - 1, Math.floor(lum * ramp.length))];
        if (g === ' ') continue;
        if (!theme.fg) {                              // colour mode: brighten so glyphs read on black
          const k = 1.25;
          ctx.fillStyle = `rgb(${Math.min(255, d[i] * k)},${Math.min(255, d[i + 1] * k)},${Math.min(255, d[i + 2] * k)})`;
        }
        ctx.fillText(g, x * cw - ox + cw / 2, cy);
      }
    }
    ctx.restore();
  }

  // ---------- DOM ----------
  const viewer = $('viewer');
  const scene = $('scene');
  const filtered = $('filtered');
  const fxWarmth = $('fxWarmth'), fxVignette = $('fxVignette'), fxGrain = $('fxGrain');
  const map = $('map'), mapCanvas = $('mapCanvas');
  const lensCanvas = () => $('lensCanvas');
  fxGrain.style.backgroundImage = `url(${grainTile.toDataURL()})`;

  let state = load() || { ...DEFAULTS };
  let committed = { ...state };
  const past = [], future = [];
  let imageReady = false;

  // ---------- sliders ----------
  const inputs = {};
  function makeSlider(a, parent) {
    const row = document.createElement('label');
    row.className = 'slider';
    row.title = 'Double-click to reset';
    row.innerHTML = `<span class="name">${a.name}</span><output></output>
      <input type="range" min="${a.min}" max="${a.max}" step="${a.step || 1}" aria-label="${a.name}">`;
    const input = row.querySelector('input');
    input.value = state[a.key];
    input.addEventListener('input', () => { state[a.key] = +input.value; if (CROP_KEYS.includes(a.key)) clampPan(state); sync(a.key); });
    input.addEventListener('change', commit);
    row.addEventListener('dblclick', () => { state[a.key] = DEFAULTS[a.key]; clampPan(state); sync(); commit(); });
    inputs[a.key] = { a, row, input, out: row.querySelector('output') };
    parent.appendChild(row);
  }
  const slidersEl = $('sliders');
  for (const group of [...new Set(ADJUSTMENTS.map(a => a.group))]) {
    const sec = document.createElement('section');
    sec.className = 'group';
    sec.innerHTML = `<h3>${group}</h3>`;
    ADJUSTMENTS.filter(a => a.group === group).forEach(a => makeSlider(a, sec));
    slidersEl.appendChild(sec);
  }
  $('cropSliders').innerHTML = '<h3>Crop</h3>';
  CROP_SLIDERS.forEach(a => makeSlider(a, $('cropSliders')));
  $('scrambleSliders').innerHTML = '<h3>Grid</h3>';
  SCRAMBLE_SLIDERS.forEach(a => makeSlider(a, $('scrambleSliders')));
  DITHER_SLIDERS.forEach(a => makeSlider(a, $('ditherSliders')));
  ASCII_SLIDERS.forEach(a => makeSlider(a, $('asciiSliders')));
  $('asciiSliders').appendChild($('asciiSliders').querySelector('.switch'));   // switch after the slider

  // dither palette swatches
  const swatches = Object.entries(PALETTES).map(([k, p]) => {
    const b = document.createElement('button');
    b.className = 'swatch';
    b.setAttribute('role', 'radio');
    b.dataset.v = k;
    b.innerHTML = `<span class="chips">${p.c.map(c => `<i style="background:${c}"></i>`).join('')}</span><span>${p.name}</span>`;
    $('dPalette').appendChild(b);
    return b;
  });
  // ASCII looks: each card previews its own colours and characters
  const looks = ASCII_LOOKS.map((l) => {
    const t = ASCII_COLORS[l.v.aColor], r = CHARSETS[l.v.aChars];
    const sample = [0, 1, 2].map(row => Array.from({ length: 12 }, (_, i) =>
      r[Math.floor(((Math.sin(i * .7 + row) + 1) / 2) * (r.length - 1))]).join('')).join('\n');
    const b = document.createElement('button');
    b.className = 'look';
    const pre = document.createElement('pre');
    pre.textContent = sample;
    pre.style.background = t.bg;
    pre.style.color = t.fg || '#b48cff';
    b.append(pre, l.name);
    b.addEventListener('click', () => { state = { ...state, style: 'ascii', ...l.v }; sync(); commit(); });
    $('asciiLooks').appendChild(b);
    return { l, b };
  });

  // presets (colour only, crop/scramble kept)
  const presetBtns = PRESETS.map((p) => {
    const b = document.createElement('button');
    b.className = 'preset';
    b.innerHTML = `<span class="thumb"></span><span>${p.name}</span>`;
    b.addEventListener('click', () => { state = { ...state, ...p.v }; sync(); commit(); });
    $('presets').appendChild(b);
    return { p, b, thumb: b.querySelector('.thumb') };
  });

  // segmented controls bound to state
  function bindSeg(id, key, after) {
    const seg = $(id);
    seg.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      state[key] = b.dataset.v;
      after && after();
      sync(); commit();
    });
  }
  bindSeg('aspect', 'aspect', () => clampPan(state));
  bindSeg('style', 'style');
  bindSeg('dAlgo', 'dAlgo');
  bindSeg('dPalette', 'dPalette');
  bindSeg('aChars', 'aChars');
  bindSeg('aColor', 'aColor');
  $('aInvert').addEventListener('change', (e) => { state.aInvert = e.target.checked; sync(); commit(); });
  bindSeg('scope2', 'scope', () => { if (state.seed) animateScramble(); });
  $('tileFlip').addEventListener('change', (e) => { state.tileFlip = e.target.checked; if (state.seed) animateScramble(); sync(); commit(); });

  // tile shapes
  for (const t of TILE_SHAPES) {
    const b = document.createElement('button');
    b.setAttribute('role', 'radio');
    b.dataset.v = t.v;
    b.innerHTML = `<span class="ico">${t.icon}</span>${t.name}`;
    $('tileShape').appendChild(b);
  }
  bindSeg('tileShape', 'tileShape', () => { if (state.seed) animateScramble(true); });

  // halftone + glitch
  HALFTONE_SLIDERS.forEach(a => makeSlider(a, $('halftoneSliders')));
  GLITCH_SLIDERS.forEach(a => makeSlider(a, $('glitchSliders')));
  bindSeg('hShape', 'hShape');
  bindSeg('hColor', 'hColor');
  bindSeg('gStyle', 'gStyle', () => { if (state.gStyle !== 'none' && !state.gSeed) state.gSeed = 1; });
  $('reglitch').addEventListener('click', () => {
    if (state.gStyle === 'none') state.gStyle = 'vhs';
    state.gSeed = 1 + Math.floor(Math.random() * 1e6);
    sync(); commit();
    viewer.animate([{ transform: 'translateX(-4px) skewX(-2deg)' }, { transform: 'translateX(3px)' }, { transform: 'none' }], { duration: 220, easing: 'steps(3)' });
  });

  // crop buttons
  const turn = (d) => { state.rot = ((state.rot + d) % 360 + 360) % 360; clampPan(state); sync(); commit(); spin(d); };
  $('rotL').addEventListener('click', () => turn(-90));
  $('rotR').addEventListener('click', () => turn(90));
  $('flipH').addEventListener('click', () => { state.flipX = !state.flipX; sync(); commit(); });
  $('flipV').addEventListener('click', () => { state.flipY = !state.flipY; sync(); commit(); });
  $('resetCrop').addEventListener('click', () => { CROP_KEYS.forEach(k => state[k] = DEFAULTS[k]); sync(); commit(); });
  function spin(d) {                          // little rotation wobble on the viewer for feedback
    viewer.animate([{ transform: `rotate(${-d / 12}deg) scale(.97)` }, { transform: 'none' }],
      { duration: 380, easing: 'cubic-bezier(.2,.8,.2,1)' });
  }

  // scramble buttons
  let scrambleAnim = null;
  $('scrambleBtn').addEventListener('click', () => {
    state.seed = 1 + Math.floor(Math.random() * 2 ** 31);
    animateScramble();
    sync(); commit();
    const die = $('scrambleBtn').querySelector('.die');
    die.textContent = '⚀⚁⚂⚃⚄⚅'[Math.floor(Math.random() * 6)];
    die.classList.remove('roll'); void die.offsetWidth; die.classList.add('roll');
  });
  $('restoreBtn').addEventListener('click', () => { if (!state.seed) return; state.seed = 0; animateScramble(); sync(); commit(); });

  // ---------- sync UI ↔ state ----------
  function sync(changedKey) {
    for (const k in inputs) {
      const { a, row, input, out } = inputs[k];
      const v = state[k];
      if (+input.value !== v) input.value = v;
      const pct = (v - a.min) / (a.max - a.min) * 100;
      const zero = a.min < 0 ? (0 - a.min) / (a.max - a.min) * 100 : 0;
      input.style.setProperty('--pct', pct + '%');
      input.style.setProperty('--zero', zero + '%');
      const text = (v > 0 && a.min < 0 ? '+' : '') + v + (a.unit || '');
      if (out.textContent !== text) {
        out.textContent = text;
        if (k === changedKey) { out.classList.remove('pop'); void out.offsetWidth; out.classList.add('pop'); }
      }
      row.classList.toggle('changed', v !== DEFAULTS[k]);
    }
    $('halftoneCtl').hidden = state.style !== 'halftone';
    $('reglitch').disabled = state.gStyle === 'none';
    $('glitchSliders').hidden = state.gStyle === 'none';
    for (const id of ['aspect', 'scope2', 'style', 'dAlgo', 'dPalette', 'aChars', 'aColor', 'tileShape', 'hShape', 'hColor', 'gStyle']) {
      const key = id === 'scope2' ? 'scope' : id;
      $(id).querySelectorAll('button').forEach(b => b.setAttribute('aria-checked', b.dataset.v === state[key]));
    }
    $('ditherCtl').hidden = state.style !== 'dither';
    $('asciiCtl').hidden = state.style !== 'ascii';
    inputs.dLevels.row.hidden = state.dPalette !== 'posterize';
    $('aInvert').checked = state.aInvert;
    looks.forEach(({ l, b }) => b.setAttribute('aria-pressed',
      state.style === 'ascii' && Object.keys(l.v).every(k => l.v[k] === state[k])));
    viewer.classList.toggle('baked', isBaked(state));
    $('flipH').setAttribute('aria-pressed', state.flipX);
    $('flipV').setAttribute('aria-pressed', state.flipY);
    $('tileFlip').checked = state.tileFlip;
    $('restoreBtn').disabled = !state.seed;
    presetBtns.forEach(({ p, b }) => b.setAttribute('aria-pressed', ADJ_KEYS.every(k => p.v[k] === state[k])));
    window.carousel.setAspect(aspectOf(state));   // relayout if the crop ratio changed (fires carousel:layout)
    applyCss();
    requestRender();
    describeExport();
    window.InkLayers?.refresh();
    save();
  }

  // overlays.js edits layers through here: no scene re-render, just the layer canvas and map
  function setLayers(layers, { commit: doCommit = false } = {}) {
    state.layers = layers;
    window.InkLayers?.refresh();
    drawMap();
    if (doCommit) { commit(); save(); }
  }

  function applyCss() {
    const W = window.carousel.slideWidth;
    const baked = isBaked(state);               // colour is then baked into the canvas, not CSS
    filtered.style.filter = baked ? 'none' : filterCss(state, W / BASE_W);
    fxWarmth.style.background = warmthColor(state.warmth);
    fxWarmth.style.opacity = warmthAlpha(state.warmth);
    fxVignette.style.opacity = vignetteAlpha(state.vignette);
    fxGrain.style.opacity = grainAlpha(state.grain);
    fxGrain.style.backgroundSize = `${TILE * W / BASE_W}px`;
    const mf = baked ? 'none' : filterCss(state, map.clientWidth / SLIDES / BASE_W);
    mapCanvas.style.filter = mf;
    if (lensCanvas()) lensCanvas().style.filter = mf;
    presetBtns.forEach(({ p, thumb }) => { thumb.style.filter = filterCss(p.v, thumb.clientWidth / BASE_W); });
  }

  // ---------- preview rendering (device resolution) ----------
  let rafId = 0, baseCache = { key: '', canvas: null };
  function requestRender() {
    if (rafId || !imageReady) return;
    rafId = requestAnimationFrame(() => { rafId = 0; renderPreview(); });
  }
  function renderPreview() {
    const W = window.carousel.slideWidth;
    const scale = W * devicePixelRatio / BASE_W;
    const key = JSON.stringify([scale, ...CROP_KEYS.map(k => state[k])]);
    if (baseCache.key !== key) baseCache = { key, canvas: renderBase(state, scale) };
    const base = baseCache.canvas;
    if (scene.width !== base.width || scene.height !== base.height) { scene.width = base.width; scene.height = base.height; }
    const ctx = scene.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.clearRect(0, 0, scene.width, scene.height);
    if (!isBaked(state)) {
      composeTiles(ctx, base, state, scrambleAnim);
    } else {
      // dither / ASCII: run the export pipeline at screen resolution (colour + overlays + effect)
      const geo = document.createElement('canvas');
      geo.width = base.width; geo.height = base.height;
      composeTiles(geo.getContext('2d'), base, state, scrambleAnim);
      ctx.drawImage(finishSlides(geo, 0, SLIDES, scale, state, false), 0, 0);   // layers have their own canvas on screen
    }
    if (!scrambleAnim) lastLayout = tileLayout(state, base.width, base.height);  // start point for the next shuffle
    drawMap();
  }
  function drawMap() {
    const w = Math.round(map.clientWidth * devicePixelRatio), h = Math.round(map.clientHeight * devicePixelRatio);
    for (const c of [mapCanvas, lensCanvas()]) {
      if (!c) continue;
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
      const g = c.getContext('2d');
      g.imageSmoothingQuality = 'high';
      g.drawImage(scene, 0, 0, w, h);
      if (layerCanvas.width && state.layers.length) g.drawImage(layerCanvas, 0, 0, w, h);
    }
  }
  const layerCanvas = $('layerCanvas');

  // animate tiles from where they are now to the state's new arrangement
  let lastLayout = null;
  function animateScramble(fromHome = false) {
    if (!imageReady || matchMedia('(prefers-reduced-motion: reduce)').matches) { lastLayout = null; return; }
    const base = baseCache.canvas || renderBase(state, window.carousel.slideWidth * devicePixelRatio / BASE_W);
    const home = tileLayout({ ...state, seed: 0 }, base.width, base.height);
    // a different tile shape/count can't morph from the old tiles: fly in from their home positions
    const prev = !fromHome && lastLayout && lastLayout.rects.length === home.rects.length ? lastLayout : home;
    const from = new Map(prev.perm.map((srcIdx, dest) => [srcIdx, prev.rects[dest]]));
    const delays = home.perm.map(() => Math.random() * 0.35);
    const t0 = performance.now(), dur = 750;
    cancelAnimationFrame(animRaf);
    const step = (now) => {
      const t = Math.min(1, (now - t0) / dur);
      scrambleAnim = { from, t, delays };
      renderPreview();
      if (t < 1) animRaf = requestAnimationFrame(step);
      else { scrambleAnim = null; renderPreview(); }
    };
    animRaf = requestAnimationFrame(step);
  }
  let animRaf = 0;

  // ---------- crop mode: drag to pan, pinch / wheel to zoom ----------
  const tabs = $('tabs');
  function setTab(name) {
    tabs.querySelectorAll('[role="tab"]').forEach(t => t.setAttribute('aria-selected', t.dataset.tab === name));
    document.querySelectorAll('.tab-panel').forEach(p => p.hidden = p.dataset.tab !== name);
    viewer.classList.toggle('cropping', name === 'crop');
    $('modeLabel').textContent = name === 'crop' ? 'crop mode · drag to reposition' : '';
    moveInk();
    describeExport();
  }
  function moveInk() {
    const t = tabs.querySelector('[aria-selected="true"]');
    $('tabInk').style.transform = `translateX(${t.offsetLeft}px)`;
    $('tabInk').style.width = t.offsetWidth + 'px';
  }
  tabs.addEventListener('click', (e) => { const t = e.target.closest('[role="tab"]'); if (t) setTab(t.dataset.tab); });
  tabs.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const all = [...tabs.querySelectorAll('[role="tab"]')];
    const i = all.findIndex(t => t.getAttribute('aria-selected') === 'true');
    const n = all[(i + (e.key === 'ArrowRight' ? 1 : -1) + all.length) % all.length];
    setTab(n.dataset.tab); n.focus(); e.preventDefault(); e.stopPropagation();
  });

  const pts = new Map();
  let gesture = null;
  viewer.addEventListener('pointerdown', (e) => {
    if (!viewer.classList.contains('cropping') || e.target.closest('.nav')) return;
    try { viewer.setPointerCapture(e.pointerId); } catch {}
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    startGesture();
    viewer.classList.add('panning');
  });
  viewer.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId) || !gesture) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const u = BASE_W / window.carousel.slideWidth;      // screen px → 1080 units
    const m = mid();
    state.panX = gesture.panX + (m.x - gesture.mid.x) * u;
    state.panY = gesture.panY + (m.y - gesture.mid.y) * u;
    if (pts.size > 1 && gesture.dist) {
      state.zoom = Math.round(Math.max(100, Math.min(400, gesture.zoom * dist() / gesture.dist)));
    }
    clampPan(state);
    sync('zoom');
  });
  const endPointer = (e) => {
    if (!pts.delete(e.pointerId)) return;
    if (pts.size) startGesture(); else { gesture = null; viewer.classList.remove('panning'); commit(); }
  };
  viewer.addEventListener('pointerup', endPointer);
  viewer.addEventListener('pointercancel', endPointer);
  function startGesture() { gesture = { mid: mid(), dist: dist(), panX: state.panX, panY: state.panY, zoom: state.zoom }; }
  function mid() { const a = [...pts.values()]; return { x: a.reduce((s, p) => s + p.x, 0) / a.length, y: a.reduce((s, p) => s + p.y, 0) / a.length }; }
  function dist() { const a = [...pts.values()]; return a.length < 2 ? 0 : Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y); }
  let wheelCommit = 0;
  viewer.addEventListener('wheel', (e) => {
    if (!viewer.classList.contains('cropping')) return;
    e.preventDefault();
    state.zoom = Math.round(Math.max(100, Math.min(400, state.zoom * Math.exp(-e.deltaY * 0.0015))));
    clampPan(state); sync('zoom');
    clearTimeout(wheelCommit); wheelCommit = setTimeout(commit, 300);
  }, { passive: false });

  // ---------- history ----------
  const same = (a, b) => KEYS.every(k => a[k] === b[k]);
  function commit() {
    if (same(state, committed)) return;
    past.push(committed);
    if (past.length > 100) past.shift();
    future.length = 0;
    committed = { ...state };
    historyButtons();
  }
  function travel(fromStack, toStack) {
    if (!fromStack.length) return;
    const seedBefore = state.seed, scopeBefore = state.scope, flipBefore = state.tileFlip;
    toStack.push({ ...state });
    state = fromStack.pop(); committed = { ...state };
    if (state.seed !== seedBefore || state.scope !== scopeBefore || state.tileFlip !== flipBefore) animateScramble();
    sync(); historyButtons();
  }
  const undo = () => travel(past, future);
  const redo = () => travel(future, past);
  function historyButtons() { $('undo').disabled = !past.length; $('redo').disabled = !future.length; }
  $('undo').addEventListener('click', undo);
  $('redo').addEventListener('click', redo);
  $('reset').addEventListener('click', () => { const had = state.seed; state = { ...DEFAULTS }; if (had) animateScramble(); sync(); commit(); });

  // ---------- compare (hold) ----------
  const compareBtn = $('compare');
  const setBefore = (on) => { viewer.classList.toggle('before', on); compareBtn.classList.toggle('on', on); };
  compareBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); setBefore(true); });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach(t => compareBtn.addEventListener(t, () => setBefore(false)));
  compareBtn.addEventListener('contextmenu', (e) => e.preventDefault());
  addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    else if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
    else if (e.key === '\\') setBefore(true);
  });
  addEventListener('keyup', (e) => { if (e.key === '\\') setBefore(false); });

  function save() { try { localStorage.setItem(STORE, JSON.stringify(state)); } catch {} }
  function load() {
    try { const s = JSON.parse(localStorage.getItem(STORE)); return s ? { ...DEFAULTS, ...s } : null; }
    catch { return null; }
  }

  // ================= export =================
  const opts = { scope: 'slide', size: 1, format: 'image/png' };
  for (const id of ['scope', 'size', 'format']) {
    const seg = $(id);
    seg.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      seg.querySelectorAll('button').forEach(x => x.setAttribute('aria-checked', x === b));
      opts[id] = id === 'size' ? +b.dataset.v : b.dataset.v;
      describeExport();
    });
  }
  const quality = $('quality');
  quality.addEventListener('input', () => {
    $('qualityOut').textContent = quality.value;
    quality.style.setProperty('--zero', '0%');
    quality.style.setProperty('--pct', (quality.value - 50) / 50 * 100 + '%');
  });
  quality.dispatchEvent(new Event('input'));

  function describeExport() {
    $('qualityRow').hidden = opts.format !== 'image/jpeg';
    const w = BASE_W * opts.size, h = Math.round(w * aspectOf(state));
    $('outSize').textContent =
      opts.scope === 'slide' ? `Slide ${window.carousel.index + 1} · ${w} × ${h}px` :
      opts.scope === 'all'   ? `4 files · ${w} × ${h}px each` :
                               `1 file · ${w * SLIDES} × ${h}px`;
  }
  new MutationObserver(describeExport).observe($('current'), { childList: true });

  // render slides [from, from+count) from a full-spread scene, with every edit baked in
  function finishSlides(sceneCanvas, from, count, scale, s = state, withLayers = true) {
    const sw = BASE_W * scale, sh = sceneCanvas.height;
    const c = document.createElement('canvas');
    c.width = Math.round(sw * count); c.height = sh;
    const ctx = c.getContext('2d');
    ctx.fillStyle = FRAME_FILL;
    ctx.fillRect(0, 0, c.width, c.height);
    if (CTX_FILTER_OK) ctx.filter = filterCss(s, scale);
    ctx.drawImage(sceneCanvas, -Math.round(from * sw), 0);   // full scene, offset: blur samples neighbours like the preview
    ctx.filter = 'none';
    if (!CTX_FILTER_OK) colourMatrixFallback(ctx, c.width, c.height, s);

    if (s.warmth) {
      ctx.globalCompositeOperation = 'soft-light';
      ctx.globalAlpha = warmthAlpha(s.warmth);
      ctx.fillStyle = warmthColor(s.warmth);
      ctx.fillRect(0, 0, c.width, c.height);
    }
    ctx.globalCompositeOperation = 'source-over';
    if (s.vignette) {                       // per slide, matches CSS ellipse farthest-corner, transparent 40% → black
      ctx.globalAlpha = vignetteAlpha(s.vignette);
      for (let k = 0; k < count; k++) {
        ctx.save();
        ctx.translate(k * sw + sw / 2, sh / 2);
        ctx.scale(1, sh / sw);
        const r = (sw / 2) * Math.SQRT2;
        const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
        g.addColorStop(0.4, 'rgba(0,0,0,0)');
        g.addColorStop(1, 'rgba(0,0,0,1)');
        ctx.fillStyle = g;
        ctx.fillRect(-sw / 2, -r, sw, 2 * r);
        ctx.restore();
      }
    }
    if (s.grain) {
      const pat = ctx.createPattern(grainTile, 'repeat');
      pat.setTransform(new DOMMatrix().translate(-from * sw, 0).scale(scale));
      ctx.globalCompositeOperation = 'overlay';
      ctx.globalAlpha = grainAlpha(s.grain);
      ctx.fillStyle = pat;
      ctx.fillRect(0, 0, c.width, c.height);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    stylize(c, s, scale, from * sw);
    // text + stickers sit on top of every effect, so they stay crisp
    if (withLayers && s.layers?.length && window.InkLayers) window.InkLayers.draw(ctx, s.layers, scale, from * sw);
    return c;
  }
  function renderCanvas(from, count, scale) { return finishSlides(renderScene(state, scale), from, count, scale); }

  const toBlob = (c, type, q) => new Promise((res, rej) =>
    c.toBlob(b => b ? res(b) : rej(new Error('Encoding failed')), type, q));
  function download(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  const touchDevice = matchMedia('(pointer: coarse)').matches;
  // When published as a claude.ai artifact, plain downloads are blocked; the host's `downloads` capability saves instead.
  let hostDownloads = null;
  try { window.claude?.use?.('downloads')?.then(d => { hostDownloads = d; }, () => {}); } catch {}

  // Hand finished files to the viewer: the claude.ai downloads capability when hosted there
  // (on iOS it opens the share sheet), the share sheet on other phones, else ordinary downloads.
  async function saveFiles(files) {
    if (hostDownloads) {
      let saved = 0;
      for (const f of files) {
        try { await hostDownloads.save({ filename: f.name, data: f }); saved++; }
        catch (err) {
          if (err?.code === 'declined') break;
          if (err?.code === 'rate_limited') { await new Promise(r => setTimeout(r, 1200)); try { await hostDownloads.save({ filename: f.name, data: f }); saved++; continue; } catch { break; } }
          if (err?.code === 'host_unavailable') { toast('This app can’t save files. Open the page in a browser to export.', true); return 0; }
          throw new Error(err?.message || err?.code || 'save failed');
        }
      }
      toast(saved ? (saved === 1 ? `Saved ${files[0].name}` : `Saved ${saved} files`) : 'Export cancelled');
      return saved;
    }
    let shared = false;
    if (touchDevice && navigator.canShare?.({ files })) {
      try { await navigator.share({ files }); shared = true; }
      catch (err) { if (err.name === 'AbortError') shared = true; }
    }
    if (!shared) for (let i = 0; i < files.length; i++) {
      download(files[i], files[i].name);
      if (i < files.length - 1) await new Promise(r => setTimeout(r, 350));
    }
    toast(files.length === 1 ? `Saved ${files[0].name}` : `Saved ${files.length} files`);
    return files.length;
  }

  const exportBtn = $('exportBtn');
  const fill = exportBtn.querySelector('.fill');
  const label = exportBtn.querySelector('.label');
  let busy = false;
  exportBtn.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    exportBtn.classList.add('busy');
    label.textContent = 'Rendering';
    fill.style.transform = 'scaleX(0)';
    const ext = opts.format === 'image/png' ? 'png' : 'jpg';
    const q = +quality.value / 100;
    const suffix = opts.size === 2 ? '@2x' : '';
    const cur = window.carousel.index;
    const jobs =
      opts.scope === 'slide' ? [{ from: cur, count: 1, name: `ink-bleed-slide-${cur + 1}${suffix}.${ext}` }] :
      opts.scope === 'all'   ? [0, 1, 2, 3].map(i => ({ from: i, count: 1, name: `ink-bleed-slide-${i + 1}${suffix}.${ext}` })) :
                               [{ from: 0, count: SLIDES, name: `ink-bleed-spread${suffix}.${ext}` }];
    try {
      await src.decode();
      await new Promise(r => setTimeout(r, 30));
      const sceneCanvas = renderScene(state, opts.size);   // geometry once, shared by every file
      const files = [];
      for (let i = 0; i < jobs.length; i++) {
        await new Promise(r => setTimeout(r, 30));          // let the progress bar paint
        const j = jobs[i];
        const blob = await toBlob(finishSlides(sceneCanvas, j.from, j.count, opts.size), opts.format, q);
        files.push(new File([blob], j.name, { type: opts.format }));
        fill.style.transform = `scaleX(${(i + 1) / jobs.length})`;
      }
      await saveFiles(files);
    } catch (err) {
      console.error(err);
      toast(err.name === 'SecurityError'
        ? 'Export is blocked when the page is opened as a file. Serve the folder over http (e.g. a local server).'
        : `Export failed: ${err.message}`, true);
    } finally {
      busy = false;
      exportBtn.classList.remove('busy');
      label.textContent = 'Export';
      setTimeout(() => { fill.style.transform = 'scaleX(0)'; }, 600);
    }
  });

  let toastTimer = 0;
  function toast(msg, error = false) {
    const t = $('toast');
    t.textContent = msg;
    t.classList.toggle('error', error);
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), error ? 6000 : 2600);
  }

  // for testing
  window.inkEditor = { get state() { return { ...state }; }, renderCanvas, filterCss, colourMatrixFallback, CTX_FILTER_OK, setTab,
    setLayers, commit, aspectOf, toast };
  // rendering API for animate.js (same pipeline as stills)
  window.inkRender = {
    SLIDES, BASE_W,
    get state() { return { ...state }; },
    aspectOf, clampPan, renderBase, composeTiles, tileLayout, finishSlides,
    saveFiles, toast,
    get imageReady() { return imageReady; },
  };

  addEventListener('carousel:layout', () => { applyCss(); requestRender(); moveInk(); });
  addEventListener('resize', moveInk);
  src.decode().catch(() => {}).then(() => { imageReady = true; requestRender(); });
  // ASCII glyphs are drawn with Space Mono: redraw once the font is in
  document.fonts?.load('700 20px "Space Mono"').then(() => { baseCache.key = ''; requestRender(); }, () => {});
  setTab('adjust');
  sync();
  historyButtons();
})();
