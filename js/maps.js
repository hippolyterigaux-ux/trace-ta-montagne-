// Fonds de carte, calques de pentes et téléchargement hors-ligne.

import { corridorTiles } from './geo.js';

const IGN = 'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&STYLE=normal&TILEMATRIXSET=PM';
// Clé publique de l'IGN pour la carte SCAN 25 (usage personnel).
const IGN_SCAN = 'https://data.geopf.fr/private/wmts?apikey=ign_scan_ws&SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&STYLE=normal&TILEMATRIXSET=PM';
const XYZ = '&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}';

export const BASEMAPS = [
  {
    id: 'ign-scan25',
    name: 'IGN TOP 25',
    hint: 'France · carte de randonnée au 1:25 000',
    url: `${IGN_SCAN}&LAYER=GEOGRAPHICALGRIDSYSTEMS.MAPS&FORMAT=image/jpeg${XYZ}`,
    maxzoom: 16,
    attribution: '© IGN',
  },
  {
    id: 'ign-plan',
    name: 'IGN Plan',
    hint: 'France · plus lisible, zoom plus fort',
    url: `${IGN}&LAYER=GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2&FORMAT=image/png${XYZ}`,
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
  maxzoom: 13,
  offlineMinzoom: 9, // la vue inclinée montre aussi le relief lointain
  minBuffer: 5000,
  avgKb: 120,
  attribution: 'Relief : Mapzen, AWS Terrain Tiles',
};

/** Hôtes dont les tuiles sont mises en cache (doit rester identique à sw.js). */
export const TILE_HOSTS = ['data.geopf.fr', 'tile.opentopomap.org', 'wmts.geo.admin.ch', 's3.amazonaws.com'];
export const TILE_CACHE = 'tuiles-v1';

export function tileUrl(layer, z, x, y) {
  return layer.url.replace('{z}', z).replace('{x}', x).replace('{y}', y);
}

// À partir du niveau 8 : la « vue de loin » de la carte reste ainsi disponible sans réseau.
export const OFFLINE_MIN_ZOOM = 8;

/**
 * Liste des adresses de tuiles à télécharger pour une trace.
 * layers : fond de carte + calques actifs ; buffer en mètres ; zMax demandé.
 */
export function offlinePlan(points, layers, buffer, zMax) {
  const jobs = [];
  for (const layer of layers) {
    const top = Math.min(zMax, layer.offlineMaxzoom ?? layer.maxzoom);
    const bottom = layer.offlineMinzoom ?? OFFLINE_MIN_ZOOM;
    const width = Math.max(buffer, layer.minBuffer ?? 0);
    for (const [z, x, y] of corridorTiles(points, width, bottom, top)) {
      jobs.push({ url: tileUrl(layer, z, x, y), layer });
    }
  }
  return jobs;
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

  async function worker(layerId) {
    while (!signal?.aborted) {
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
              else if (r.status === 404 || r.status === 204) absent = true;
              else await new Promise((ok) => setTimeout(ok, 800 * (attempt + 1)));
            } catch (e) {
              if (signal?.aborted) throw e;
              await new Promise((ok) => setTimeout(ok, 800 * (attempt + 1)));
            }
          }
          if (res) await cache.put(job.url, res);
          else if (!absent) failed++;
        }
      } catch (e) {
        if (signal?.aborted) return;
        failed++;
      }
      done++;
      onProgress({ done, total, failed });
    }
  }

  // Les tuiles sont groupées par calque ; on traite les calques l'un après l'autre.
  let start = 0;
  while (start < jobs.length && !signal?.aborted) {
    const layer = jobs[start].layer;
    let end = start;
    while (end < jobs.length && jobs[end].layer.id === layer.id) end++;
    next = start;
    const n = layer.concurrency ?? 6;
    await Promise.all(Array.from({ length: n }, () => worker(layer.id)));
    start = end;
  }
  return { done, failed, total, aborted: !!signal?.aborted };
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
  await caches.delete(TILE_CACHE);
}
