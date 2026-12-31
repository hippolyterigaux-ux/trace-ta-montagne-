// Trace GPS d'une sortie : vérification des points, emprise (bbox) et aperçu simplifié.
import { ErreurApi } from './validation.js';

export const POINTS_MAX = 20000;
export const APERCU_MAX = 120;
const T_MAX = 4_102_444_800; // 1er janvier 2100, en secondes

function traceInvalide(message) {
  return new ErreurApi(400, 'trace_invalide', message, { champ: 'trace' });
}

const arrondi = (v, decimales) => {
  const f = 10 ** decimales;
  return Math.round(v * f) / f;
};

// Renvoie null (pas de trace) ou la liste des points [lat, lon, ele|null, t|null] vérifiés.
// Arrondis : lat/lon à 6 décimales (~10 cm), altitude à 0,1 m, temps à la seconde.
export function validerTrace(valeur) {
  if (valeur === undefined || valeur === null) return null;
  if (!Array.isArray(valeur)) throw traceInvalide('La trace doit être une liste de points.');
  if (valeur.length === 0) return null;
  if (valeur.length > POINTS_MAX) {
    throw traceInvalide(`La trace est trop longue : ${POINTS_MAX} points au maximum.`);
  }
  const points = new Array(valeur.length);
  for (let i = 0; i < valeur.length; i++) {
    const p = valeur[i];
    const ou = `Point n°${i + 1} de la trace : `;
    if (!Array.isArray(p) || p.length < 2 || p.length > 4) {
      throw traceInvalide(`${ou}la forme attendue est [latitude, longitude, altitude, temps].`);
    }
    const [lat, lon] = p;
    const ele = p[2] ?? null;
    const t = p[3] ?? null;
    if (typeof lat !== 'number' || !Number.isFinite(lat) || lat < -90 || lat > 90) {
      throw traceInvalide(`${ou}latitude invalide (entre -90 et 90).`);
    }
    if (typeof lon !== 'number' || !Number.isFinite(lon) || lon < -180 || lon > 180) {
      throw traceInvalide(`${ou}longitude invalide (entre -180 et 180).`);
    }
    if (ele !== null && (typeof ele !== 'number' || !Number.isFinite(ele) || ele < -500 || ele > 9000)) {
      throw traceInvalide(`${ou}altitude invalide (entre -500 et 9000 m, ou null).`);
    }
    if (t !== null && (typeof t !== 'number' || !Number.isFinite(t) || t < 0 || t > T_MAX)) {
      throw traceInvalide(`${ou}temps invalide (en secondes depuis 1970, ou null).`);
    }
    points[i] = [
      arrondi(lat, 6),
      arrondi(lon, 6),
      ele === null ? null : arrondi(ele, 1),
      t === null ? null : Math.round(t),
    ];
  }
  return points;
}

// [latMin, lonMin, latMax, lonMax], 5 décimales.
export function calculerBbox(points) {
  if (!points || points.length === 0) return null;
  let latMin = 90, latMax = -90, lonMin = 180, lonMax = -180;
  for (const [lat, lon] of points) {
    if (lat < latMin) latMin = lat;
    if (lat > latMax) latMax = lat;
    if (lon < lonMin) lonMin = lon;
    if (lon > lonMax) lonMax = lon;
  }
  return [arrondi(latMin, 5), arrondi(lonMin, 5), arrondi(latMax, 5), arrondi(lonMax, 5)];
}

// Douglas-Peucker « à nombre de points fixé » : on part des deux extrémités et on ajoute à chaque
// tour le point le plus éloigné de la ligne simplifiée, jusqu'à atteindre `max` points.
// Renvoie les indices gardés, dans l'ordre.
export function simplifier(points, max) {
  const n = points.length;
  if (n <= max || n <= 2) return Array.from({ length: n }, (_, i) => i);

  // Projection plane locale (suffisante à l'échelle d'une sortie).
  let somme = 0;
  for (let i = 0; i < n; i++) somme += points[i][0];
  const k = Math.cos(((somme / n) * Math.PI) / 180);
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    xs[i] = points[i][1] * k;
    ys[i] = points[i][0];
  }

  // Point le plus éloigné du segment [a, b] (distance au carré, au segment et non à la droite).
  const plusLoin = (a, b) => {
    let meilleur = -1;
    let dMax = 0;
    const ax = xs[a], ay = ys[a];
    const dx = xs[b] - ax, dy = ys[b] - ay;
    const l2 = dx * dx + dy * dy;
    for (let i = a + 1; i < b; i++) {
      const px = xs[i] - ax, py = ys[i] - ay;
      let u = l2 > 0 ? (px * dx + py * dy) / l2 : 0;
      if (u < 0) u = 0;
      else if (u > 1) u = 1;
      const ex = px - u * dx, ey = py - u * dy;
      const d = ex * ex + ey * ey;
      if (d > dMax) {
        dMax = d;
        meilleur = i;
      }
    }
    return { a, b, i: meilleur, d: dMax };
  };

  const garde = new Uint8Array(n);
  garde[0] = 1;
  garde[n - 1] = 1;
  let nb = 2;
  const segments = [plusLoin(0, n - 1)];
  while (nb < max) {
    let m = -1;
    let dm = 0;
    for (let s = 0; s < segments.length; s++) {
      if (segments[s].d > dm) {
        dm = segments[s].d;
        m = s;
      }
    }
    if (m < 0) break; // tous les points restants sont déjà sur la ligne
    const { a, b, i } = segments[m];
    garde[i] = 1;
    nb++;
    segments[m] = plusLoin(a, i);
    segments.push(plusLoin(i, b));
  }
  const indices = [];
  for (let i = 0; i < n; i++) if (garde[i]) indices.push(i);
  return indices;
}

// Aperçu pour la liste : au plus 120 points [lat, lon] à 5 décimales.
export function calculerApercu(points, max = APERCU_MAX) {
  if (!points || points.length === 0) return null;
  const apercu = [];
  let precedent = null;
  for (const i of simplifier(points, max)) {
    const p = [arrondi(points[i][0], 5), arrondi(points[i][1], 5)];
    if (precedent && precedent[0] === p[0] && precedent[1] === p[1]) continue;
    apercu.push(p);
    precedent = p;
  }
  return apercu;
}
