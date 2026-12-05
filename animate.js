// Animate tab: looping motions rendered through the same pipeline as stills,
// previewed live in the viewer and exported as MP4 (WebCodecs + mp4-muxer) or WebM (MediaRecorder fallback).
(() => {
  const R = window.inkRender;
  const $ = (id) => document.getElementById(id);
  const STORE = 'inkbleed-anim-v1';
  const MUXER_URL = 'https://cdn.jsdelivr.net/npm/mp4-muxer@5.2.2/build/mp4-muxer.min.js';

  const MOTIONS = [
    { v: 'pan',     icon: '⇄', name: 'Pan',       note: 'Glides across all four slides and back.' },
    { v: 'shuffle', icon: '⚄', name: 'Shuffle',   note: 'Tiles scramble and fall back into place, using your tile shape.' },
    { v: 'glitch',  icon: '▚', name: 'Glitch',    note: 'Flickers through random glitches. Uses your glitch filter, or VHS if none is set.' },
    { v: 'zoom',    icon: '⊕', name: 'Zoom',      note: 'A slow push in and back out.' },
    { v: 'hue',     icon: '◐', name: 'Hue cycle', note: 'Rotates once through every hue.' },
  ];

  const opts = Object.assign({ motion: 'pan', dur: 6, fps: 30 }, load());
  const viewer = $('viewer');
  const view = $('animView');
  const bar = $('animProgress');

  // ---------- UI ----------
  for (const m of MOTIONS) {
    const b = document.createElement('button');
    b.className = 'motion';
    b.setAttribute('role', 'radio');
    b.dataset.v = m.v;
    b.innerHTML = `<span class="ico">${m.icon}</span><span>${m.name}</span>`;
    $('motions').appendChild(b);
  }
  $('motions').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    opts.motion = b.dataset.v; homeCache = null; ui();
  });
  $('anFps').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    opts.fps = +b.dataset.v; ui();
  });
  const dur = $('anDur');
  dur.addEventListener('input', () => { opts.dur = +dur.value; ui(); });

  function ui() {
    $('motions').querySelectorAll('button').forEach(b => b.setAttribute('aria-checked', b.dataset.v === opts.motion));
    $('anFps').querySelectorAll('button').forEach(b => b.setAttribute('aria-checked', +b.dataset.v === opts.fps));
    dur.value = opts.dur;
    $('anDurOut').textContent = opts.dur + ' s';
    dur.style.setProperty('--zero', '0%');
    dur.style.setProperty('--pct', (opts.dur - 2) / 10 * 100 + '%');
    $('motionNote').textContent = MOTIONS.find(m => m.v === opts.motion).note;
    const s = R.state, h = evenH(s);
    $('anOut').textContent = `${opts.motion === 'pan' ? 'Spread' : 'Slide ' + (window.carousel.index + 1)} · 1080 × ${h} · ${opts.dur} s · ${opts.fps} fps · ${Math.round(opts.dur * opts.fps)} frames`;
    try { localStorage.setItem(STORE, JSON.stringify(opts)); } catch {}
  }
  function load() { try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch { return {}; } }
  const evenH = (s) => { const h = Math.round(1080 * R.aspectOf(s)); return h + (h % 2); };
  new MutationObserver(ui).observe($('current'), { childList: true });

  // ---------- frames ----------
  const smooth = (t) => (1 - Math.cos(2 * Math.PI * t)) / 2;     // 0 → 1 → 0, seamless loop
  let homeCache = null;
  function shuffleAnim(s, w, h) {
    const key = [w, h, s.tileShape, s.tiles, s.aspect, s.scope, s.seed, s.tileFlip].join();
    if (!homeCache || homeCache.key !== key) {
      const home = R.tileLayout({ ...s, seed: 0 }, w, h);
      const rand = InkFX.rng(7);
      homeCache = {
        key,
        from: new Map(home.rects.map((r, i) => [i, r])),
        delays: home.rects.map(() => rand() * 0.35),
      };
    }
    return homeCache;
  }

  // the edit state and slide offset for time t ∈ [0, 1)
  function frameState(t) {
    const s0 = R.state, s = { ...s0 };
    let from = window.carousel.index, anim = null;
    switch (opts.motion) {
      case 'pan':
        from = smooth(t) * (R.SLIDES - 1);
        break;
      case 'shuffle':
        s.seed = s0.seed || 424242;
        anim = { t: Math.min(1, Math.max(0, (smooth(t) - 0.12) / 0.76)) };   // hold briefly at each end
        break;
      case 'glitch': {
        const f = Math.floor(t * opts.dur * opts.fps / 2);                    // new glitch every 2 frames
        const r = InkFX.rng(f + 1)();
        s.gStyle = s0.gStyle !== 'none' ? s0.gStyle : 'vhs';
        s.gSeed = 1 + f;
        const amt = s0.gStyle !== 'none' ? s0.gAmount : 60;
        s.gAmount = Math.min(100, Math.round(amt * (r < 0.35 ? 0.12 : 0.55 + 0.7 * r)));
        break;
      }
      case 'zoom':
        s.zoom = Math.min(400, s0.zoom * (1 + 0.45 * smooth(t)));
        R.clampPan(s);
        break;
      case 'hue':
        s.hue = ((s0.hue + 360 * t + 180) % 360 + 360) % 360 - 180;
        break;
    }
    return { s, from, anim };
  }

  let baseCache = { key: '', c: null };
  const geo = document.createElement('canvas');
  function renderFrame(t, scale) {
    const { s, from, anim } = frameState(t);
    const key = JSON.stringify([scale, s.aspect, s.zoom, s.angle, s.rot, s.flipX, s.flipY, s.panX, s.panY]);
    if (baseCache.key !== key) baseCache = { key, c: R.renderBase(s, scale) };
    const base = baseCache.c;
    let scene = base;
    if (s.seed || anim) {
      if (geo.width !== base.width || geo.height !== base.height) { geo.width = base.width; geo.height = base.height; }
      const g = geo.getContext('2d');
      g.clearRect(0, 0, geo.width, geo.height);
      R.composeTiles(g, base, s, anim ? { ...shuffleAnim(s, base.width, base.height), t: anim.t } : null);
      scene = geo;
    }
    return R.finishSlides(scene, from, 1, scale, s);
  }

  // ---------- live preview ----------
  let playing = false, raf = 0, t0 = 0;
  const playBtn = $('playBtn');
  function play() {
    if (!R.imageReady) return;
    playing = true;
    viewer.classList.add('playing');
    playBtn.classList.add('on');
    playBtn.querySelector('.label').textContent = 'Stop';
    t0 = performance.now();
    const loop = (now) => {
      if (!playing) return;
      const t = ((now - t0) / 1000 / opts.dur) % 1;
      const W = window.carousel.slideWidth, scale = W * devicePixelRatio / R.BASE_W;
      const frame = renderFrame(t, scale);
      if (view.width !== frame.width || view.height !== frame.height) { view.width = frame.width; view.height = frame.height; }
      view.getContext('2d').drawImage(frame, 0, 0);
      bar.style.transform = `scaleX(${t})`;
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
  }
  function stop() {
    playing = false;
    cancelAnimationFrame(raf);
    viewer.classList.remove('playing');
    playBtn.classList.remove('on');
    playBtn.querySelector('.label').textContent = 'Play preview';
  }
  playBtn.addEventListener('click', () => playing ? stop() : play());
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && playing) stop(); });

  // ---------- video export ----------
  let muxerReady = null;
  const loadMuxer = () => muxerReady ||= new Promise((res) => {
    if (window.Mp4Muxer) return res(true);
    const sc = document.createElement('script');
    sc.src = MUXER_URL;
    sc.onload = () => res(!!window.Mp4Muxer);
    sc.onerror = () => res(false);
    document.head.appendChild(sc);
  });

  async function mp4Config(w, h) {
    if (typeof VideoEncoder === 'undefined' || !(await loadMuxer())) return null;
    for (const codec of ['avc1.640028', 'avc1.4d0028', 'avc1.42002a']) {
      const cfg = { codec, width: w, height: h, bitrate: 10e6, framerate: opts.fps };
      try { if ((await VideoEncoder.isConfigSupported(cfg)).supported) return cfg; } catch {}
    }
    return null;
  }

  const exportBtn = $('videoBtn');
  const fill = exportBtn.querySelector('.fill');
  const label = exportBtn.querySelector('.label');
  let busy = false;
  exportBtn.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    const wasPlaying = playing; stop();
    exportBtn.classList.add('busy');
    label.textContent = 'Rendering';
    fill.style.transform = 'scaleX(0)';
    const s = R.state;
    const W = 1080, H = evenH(s);
    const total = Math.round(opts.dur * opts.fps);
    const ec = document.createElement('canvas');
    ec.width = W; ec.height = H;
    const ectx = ec.getContext('2d');
    const draw = (i) => {
      const f = renderFrame(i / total, 1);
      ectx.fillStyle = '#0b0b0b'; ectx.fillRect(0, 0, W, H);
      ectx.drawImage(f, 0, 0, W, H);
    };
    const tick = (i) => { fill.style.transform = `scaleX(${(i + 1) / total})`; label.textContent = `Rendering ${Math.round((i + 1) / total * 100)}%`; };
    try {
      let blob, ext;
      const cfg = await mp4Config(W, H);
      if (cfg) {
        const { Muxer, ArrayBufferTarget } = window.Mp4Muxer;
        const muxer = new Muxer({ target: new ArrayBufferTarget(), video: { codec: 'avc', width: W, height: H }, fastStart: 'in-memory' });
        let encErr = null;
        const enc = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: (e) => { encErr = e; } });
        enc.configure(cfg);
        for (let i = 0; i < total; i++) {
          if (encErr) throw encErr;
          draw(i);
          const vf = new VideoFrame(ec, { timestamp: Math.round(i * 1e6 / opts.fps), duration: Math.round(1e6 / opts.fps) });
          enc.encode(vf, { keyFrame: i % (opts.fps * 2) === 0 });
          vf.close();
          tick(i);
          while (enc.encodeQueueSize > 4) await new Promise(r => setTimeout(r, 5));
          await new Promise(r => setTimeout(r, 0));          // keep the page responsive
        }
        await enc.flush();
        if (encErr) throw encErr;
        muxer.finalize();
        blob = new Blob([muxer.target.buffer], { type: 'video/mp4' });
        ext = 'mp4';
      } else if (window.MediaRecorder && ec.captureStream) {
        // fallback: real-time WebM recording (heavy effects may make it play slower than set)
        const mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find(m => MediaRecorder.isTypeSupported(m));
        if (!mime) throw new Error('this browser can’t record video');
        const stream = ec.captureStream(0), track = stream.getVideoTracks()[0];
        const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 10e6 });
        const chunks = [];
        rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
        const done = new Promise(r => { rec.onstop = r; });
        rec.start();
        const start = performance.now();
        for (let i = 0; i < total; i++) {
          draw(i); track.requestFrame(); tick(i);
          const wait = start + (i + 1) * 1000 / opts.fps - performance.now();
          await new Promise(r => setTimeout(r, Math.max(0, wait)));
        }
        rec.stop(); await done;
        blob = new Blob(chunks, { type: 'video/webm' });
        ext = 'webm';
      } else {
        throw new Error('this browser can’t encode video');
      }
      const name = `ink-bleed-${opts.motion}.${ext}`;
      await R.saveFiles([new File([blob], name, { type: blob.type })]);
    } catch (err) {
      console.error(err);
      R.toast(`Video export failed: ${err.message || err}`, true);
    } finally {
      busy = false;
      exportBtn.classList.remove('busy');
      label.textContent = 'Export video';
      setTimeout(() => { fill.style.transform = 'scaleX(0)'; }, 600);
      if (wasPlaying) play();
    }
  });

  // stop the preview when leaving the tab, so editing shows the still again
  $('tabs').addEventListener('click', (e) => {
    const t = e.target.closest('[role="tab"]');
    if (t && t.dataset.tab !== 'animate' && playing) stop();
  });

  window.inkAnimate = { renderFrame, play, stop, opts };
  ui();
})();
