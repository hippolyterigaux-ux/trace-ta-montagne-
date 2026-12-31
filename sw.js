// Service worker : rend l'application et les cartes disponibles sans réseau.

const VERSION = 'v1201';
const SHELL_CACHE = `appli-${VERSION}`;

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
  'js/hiver.js',
  'potes.css',
  'bra.css',
  'js/bra.js',
  'js/bra-vue.js',
  'donnees/massifs-bra.json',
  'js/potes/avalanche.js',
  'js/potes/potes.js',
  'js/potes/config.js',
  'js/potes/contexte.js',
  'js/potes/api.js',
  'js/potes/outils.js',
  'js/potes/navigation.js',
  'js/potes/trace.js',
  'js/potes/carte.js',
  'js/potes/connexion.js',
  'js/potes/accueil.js',
  'js/potes/fil.js',
  'js/potes/sortie.js',
  'js/potes/publier.js',
  'js/potes/profil.js',
  'js/potes/admin.js',
  'donnees/queyras.json',
  'donnees/queyras-hiver.json',
  // Carte nette : dessin, pictogrammes et caractères
  'carte-ign/plan.json',
  'carte-ign/pictos.json',
  'carte-ign/pictos.png',
  ...['regular', 'italic', 'bold'].flatMap((p) => ['0-255', '256-511', '8192-8447'].map((r) => `carte-ign/polices/${p}/${r}.pbf`)),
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
  // Les tuiles de carte sont gardées par la page elle-même (js/maps.js).
  const url = new URL(req.url);
  // Le serveur des potes (/api/) n'est jamais intercepté ni gardé : ses réponses
  // dépendent du membre connecté et doivent toujours venir du réseau.
  if (url.origin === self.location.origin && !url.pathname.startsWith('/api/')) event.respondWith(shell(req));
});

// Application : toujours depuis le téléphone, pour s'ouvrir tout de suite même
// sans réseau ou avec un réseau très faible. Les mises à jour arrivent par une
// nouvelle version de ce fichier, qui enregistre d'un bloc tous les fichiers.
// Une ancienne version encore en train de répondre peut recréer son dossier
// après la mise à jour : on refait le ménage à chaque ouverture de l'appli.
async function cleanup() {
  const keys = await caches.keys();
  await Promise.all(keys.filter((k) => k.startsWith('appli-') && k !== SHELL_CACHE).map((k) => caches.delete(k)));
}

async function shell(req) {
  if (req.mode === 'navigate') setTimeout(() => cleanup().catch(() => {}), 8000);
  const cache = await caches.open(SHELL_CACHE);
  const cached = await cache.match(req, { ignoreSearch: true });
  if (cached) return cached;
  try {
    return await fetch(req);
  } catch {
    if (req.mode === 'navigate') return (await cache.match('index.html')) || Response.error();
    return Response.error();
  }
}
