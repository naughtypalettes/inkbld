// Pixel effects that need no editor state: halftone and glitch filters.
// Every size is in 1080-wide slide units × `scale`, and every pattern is laid out in whole-spread
// coordinates (`offset` = this canvas's x within the spread), so one slide and the full spread match.
(() => {
  const rng = (seed) => {                       // mulberry32
    let a = seed >>> 0;
    return () => {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  };
  const clone = (c) => {
    const k = document.createElement('canvas');
    k.width = c.width; k.height = c.height;
    k.getContext('2d').drawImage(c, 0, 0);
    return k;
  };

  // ================= halftone =================
  const HT_COLORS = {
    ink:   { bg: '#f1eee6', ink: '#0b0b0b', dark: true },   // dark dots on paper
    lime:  { bg: '#d0ff00', ink: '#0b0b0b', dark: true },
    night: { bg: '#0b0b0b', ink: '#d0ff00' },               // light dots on black
    color: { bg: '#0b0b0b', ink: null },                    // dots take the image colour
    cmyk:  { bg: '#ffffff', cmyk: true },
  };

  function halftone(c, s, scale, offset) {
    const cell = Math.max(2, s.hSize * scale);
    const W = c.width, H = c.height;
    // sampler at half-cell resolution
    const step = cell / 2;
    const sw = Math.max(1, Math.ceil(W / step)), sh = Math.max(1, Math.ceil(H / step));
    const sc = document.createElement('canvas');
    sc.width = sw; sc.height = sh;
    const sg = sc.getContext('2d', { willReadFrequently: true });
    sg.imageSmoothingQuality = 'high';
    sg.drawImage(c, 0, 0, sw, sh);
    const d = sg.getImageData(0, 0, sw, sh).data;
    const sample = (x, y) => {
      const i = (Math.min(sh - 1, Math.max(0, Math.floor(y / step))) * sw + Math.min(sw - 1, Math.max(0, Math.floor(x / step)))) * 4;
      return [d[i] / 255, d[i + 1] / 255, d[i + 2] / 255];
    };
    const lum = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

    const theme = HT_COLORS[s.hColor] || HT_COLORS.ink;
    const ctx = c.getContext('2d');
    ctx.save();
    ctx.filter = 'none'; ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = theme.bg;
    ctx.fillRect(0, 0, W, H);

    const pass = (angleDeg, value, fill) => {
      const a = angleDeg * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a);
      // canvas corners in spread space → rotated (u, v) extents
      const xs = [offset, offset + W], ys = [0, H];
      let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
      for (const X of xs) for (const Y of ys) {
        const u = X * ca + Y * sa, v = -X * sa + Y * ca;
        u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
      }
      const half = cell / 2;
      if (fill) { ctx.fillStyle = fill; ctx.beginPath(); }
      for (let j = Math.floor(v0 / cell) - 1; j <= Math.ceil(v1 / cell); j++) {
        for (let i = Math.floor(u0 / cell) - 1; i <= Math.ceil(u1 / cell); i++) {
          const u = (i + 0.5) * cell, v = (j + 0.5) * cell;
          const x = u * ca - v * sa - offset, y = u * sa + v * ca;
          if (x < -cell || x > W + cell || y < -cell || y > H + cell) continue;
          const rgb = sample(x, y);
          const t = value(rgb);
          if (t <= 0.02) continue;
          if (!fill) { ctx.fillStyle = `rgb(${rgb[0] * 255},${rgb[1] * 255},${rgb[2] * 255})`; ctx.beginPath(); }
          shape(ctx, s.hShape, x, y, half, t, ca, sa);
          if (!fill) ctx.fill();
        }
      }
      if (fill) ctx.fill();
    };

    if (theme.cmyk) {
      ctx.globalCompositeOperation = 'multiply';
      const k = (p) => 1 - Math.max(p[0], p[1], p[2]);
      const sep = (ch) => (p) => { const K = k(p); return K >= 1 ? 0 : (1 - p[ch] - K) / (1 - K); };
      pass(s.hAngle + 15, sep(0), '#00aeef');   // cyan
      pass(s.hAngle + 75, sep(1), '#ec008c');   // magenta
      pass(s.hAngle + 0,  sep(2), '#fff200');   // yellow
      pass(s.hAngle + 45, k, '#111111');        // key
    } else if (theme.dark) {
      pass(s.hAngle, (p) => 1 - lum(p), theme.ink);
    } else {
      pass(s.hAngle, (p) => lum(p), theme.ink);
    }
    ctx.restore();
  }

  // one halftone mark centred on (x, y); t = coverage 0..1
  function shape(ctx, kind, x, y, half, t, ca, sa) {
    if (kind === 'line') {                       // stripes along the screen angle
      const th = half * t;
      const ux = ca * half, uy = sa * half, vx = -sa * th, vy = ca * th;
      ctx.moveTo(x - ux - vx, y - uy - vy); ctx.lineTo(x + ux - vx, y + uy - vy);
      ctx.lineTo(x + ux + vx, y + uy + vy); ctx.lineTo(x - ux + vx, y - uy + vy); ctx.closePath();
    } else if (kind === 'square' || kind === 'diamond') {
      const r = half * Math.sqrt(t) * (kind === 'square' ? 1.02 : 1.42);
      const rot = kind === 'diamond' ? Math.PI / 4 : 0;
      const c2 = Math.cos(rot), s2 = Math.sin(rot);
      const ax = (ca * c2 - sa * s2) * r, ay = (sa * c2 + ca * s2) * r;
      if (kind === 'diamond') {
        ctx.moveTo(x + ax, y + ay); ctx.lineTo(x - ay, y + ax); ctx.lineTo(x - ax, y - ay); ctx.lineTo(x + ay, y - ax);
      } else {
        ctx.moveTo(x + ax - ay, y + ay + ax); ctx.lineTo(x - ax - ay, y - ay + ax);
        ctx.lineTo(x - ax + ay, y - ay - ax); ctx.lineTo(x + ax + ay, y + ay - ax);
      }
      ctx.closePath();
    } else {                                     // dot
      const r = half * Math.sqrt(t) * 1.42;
      ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, Math.PI * 2);
    }
  }

  // ================= glitch filters =================
  function glitch(c, s, scale, offset) {
    const amt = s.gAmount / 100;
    if (s.gStyle === 'none' || amt <= 0) return;
    const R = rng(s.gSeed * 7919 + 17);
    switch (s.gStyle) {
      case 'rgb':
        rgbShift(c, Math.round((2 + 22 * amt) * scale), Math.round(3 * amt * scale));
        break;
      case 'slice':
        slices(c, R, amt, scale, 6 + Math.round(28 * amt), 140 * amt);
        break;
      case 'vhs':
        slices(c, R, amt, scale, 2 + Math.round(5 * amt), 40 * amt);
        rgbShift(c, Math.round((1 + 6 * amt) * scale), 0);
        scanlines(c, scale, 0.12 + 0.3 * amt);
        noise(c, R, 18 + 50 * amt);
        break;
      case 'sort':
        pixelSort(c, amt, scale);
        break;
      case 'corrupt':
        blocks(c, R, amt, scale, offset);
        rgbShift(c, Math.round(4 * amt * scale), 0);
        break;
    }
  }

  function rgbShift(c, dx, dy) {
    if (!dx && !dy) return;
    const ctx = c.getContext('2d');
    const W = c.width, H = c.height;
    const src = ctx.getImageData(0, 0, W, H), out = ctx.createImageData(W, H);
    const a = src.data, o = out.data;
    for (let y = 0; y < H; y++) {
      const yr = Math.min(H - 1, Math.max(0, y - dy)), yb = Math.min(H - 1, Math.max(0, y + dy));
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        const xr = Math.min(W - 1, Math.max(0, x - dx)), xb = Math.min(W - 1, Math.max(0, x + dx));
        o[i] = a[(yr * W + xr) * 4];
        o[i + 1] = a[i + 1];
        o[i + 2] = a[(yb * W + xb) * 4 + 2];
        o[i + 3] = 255;
      }
    }
    ctx.putImageData(out, 0, 0);
  }

  // full-width bands shifted sideways (bands span the whole spread, so slides agree)
  function slices(c, R, amt, scale, count, maxShift) {
    const ctx = c.getContext('2d');
    const copy = clone(c);
    const W = c.width, Hb = c.height / scale;
    for (let k = 0; k < count; k++) {
      const y = R() * Hb, h = 2 + R() * (6 + 50 * amt);
      const dx = (R() * 2 - 1) * maxShift * scale;
      const Y = Math.round(y * scale), Hh = Math.max(1, Math.round(h * scale)), DX = Math.round(dx);
      ctx.drawImage(copy, 0, Y, W, Hh, DX, Y, W, Hh);
      ctx.drawImage(copy, 0, Y, W, Hh, DX - Math.sign(DX || 1) * W, Y, W, Hh);   // wrap around
    }
  }

  function scanlines(c, scale, alpha) {
    const ctx = c.getContext('2d');
    ctx.save();
    ctx.fillStyle = `rgba(0,0,0,${alpha})`;
    const step = Math.max(2, 3 * scale), th = Math.max(1, scale);
    for (let y = 0; y < c.height; y += step) ctx.fillRect(0, Math.round(y), c.width, th);
    ctx.restore();
  }

  function noise(c, R, strength) {
    const ctx = c.getContext('2d');
    const img = ctx.getImageData(0, 0, c.width, c.height), d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const n = (R() - 0.5) * strength;
      d[i] += n; d[i + 1] += n; d[i + 2] += n;
    }
    ctx.putImageData(img, 0, 0);
  }

  // sort bright runs of each row by brightness (classic pixel-sort smear)
  function pixelSort(c, amt, scale) {
    const ctx = c.getContext('2d');
    const W = c.width, H = c.height;
    const img = ctx.getImageData(0, 0, W, H);
    const px = new Uint32Array(img.data.buffer);
    const lo = 0.62 - 0.5 * amt;                 // threshold: more intensity → longer runs
    const maxRun = Math.max(8, (40 + 600 * amt) * scale);
    const L = (p) => ((p & 255) * 0.2126 + ((p >> 8) & 255) * 0.7152 + ((p >> 16) & 255) * 0.0722) / 255;
    for (let y = 0; y < H; y++) {
      const row = y * W;
      let x = 0;
      while (x < W) {
        while (x < W && L(px[row + x]) < lo) x++;
        const start = x;
        while (x < W && x - start < maxRun && L(px[row + x]) >= lo) x++;
        if (x - start > 2) {
          const run = Array.from(px.subarray(row + start, row + x)).sort((a, b) => L(a) - L(b));
          px.set(run, row + start);
        }
        x++;
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  // displaced / channel-swapped blocks, placed in spread coordinates
  function blocks(c, R, amt, scale, offset) {
    const ctx = c.getContext('2d');
    const copy = clone(c);
    const Hb = c.height / scale, Wb = 4320;       // spread width in 1080-units
    const n = Math.round(30 + 220 * amt);
    for (let k = 0; k < n; k++) {
      const bw = 8 + R() * (30 + 140 * amt), bh = 4 + R() * (16 + 60 * amt);
      const x = R() * Wb, y = R() * Hb;
      const dx = (R() * 2 - 1) * 120 * amt, dy = (R() * 2 - 1) * 30 * amt;
      const mode = R();
      const X = Math.round(x * scale - offset), Y = Math.round(y * scale);
      const BW = Math.max(1, Math.round(bw * scale)), BH = Math.max(1, Math.round(bh * scale));
      if (X + BW < 0 || X > c.width) continue;
      if (mode < 0.65) {
        ctx.drawImage(copy, X + Math.round(dx * scale), Y + Math.round(dy * scale), BW, BH, X, Y, BW, BH);
      } else if (mode < 0.92) {
        const x0 = Math.max(0, X), w = Math.min(c.width, X + BW) - x0;
        const h = Math.min(c.height, Y + BH) - Y;
        if (w <= 0 || h <= 0) continue;
        const im = ctx.getImageData(x0, Y, w, h), d = im.data;
        for (let i = 0; i < d.length; i += 4) { const r = d[i]; d[i] = d[i + 2]; d[i + 2] = d[i + 1]; d[i + 1] = r; }
        ctx.putImageData(im, x0, Y);
      } else {
        ctx.fillStyle = R() < 0.5 ? '#d0ff00' : '#0b0b0b';
        ctx.fillRect(X, Y, BW, Math.max(1, Math.round(BH / 3)));
      }
    }
  }

  window.InkFX = { halftone, glitch, rng };
})();
