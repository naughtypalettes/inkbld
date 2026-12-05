// Service worker: makes Ink Bleed installable and lets it open offline.
// Bump VERSION when you change the files below so installed copies pick up the update.
const VERSION = 'v1';
const CACHE = `inkbleed-${VERSION}`;
const SHELL = [
  './',
  'index.html',
  'styles.css',
  'fx.js',
  'app.js',
  'editor.js',
  'overlays.js',
  'animate.js',
  'assets/ink-bleed-8640.jpg',
  'manifest.webmanifest',
  'favicon.ico',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/maskable-192.png',
  'icons/maskable-512.png',
  'icons/apple-touch-icon.png',
  'icons/favicon-32.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('inkbleed-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (!url.protocol.startsWith('http')) return;

  // Same-origin files: serve from cache straight away, refresh the cache in the background.
  // Cross-origin (Google Fonts, the mp4-muxer CDN): cache the first copy and reuse it.
  const sameOrigin = url.origin === self.location.origin;
  e.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const key = req.mode === 'navigate' ? 'index.html' : req;
      const cached = await cache.match(key, { ignoreSearch: req.mode === 'navigate' });
      const fresh = fetch(req).then((res) => {
        if (res && (res.ok || res.type === 'opaque')) cache.put(key, res.clone());
        return res;
      });
      if (cached) {
        if (sameOrigin) e.waitUntil(fresh.catch(() => {}));
        return cached;
      }
      return fresh.catch(() => (req.mode === 'navigate' ? cache.match('index.html') : Response.error()));
    })
  );
});
