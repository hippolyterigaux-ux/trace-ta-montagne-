// Traces des sorties : lecture d'un GPX avec ses heures, calcul des
// statistiques (même logique de dénivelé que le guidage, js/nav.js), profil
// d'altitude et petite carte dessinée sur de vraies tuiles.

import { buildTrack } from '../nav.js';
import { lonToTileX, latToTileY } from '../geo.js';
import { BASEMAPS, TILE_CACHE, tileUrl } from '../maps.js';
import { app } from './contexte.js';
import { h, auBesoin } from './outils.js';

const NS = 'http://www.w3.org/2000/svg';
const MAX_POINTS = 20000; // limite du serveur

// -------------------------------------------------------------------- GPX

/**
 * Lit un GPX en gardant l'heure de chaque point (js/gpx.js ne la lit pas, le
 * guidage n'en a pas besoin). Retourne { name, points: [{lat, lon, ele, t}] },
 * t en millisecondes ou null. Mêmes règles que parseGpx : traces mises bout à
 * bout, itinéraire (<rte>) à défaut, doublons consécutifs retirés.
 */
export function lireGpx(texte) {
  const doc = new DOMParser().parseFromString(texte, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error("Ce fichier n'est pas un GPX lisible.");
  const parNom = (nom) => [...doc.getElementsByTagNameNS('*', nom)];
  const enfant = (el, nom) => {
    for (const c of el.children) if (c.localName === nom) return c.textContent.trim();
    return '';
  };
  const nombre = (v) => {
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : null;
  };
  const point = (el) => {
    const lat = nombre(el.getAttribute('lat'));
    const lon = nombre(el.getAttribute('lon'));
    if (lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    const t = Date.parse(enfant(el, 'time'));
    return { lat, lon, ele: nombre(enfant(el, 'ele')), t: Number.isFinite(t) ? t : null };
  };
  let bruts = parNom('trkpt').map(point).filter(Boolean);
  if (bruts.length < 2) bruts = parNom('rtept').map(point).filter(Boolean);
  if (bruts.length < 2) throw new Error('Aucune trace trouvée dans ce fichier GPX.');
  const points = [bruts[0]];
  for (let i = 1; i < bruts.length; i++) {
    const a = points[points.length - 1];
    if (a.lat !== bruts[i].lat || a.lon !== bruts[i].lon) points.push(bruts[i]);
  }
  if (points.length < 2) throw new Error("La trace ne contient qu'un seul point.");
  let name = '';
  const trk = parNom('trk')[0] || parNom('rte')[0];
  if (trk) name = enfant(trk, 'name');
  if (!name) {
    const meta = parNom('metadata')[0];
    if (meta) name = enfant(meta, 'name');
  }
  return { name, points };
}

// ------------------------------------------------------------ Statistiques

/**
 * Statistiques d'une suite de points [{lat, lon, ele, t}] : distance (m),
 * denivele et denivelePerdu (m), altMax (m), duree (s) quand les points sont
 * datés. Une valeur incalculable vaut null.
 */
export function statsTrace(points) {
  const tr = buildTrack(points);
  // Première et dernière heure connues (boucle simple : la trace peut être très longue).
  let debut = null;
  let fin = null;
  let dates = 0;
  for (const p of points) {
    if (p.t == null) continue;
    dates++;
    if (debut === null || p.t < debut) debut = p.t;
    if (fin === null || p.t > fin) fin = p.t;
  }
  const duree = dates >= 2 ? Math.round((fin - debut) / 1000) : null;
  return {
    distance: Math.round(tr.total),
    denivele: tr.hasEle ? Math.round(tr.totalUp) : null,
    denivelePerdu: tr.hasEle ? Math.round(tr.totalDown) : null,
    altMax: tr.hasEle ? Math.round(tr.maxEle) : null,
    duree: duree != null && duree > 0 && duree <= 172800 ? duree : null,
    debut,
  };
}

/** Points de l'appli -> trace au format du serveur [lat, lon, altitude, temps en secondes]. */
export function versServeur(points) {
  let pts = points;
  if (pts.length > MAX_POINTS) {
    // Trace très longue : on garde un point sur k, et toujours le dernier.
    const k = Math.ceil(pts.length / (MAX_POINTS - 1));
    pts = pts.filter((_, i) => i % k === 0 || i === points.length - 1);
  }
  return pts.map((p) => [
    +p.lat.toFixed(6),
    +p.lon.toFixed(6),
    p.ele != null && Number.isFinite(p.ele) ? Math.round(p.ele * 10) / 10 : null,
    p.t != null ? Math.round(p.t / 1000) : null,
  ]);
}

/** Trace du serveur -> points de l'appli [{lat, lon, ele, t}] (t en millisecondes). */
export function depuisServeur(trace) {
  return (trace || []).map(([lat, lon, ele, t]) => ({ lat, lon, ele: ele ?? null, t: t != null ? t * 1000 : null }));
}

// ------------------------------------------------------------------ Profil

/** Profil d'altitude en SVG, ou null si la trace n'a pas d'altitudes. */
export function profilSvg(points) {
  if (!points || points.length < 2) return null;
  const tr = buildTrack(points);
  if (!tr.hasEle || tr.total <= 0) return null;
  const L = 600;
  const H = 150;
  const haut = 22;
  const etendue = Math.max(50, tr.maxEle - tr.minEle);
  const x = (d) => (d / tr.total) * L;
  const y = (e) => haut + (1 - (e - tr.minEle) / etendue) * (H - haut - 2);
  // Au plus 300 sommets : largement assez pour la largeur d'un téléphone.
  const pas = Math.max(1, Math.ceil(tr.n / 300));
  let d = `M0 ${H}`;
  for (let i = 0; i < tr.n; i += pas) d += `L${x(tr.dist[i]).toFixed(1)} ${y(tr.ele[i]).toFixed(1)}`;
  d += `L${L} ${y(tr.ele[tr.n - 1]).toFixed(1)}L${L} ${H}Z`;
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${L} ${H}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('class', 'p-profil-svg');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `Profil d'altitude, de ${Math.round(tr.minEle)} à ${Math.round(tr.maxEle)} mètres`);
  const aire = document.createElementNS(NS, 'path');
  aire.setAttribute('d', d);
  svg.append(aire);
  return h('div', { class: 'p-profil' },
    svg,
    h('span', { class: 'p-profil-min' }, `min ${Math.round(tr.minEle)} m`),
    h('span', { class: 'p-profil-max' }, `max ${Math.round(tr.maxEle)} m`),
  );
}

// -------------------------------------------------------------- Mini-carte
// La trace dessinée en SVG par-dessus quelques tuiles du fond de carte choisi
// dans l'appli. Les tuiles viennent d'abord du téléphone (cartes déjà vues ou
// téléchargées), sinon du réseau ; si aucune n'arrive, il reste la ligne sur
// un fond uni.

const tuiles = new Map(); // adresse -> promesse d'adresse locale (ou null)
const MAX_TUILES = 160;

function tuile(adresse) {
  let p = tuiles.get(adresse);
  if (p) return p;
  p = (async () => {
    try {
      const cache = 'caches' in window ? await caches.open(TILE_CACHE).catch(() => null) : null;
      let rep = cache && (await cache.match(adresse).catch(() => null));
      if (rep && rep.status === 204) return null; // absence déjà constatée
      if (!rep) {
        if (navigator.onLine === false) throw new Error('hors ligne');
        rep = await fetch(adresse, { mode: 'cors' });
        if (!rep.ok) throw new Error('tuile');
        // Comme la carte : ce qui a été vu reste visible sans réseau.
        if (cache) cache.put(adresse, rep.clone()).catch(() => {});
      }
      return URL.createObjectURL(await rep.blob());
    } catch {
      tuiles.delete(adresse); // on pourra réessayer plus tard
      return null;
    }
  })();
  tuiles.set(adresse, p);
  if (tuiles.size > MAX_TUILES) {
    const [vieille, v] = tuiles.entries().next().value;
    tuiles.delete(vieille);
    v.then((url) => url && URL.revokeObjectURL(url));
  }
  return p;
}

/**
 * Petite carte d'une trace. ligne : [[lat, lon], …] ; bbox : [latMin, lonMin,
 * latMax, lonMax] (calculée si absente). La carte se dessine quand l'élément
 * approche de l'écran, à sa taille réelle.
 */
export function miniCarte(ligne, bbox, classe = '') {
  const boite = h('div', { class: `p-minicarte ${classe}`.trim() });
  if (!ligne || ligne.length < 2) return boite;
  if (!bbox) {
    bbox = [90, 180, -90, -180];
    for (const [lat, lon] of ligne) {
      bbox[0] = Math.min(bbox[0], lat);
      bbox[1] = Math.min(bbox[1], lon);
      bbox[2] = Math.max(bbox[2], lat);
      bbox[3] = Math.max(bbox[3], lon);
    }
  }
  auBesoin(boite, () => dessiner(boite, ligne, bbox));
  return boite;
}

function dessiner(boite, ligne, [latMin, lonMin, latMax, lonMax]) {
  const L = boite.clientWidth;
  const H = boite.clientHeight;
  if (!L || !H) return;
  const fond = BASEMAPS.find((b) => b.id === app.settings?.basemap) || BASEMAPS[0];
  const marge = Math.min(28, L / 6, H / 6);
  // Zoom « idéal » (fractionnaire) pour que la trace tienne dans le cadre.
  const lx = Math.max(1e-9, lonToTileX(lonMax, 0) - lonToTileX(lonMin, 0));
  const ly = Math.max(1e-9, latToTileY(latMin, 0) - latToTileY(latMax, 0));
  const ideal = Math.min(Math.log2((L - 2 * marge) / (256 * lx)), Math.log2((H - 2 * marge) / (256 * ly)), 15.5);
  // Tuiles du niveau entier le plus proche (affichées entre 0,7 et 1,4 fois leur
  // taille) : nettes sur un écran de téléphone, et peu nombreuses à charger.
  const z = Math.max(5, Math.min(Math.round(ideal), Math.min(fond.maxzoom, 15)));
  const echelle = 256 * 2 ** (ideal - z); // taille d'une tuile à l'écran
  const cx = (lonToTileX(lonMin, z) + lonToTileX(lonMax, z)) / 2;
  const cy = (latToTileY(latMin, z) + latToTileY(latMax, z)) / 2;
  const px = (lon) => (lonToTileX(lon, z) - cx) * echelle + L / 2;
  const py = (lat) => (latToTileY(lat, z) - cy) * echelle + H / 2;

  const x0 = Math.floor(cx - L / 2 / echelle);
  const x1 = Math.floor(cx + L / 2 / echelle);
  const y0 = Math.floor(cy - H / 2 / echelle);
  const y1 = Math.floor(cy + H / 2 / echelle);
  const n = 2 ** z;
  if ((x1 - x0 + 1) * (y1 - y0 + 1) <= 12) {
    for (let tx = x0; tx <= x1; tx++) {
      for (let ty = y0; ty <= y1; ty++) {
        if (tx < 0 || ty < 0 || tx >= n || ty >= n) continue;
        const img = h('img', { alt: '', class: 'p-tuile', draggable: 'false' });
        img.style.cssText = `left:${((tx - cx) * echelle + L / 2).toFixed(1)}px;top:${((ty - cy) * echelle + H / 2).toFixed(1)}px;width:${(echelle + 0.6).toFixed(1)}px;height:${(echelle + 0.6).toFixed(1)}px`;
        boite.append(img);
        tuile(tileUrl(fond, z, tx, ty)).then((url) => {
          if (url) img.src = url;
          else img.remove();
        });
      }
    }
  }

  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${L} ${H}`);
  svg.setAttribute('class', 'p-minitrace');
  const pts = ligne.map(([lat, lon]) => `${px(lon).toFixed(1)},${py(lat).toFixed(1)}`).join(' ');
  for (const classe of ['bord', 'trait']) {
    const pl = document.createElementNS(NS, 'polyline');
    pl.setAttribute('points', pts);
    pl.setAttribute('class', classe);
    svg.append(pl);
  }
  const rond = (p, classe) => {
    const c = document.createElementNS(NS, 'circle');
    c.setAttribute('cx', px(p[1]).toFixed(1));
    c.setAttribute('cy', py(p[0]).toFixed(1));
    c.setAttribute('r', 5);
    c.setAttribute('class', classe);
    svg.append(c);
  };
  rond(ligne[ligne.length - 1], 'arrivee');
  rond(ligne[0], 'depart');
  boite.append(svg);
  boite.append(h('span', { class: 'p-minicarte-source' }, fond.attribution || ''));
}

/** Au plus `max` points d'une trace, pour la dessiner : [[lat, lon], …]. */
export function ligneDe(points, max = 500) {
  const pas = Math.max(1, Math.ceil(points.length / max));
  const out = [];
  for (let i = 0; i < points.length; i += pas) out.push([points[i].lat, points[i].lon]);
  const d = points[points.length - 1];
  if (out.length && (out[out.length - 1][0] !== d.lat || out[out.length - 1][1] !== d.lon)) out.push([d.lat, d.lon]);
  return out;
}
