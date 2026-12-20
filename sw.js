// Offline cache. Bump VERSION every time you deploy changed files,
// otherwise the phone keeps serving the old copy.
// Cache names carry this app's prefix: Raven's app lives on the same website and must keep its own cache.
const PREFIX = 'evan-';
const VERSION = `${PREFIX}v6`;
const isMine = (k) => k.startsWith(PREFIX) || /^v\d+$/.test(k); // /^v\d+$/ = names used before the prefix existed
const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/app.css',
  './js/app.js',
  './js/db.js',
  './js/seed.js',
  './js/progression.js',
  './js/export.js',
  './js/sync.js',
  './js/timer.js',
  './js/util.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(VERSION)
      .then((c) => c.addAll(ASSETS.map((u) => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => isMine(k) && k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then(
      (hit) => hit || fetch(req).catch(() => (req.mode === 'navigate' ? caches.match('./index.html') : Response.error()))
    )
  );
});
