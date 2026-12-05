// Ink Bleed overlays: text and stickers.
// Layers live in the edit state (state.layers, in 1080-wide slide units across the whole spread), so they
// take part in undo, are saved, and are drawn by ONE renderer used for the on-screen layer canvas,
// still exports and video frames. They sit above every effect so they stay crisp.
(() => {
  const E = window.inkEditor;
  const BASE_W = 1080, SLIDES = 4;
  const $ = (id) => document.getElementById(id);
  const viewer = $('viewer'), track = $('track'), area = $('area');
  const canvas = $('layerCanvas'), selEl = $('layerSel');

  // ---------- catalogue ----------
  const FONTS = [
    { v: 'display', name: 'Display', css: 'Anton, Impact, sans-serif', lh: 1.08 },
    { v: 'mono',    name: 'Mono',    css: '"Space Mono", ui-monospace, monospace', weight: 700, lh: 1.15 },
    { v: 'serif',   name: 'Serif',   css: '"Instrument Serif", Georgia, serif', italic: true, lh: 1.0 },
    { v: 'black',   name: 'Heavy',   css: '"Archivo Black", "Arial Black", sans-serif', lh: 1.1 },
    { v: 'marker',  name: 'Marker',  css: '"Permanent Marker", "Comic Sans MS", cursive', lh: 1.15 },
    { v: 'pixel',   name: 'Pixel',   css: '"Press Start 2P", ui-monospace, monospace', lh: 1.4 },
  ];
  const fontOf = (v) => FONTS.find(f => f.v === v) || FONTS[0];
  const fontStr = (f, px) => `${f.italic ? 'italic ' : ''}${f.weight || 400} ${px}px ${f.css}`;
  const EMOJI_FONT = '"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';

  const COLORS = ['#ffffff', '#0b0b0b', '#d0ff00', '#8b5cff', '#ff4fa3', '#00e1ff', '#ff5a1f', '#ffd400'];
  const INK = '#0b0b0b';

  // vector stickers, drawn in a 100-unit-high box (width = 100 × ar), centred on the origin
  const P = (d) => new Path2D(d);
  const poly = (n, ro, ri, rot = -Math.PI / 2) => {
    const p = new Path2D();
    for (let i = 0; i < n * 2; i++) {
      const r = i % 2 ? ri : ro, a = rot + i * Math.PI / n;
      p[i ? 'lineTo' : 'moveTo'](50 + r * Math.cos(a), 50 + r * Math.sin(a));
    }
    p.closePath(); return p;
  };
  const shape = (g, path, fill, lw = 4) => {
    g.fillStyle = fill; g.fill(path);
    g.lineWidth = lw; g.lineJoin = 'round'; g.strokeStyle = INK; g.stroke(path);
  };
  const label = (g, text, x, y, px, font, color = INK, rot = 0) => {
    g.save(); g.translate(x, y); g.rotate(rot);
    g.font = fontStr(fontOf(font), px); g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = color; g.fillText(text, 0, 0); g.restore();
  };
  const STAR = poly(5, 48, 20), BURST = poly(14, 49, 38), SPARK = P('M50 2C54 38 62 46 98 50C62 54 54 62 50 98C46 62 38 54 2 50C38 46 46 38 50 2Z');
  const HEART = P('M50 90C20 68 4 50 4 31C4 15 16 5 30 5C40 5 46 11 50 19C54 11 60 5 70 5C84 5 96 15 96 31C96 50 80 68 50 90Z');
  const BOLT = P('M60 2L14 58H44L36 98L86 38H55Z');
  const ARROW = P('M4 36H60V12L96 50L60 88V64H4Z');
  const BUBBLE = P('M14 8H86Q96 8 96 18V60Q96 70 86 70H46L22 94L28 70H14Q4 70 4 60V18Q4 8 14 8Z');
  const CURSOR = P('M22 4V84L40 66L54 96L68 90L54 60H80Z');
  const STICKERS = [
    { v: 'star',    name: 'Star',    c: '#d0ff00', draw: (g, c) => shape(g, STAR, c) },
    { v: 'burst',   name: 'New!',    c: '#ff4fa3', draw: (g, c) => { shape(g, BURST, c); label(g, 'NEW!', 50, 52, 24, 'display', INK, -0.2); } },
    { v: 'sparkle', name: 'Sparkle', c: '#ffffff', draw: (g, c) => shape(g, SPARK, c, 3) },
    { v: 'heart',   name: 'Heart',   c: '#ff4fa3', draw: (g, c) => shape(g, HEART, c) },
    { v: 'bolt',    name: 'Bolt',    c: '#ffd400', draw: (g, c) => shape(g, BOLT, c) },
    { v: 'arrow',   name: 'Arrow',   c: '#d0ff00', draw: (g, c) => shape(g, ARROW, c) },
    { v: 'smiley',  name: 'Smiley',  c: '#ffd400', draw: (g, c) => {
      const p = new Path2D(); p.arc(50, 50, 46, 0, Math.PI * 2); shape(g, p, c);
      g.fillStyle = INK;
      g.beginPath(); g.ellipse(36, 40, 5, 9, 0, 0, Math.PI * 2); g.ellipse(64, 40, 5, 9, 0, 0, Math.PI * 2); g.fill();
      g.beginPath(); g.lineWidth = 5; g.lineCap = 'round'; g.arc(50, 52, 24, 0.2 * Math.PI, 0.8 * Math.PI); g.stroke();
    } },
    { v: 'bubble',  name: 'OMG',     c: '#ffffff', draw: (g, c) => { shape(g, BUBBLE, c); label(g, 'OMG', 50, 40, 30, 'display'); } },
    { v: 'flower',  name: 'Flower',  c: '#8b5cff', draw: (g, c) => {
      const p = new Path2D();
      for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3; p.moveTo(50 + 27 * Math.cos(a) + 21, 50 + 27 * Math.sin(a)); p.arc(50 + 27 * Math.cos(a), 50 + 27 * Math.sin(a), 21, 0, Math.PI * 2); }
      shape(g, p, c);
      const m = new Path2D(); m.arc(50, 50, 15, 0, Math.PI * 2); shape(g, m, '#ffd400');
    } },
    { v: 'eye',     name: 'Eye',     c: '#00e1ff', draw: (g, c) => {
      const p = P('M2 50Q50 2 98 50Q50 98 2 50Z'); shape(g, p, '#ffffff');
      const i = new Path2D(); i.arc(50, 50, 20, 0, Math.PI * 2); shape(g, i, c, 3);
      g.fillStyle = INK; g.beginPath(); g.arc(50, 50, 9, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#fff'; g.beginPath(); g.arc(56, 44, 4, 0, Math.PI * 2); g.fill();
    } },
    { v: 'cursor',  name: 'Cursor',  c: '#ffffff', draw: (g, c) => shape(g, CURSOR, c) },
    { v: 'stamp',   name: 'Stamp',   c: '#d0ff00', draw: (g, c) => {
      const p = new Path2D(); p.arc(50, 50, 47, 0, Math.PI * 2); shape(g, p, c, 3);
      g.lineWidth = 2; g.beginPath(); g.arc(50, 50, 27, 0, Math.PI * 2); g.stroke();
      const text = 'INK BLEED ✦ INK BLEED ✦ ', n = [...text].length;
      g.font = fontStr(fontOf('mono'), 11); g.fillStyle = INK; g.textAlign = 'center'; g.textBaseline = 'middle';
      [...text].forEach((ch, k) => { g.save(); g.translate(50, 50); g.rotate(k / n * Math.PI * 2); g.fillText(ch, 0, -37); g.restore(); });
      label(g, '✦', 50, 51, 26, 'mono');
    } },
    { v: 'window',  name: 'Pop-up',  c: '#8b5cff', ar: 1.4, draw: (g, c) => {
      const w = 140;
      const body = new Path2D(); body.rect(3, 3, w - 6, 94); shape(g, body, '#ffffff', 4);
      const bar = new Path2D(); bar.rect(3, 3, w - 6, 22); shape(g, bar, c, 4);
      label(g, 'error.exe', 38, 15, 11, 'mono', '#fff');
      const x = new Path2D(); x.rect(w - 24, 7, 14, 14); shape(g, x, '#ffffff', 2);
      g.lineWidth = 2; g.beginPath(); g.moveTo(w - 21, 10); g.lineTo(w - 13, 18); g.moveTo(w - 13, 10); g.lineTo(w - 21, 18); g.stroke();
      label(g, 'ink bleed', w / 2, 52, 22, 'display');
      const b = new Path2D(); b.rect(w / 2 - 22, 70, 44, 18); shape(g, b, '#d0ff00', 2.5);
      label(g, 'OK', w / 2, 79, 11, 'mono');
    } },
    { v: 'swipe',   name: 'Swipe',   c: '#d0ff00', ar: 2.8, draw: (g, c) => {
      const p = new Path2D(); p.roundRect(3, 18, 274, 64, 32); shape(g, p, c);
      label(g, 'SWIPE →', 140, 51, 30, 'mono');
    } },
    { v: 'tape',    name: 'Tape',    c: '#ff4fa3', ar: 3.2, draw: (g, c) => {
      const w = 320, p = new Path2D();
      p.moveTo(0, 22);
      for (let y = 22; y <= 78; y += 8) p.lineTo(y % 16 ? 6 : 0, y);
      p.lineTo(w, 78);
      for (let y = 78; y >= 22; y -= 8) p.lineTo(y % 16 ? w - 6 : w, y);
      p.closePath();
      g.globalAlpha *= 0.82; g.fillStyle = c; g.fill(p);
      g.globalAlpha /= 0.82;
      g.strokeStyle = 'rgba(255,255,255,.35)'; g.lineWidth = 3;
      for (let x = 20; x < w; x += 28) { g.beginPath(); g.moveTo(x, 22); g.lineTo(x + 18, 78); g.stroke(); }
    } },
  ];
  const stickerOf = (v) => STICKERS.find(s => s.v === v) || STICKERS[0];
  const EMOJI = ['🔥', '✨', '💀', '👁️', '🌀', '💥', '🫧', '🐬', '⭐', '💜', '🖤', '⚡', '🌈', '🍄', '🎧', '📼'];

  // ---------- geometry ----------
  const measureCtx = document.createElement('canvas').getContext('2d');
  const linesOf = (L) => (L.upper ? L.text.toUpperCase() : L.text).split('\n');
  function textMetrics(g, L, k) {
    const f = fontOf(L.font), px = L.size * k;
    g.font = fontStr(f, px);
    if ('letterSpacing' in g) g.letterSpacing = `${(L.spacing / 100) * px}px`;
    const lines = linesOf(L);
    const widths = lines.map(t => g.measureText(t).width);
    const lh = px * f.lh;
    const pad = L.tStyle === 'box' ? px * 0.28 : 0;
    return { lines, widths, lh, px, pad, w: Math.max(1, ...widths) + pad * 2, h: lh * lines.length + pad * 2 * 0.6 };
  }
  // layer size in units (unrotated)
  function boxOf(L) {
    if (L.kind === 'text') { const m = textMetrics(measureCtx, L, 1); return { w: m.w, h: m.h }; }
    const ar = L.kind === 'sticker' ? (stickerOf(L.sticker).ar || 1) : L.kind === 'image' ? L.ar : 1;
    return { w: L.size * ar, h: L.size };
  }

  // ---------- rendering (shared by preview, stills and video) ----------
  const images = new Map();          // layer src → HTMLImageElement
  function imageFor(src) {
    let im = images.get(src);
    if (!im) { im = new Image(); im.onload = () => refresh(); im.src = src; images.set(src, im); }
    return im.complete && im.naturalWidth ? im : null;
  }
  const lum = (hex) => { const n = parseInt(hex.slice(1), 16); return (0.299 * (n >> 16) + 0.587 * (n >> 8 & 255) + 0.114 * (n & 255)) / 255; };
  const contrast = (hex) => lum(hex) > 0.55 ? INK : '#ffffff';

  function drawText(g, L, k) {
    const m = textMetrics(g, L, k);
    const { lines, widths, lh, px, pad } = m;
    const innerW = m.w - pad * 2;
    const x0 = L.align === 'left' ? -innerW / 2 : L.align === 'right' ? innerW / 2 : 0;
    g.textAlign = L.align; g.textBaseline = 'middle';
    const top = -(lh * lines.length) / 2;
    const ys = lines.map((_, i) => top + lh * (i + 0.5));
    const fill = (color, dx = 0, dy = 0) => { g.fillStyle = color; lines.forEach((t, i) => g.fillText(t, x0 + dx, ys[i] + dy)); };
    const col = L.color;
    switch (L.tStyle) {
      case 'box': {                                   // per-line highlight, like a story caption
        g.fillStyle = col;
        lines.forEach((t, i) => {
          if (!t.trim()) return;
          const w = widths[i] + pad * 2;
          const x = L.align === 'left' ? x0 - pad : L.align === 'right' ? x0 - widths[i] - pad : -w / 2;
          g.beginPath(); g.roundRect(x, ys[i] - lh / 2 - pad * 0.3, w, lh + pad * 0.6, px * 0.18); g.fill();
        });
        fill(contrast(col)); break;
      }
      case 'outline':
        g.lineJoin = 'round'; g.lineWidth = px * 0.14; g.strokeStyle = contrast(col);
        lines.forEach((t, i) => g.strokeText(t, x0, ys[i]));
        fill(col); break;
      case 'shadow': fill(contrast(col), px * 0.06, px * 0.07); fill(col); break;
      case 'neon':
        g.shadowColor = col; g.shadowBlur = px * 0.45; fill(col); g.shadowBlur = px * 0.15; fill(col);
        g.shadowBlur = 0; g.globalAlpha *= 0.85; fill('#ffffff'); break;
      case 'glitch': {
        const o = px * 0.045;
        g.save(); g.globalAlpha *= 0.9; fill('#ff2a6d', -o, 0); fill('#00e5ff', o, o * 0.3); g.restore();
        fill(col); break;
      }
      default: fill(col);
    }
  }

  function drawLayer(g, L, k) {
    g.save();
    g.translate(L.x * k, L.y * k);
    g.rotate(L.rot * Math.PI / 180);
    g.globalAlpha = (L.opacity ?? 100) / 100;
    if (L.kind === 'text') drawText(g, L, k);
    else if (L.kind === 'emoji') {
      const px = L.size * k;
      g.font = `${px * 0.86}px ${EMOJI_FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(L.char, 0, px * 0.04);
    } else if (L.kind === 'image') {
      const im = imageFor(L.src);
      if (im) { const h = L.size * k, w = h * L.ar; g.drawImage(im, -w / 2, -h / 2, w, h); }
    } else {
      const d = stickerOf(L.sticker), s = L.size * k / 100, ar = d.ar || 1;
      g.scale(s, s); g.translate(-50 * ar, -50);
      d.draw(g, L.color || d.c);
    }
    g.restore();
  }

  // draw layers onto ctx, whose x = 0 sits at spread position offsetX (px at this scale)
  function draw(ctx, layers, scale, offsetX = 0) {
    ctx.save();
    ctx.translate(-offsetX, 0);
    for (const L of layers) drawLayer(ctx, L, scale);
    ctx.restore();
  }

  // ---------- on-screen layer canvas ----------
  let selId = null;
  const layers = () => E.state.layers;
  const unit = () => window.carousel.slideWidth / BASE_W;          // CSS px per unit
  const spreadH = () => BASE_W * E.aspectOf(E.state);
  function paint() {
    const W = window.carousel.slideWidth, dpr = devicePixelRatio;
    const w = Math.round(W * SLIDES * dpr), h = Math.round(W * window.carousel.aspect * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const g = canvas.getContext('2d');
    g.clearRect(0, 0, w, h);
    draw(g, layers(), W * dpr / BASE_W);
  }

  // ---------- selection box ----------
  function placeSel() {
    const L = layers().find(l => l.id === selId);
    if (!L) { selEl.hidden = true; return; }
    const u = unit(), b = boxOf(L), pad = 8;
    selEl.hidden = false;
    selEl.style.width = b.w * u + pad * 2 + 'px';
    selEl.style.height = b.h * u + pad * 2 + 'px';
    selEl.style.transform = `translate(${L.x * u - b.w * u / 2 - pad}px, ${L.y * u - b.h * u / 2 - pad}px) rotate(${L.rot}deg)`;
  }

  function hitTest(p) {
    const list = layers();
    for (let i = list.length - 1; i >= 0; i--) {
      const L = list[i], b = boxOf(L), a = -L.rot * Math.PI / 180;
      const dx = p.x - L.x, dy = p.y - L.y;
      const lx = dx * Math.cos(a) - dy * Math.sin(a), ly = dx * Math.sin(a) + dy * Math.cos(a);
      const slack = 10 / unit();                                    // 10 CSS px of grace
      if (Math.abs(lx) <= b.w / 2 + slack && Math.abs(ly) <= b.h / 2 + slack) return L;
    }
    return null;
  }

  // ---------- edits ----------
  const uid = () => 'L' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const sel = () => layers().find(l => l.id === selId);
  function update(id, patch, commit = false) {
    E.setLayers(layers().map(l => l.id === id ? { ...l, ...patch } : l), { commit });
  }
  let commitTimer = 0;
  const commitSoon = () => { clearTimeout(commitTimer); commitTimer = setTimeout(() => E.setLayers(layers(), { commit: true }), 450); };

  function centreOfSlide() {
    return { x: window.carousel.index * BASE_W + BASE_W / 2, y: spreadH() / 2 };
  }
  function add(L) {
    const c = centreOfSlide();
    // fan new layers out a little so they don't stack exactly on top of each other
    const n = layers().filter(l => Math.abs(l.x - c.x) < 200 && Math.abs(l.y - c.y) < 200).length;
    const a = n * 2.4, r = n ? 70 + n * 12 : 0;
    const layer = { id: uid(), x: Math.round(c.x + r * Math.cos(a)), y: Math.round(c.y + r * Math.sin(a)), rot: 0, opacity: 100, ...L };
    selId = layer.id;
    E.setLayers([...layers(), layer], { commit: true });
    pop();
    return layer;
  }
  function pop() {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    selEl.animate([{ scale: '.6', opacity: 0 }, { scale: '1.06', opacity: 1, offset: .7 }, { scale: '1' }], { duration: 320, easing: 'cubic-bezier(.2,.8,.2,1)' });
  }
  function select(id) { selId = id; refresh(); }
  function remove(id) { if (selId === id) selId = null; E.setLayers(layers().filter(l => l.id !== id), { commit: true }); }
  function duplicate(id) {
    const L = layers().find(l => l.id === id); if (!L) return;
    const copy = { ...L, id: uid(), x: L.x + 40, y: L.y + 40 };
    selId = copy.id;
    const list = layers(), i = list.indexOf(L);
    E.setLayers([...list.slice(0, i + 1), copy, ...list.slice(i + 1)], { commit: true });
  }
  function restack(id, d) {
    const list = [...layers()], i = list.findIndex(l => l.id === id), j = i + d;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    E.setLayers(list, { commit: true });
  }

  // ---------- pointer: move / resize / rotate / pinch ----------
  const toUnits = (e) => { const r = track.getBoundingClientRect(), u = unit(); return { x: (e.clientX - r.left) / u, y: (e.clientY - r.top) / u }; };
  const pts = new Map();
  let gesture = null;
  const busy = () => viewer.classList.contains('cropping') || viewer.classList.contains('playing');

  area.addEventListener('pointerdown', (e) => {
    if (busy() || e.target.closest('.nav')) return;
    if (gesture) {                                                 // second finger: pinch / twist the layer
      pts.set(e.pointerId, toUnits(e));
      try { area.setPointerCapture(e.pointerId); } catch {}
      startGesture(gesture.mode === 'move' ? 'pinch' : gesture.mode);
      e.stopPropagation(); e.preventDefault(); return;
    }
    if (e.button !== 0) return;
    const h = e.target.closest('[data-h]')?.dataset.h;
    if (h === 'del') { e.stopPropagation(); return; }              // handled by click
    const p = toUnits(e);
    let mode;
    if (h && sel()) mode = h;
    else { const L = hitTest(p); if (!L) { if (selId) select(null); return; } if (L.id !== selId) select(L.id); mode = 'move'; }
    pts.set(e.pointerId, p);
    try { area.setPointerCapture(e.pointerId); } catch {}
    startGesture(mode);
    viewer.classList.add('layer-drag');
    e.stopPropagation(); e.preventDefault();
  }, true);

  function startGesture(mode) {
    const L = sel(); if (!L) return;
    const a = [...pts.values()];
    gesture = { mode, L0: { ...L }, p0: a.map(p => ({ ...p })), moved: false };
  }
  area.addEventListener('pointermove', (e) => {
    if (!gesture || !pts.has(e.pointerId)) return;
    pts.set(e.pointerId, toUnits(e));
    const { L0, p0, mode } = gesture, a = [...pts.values()];
    let patch;
    if (mode === 'pinch' && a.length > 1 && p0.length > 1) {
      const d0 = Math.hypot(p0[0].x - p0[1].x, p0[0].y - p0[1].y), d1 = Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y);
      const r0 = Math.atan2(p0[1].y - p0[0].y, p0[1].x - p0[0].x), r1 = Math.atan2(a[1].y - a[0].y, a[1].x - a[0].x);
      const m0 = { x: (p0[0].x + p0[1].x) / 2, y: (p0[0].y + p0[1].y) / 2 }, m1 = { x: (a[0].x + a[1].x) / 2, y: (a[0].y + a[1].y) / 2 };
      patch = { size: clampSize(L0, L0.size * d1 / Math.max(1, d0)), rot: L0.rot + (r1 - r0) * 180 / Math.PI, x: L0.x + m1.x - m0.x, y: L0.y + m1.y - m0.y };
    } else if (mode === 'scale') {
      const d0 = Math.hypot(p0[0].x - L0.x, p0[0].y - L0.y), d1 = Math.hypot(a[0].x - L0.x, a[0].y - L0.y);
      patch = { size: clampSize(L0, L0.size * d1 / Math.max(1, d0)) };
    } else if (mode === 'rot') {
      const r0 = Math.atan2(p0[0].y - L0.y, p0[0].x - L0.x), r1 = Math.atan2(a[0].y - L0.y, a[0].x - L0.x);
      let rot = L0.rot + (r1 - r0) * 180 / Math.PI;
      rot = ((rot + 180) % 360 + 360) % 360 - 180;
      const near = Math.round(rot / 45) * 45;
      if (Math.abs(rot - near) < 4) rot = near;                    // snap to 0 / 45 / 90…
      patch = { rot };
    } else {
      const x = L0.x + a[0].x - p0[0].x, y = L0.y + a[0].y - p0[0].y;
      patch = snap(x, y);
    }
    if (patch.rot !== undefined) patch.rot = Math.round(patch.rot * 10) / 10;
    gesture.moved = true;
    update(L0.id, patch);
  });
  const endPointer = (e) => {
    if (!pts.delete(e.pointerId)) return;
    if (pts.size && gesture) { startGesture(gesture.mode === 'pinch' ? 'move' : gesture.mode); return; }
    const moved = gesture?.moved;
    gesture = null;
    viewer.classList.remove('layer-drag');
    showSnap(null, null);
    if (moved) E.setLayers(layers(), { commit: true });
  };
  area.addEventListener('pointerup', endPointer);
  area.addEventListener('pointercancel', endPointer);
  const clampSize = (L, s) => Math.max(L.kind === 'text' ? 14 : 30, Math.min(L.kind === 'text' ? 600 : 2400, Math.round(s)));

  // snap the centre to slide centres, the spread's middle line and slide seams
  function snap(x, y) {
    const t = 8 / unit();
    let sx = null, sy = null;
    for (let k = 0; k < SLIDES; k++) { const c = k * BASE_W + BASE_W / 2; if (Math.abs(x - c) < t) { x = c; sx = c; } }
    const my = spreadH() / 2;
    if (Math.abs(y - my) < t) { y = my; sy = my; }
    showSnap(sx, sy);
    return { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 };
  }
  function showSnap(x, y) {
    const u = unit();
    $('snapV').classList.toggle('on', x !== null); if (x !== null) $('snapV').style.transform = `translateX(${x * u}px)`;
    $('snapH').classList.toggle('on', y !== null); if (y !== null) $('snapH').style.transform = `translateY(${y * u}px)`;
  }

  selEl.querySelector('[data-h="del"]').addEventListener('click', (e) => { e.stopPropagation(); if (selId) remove(selId); });
  viewer.addEventListener('dblclick', (e) => {
    if (busy()) return;
    const L = hitTest(toUnits(e));
    if (L?.kind === 'text') { select(L.id); E.setTab('overlay'); const ta = $('tText'); ta.focus(); ta.select(); }
  });

  // keyboard: delete / nudge / duplicate / deselect (arrows move the layer, not the carousel)
  document.addEventListener('keydown', (e) => {
    if (!selId || e.target.closest('input, textarea, select')) return;
    const L = sel(); if (!L) return;
    const step = e.shiftKey ? 20 : 2;
    const nudge = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (nudge) { update(L.id, { x: L.x + nudge[0], y: L.y + nudge[1] }); commitSoon(); }
    else if (e.key === 'Delete' || e.key === 'Backspace') remove(L.id);
    else if (e.key === 'Escape') select(null);
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') duplicate(L.id);
    else return;
    e.preventDefault(); e.stopPropagation();
  }, true);

  // ---------- panel ----------
  const fontsEl = $('tFont');
  for (const f of FONTS) {
    const b = document.createElement('button');
    b.setAttribute('role', 'radio'); b.dataset.v = f.v;
    b.innerHTML = `<span class="aa" style="font:${fontStr(f, 22).replace(/"/g, "'")}">Aa</span>${f.name}`;
    fontsEl.appendChild(b);
  }
  const colorsEl = $('lColor');
  for (const c of COLORS) {
    const b = document.createElement('button');
    b.setAttribute('role', 'radio'); b.dataset.v = c; b.style.setProperty('--c', c);
    b.setAttribute('aria-label', c);
    colorsEl.appendChild(b);
  }
  const custom = document.createElement('label');
  custom.className = 'custom'; custom.title = 'Pick any colour';
  custom.innerHTML = '<input type="color" aria-label="Custom colour" value="#d0ff00"><span>+</span>';
  colorsEl.appendChild(custom);
  const picker = custom.querySelector('input');

  // sliders (same markup as the editor's)
  const sliders = {};
  function slider(parent, key, name, min, max, unitTxt = '', prop = key) {
    const row = document.createElement('label');
    row.className = 'slider';
    row.innerHTML = `<span class="name">${name}</span><output></output><input type="range" min="${min}" max="${max}" step="1" aria-label="${name}">`;
    const input = row.querySelector('input'), out = row.querySelector('output');
    input.addEventListener('input', () => { const L = sel(); if (L) update(L.id, { [prop]: +input.value }); });
    input.addEventListener('change', () => E.setLayers(layers(), { commit: true }));
    parent.appendChild(row);
    sliders[key] = { input, out, min, max, unitTxt, row };
  }
  slider($('textSliders'), 'size', 'Text size', 14, 400, 'px');
  slider($('textSliders'), 'spacing', 'Letter spacing', -10, 60, '%');
  slider($('layerSliders'), 'stickerSize', 'Size', 30, 1600, 'px', 'size');
  slider($('layerSliders'), 'rot', 'Rotation', -180, 180, '°');
  slider($('layerSliders'), 'opacity', 'Opacity', 5, 100, '%');

  function bindSegLayer(id, key, toValue = (v) => v) {
    $(id).addEventListener('click', (e) => {
      const b = e.target.closest('button'); const L = sel(); if (!b || !L) return;
      update(L.id, { [key]: toValue(b.dataset.v) }, true);
    });
  }
  bindSegLayer('tFont', 'font');
  bindSegLayer('tStyle', 'tStyle');
  bindSegLayer('tAlign', 'align');
  bindSegLayer('lColor', 'color');
  picker.addEventListener('input', () => { const L = sel(); if (L) update(L.id, { color: picker.value }); });
  picker.addEventListener('change', () => E.setLayers(layers(), { commit: true }));
  $('tUpper').addEventListener('change', (e) => { const L = sel(); if (L) update(L.id, { upper: e.target.checked }, true); });
  $('tText').addEventListener('input', (e) => { const L = sel(); if (L) { update(L.id, { text: e.target.value }); commitSoon(); } });

  $('addText').addEventListener('click', () => {
    add({ kind: 'text', text: 'INK BLEED', font: 'display', color: '#ffffff', tStyle: 'shadow', align: 'center', size: 120, spacing: 0, upper: false });
    const ta = $('tText'); ta.focus(); ta.select();
  });
  $('lDup').addEventListener('click', () => selId && duplicate(selId));
  $('lUp').addEventListener('click', () => selId && restack(selId, 1));
  $('lDown').addEventListener('click', () => selId && restack(selId, -1));
  $('lDel').addEventListener('click', () => selId && remove(selId));

  // sticker + emoji pickers (thumbnails drawn by the same renderer)
  const thumb = (L, box = 52) => {
    const c = document.createElement('canvas'), dpr = devicePixelRatio;
    const b = boxOf(L), k = Math.min(box / b.w, box / b.h) * 0.92;
    c.width = c.height = Math.round(box * dpr);
    c.style.width = c.style.height = box + 'px';
    const g = c.getContext('2d');
    g.scale(dpr, dpr);
    drawLayer(g, { ...L, x: box / 2 / k, y: box / 2 / k, rot: 0, opacity: 100 }, k);
    return c;
  };
  const stickerThumbs = [];
  for (const d of STICKERS) {
    const b = document.createElement('button');
    b.title = d.name; b.setAttribute('aria-label', `Add ${d.name} sticker`);
    b.addEventListener('click', () => add({ kind: 'sticker', sticker: d.v, color: d.c, size: d.ar ? 150 : 260, rot: Math.round(Math.random() * 16 - 8) }));
    $('stickerGrid').appendChild(b);
    stickerThumbs.push({ b, d });
  }
  const drawStickerThumbs = () => stickerThumbs.forEach(({ b, d }) => b.replaceChildren(thumb({ kind: 'sticker', sticker: d.v, color: d.c, size: 100 })));
  for (const ch of EMOJI) {
    const b = document.createElement('button');
    b.textContent = ch; b.setAttribute('aria-label', `Add ${ch} sticker`);
    b.addEventListener('click', () => add({ kind: 'emoji', char: ch, size: 240, rot: Math.round(Math.random() * 16 - 8) }));
    $('emojiGrid').appendChild(b);
  }

  // your own image: downscaled to ≤1200px so it fits in the saved state
  $('stickerFile').addEventListener('change', async (e) => {
    const file = e.target.files[0]; e.target.value = '';
    if (!file) return;
    try {
      const url = URL.createObjectURL(file);
      const im = new Image(); im.src = url; await im.decode();
      const k = Math.min(1, 1200 / Math.max(im.naturalWidth, im.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
      c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      const png = file.type === 'image/png' || file.type === 'image/gif' || file.type === 'image/webp';
      const src = c.toDataURL(png ? 'image/png' : 'image/jpeg', 0.9);
      const ar = c.width / c.height;
      add({ kind: 'image', src, ar, size: Math.round(Math.min(600, 700 / Math.max(1, ar))) });
    } catch (err) { console.error(err); E.toast('Couldn’t read that image', true); }
  });

  function layerName(L) {
    if (L.kind === 'text') return (L.text.split('\n')[0] || 'Text').slice(0, 28);
    if (L.kind === 'emoji') return L.char + ' Emoji';
    if (L.kind === 'image') return 'Image';
    return stickerOf(L.sticker).name;
  }

  function syncPanel() {
    const L = sel();
    const isText = L?.kind === 'text';
    $('textCtl').hidden = !isText;
    $('colorCtl').hidden = !(L && (L.kind === 'text' || L.kind === 'sticker'));
    $('layerCtl').hidden = !L;
    sliders.stickerSize.row.hidden = !L || isText;
    if (L) {
      const vals = { size: L.size, spacing: L.spacing ?? 0, stickerSize: L.size, rot: Math.round(L.rot), opacity: L.opacity ?? 100 };
      for (const k in sliders) {
        const s = sliders[k], v = vals[k];
        if (v === undefined) continue;
        if (+s.input.value !== v) s.input.value = v;
        s.input.style.setProperty('--pct', (v - s.min) / (s.max - s.min) * 100 + '%');
        s.input.style.setProperty('--zero', s.min < 0 ? (0 - s.min) / (s.max - s.min) * 100 + '%' : '0%');
        s.out.textContent = v + s.unitTxt;
      }
      const ta = $('tText');
      if (isText && document.activeElement !== ta && ta.value !== L.text) ta.value = L.text;
      for (const [id, key] of [['tFont', 'font'], ['tStyle', 'tStyle'], ['tAlign', 'align'], ['lColor', 'color']])
        $(id).querySelectorAll('button').forEach(b => b.setAttribute('aria-checked', b.dataset.v === L[key]));
      custom.classList.toggle('on', !!L.color && !COLORS.includes(L.color));
      if (L.color && picker.value !== L.color) picker.value = L.color;
      $('tUpper').checked = !!L.upper;
    }
    // layer list (top layer first)
    const list = $('layerList'), all = layers();
    list.replaceChildren(...[...all].reverse().map(l => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.className = 'layer-item'; b.setAttribute('aria-pressed', l.id === selId);
      b.append(thumb(l, 28), Object.assign(document.createElement('span'), { textContent: layerName(l) }));
      b.addEventListener('click', () => { select(l.id); window.carousel.goTo(Math.max(0, Math.min(SLIDES - 1, Math.floor(l.x / BASE_W)))); });
      li.appendChild(b);
      return li;
    }));
    if (!all.length) list.innerHTML = '<li class="empty">No layers yet. Add text or a sticker.</li>';
  }

  // ---------- refresh (called by the editor on every state change) ----------
  let raf = 0;
  function refresh() {
    if (selId && !layers().some(l => l.id === selId)) selId = null;      // undo removed it
    viewer.classList.toggle('has-layers', layers().length > 0);          // touch: let fingers move layers vertically / pinch
    paint();
    placeSel();
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; syncPanel(); });
  }

  window.InkLayers = { draw, refresh, boxOf, STICKERS, FONTS, get selected() { return selId; }, select };
  addEventListener('carousel:layout', refresh);
  drawStickerThumbs();
  // web fonts arrive after first paint: redraw text then
  Promise.all(FONTS.map(f => document.fonts?.load(fontStr(f, 40), 'Aa')).filter(Boolean))
    .catch(() => {}).then(() => { refresh(); drawStickerThumbs(); });
  refresh();
})();
