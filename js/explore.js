// Itinéraires et lieux (cols, sommets, départs) affichés sur la carte.
// Les données viennent de Camptocamp.org (licence CC BY-SA 3.0) et sont
// préparées par outils/camptocamp.py.

/** Décode une « polyline » (précision 5) en liste de [lat, lon]. */
export function decodePolyline(str) {
  const out = [];
  let i = 0;
  let lat = 0;
  let lon = 0;
  const next = () => {
    let result = 0;
    let shift = 0;
    let b;
    do {
      b = str.charCodeAt(i++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (i < str.length) {
    lat += next();
    lon += next();
    out.push([lat / 1e5, lon / 1e5]);
  }
  return out;
}

export const PLACE_TYPES = {
  summit: 'Sommet',
  pass: 'Col',
  access: 'Départ',
  hut: 'Refuge',
  gite: 'Gîte',
  bivouac: 'Bivouac',
  shelter: 'Abri',
  lake: 'Lac',
  locality: 'Lieu-dit',
  virtual: 'Repère',
  camp_site: 'Camping',
  waterpoint: "Point d'eau",
  cliff: 'Falaise',
  glacier: 'Glacier',
};

const CONDITIONS = {
  excellent: 'conditions excellentes',
  good: 'bonnes conditions',
  average: 'conditions moyennes',
  poor: 'conditions médiocres',
  awful: 'mauvaises conditions',
};
export const conditionText = (c) => CONDITIONS[c] || '';

/** Charge un massif. Retourne null si les données sont indisponibles. */
export async function loadMassif(url) {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const data = await res.json();
    const routes = new Map();
    const places = new Map();
    for (const r of data.routes) {
      const ll = decodePolyline(r.p);
      r.points = ll.map(([lat, lon], i) => ({ lat, lon, ele: r.z ? r.z[i] : null }));
      routes.set(r.id, r);
    }
    for (const p of data.places) {
      p.r = p.r.filter((id) => routes.has(id));
      if (p.r.length) places.set(p.id, p);
    }
    return { ...data, routes, places };
  } catch {
    return null;
  }
}

/** Données GeoJSON pour la carte. */
export function massifGeojson(massif) {
  const lines = [];
  for (const r of massif.routes.values()) {
    lines.push({
      type: 'Feature',
      properties: { id: r.id },
      geometry: { type: 'LineString', coordinates: r.points.map((p) => [p.lon, p.lat]) },
    });
  }
  const points = [];
  for (const p of massif.places.values()) {
    points.push({
      type: 'Feature',
      properties: { id: p.id, t: p.t },
      geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
    });
  }
  return {
    lines: { type: 'FeatureCollection', features: lines },
    points: { type: 'FeatureCollection', features: points },
  };
}

export function routesGeojson(routes) {
  return {
    type: 'FeatureCollection',
    features: routes.map((r) => ({
      type: 'Feature',
      properties: { id: r.id },
      geometry: { type: 'LineString', coordinates: r.points.map((p) => [p.lon, p.lat]) },
    })),
  };
}

/** Recherche sans tenir compte des accents ni de la casse. */
export function normalize(s) {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

export function search(massif, query, limit = 40) {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const out = [];
  const match = (name) => {
    const n = normalize(name);
    return words.every((w) => n.includes(w));
  };
  for (const p of massif.places.values()) {
    if (match(p.n)) out.push({ kind: 'place', item: p });
  }
  for (const r of massif.routes.values()) {
    if (match(r.n)) out.push({ kind: 'route', item: r });
  }
  return out.slice(0, limit);
}

/** Date « 2026-02-26 » -> « 26/02/2026 ». */
export function frDate(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}
