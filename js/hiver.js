// Traces de randonnée hivernale (ski, raquettes) de l'IGN.
// Numérisées par la Fondation Petzl avec Skitourenguru pour limiter
// l'exposition aux avalanches et aux glissades, diffusées par l'IGN sous
// Licence Ouverte. Préparées par outils/ign_hiver.py.
//
// Les traces partagent leurs tronçons : le fichier contient chaque tronçon une
// seule fois, et chaque trace dit par quels tronçons elle passe, dans quel sens.

import { decodePolyline } from './explore.js';

/** Décode une suite d'entiers écrite en écarts successifs. */
export function decodeSuite(str) {
  const out = [];
  let i = 0;
  let v = 0;
  while (i < str.length) {
    let result = 0;
    let shift = 0;
    let b;
    do {
      b = str.charCodeAt(i++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    v += result & 1 ? ~(result >> 1) : result >> 1;
    out.push(v);
  }
  return out;
}

/** Met en forme les données lues. Lève une erreur si elles sont incohérentes. */
export function prepareHiver(data) {
  const segs = data.segs.map((s) => {
    const ll = decodePolyline(s.p);
    const z = decodeSuite(s.z);
    if (ll.length !== z.length || ll.length < 2) throw new Error('tronçon illisible');
    return { points: ll.map(([lat, lon], i) => ({ lat, lon, ele: z[i] })), d: !!s.d };
  });
  const routes = new Map();
  const bySeg = new Map(); // tronçon -> traces qui y passent
  for (const r of data.routes) {
    r.kind = 'hiver';
    routes.set(r.id, r);
    // Branches annexes de la trace (elles ne mènent pas à l'arrivée).
    for (const i of r.x || []) {
      if (!segs[i]) throw new Error('trace illisible');
      if (!bySeg.has(i)) bySeg.set(i, new Set());
      bySeg.get(i).add(r.id);
    }
    for (const v of r.v) {
      for (const ref of v.s) {
        const i = typeof ref === 'number' ? Math.abs(ref) - 1 : ref[0];
        if (!segs[i]) throw new Error('trace illisible');
        if (!bySeg.has(i)) bySeg.set(i, new Set());
        bySeg.get(i).add(r.id);
      }
    }
  }
  return { ...data, segs, routes, bySeg };
}

/** Charge les traces d'un massif. Retourne null si elles sont indisponibles. */
export async function loadHiver(url) {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    return prepareHiver(await res.json());
  } catch {
    return null;
  }
}

/**
 * Déroule une variante du départ à l'arrivée.
 * Retourne { points: [{lat, lon, ele}], delicats: [[i0, i1], ...] } où chaque
 * couple donne le premier et le dernier point d'un passage délicat.
 */
export function variantLine(hiver, variant) {
  const points = [];
  const delicats = [];
  for (const ref of variant.s) {
    let seg;
    let part;
    if (typeof ref === 'number') {
      seg = hiver.segs[Math.abs(ref) - 1];
      part = ref > 0 ? seg.points : [...seg.points].reverse();
    } else {
      const [i, a, b] = ref;
      seg = hiver.segs[i];
      part = seg.points.slice(Math.min(a, b), Math.max(a, b) + 1);
      if (a > b) part.reverse();
    }
    const start = Math.max(points.length - 1, 0);
    for (let k = points.length ? 1 : 0; k < part.length; k++) points.push(part[k]);
    if (seg.d) {
      const last = delicats[delicats.length - 1];
      if (last && last[1] === start) last[1] = points.length - 1;
      else delicats.push([start, points.length - 1]);
    }
  }
  return { points, delicats };
}

/** Tous les tronçons, pour l'affichage sur la carte. */
export function hiverGeojson(hiver) {
  return {
    type: 'FeatureCollection',
    features: hiver.segs.map((s, i) => ({
      type: 'Feature',
      properties: { i, d: s.d ? 1 : 0 },
      geometry: { type: 'LineString', coordinates: s.points.map((p) => [p.lon, p.lat]) },
    })),
  };
}

/** Une variante en surbrillance : le tracé, et ses passages délicats à part. */
export function variantGeojson(line, hiver = null, route = null) {
  const coords = line.points.map((p) => [p.lon, p.lat]);
  const features = [{ type: 'Feature', properties: { d: 0 }, geometry: { type: 'LineString', coordinates: coords } }];
  for (const [a, b] of line.delicats) {
    features.push({ type: 'Feature', properties: { d: 1 }, geometry: { type: 'LineString', coordinates: coords.slice(a, b + 1) } });
  }
  // Branches annexes : montrées avec la trace, mais hors du guidage.
  for (const i of route?.x || []) {
    const seg = hiver.segs[i];
    const c = seg.points.map((p) => [p.lon, p.lat]);
    features.push({ type: 'Feature', properties: { d: 0 }, geometry: { type: 'LineString', coordinates: c } });
    if (seg.d) features.push({ type: 'Feature', properties: { d: 1 }, geometry: { type: 'LineString', coordinates: c } });
  }
  return features;
}

/** Points de passage annoncés pendant le guidage : le début de chaque passage délicat. */
export function delicatWaypoints(line) {
  const out = [];
  for (const [a] of line?.delicats || []) {
    const p = line.points[a];
    if (p) out.push({ lat: p.lat, lon: p.lon, ele: p.ele, name: 'Passage délicat', warn: true });
  }
  return out;
}

/** Traces dont le départ ou l'arrivée est à moins de `radius` mètres d'un point. */
export function hiverNear(hiver, lat, lon, radius = 150) {
  const kx = Math.cos((lat * Math.PI) / 180) * 111195;
  const near = (p) => Math.hypot((p.lon - lon) * kx, (p.lat - lat) * 111195) <= radius;
  const out = [];
  for (const r of hiver.routes.values()) {
    const hit = r.v.some((v) => {
      const first = v.s[0];
      const last = v.s[v.s.length - 1];
      return near(endPoint(hiver, first, true)) || near(endPoint(hiver, last, false));
    });
    if (hit) out.push(r);
  }
  return out;
}

/** Premier ou dernier point parcouru d'un tronçon référencé. */
function endPoint(hiver, ref, first) {
  if (typeof ref === 'number') {
    const pts = hiver.segs[Math.abs(ref) - 1].points;
    return (ref > 0) === first ? pts[0] : pts[pts.length - 1];
  }
  const pts = hiver.segs[ref[0]].points;
  return pts[first ? ref[1] : ref[2]];
}
