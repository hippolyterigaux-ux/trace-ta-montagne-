// Service worker : rend l'application et les cartes disponibles sans réseau.

const VERSION = 'v5';
const SHELL_CACHE = `appli-${VERSION}`;
const TILE_CACHE = 'tuiles-v1'; // doit rester identique à js/maps.js
const TILE_HOSTS = ['data.geopf.fr', 'tile.opentopomap.org', 'wmts.geo.admin.ch', 's3.amazonaws.com'];

const SHELL = [
  './',
  'index.html',
  'style.css',
  'manifest.webmanifest',
  'js/app.js',
  'js/geo.js',
  'js/gpx.js',
  'js/nav.js',
  'js/maps.js',
  'js/store.js',
  'js/voice.js',
  'js/geoid-data.js',
  'js/explore.js',
  'donnees/queyras.json',
  'vendor/maplibre-gl.js',
  'vendor/maplibre-gl.css',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k.startsWith('appli-') && k !== SHELL_CACHE).map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (TILE_HOSTS.includes(url.hostname)) {
    event.respondWith(tile(req));
    return;
  }
  if (url.origin === self.location.origin) {
    event.respondWith(shell(req));
  }
});

// Tuiles : le cache d'abord (rapide et économe en batterie), sinon le réseau.
async function tile(req) {
  const cache = await caches.open(TILE_CACHE);
  const hit = await cache.match(req.url);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) cache.put(req.url, res.clone()).catch(() => {});
  return res;
}

// Application : le réseau d'abord pour recevoir les mises à jour, le cache
// si le réseau ne répond pas (ou pas assez vite).
async function shell(req) {
  const cache = await caches.open(SHELL_CACHE);
  const cached = await cache.match(req, { ignoreSearch: true });
  const network = fetch(req)
    .then((res) => {
      if (res.ok) cache.put(req, res.clone()).catch(() => {});
      return res;
    })
    .catch(() => null);
  if (!cached) {
    const res = await network;
    if (res) return res;
    if (req.mode === 'navigate') return (await cache.match('index.html')) || Response.error();
    return Response.error();
  }
  const fast = await Promise.race([network, new Promise((ok) => setTimeout(() => ok(null), 2500))]);
  return fast && fast.ok ? fast : cached;
}
