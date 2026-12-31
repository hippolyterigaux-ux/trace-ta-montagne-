// Calculs géographiques : distances, caps, projection locale, tuiles.

export const R = 6371008.8; // rayon terrestre moyen (m)
const RAD = Math.PI / 180;

/** Distance en mètres entre deux points (haversine). */
export function distance(lat1, lon1, lat2, lon2) {
  const dLat = (lat2 - lat1) * RAD;
  const dLon = (lon2 - lon1) * RAD;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Cap initial de 1 vers 2, en degrés (0 = nord, 90 = est). */
export function bearing(lat1, lon1, lat2, lon2) {
  const f1 = lat1 * RAD;
  const f2 = lat2 * RAD;
  const dl = (lon2 - lon1) * RAD;
  const y = Math.sin(dl) * Math.cos(f2);
  const x = Math.cos(f1) * Math.sin(f2) - Math.sin(f1) * Math.cos(f2) * Math.cos(dl);
  return (Math.atan2(y, x) / RAD + 360) % 360;
}

/** Écart angulaire signé a - b ramené dans [-180, 180]. */
export function angleDiff(a, b) {
  return ((((a - b) % 360) + 540) % 360) - 180;
}

/** Point atteint depuis (lat, lon) en parcourant dist mètres au cap brg. */
export function destination(lat, lon, brg, dist) {
  const d = dist / R;
  const b = brg * RAD;
  const f1 = lat * RAD;
  const f2 = Math.asin(Math.sin(f1) * Math.cos(d) + Math.cos(f1) * Math.sin(d) * Math.cos(b));
  const l2 =
    lon * RAD +
    Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(f1), Math.cos(d) - Math.sin(f1) * Math.sin(f2));
  return [f2 / RAD, l2 / RAD];
}

/**
 * Projection plane locale (équirectangulaire) autour d'un point d'origine.
 * Précise à mieux que 0,1 % sur quelques dizaines de kilomètres : largement
 * suffisant pour mesurer un écart à la trace.
 */
export function makeProjection(lat0, lon0) {
  const kx = Math.cos(lat0 * RAD) * R * RAD;
  const ky = R * RAD;
  return {
    toXY: (lat, lon) => [(lon - lon0) * kx, (lat - lat0) * ky],
    toLatLon: (x, y) => [lat0 + y / ky, lon0 + x / kx],
  };
}

const CARDINAUX = ['nord', 'nord-est', 'est', 'sud-est', 'sud', 'sud-ouest', 'ouest', 'nord-ouest'];
const CARDINAUX_COURTS = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'];

export function cardinal(brg, court = false) {
  const i = Math.round((((brg % 360) + 360) % 360) / 45) % 8;
  return (court ? CARDINAUX_COURTS : CARDINAUX)[i];
}

// --- Tuiles (Web Mercator) ---

export function lonToTileX(lon, z) {
  return ((lon + 180) / 360) * 2 ** z;
}

export function latToTileY(lat, z) {
  const s = Math.sin(Math.max(-85.0511, Math.min(85.0511, lat)) * RAD);
  return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 2 ** z;
}

/**
 * Tuiles couvrant un couloir de `buffer` mètres autour d'une suite de points
 * [{lat, lon}], pour les zooms zMin..zMax. Retourne une liste [z, x, y].
 */
export function corridorTiles(points, buffer, zMin, zMax) {
  const out = [];
  for (let z = zMin; z <= zMax; z++) {
    const seen = new Set();
    const n = 2 ** z;
    let prev = null;
    for (const p of points) {
      // Inutile de retester un point resté tout près du précédent point traité.
      if (prev && distance(prev.lat, prev.lon, p.lat, p.lon) < Math.max(40, buffer / 4)) continue;
      prev = p;
      const dLat = buffer / (R * RAD);
      const dLon = buffer / (R * RAD * Math.cos(p.lat * RAD));
      const x0 = Math.floor(lonToTileX(p.lon - dLon, z));
      const x1 = Math.floor(lonToTileX(p.lon + dLon, z));
      const y0 = Math.floor(latToTileY(p.lat + dLat, z));
      const y1 = Math.floor(latToTileY(p.lat - dLat, z));
      for (let x = x0; x <= x1; x++) {
        for (let y = y0; y <= y1; y++) {
          if (x < 0 || y < 0 || x >= n || y >= n) continue;
          const key = x * n + y;
          if (!seen.has(key)) {
            seen.add(key);
            out.push([z, x, y]);
          }
        }
      }
    }
  }
  return out;
}

/** Polygone (anneau [lon, lat]) approchant un cercle de rayon donné en mètres. */
export function circleRing(lat, lon, radius, steps = 48) {
  const ring = [];
  for (let i = 0; i <= steps; i++) {
    const [la, lo] = destination(lat, lon, (i * 360) / steps, radius);
    ring.push([lo, la]);
  }
  return ring;
}
