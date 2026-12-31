// Fonds de carte, calques de pentes et téléchargement hors-ligne.

import { corridorTiles, lonToTileX, latToTileY } from './geo.js';

const IGN = 'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&STYLE=normal&TILEMATRIXSET=PM';
// Clé publique de l'IGN pour la carte SCAN 25 (usage personnel).
const IGN_SCAN = 'https://data.geopf.fr/private/wmts?apikey=ign_scan_ws&SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&STYLE=normal&TILEMATRIXSET=PM';
const XYZ = '&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}';

export const BASEMAPS = [
  {
    // Carte dessinée par le téléphone à partir des données de l'IGN (et non
    // une image) : nette à tous les zooms, noms droits quand on tourne la
    // carte, et quatre à cinq fois plus légère à garder. Le dessin lui-même
    // est dans carte-ign/ (voir outils/plan_ign.py).
    id: 'ign-net',
    name: 'IGN Plan net',
    hint: 'France · nette à tous les zooms, légère à télécharger',
    vector: true,
    url: 'https://data.geopf.fr/tms/1.0.0/PLAN.IGN/{z}/{x}/{y}.pbf',
    kb: { 5: 125, 6: 25, 7: 101, 8: 32, 9: 10, 10: 116, 11: 26, 12: 22, 13: 18, 14: 20, 15: 9 },
    maxzoom: 15,
    attribution: '© IGN',
  },
  {
    id: 'ign-scan25',
    name: 'IGN TOP 25',
    hint: 'France · carte de randonnée au 1:25 000',
    url: `${IGN_SCAN}&LAYER=GEOGRAPHICALGRIDSYSTEMS.MAPS&FORMAT=image/jpeg${XYZ}`,
    kb: { 9: 25, 12: 19, 14: 20, 16: 16 },
    maxzoom: 16,
    attribution: '© IGN',
  },
  {
    id: 'ign-plan',
    name: 'IGN Plan',
    hint: 'France · en images, plus de noms vus de loin',
    url: `${IGN}&LAYER=GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2&FORMAT=image/png${XYZ}`,
    kb: { 9: 106, 11: 80, 13: 97, 14: 75, 15: 47, 16: 24 },
    maxzoom: 18,
    attribution: '© IGN',
  },
  {
    id: 'opentopo',
    name: 'OpenTopoMap',
    hint: 'Monde entier · Italie, Autriche…',
    url: 'https://tile.opentopomap.org/{z}/{x}/{y}.png',
    maxzoom: 17,
    offlineMaxzoom: 16,
    concurrency: 2, // service bénévole : on reste raisonnable
    attribution: '© OpenTopoMap (CC-BY-SA) · © OpenStreetMap',
  },
  {
    id: 'swisstopo',
    name: 'Swisstopo',
    hint: 'Suisse · carte nationale',
    url: 'https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.pixelkarte-farbe/default/current/3857/{z}/{x}/{y}.jpeg',
    maxzoom: 18,
    attribution: '© swisstopo',
  },
  {
    id: 'ign-photo',
    name: 'IGN Photos aériennes',
    hint: 'France · vue satellite (prise en été)',
    url: `${IGN}&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&FORMAT=image/jpeg${XYZ}`,
    maxzoom: 18,
    attribution: '© IGN',
  },
];

export const OVERLAYS = [
  {
    id: 'ign-pentes',
    name: 'Pentes IGN',
    hint: 'France · jaune 30°, orange 35°, rouge 40°, violet 45° et plus',
    url: `${IGN}&LAYER=GEOGRAPHICALGRIDSYSTEMS.SLOPES.MOUNTAIN&FORMAT=image/png${XYZ}`,
    kb: { 9: 210, 11: 165, 12: 125, 13: 91, 14: 63, 15: 36, 16: 23 },
    maxzoom: 16,
    opacity: 0.36,
    attribution: '© IGN',
  },
  {
    id: 'swiss-pentes',
    name: 'Pentes Swisstopo',
    hint: 'Suisse · pentes de plus de 30°',
    url: 'https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.hangneigung-ueber_30/default/current/3857/{z}/{x}/{y}.png',
    maxzoom: 17,
    opacity: 0.36,
    attribution: '© swisstopo',
  },
];

/** Ombrage du relief, calculé à partir des altitudes : donne du volume à la carte. */
export const HILLSHADE = {
  id: 'ombrage',
  name: 'Ombrage du relief',
  hint: 'Donne du volume à la carte, partout dans le monde',
};

/** Relief (altitudes) utilisé pour la vue 3D. */
export const RELIEF = {
  id: 'relief',
  name: 'Relief 3D',
  url: 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png',
  // Niveau 12 : environ 27 m par point, la finesse réelle des données. Un seul
  // niveau sert ainsi pour tous les zooms rapprochés, sans rechargement.
  maxzoom: 12,
  offlineMinzoom: 8, // la vue inclinée montre aussi le relief lointain
  minBuffer: 5000,
  kb: { 9: 156, 11: 141, 12: 132 },
  attribution: 'Relief : Mapzen, AWS Terrain Tiles',
};

/** Hôtes dont les tuiles sont mises en cache (doit rester identique à sw.js). */
export const TILE_HOSTS = ['data.geopf.fr', 'tile.opentopomap.org', 'wmts.geo.admin.ch', 's3.amazonaws.com'];
export const TILE_CACHE = 'tuiles-v1';

// --- Tuiles gardées dans le téléphone -----------------------------------
// La carte demande ses tuiles par un protocole propre à l'appli : chaque
// tuile est cherchée dans le téléphone, sinon prise sur le réseau puis
// gardée. Ce qui a été vu reste donc visible sans réseau, sans dépendre du
// service worker (absent pendant les premières secondes de la première
// ouverture, et parfois arrêté par le téléphone).
export const TILE_SCHEME = 'carte';

/** Adresse de tuiles à donner à la carte pour qu'elle passe par ce protocole. */
export const mapTiles = (layer) => `${TILE_SCHEME}://${layer.url}`;

let tileCache = null;
function openTiles() {
  if (!('caches' in self)) return Promise.resolve(null);
  tileCache ||= caches.open(TILE_CACHE).catch(() => null);
  return tileCache;
}

// Réponses qui veulent dire « pas de tuile à cet endroit » (hors de la zone
// couverte par la carte, par exemple) : inutile d'insister.
const ABSENT = new Set([204, 400, 404, 410]);

// Le serveur n'a pas de tuile à cet endroit : la carte le gère sans erreur.
function absentTile() {
  const err = new Error('Pas de tuile ici');
  err.status = 404;
  return err;
}

/** onMissing() : une tuile n'est ni dans le téléphone ni joignable sur le réseau. */
export function installTileProtocol(maplibregl, onMissing) {
  maplibregl.addProtocol(TILE_SCHEME, async (params, abort) => {
    const url = params.url.slice(TILE_SCHEME.length + 3);
    const cache = await openTiles();
    const hit = cache && (await cache.match(url).catch(() => null));
    if (hit) {
      if (hit.status === 204) throw absentTile(); // absence déjà constatée lors d'un téléchargement
      return { data: await hit.arrayBuffer() };
    }
    let res;
    try {
      res = await fetch(url, { mode: 'cors', signal: abort.signal });
    } catch (e) {
      if (abort.signal.aborted) throw e;
      onMissing?.();
      // Signalée comme absente, la tuile est aussitôt remplacée à l'écran par
      // celle, moins détaillée, du niveau au-dessus. Sinon la carte attend le
      // prochain mouvement pour le faire, et laisse un trou entre-temps.
      throw absentTile();
    }
    if (!res.ok) {
      if (ABSENT.has(res.status)) throw absentTile();
      const err = new Error(`Tuile indisponible (${res.status})`);
      err.status = res.status;
      throw err;
    }
    if (cache) cache.put(url, res.clone()).catch(() => {});
    return { data: await res.arrayBuffer() };
  });
}

/**
 * Poids d'une tuile en Ko, d'après des mesures par calque et par niveau
 * (les niveaux lointains sont bien plus lourds). 30 Ko pour un calque non mesuré.
 */
export function tileKb(layer, z) {
  if (!layer.kb) return 30;
  let best = null;
  for (const k of Object.keys(layer.kb)) {
    if (best === null || Math.abs(k - z) < Math.abs(best - z)) best = +k;
  }
  return layer.kb[best];
}

/** Poids estimé d'une liste de tuiles, en Mo. */
export function planMb(jobs) {
  return Math.max(1, Math.round(jobs.reduce((sum, j) => sum + tileKb(j.layer, j.z), 0) / 1024));
}

export function tileUrl(layer, z, x, y) {
  return layer.url.replace('{z}', z).replace('{x}', x).replace('{y}', y);
}

/**
 * Une tuile vectorielle s'affiche sur 512 points, une image sur 256 : au même
 * zoom de la carte, la carte vectorielle utilise donc le niveau juste en dessous.
 */
export const decalage = (layer) => (layer.vector ? 1 : 0);

// À partir du niveau 8 : la « vue de loin » de la carte reste ainsi disponible sans réseau.
export const OFFLINE_MIN_ZOOM = 8;

/**
 * Liste des adresses de tuiles à télécharger pour une trace.
 * layers : fond de carte + calques actifs ; buffer en mètres ; zMax demandé.
 */
export function offlinePlan(points, layers, buffer, zMax) {
  const jobs = [];
  for (const layer of layers) {
    const top = Math.min(zMax - decalage(layer), layer.offlineMaxzoom ?? layer.maxzoom);
    const bottom = layer.offlineMinzoom ?? OFFLINE_MIN_ZOOM;
    const width = Math.max(buffer, layer.minBuffer ?? 0);
    for (const [z, x, y] of corridorTiles(points, width, bottom, top)) {
      jobs.push({ url: tileUrl(layer, z, x, y), layer, z });
    }
  }
  return jobs;
}

/** Toutes les tuiles d'un rectangle [ouest, sud, est, nord], pour chaque calque. */
export function areaPlan(bbox, layers, zMin, zMax) {
  const [west, south, east, north] = bbox;
  const jobs = [];
  for (const layer of layers) {
    const top = Math.min(zMax, layer.offlineMaxzoom ?? layer.maxzoom);
    for (let z = zMin; z <= top; z++) {
      const x0 = Math.floor(lonToTileX(west, z));
      const x1 = Math.floor(lonToTileX(east, z));
      const y0 = Math.floor(latToTileY(north, z));
      const y1 = Math.floor(latToTileY(south, z));
      for (let x = x0; x <= x1; x++) {
        for (let y = y0; y <= y1; y++) jobs.push({ url: tileUrl(layer, z, x, y), layer, z });
      }
    }
  }
  return jobs;
}

/** Nombre de tuiles de la liste qui ne sont pas dans le téléphone. */
export async function countMissing(jobs) {
  if (!('caches' in self)) return jobs.length;
  try {
    const cache = await caches.open(TILE_CACHE);
    const have = new Set((await cache.keys()).map((r) => r.url));
    return jobs.filter((j) => !have.has(new URL(j.url).href)).length;
  } catch {
    return jobs.length;
  }
}

/**
 * Télécharge les tuiles manquantes et les range dans le cache du navigateur.
 * onProgress({done, total, failed}) est appelé au fil de l'eau.
 * Retourne {done, failed, total, aborted}.
 */
export async function downloadTiles(jobs, onProgress, signal) {
  const cache = await caches.open(TILE_CACHE);
  const total = jobs.length;
  let done = 0;
  let failed = 0;
  let next = 0;
  let full = false; // plus de place dans le téléphone

  async function worker(layerId) {
    while (!signal?.aborted && !full) {
      // Chaque file ne traite que les tuiles de son calque, pour respecter
      // la limite de requêtes simultanées propre à chaque serveur.
      let job = null;
      while (next < jobs.length) {
        const cand = jobs[next];
        if (cand.layer.id !== layerId) break;
        next++;
        job = cand;
        break;
      }
      if (!job) return;
      try {
        if (!(await cache.match(job.url))) {
          let res = null;
          let absent = false; // le serveur n'a pas de tuile à cet endroit : ce n'est pas un échec
          for (let attempt = 0; attempt < 3 && !res && !absent; attempt++) {
            try {
              const r = await fetch(job.url, { mode: 'cors', signal });
              if (r.ok) res = r;
              else if (ABSENT.has(r.status)) absent = true;
              else await new Promise((ok) => setTimeout(ok, 800 * (attempt + 1)));
            } catch (e) {
              if (signal?.aborted) throw e;
              await new Promise((ok) => setTimeout(ok, 800 * (attempt + 1)));
            }
          }
          if (res) await cache.put(job.url, res);
          // Absence mémorisée : inutile de redemander, et la vérification
          // « carte complète » ne la compte pas comme manquante.
          else if (absent) await cache.put(job.url, new Response(null, { status: 204 }));
          else failed++;
        }
      } catch (e) {
        if (signal?.aborted) return;
        if (e?.name === 'QuotaExceededError') full = true;
        failed++;
      }
      done++;
      onProgress({ done, total, failed });
    }
  }

  // Les tuiles sont groupées par calque ; on traite les calques l'un après l'autre.
  let start = 0;
  while (start < jobs.length && !signal?.aborted && !full) {
    const layer = jobs[start].layer;
    let end = start;
    while (end < jobs.length && jobs[end].layer.id === layer.id) end++;
    next = start;
    const n = layer.concurrency ?? 6;
    await Promise.all(Array.from({ length: n }, () => worker(layer.id)));
    start = end;
  }
  return { done, failed, total, aborted: !!signal?.aborted, full };
}

/**
 * Tuiles à précharger autour d'un point pour que le dézoom soit immédiat :
 * pour chaque calque, les niveaux moins détaillés que celui affiché, sur un
 * pavé centré sur la position. tileZoom : niveau de tuiles actuellement affiché.
 * wide : vue inclinée (3D), qui montre plus de terrain sur les côtés et au loin.
 */
export function aroundPlan(lat, lon, tileZoom, layers, relief, wide = false) {
  const jobs = [];
  const add = (layer, z, rx, ry) => {
    if (z < 5) return;
    const n = 2 ** z;
    const cx = Math.floor(lonToTileX(lon, z));
    const cy = Math.floor(latToTileY(lat, z));
    for (let x = cx - rx; x <= cx + rx; x++) {
      for (let y = cy - ry; y <= cy + ry; y++) {
        if (x >= 0 && y >= 0 && x < n && y < n) jobs.push({ url: tileUrl(layer, z, x, y), layer, z });
      }
    }
  };
  for (const layer of layers) {
    const seen = new Set();
    for (let dz = 1; dz <= 3; dz++) {
      const z = Math.min(tileZoom - decalage(layer) - dz, layer.maxzoom);
      if (seen.has(z)) continue;
      seen.add(z);
      // Écran en hauteur : 3 tuiles de large, 5 de haut. En 3D, le premier niveau
      // est élargi ; les suivants couvrent déjà deux et quatre fois plus de terrain.
      if (wide && dz === 1) add(layer, z, 2, 3);
      else add(layer, z, 1, 2);
    }
  }
  if (relief) {
    // Le relief se charge par niveaux entiers plus larges : on prend aussi les
    // niveaux lointains, que la vue inclinée affiche jusqu'à l'horizon.
    const top = Math.min(relief.maxzoom, tileZoom - 1);
    for (let z = top; z >= Math.max(8, top - 3); z--) add(relief, z, 1, wide && z === top ? 2 : 1);
  }
  return jobs;
}

export async function cacheStats() {
  let tiles = 0;
  try {
    const cache = await caches.open(TILE_CACHE);
    tiles = (await cache.keys()).length;
  } catch {}
  let bytes = null;
  try {
    const est = await navigator.storage.estimate();
    bytes = est.usage ?? null;
  } catch {}
  return { tiles, bytes };
}

export async function clearTiles() {
  tileCache = null;
  await caches.delete(TILE_CACHE);
}
