// Carousel: fit, drag, snap, spread map.
(() => {
  const SLIDES = 4;
  let ASPECT = 1350 / 1080;            // slide height / width (changed by the crop tool)
  const SRC_SLIDE_W = 8640 / SLIDES;   // source pixels per slide (2160)
  const MAX_CSS_W = 560;               // keep the slide well below source size so it renders sharp

  const area = document.getElementById('area');
  const viewer = document.getElementById('viewer');
  const track = document.getElementById('track');
  const art = track.querySelector('.art');
  const seams = [...viewer.querySelectorAll('.seams i')];
  const dotsEl = document.getElementById('dots');
  const map = document.getElementById('map');
  const lens = document.getElementById('lens');
  const hint = document.getElementById('hint');
  const resEl = document.getElementById('res');
  const currentEl = document.getElementById('current');
  const totalEl = document.getElementById('total');
  const prevBtn = document.getElementById('prev');
  const nextBtn = document.getElementById('next');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // the lens shows the spread un-dimmed: a copy of the map canvas (drawn by editor.js), shifted under it
  const lensImg = document.createElement('canvas');
  lensImg.id = 'lensCanvas';
  lens.appendChild(lensImg);
  const cropping = () => viewer.classList.contains('cropping');

  let W = 0;          // on-screen slide width, px
  let x = 0;          // pan offset of the track, px
  let index = 0;      // settled slide
  let skew = 0;
  let anim = 0;
  let dots = [];

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const maxX = () => W * (SLIDES - 1);

  // Fit one 4:5 slide inside the area (contain), capped so it is always downscaled.
  function layout() {
    const cs = getComputedStyle(area);
    const aw = area.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const ah = area.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    const f = W ? x / W : 0;
    W = Math.floor(Math.max(120, Math.min(aw, ah / ASPECT, MAX_CSS_W)));
    document.documentElement.style.setProperty('--slide-w', W + 'px');
    document.documentElement.style.setProperty('--slide-h', W * ASPECT + 'px');
    map.style.aspectRatio = `${SLIDES} / ${ASPECT}`;
    x = f * W;

    const devicePx = Math.round(W * devicePixelRatio);
    const density = (SRC_SLIDE_W / devicePx).toFixed(1);
    resEl.innerHTML = `shown at ${W}×${Math.round(W * ASPECT)} · source 2160 px per slide · <b>${density}× pixel density</b>`;
    render();
    dispatchEvent(new CustomEvent('carousel:layout', { detail: { W, aspect: ASPECT } }));
  }

  function buildDots() {
    dots = Array.from({ length: SLIDES }, (_, i) => {
      const b = document.createElement('button');
      b.setAttribute('aria-label', `Slide ${i + 1}`);
      b.addEventListener('click', () => goTo(i));
      dotsEl.appendChild(b);
      return b;
    });
    totalEl.textContent = SLIDES;
  }

  function render() {
    track.style.transform = `translate3d(${-x}px,0,0)`;
    art.style.transform = skew ? `skewX(${skew}deg)` : '';
    seams.forEach((el, i) => { el.style.transform = `translateX(${(i + 1) * W - x - 1}px)`; });

    const f = clamp(x / maxX(), 0, 1);
    const mapW = map.clientWidth;
    const lensX = f * mapW * (1 - 1 / SLIDES);
    lens.style.transform = `translateX(${lensX}px)`;
    lensImg.style.width = mapW + 'px';
    lensImg.style.height = map.clientHeight + 'px';
    lensImg.style.left = -lensX - 2 + 'px';   // 2px = lens border
    lensImg.style.top = '-2px';

    const live = clamp(Math.round(x / W), 0, SLIDES - 1);
    dots.forEach((d, i) => d.setAttribute('aria-current', i === live));
    if (currentEl.textContent !== String(live + 1)) {
      currentEl.textContent = live + 1;
      currentEl.classList.remove('tick'); void currentEl.offsetWidth; currentEl.classList.add('tick');
    }
    prevBtn.disabled = index === 0;
    nextBtn.disabled = index === SLIDES - 1;
  }

  function settle(target, v0 = 0) {
    cancelAnimationFrame(anim);
    const changed = Math.abs(target - x) > W * 0.3;
    if (reduced) { x = target; skew = 0; render(); return; }
    let v = v0, last = performance.now();
    const k = 170, c = 2 * Math.sqrt(k);
    const step = (now) => {
      const dt = Math.min(0.032, (now - last) / 1000); last = now;
      v += (-k * (x - target) - c * v) * dt;
      x += v * dt;
      skew = clamp(-v / 400, -6, 6);
      if (Math.abs(x - target) < 0.3 && Math.abs(v) < 5) {
        x = target; skew = 0; render();
        if (changed) glitch();
        return;
      }
      render();
      anim = requestAnimationFrame(step);
    };
    anim = requestAnimationFrame(step);
  }

  function glitch() {
    if (reduced) return;
    art.classList.remove('glitch'); void art.offsetWidth; art.classList.add('glitch');
  }

  function goTo(i, v0 = 0) {
    index = clamp(i, 0, SLIDES - 1);
    settle(index * W, v0);
    hint.classList.add('gone');
  }

  // ---------- drag the post ----------
  let drag = null;
  viewer.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('.nav') || cropping()) return;
    cancelAnimationFrame(anim);
    viewer.setPointerCapture(e.pointerId);
    drag = { startX: e.clientX, startOff: x, samples: [{ t: e.timeStamp, x: e.clientX }] };
    viewer.classList.add('dragging');
    hint.classList.add('gone');
  });
  viewer.addEventListener('pointermove', (e) => {
    if (!drag) return;
    let nx = drag.startOff - (e.clientX - drag.startX);
    if (nx < 0) nx = -rubber(-nx);
    else if (nx > maxX()) nx = maxX() + rubber(nx - maxX());
    x = nx;
    drag.samples.push({ t: e.timeStamp, x: e.clientX });
    if (drag.samples.length > 6) drag.samples.shift();
    skew = reduced ? 0 : clamp(velocity() / 400, -6, 6);
    render();
  });
  const endDrag = () => {
    if (!drag) return;
    viewer.classList.remove('dragging');
    const v = -velocity();
    let target = Math.round(x / W);
    if (Math.abs(v) > 350 && target === index) target = index + Math.sign(v);   // flick = one slide
    drag = null;
    goTo(target, v);
  };
  viewer.addEventListener('pointerup', endDrag);
  viewer.addEventListener('pointercancel', endDrag);

  function velocity() {
    const s = drag.samples;
    if (s.length < 2) return 0;
    const a = s[0], b = s[s.length - 1];
    const dt = (b.t - a.t) / 1000;
    return dt > 0 ? (b.x - a.x) / dt : 0;
  }
  function rubber(d) { return (1 - 1 / (d / W * 0.55 + 1)) * W * 0.3; }

  prevBtn.addEventListener('click', () => goTo(index - 1));
  nextBtn.addEventListener('click', () => goTo(index + 1));
  addEventListener('keydown', (e) => {
    if (e.target.closest('input, select, textarea')) return;
    if (e.key === 'ArrowRight') { goTo(index + 1); e.preventDefault(); }
    if (e.key === 'ArrowLeft') { goTo(index - 1); e.preventDefault(); }
  });
  let lastWheel = 0;
  viewer.addEventListener('wheel', (e) => {
    if (cropping() || Math.abs(e.deltaX) < Math.abs(e.deltaY)) return;
    e.preventDefault();
    if (Math.abs(e.deltaX) < 15 || e.timeStamp - lastWheel < 450) return;
    lastWheel = e.timeStamp;
    goTo(index + Math.sign(e.deltaX));
  }, { passive: false });

  // ---------- drag the lens on the spread map ----------
  let lensDrag = null;
  const mapX = (clientX, grab) => {
    const r = map.getBoundingClientRect();
    const free = r.width * (1 - 1 / SLIDES);
    return clamp((clientX - r.left - grab) / free, 0, 1) * maxX();
  };
  map.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    cancelAnimationFrame(anim);
    map.setPointerCapture(e.pointerId);
    const lr = lens.getBoundingClientRect();
    const onLens = e.target.closest('.lens');
    const grab = onLens ? e.clientX - lr.left : lr.width / 2;
    lensDrag = { grab };
    map.classList.add('dragging');
    hint.classList.add('gone');
    if (!onLens) settle(mapX(e.clientX, grab));
  });
  map.addEventListener('pointermove', (e) => {
    if (!lensDrag) return;
    cancelAnimationFrame(anim);
    const nx = mapX(e.clientX, lensDrag.grab);
    skew = reduced ? 0 : clamp((nx - x) / 8, -6, 6);
    x = nx;
    render();
  });
  const endLens = () => {
    if (!lensDrag) return;
    lensDrag = null;
    map.classList.remove('dragging');
    goTo(Math.round(x / W));
  };
  map.addEventListener('pointerup', endLens);
  map.addEventListener('pointercancel', endLens);

  // shared with editor.js
  window.carousel = {
    SLIDES,
    get index() { return clamp(Math.round(x / W), 0, SLIDES - 1); },
    get slideWidth() { return W; },
    get aspect() { return ASPECT; },
    setAspect(r) { if (Math.abs(r - ASPECT) > 1e-6) { ASPECT = r; layout(); } },
    goTo,
  };

  buildDots();
  new ResizeObserver(layout).observe(area);
  layout();
})();
