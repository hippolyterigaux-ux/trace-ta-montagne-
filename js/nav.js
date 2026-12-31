// Préparation de la trace et calcul de la progression (position projetée sur la trace).

import { distance, bearing, angleDiff, makeProjection } from './geo.js';
import { GEOID } from './geoid-data.js';

const ELE_HYSTERESIS = 5; // m : variations plus petites ignorées dans le calcul du dénivelé

/**
 * Prépare une trace pour le guidage.
 * points : [{lat, lon, ele}] ; waypoints : [{lat, lon, ele, name}]
 */
export function buildTrack(points, waypoints = []) {
  const n = points.length;
  let latSum = 0;
  let lonSum = 0;
  for (const p of points) {
    latSum += p.lat;
    lonSum += p.lon;
  }
  const proj = makeProjection(latSum / n, lonSum / n);

  const x = new Float64Array(n);
  const y = new Float64Array(n);
  const dist = new Float64Array(n); // distance cumulée (m)
  const up = new Float64Array(n); // dénivelé positif cumulé (m)
  const down = new Float64Array(n); // dénivelé négatif cumulé (m)
  const ele = new Float64Array(n);

  // Altitudes : on comble les trous en reprenant la dernière valeur connue.
  let hasEle = false;
  let last = null;
  for (let i = 0; i < n; i++) {
    if (points[i].ele != null) {
      last = points[i].ele;
      hasEle = true;
    }
    ele[i] = last ?? NaN;
  }
  if (hasEle) {
    let first = 0;
    while (Number.isNaN(ele[first])) first++;
    for (let i = 0; i < first; i++) ele[i] = ele[first];
  }

  let ref = hasEle ? ele[0] : 0;
  for (let i = 0; i < n; i++) {
    [x[i], y[i]] = proj.toXY(points[i].lat, points[i].lon);
    if (i > 0) {
      dist[i] = dist[i - 1] + Math.hypot(x[i] - x[i - 1], y[i] - y[i - 1]);
      up[i] = up[i - 1];
      down[i] = down[i - 1];
      if (hasEle) {
        const d = ele[i] - ref;
        if (d >= ELE_HYSTERESIS) {
          up[i] += d;
          ref = ele[i];
        } else if (d <= -ELE_HYSTERESIS) {
          down[i] -= d;
          ref = ele[i];
        }
      }
    }
  }

  const track = {
    points, n, proj, x, y, dist, up, down, ele, hasEle,
    total: dist[n - 1],
    totalUp: up[n - 1],
    totalDown: down[n - 1],
    minEle: hasEle ? Math.min(...ele) : null,
    maxEle: hasEle ? Math.max(...ele) : null,
    waypoints: [],
    turns: [],
  };

  // Points de passage : rattachés à la trace s'ils en sont à moins de 150 m.
  for (const w of waypoints) {
    const s = snap(track, w.lat, w.lon, null);
    if (s.offset <= 150) track.waypoints.push({ ...w, s: s.s });
    else track.waypoints.push({ ...w, s: null });
  }
  track.turns = findTurns(track);
  return track;
}

/** Inverse le sens de parcours. */
export function reversePoints(points) {
  return points.slice().reverse();
}

/**
 * Projette une position sur la trace.
 * hint : abscisse (m) de la dernière position connue sur la trace, ou null.
 * On privilégie un point proche de la dernière abscisse, pour ne pas sauter
 * sur l'autre branche d'un aller-retour ou d'une boucle qui se recroise.
 */
export function snap(track, lat, lon, hint) {
  const [px, py] = track.proj.toXY(lat, lon);
  const global = nearestInRange(track, px, py, 0, track.n - 2);
  let best = global;
  if (hint != null) {
    const i0 = indexAt(track, Math.max(0, hint - 150));
    const i1 = indexAt(track, Math.min(track.total, hint + 400));
    const local = nearestInRange(track, px, py, i0, Math.min(track.n - 2, i1));
    if (local.offset <= global.offset + 25) best = local;
  }
  const { i, t, offset } = best;
  const s = track.dist[i] + t * (track.dist[i + 1] - track.dist[i]);
  const cx = track.x[i] + t * (track.x[i + 1] - track.x[i]);
  const cy = track.y[i] + t * (track.y[i + 1] - track.y[i]);
  const [slat, slon] = track.proj.toLatLon(cx, cy);
  return { i, t, s, offset, lat: slat, lon: slon };
}

function nearestInRange(track, px, py, i0, i1) {
  const { x, y } = track;
  let bestD2 = Infinity;
  let bi = i0;
  let bt = 0;
  for (let i = i0; i <= i1; i++) {
    const ax = x[i];
    const ay = y[i];
    const dx = x[i + 1] - ax;
    const dy = y[i + 1] - ay;
    const len2 = dx * dx + dy * dy;
    let t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const ex = ax + t * dx - px;
    const ey = ay + t * dy - py;
    const d2 = ex * ex + ey * ey;
    if (d2 < bestD2) {
      bestD2 = d2;
      bi = i;
      bt = t;
    }
  }
  return { i: bi, t: bt, offset: Math.sqrt(bestD2) };
}

/** Indice du segment contenant l'abscisse s (recherche dichotomique). */
export function indexAt(track, s) {
  const d = track.dist;
  let lo = 0;
  let hi = track.n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (d[mid] <= s) lo = mid;
    else hi = mid;
  }
  return lo;
}

/** Valeurs de la trace interpolées à l'abscisse s. */
export function at(track, s) {
  s = Math.max(0, Math.min(track.total, s));
  const i = indexAt(track, s);
  const seg = track.dist[i + 1] - track.dist[i];
  const t = seg > 0 ? (s - track.dist[i]) / seg : 0;
  const lerp = (a) => a[i] + t * (a[i + 1] - a[i]);
  const [lat, lon] = track.proj.toLatLon(lerp(track.x), lerp(track.y));
  return {
    lat, lon,
    ele: track.hasEle ? lerp(track.ele) : null,
    up: lerp(track.up),
    down: lerp(track.down),
  };
}

/**
 * Changements de direction marqués, repérés sur une trace simplifiée à 30 m
 * près (les petites irrégularités du GPS disparaissent, les vrais virages et
 * les conversions restent).
 */
function findTurns(track) {
  const keep = simplify(track, 30);
  const turns = [];
  for (let k = 1; k < keep.length - 1; k++) {
    const a = keep[k - 1];
    const b = keep[k];
    const c = keep[k + 1];
    const lenIn = Math.hypot(track.x[b] - track.x[a], track.y[b] - track.y[a]);
    const lenOut = Math.hypot(track.x[c] - track.x[b], track.y[c] - track.y[b]);
    if (lenIn < 40 || lenOut < 40) continue;
    const brgIn = (Math.atan2(track.x[b] - track.x[a], track.y[b] - track.y[a]) * 180) / Math.PI;
    const brgOut = (Math.atan2(track.x[c] - track.x[b], track.y[c] - track.y[b]) * 180) / Math.PI;
    const angle = angleDiff(brgOut, brgIn);
    if (Math.abs(angle) >= 50) turns.push({ s: track.dist[b], angle });
  }
  return turns;
}

/** Douglas-Peucker itératif ; retourne les indices conservés. */
function simplify(track, tol) {
  const { x, y, n } = track;
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const stack = [[0, n - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    if (b - a < 2) continue;
    const dx = x[b] - x[a];
    const dy = y[b] - y[a];
    const len2 = dx * dx + dy * dy;
    let worst = -1;
    let wi = -1;
    for (let i = a + 1; i < b; i++) {
      let t = len2 > 0 ? ((x[i] - x[a]) * dx + (y[i] - y[a]) * dy) / len2 : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const d = Math.hypot(x[a] + t * dx - x[i], y[a] + t * dy - y[i]);
      if (d > worst) {
        worst = d;
        wi = i;
      }
    }
    if (worst > tol) {
      keep[wi] = 1;
      stack.push([a, wi], [wi, b]);
    }
  }
  const out = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(i);
  return out;
}

/**
 * État de guidage complet pour une position GPS.
 * opts : { hint, heading, lookahead }
 */
export function progress(track, lat, lon, opts = {}) {
  const sn = snap(track, lat, lon, opts.hint ?? null);
  const here = at(track, sn.s);
  const remaining = track.total - sn.s;

  // Cible à viser : un point un peu plus loin sur la trace, ou le point le
  // plus proche de la trace si on en est loin.
  const lookahead = opts.lookahead ?? 60;
  const ahead = at(track, sn.s + lookahead);
  const backBearing = sn.offset > 3 ? bearing(lat, lon, sn.lat, sn.lon) : null;
  const trackBearing = remaining > 2 ? bearing(lat, lon, ahead.lat, ahead.lon) : null;

  return {
    s: sn.s,
    offset: sn.offset,
    snapLat: sn.lat,
    snapLon: sn.lon,
    remaining,
    trackEle: here.ele,
    upLeft: track.totalUp - here.up,
    downLeft: track.totalDown - here.down,
    backBearing, // cap pour rejoindre la trace au plus court
    trackBearing, // cap pour suivre la trace
    distToEnd: distance(lat, lon, track.points[track.n - 1].lat, track.points[track.n - 1].lon),
  };
}

/**
 * Durée restante estimée (secondes), méthode des clubs alpins : on calcule le
 * temps « vertical » et le temps « horizontal », puis le plus grand des deux
 * plus la moitié du plus petit.
 */
export function estimateTime(distM, upM, downM, speeds) {
  const tv = upM / speeds.up + downM / speeds.down; // heures
  const th = distM / 1000 / speeds.flat;
  return (Math.max(tv, th) + Math.min(tv, th) / 2) * 3600;
}

/**
 * Hauteur du géoïde (m) : écart entre l'altitude GPS brute (ellipsoïde) et
 * l'altitude au-dessus du niveau de la mer. Retourne null hors de la grille.
 */
export function geoidHeight(lat, lon) {
  const g = GEOID;
  const r = (lat - g.lat0) / g.step;
  const c = (lon - g.lon0) / g.step;
  if (r < 0 || c < 0 || r > g.rows - 1 || c > g.cols - 1) return null;
  const r0 = Math.min(g.rows - 2, Math.floor(r));
  const c0 = Math.min(g.cols - 2, Math.floor(c));
  const fr = r - r0;
  const fc = c - c0;
  const v = (rr, cc) => g.v[rr * g.cols + cc] / 10;
  return (
    v(r0, c0) * (1 - fr) * (1 - fc) +
    v(r0, c0 + 1) * (1 - fr) * fc +
    v(r0 + 1, c0) * fr * (1 - fc) +
    v(r0 + 1, c0 + 1) * fr * fc
  );
}
