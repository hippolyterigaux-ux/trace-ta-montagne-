// GPS Rando : interface, carte, GPS et guidage.

import { distance, bearing, angleDiff, cardinal, circleRing } from './geo.js';
import { parseGpx, buildGpx } from './gpx.js';
import { buildTrack, reversePoints, progress, estimateTime, geoidHeight, at, courseFrom } from './nav.js';
import { BASEMAPS, OVERLAYS, RELIEF, HILLSHADE, decalage, mapTiles, tileUrl, installTileProtocol, aroundPlan, areaPlan, countMissing, planMb, offlinePlan, downloadTiles, cacheStats, clearTiles } from './maps.js';
import { store } from './store.js';
import { loadMassif, massifGeojson, routesGeojson, search, normalize, frDate, conditionText, PLACE_TYPES } from './explore.js';
import { loadHiver, hiverGeojson, variantLine, variantGeojson, delicatWaypoints, hiverNear } from './hiver.js';
import { speak, beep, vibrate, unlockAudio, setVoiceEnabled, sayDistance } from './voice.js';

const $ = (id) => document.getElementById(id);
const maplibregl = window.maplibregl;

// ---------------------------------------------------------------- Réglages

const DEFAULTS = {
  v: 2, // version des réglages : sert à appliquer les nouveaux choix par défaut
  basemap: 'ign-plan',
  overlays: ['ign-pentes', 'ombrage'],
  routes: true, // itinéraires Camptocamp affichés sur la carte
  hiver: true, // traces hivernales de l'IGN affichées sur la carte
  preload: true, // précharge la carte autour de la vue pour un zoom fluide
  massifZoom: 14, // niveau de détail du téléchargement de tout le massif
  threshold: 50, // m : écart à partir duquel on est « hors trace »
  voice: true,
  turns: true,
  statusEvery: 0, // min, 0 = jamais
  up: 350, // m/h
  down: 1500, // m/h
  flat: 4, // km/h
  geoid: 'auto',
  buffer: 2000,
  offlineZoom: 16,
  threeD: false,
};

function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem('reglages') || '{}');
    if (saved.v !== DEFAULTS.v) {
      // Réglages d'une version précédente : on adopte le nouveau rendu de carte.
      delete saved.basemap;
      delete saved.overlays;
      saved.v = DEFAULTS.v;
    }
    return { ...DEFAULTS, ...saved };
  } catch {
    return { ...DEFAULTS };
  }
}
function saveSettings() {
  try {
    localStorage.setItem('reglages', JSON.stringify(settings));
  } catch {}
}
const settings = loadSettings();
const NET = BASEMAPS.find((b) => b.vector); // la carte nette (vectorielle)
setVoiceEnabled(settings.voice);

// -------------------------------------------------------------------- État

const state = {
  meta: null, // { name, points, waypoints } tel qu'enregistré
  track: null, // trace préparée pour le guidage
  navigating: false,
  follow: 'free', // free | north | heading
  pos: null, // dernière position GPS
  heading: null, // direction du regard / du déplacement (degrés)
  compass: null, // { deg, t } boussole du téléphone
  lastMove: null, // position de référence pour déduire le cap du déplacement
  prog: null,
  hint: null,
  reached: false, // la trace a été rejointe au moins une fois
  off: false,
  offCount: 0,
  lastOffSpeech: 0,
  arrived: false,
  said: new Set(), // annonces déjà faites (virages, points de passage)
  lastStatus: 0,
  trail: [], // dernières positions, pour le sens du déplacement
  course: null, // sens réel du déplacement (degrés) ou null
  rec: [], // parcours enregistré
  recStart: 0,
  watchId: null,
  wakeLock: null,
  expanded: false,
  browse: null, // fiche ouverte : { kind: 'route' | 'place' | 'list', ... }
};

// ------------------------------------------------------------------- Carte

const FAR_ZOOM = 10; // niveau de tuiles de la « vue de loin »

function rasterStyle() {
  const style = { version: 8, sources: {}, layers: [] };
  style.layers.push({ id: 'fond', type: 'background', paint: { 'background-color': '#dfe5ea' } });
  for (const b of BASEMAPS) {
    if (b.vector) continue; // posée à part : voir « Carte nette »
    const visibility = b.id === settings.basemap ? 'visible' : 'none';
    // « Vue de loin » : les mêmes tuiles limitées au niveau 10. Peu nombreuses,
    // elles restent chargées sous la carte détaillée ; quand on dézoome, on les
    // voit tout de suite (un peu floues) au lieu d'un fond vide.
    style.sources[`${b.id}-loin`] = { type: 'raster', tiles: [mapTiles(b)], tileSize: 256, maxzoom: FAR_ZOOM };
    style.layers.push({ id: `${b.id}-loin`, type: 'raster', source: `${b.id}-loin`, layout: { visibility }, paint: { 'raster-fade-duration': 0 } });
    style.sources[b.id] = { type: 'raster', tiles: [mapTiles(b)], tileSize: 256, maxzoom: b.maxzoom, attribution: b.attribution };
    // En dessous du zoom 9, la vue de loin est déjà à pleine résolution.
    style.layers.push({ id: b.id, type: 'raster', source: b.id, minzoom: FAR_ZOOM - 1, layout: { visibility } });
  }
  // Ombrage : une source d'altitudes distincte de celle de la vue 3D, comme
  // le recommande la bibliothèque (les tuiles, elles, sont les mêmes).
  style.sources.ombrage = {
    type: 'raster-dem', tiles: [mapTiles(RELIEF)], tileSize: 256, maxzoom: RELIEF.maxzoom,
    encoding: 'terrarium', attribution: RELIEF.attribution,
  };
  style.layers.push({
    id: HILLSHADE.id, type: 'hillshade', source: 'ombrage',
    paint: ombrage(),
    layout: { visibility: settings.overlays.includes(HILLSHADE.id) ? 'visible' : 'none' },
  });
  for (const o of OVERLAYS) {
    style.sources[o.id] = { type: 'raster', tiles: [mapTiles(o)], tileSize: 256, maxzoom: o.maxzoom, attribution: o.attribution };
    style.layers.push({
      id: o.id, type: 'raster', source: o.id,
      paint: { 'raster-opacity': o.opacity },
      layout: { visibility: settings.overlays.includes(o.id) ? 'visible' : 'none' },
    });
  }
  style.sources.relief = {
    type: 'raster-dem', tiles: [mapTiles(RELIEF)], tileSize: 256, maxzoom: RELIEF.maxzoom,
    encoding: 'terrarium', attribution: RELIEF.attribution,
  };
  style.sky = {
    'sky-color': '#7fb2e5', 'horizon-color': '#e6eef5', 'fog-color': '#e6eef5',
    'sky-horizon-blend': 0.6, 'horizon-fog-blend': 0.7, 'fog-ground-blend': 0.2,
  };
  return style;
}

// Ombrage du relief. Sur la carte nette, aux aplats clairs, il est plus doux
// et d'un gris neutre : il doit donner le volume sans ternir les courbes.
function ombrage() {
  const net = settings.basemap === NET.id;
  const teinte = net ? '#3d4654' : '#2a2550';
  return {
    'hillshade-exaggeration': net ? 0.3 : 0.45,
    'hillshade-shadow-color': teinte,
    'hillshade-highlight-color': '#ffffff',
    'hillshade-accent-color': teinte,
  };
}

// Une carte en images n'est pas plus nette au-delà de 2 points par pixel, mais
// fait travailler la puce graphique (et la batterie) plus de deux fois plus sur
// les écrans très denses. La carte nette, elle, est dessinée par le téléphone :
// elle profite de toute la finesse de l'écran.
const finesse = () => Math.min(window.devicePixelRatio || 1, settings.basemap === NET.id ? 3 : 2);

// Sans réseau, une zone jamais vue ni téléchargée reste vide : on le dit,
// plutôt que de laisser croire à une panne.
let lastMissing = 0;
installTileProtocol(maplibregl, () => {
  if (navigator.onLine || Date.now() - lastMissing < 180e3) return;
  lastMissing = Date.now();
  toast('Pas de réseau : cette partie de la carte n\'est pas enregistrée dans le téléphone.', 6000);
});

// On rouvre l'appli là où on l'a laissée.
function lastView() {
  try {
    const v = JSON.parse(localStorage.getItem('vue'));
    if (v && Number.isFinite(v.lon) && Number.isFinite(v.lat) && Number.isFinite(v.z)) return v;
  } catch {}
  return { lon: 6.87, lat: 44.72, z: 10.5 }; // Queyras
}
const startView = lastView();

const map = new maplibregl.Map({
  container: 'map',
  style: rasterStyle(),
  center: [startView.lon, startView.lat],
  zoom: startView.z,
  bearing: startView.b || 0,
  minZoom: 5,
  maxZoom: 18,
  // En 3D dès l'ouverture, la carte est créée déjà inclinée : aucune animation
  // de démarrage ne vient contrarier un geste de l'utilisateur.
  pitch: settings.threeD ? 60 : 0,
  maxPitch: settings.threeD ? 70 : 0,
  pitchWithRotate: false,
  dragRotate: false,
  attributionControl: false,
  fadeDuration: 0,
  pixelRatio: finesse(),
  // Les pictogrammes de la carte nette tiennent sur une seule planche, la même
  // pour toutes les densités d'écran.
  transformRequest: (url) => (url.includes('/carte-ign/pictos@2x') ? { url: url.replace('@2x', '') } : undefined),
});
map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-left');
// La carte se tourne avec deux doigts, pour se mettre face à la montagne.
map.touchZoomRotate.enableRotation();
map.touchPitch.disable();
map.keyboard.disableRotation();
window.__map = map; // pour les tests

const emptyLine = { type: 'Feature', geometry: { type: 'LineString', coordinates: [] }, properties: {} };
const emptyPoly = { type: 'Feature', geometry: { type: 'Polygon', coordinates: [[]] }, properties: {} };

const mapReady = new Promise((resolve) => map.on('load', resolve));

// ------------------------------------------------------------- Carte nette
// La carte vectorielle de l'IGN : ses 400 couches de dessin ne sont chargées
// que si on la choisit, et posées une seule fois dans la carte.

const styleReady = new Promise((resolve) => map.once('style.load', resolve));
let netPlan = null; // demande du dessin en cours ou aboutie
let netPose = false;
const netIds = [];
function chargerPlan() {
  netPlan ||= fetch('carte-ign/plan.json')
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`dessin de la carte : ${r.status}`))))
    .catch((e) => {
      netPlan = null; // on pourra réessayer
      throw e;
    });
  return netPlan;
}
async function poserNet() {
  if (netPose) return true;
  let plan;
  try {
    [plan] = await Promise.all([chargerPlan(), styleReady]);
  } catch {
    return false;
  }
  if (netPose) return true;
  netPose = true;
  const dossier = new URL('carte-ign/', location.href).href;
  map.setGlyphs(`${dossier}polices/{fontstack}/{range}.pbf`);
  map.setSprite(`${dossier}pictos`);
  map.addSource(NET.id, { type: 'vector', tiles: [mapTiles(NET)], maxzoom: NET.maxzoom, attribution: NET.attribution });
  const visibility = settings.basemap === NET.id ? 'visible' : 'none';
  // De bas en haut : le sol, l'ombrage du relief, les chemins et les courbes,
  // les pentes, puis les noms, et enfin les traces de l'appli.
  const sousTraces = map.getLayer('hiver-bord') ? 'hiver-bord' : undefined;
  plan.couches.forEach((c, i) => {
    const avant = i < plan.sol ? HILLSHADE.id : c.type === 'symbol' ? sousTraces : OVERLAYS[0].id;
    map.addLayer({ ...c, layout: { ...c.layout, visibility } }, avant);
    netIds.push(c.id);
  });
  return true;
}
let netEchec = 0;
async function montrerNet() {
  if (await poserNet()) return;
  if (settings.basemap !== NET.id || Date.now() - netEchec < 60e3) return;
  netEchec = Date.now();
  toast('La carte nette n\'a pas pu se charger. Choisis un autre fond dans le menu, ou réessaie avec du réseau.', 7000);
}
// La légende des pentes accompagne le calque « Pentes IGN ».
function montrerLegende() {
  $('legende-pentes').hidden = !settings.overlays.includes('ign-pentes');
}
montrerLegende();

// Affiche le fond de carte choisi et masque les autres.
function montrerFond() {
  for (const b of BASEMAPS) {
    if (b.vector) continue;
    const v = b.id === settings.basemap ? 'visible' : 'none';
    map.setLayoutProperty(b.id, 'visibility', v);
    map.setLayoutProperty(`${b.id}-loin`, 'visibility', v);
  }
  const net = settings.basemap === NET.id;
  for (const id of netIds) map.setLayoutProperty(id, 'visibility', net ? 'visible' : 'none');
  if (net && !netPose) montrerNet();
  for (const [k, v] of Object.entries(ombrage())) map.setPaintProperty(HILLSHADE.id, k, v);
  if (map.getPixelRatio() !== finesse()) map.setPixelRatio(finesse());
}
if (settings.basemap === NET.id) montrerNet();
window.addEventListener('online', () => {
  if (settings.basemap === NET.id && !netPose) montrerNet();
});
mapReady.then(() => {
  // Chevron indiquant le sens de la trace.
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d');
  g.lineWidth = 5;
  g.lineCap = g.lineJoin = 'round';
  g.strokeStyle = '#fff';
  g.beginPath();
  g.moveTo(11, 7);
  g.lineTo(21, 16);
  g.lineTo(11, 25);
  g.stroke();
  map.addImage('chevron', g.getImageData(0, 0, 32, 32), { pixelRatio: 2 });

  for (const id of ['acc', 'track', 'done', 'rec']) {
    map.addSource(id, { type: 'geojson', data: id === 'acc' ? emptyPoly : emptyLine });
  }
  const empty = { type: 'FeatureCollection', features: [] };
  for (const id of ['hiver', 'c2c-lignes', 'c2c-lieux', 'c2c-choix', 'track-delicat']) map.addSource(id, { type: 'geojson', data: empty });
  const rond = { 'line-cap': 'round', 'line-join': 'round' };
  // Traces hivernales de l'IGN : fines de loin, passages délicats en rouge.
  const delicat = ['==', ['get', 'd'], 1];
  map.addLayer({ id: 'hiver-bord', type: 'line', source: 'hiver', minzoom: 10.5, layout: rond, paint: { 'line-color': '#fff', 'line-width': ['interpolate', ['linear'], ['zoom'], 10.5, 0, 12, 2.8, 14, 5], 'line-opacity': 0.85 } });
  map.addLayer({ id: 'hiver-lignes', type: 'line', source: 'hiver', minzoom: 10.5, filter: ['!', delicat], layout: rond, paint: { 'line-color': '#00798c', 'line-width': ['interpolate', ['linear'], ['zoom'], 10.5, 0.7, 12, 1.5, 14, 2.6] } });
  map.addLayer({ id: 'hiver-delicat', type: 'line', source: 'hiver', minzoom: 10.5, filter: delicat, paint: { 'line-color': '#e0002a', 'line-width': ['interpolate', ['linear'], ['zoom'], 10.5, 1, 12, 2.2, 14, 3.6], 'line-dasharray': [1.4, 0.8] } });
  map.addLayer({ id: 'hiver-touche', type: 'line', source: 'hiver', minzoom: 10.5, paint: { 'line-color': '#000', 'line-opacity': 0, 'line-width': 26 } });
  map.addLayer({ id: 'c2c-bord', type: 'line', source: 'c2c-lignes', minzoom: 9, layout: rond, paint: { 'line-color': '#fff', 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0, 11, 2.5, 13, 5], 'line-opacity': 0.9 } });
  // Lignes fines vues de loin, pour ne pas masquer la carte.
  map.addLayer({ id: 'c2c-lignes', type: 'line', source: 'c2c-lignes', minzoom: 9, layout: rond, paint: { 'line-color': '#ff7a3d', 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0.8, 11, 1.6, 13, 2.8] } });
  // Bande large et invisible : rend les lignes faciles à toucher du doigt.
  map.addLayer({ id: 'c2c-touche', type: 'line', source: 'c2c-lignes', minzoom: 9, paint: { 'line-color': '#000', 'line-opacity': 0, 'line-width': 26 } });
  map.addLayer({ id: 'c2c-choix-bord', type: 'line', source: 'c2c-choix', layout: rond, paint: { 'line-color': '#fff', 'line-width': 10 } });
  map.addLayer({ id: 'c2c-choix', type: 'line', source: 'c2c-choix', layout: rond, paint: { 'line-color': '#1f1a54', 'line-width': 6 } });
  map.addLayer({ id: 'c2c-choix-delicat', type: 'line', source: 'c2c-choix', filter: delicat, paint: { 'line-color': '#ff2d4f', 'line-width': 6, 'line-dasharray': [1, 0.7] } });
  map.addLayer({
    id: 'c2c-lieux', type: 'circle', source: 'c2c-lieux', minzoom: 10.5,
    paint: {
      'circle-radius': ['match', ['get', 't'], 'summit', 7, 'pass', 7, 5],
      'circle-color': ['match', ['get', 't'], 'summit', '#1f1a54', 'pass', '#ff7a3d', '#ffffff'],
      'circle-stroke-color': ['match', ['get', 't'], 'summit', '#ffffff', 'pass', '#ffffff', '#1f1a54'],
      'circle-stroke-width': 2.5,
    },
  });
  map.addLayer({ id: 'acc', type: 'fill', source: 'acc', paint: { 'fill-color': '#1e6eff', 'fill-opacity': 0.13 } });
  map.addLayer({
    id: 'rec', type: 'line', source: 'rec',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#111', 'line-width': 3, 'line-dasharray': [0.2, 2] },
  });
  const line = { 'line-cap': 'round', 'line-join': 'round' };
  map.addLayer({ id: 'track-bord', type: 'line', source: 'track', layout: line, paint: { 'line-color': '#fff', 'line-width': 9 } });
  map.addLayer({ id: 'track', type: 'line', source: 'track', layout: line, paint: { 'line-color': '#0a4fd8', 'line-width': 5.5 } });
  map.addLayer({ id: 'done', type: 'line', source: 'done', layout: line, paint: { 'line-color': '#7d8a99', 'line-width': 5.5 } });
  // Passages délicats de la trace suivie, toujours visibles par-dessus.
  map.addLayer({ id: 'track-delicat', type: 'line', source: 'track-delicat', paint: { 'line-color': '#ff2d4f', 'line-width': 5.5, 'line-dasharray': [1, 0.7] } });
  map.addLayer({
    id: 'sens', type: 'symbol', source: 'track',
    layout: {
      'symbol-placement': 'line', 'symbol-spacing': 90,
      'icon-image': 'chevron', 'icon-allow-overlap': true, 'icon-ignore-placement': true,
    },
  });
});

function setSource(id, data) {
  mapReady.then(() => map.getSource(id)?.setData(data));
}

// Marqueur de position
const meEl = document.createElement('div');
meEl.className = 'me no-heading';
meEl.innerHTML = '<div class="cone"></div><div class="dot"></div>';
const meMarker = new maplibregl.Marker({ element: meEl, rotationAlignment: 'map', pitchAlignment: 'map' });
let meOnMap = false;
let pins = [];

map.on('dragstart', () => setFollow('free'));
// Tourner la carte à la main prime sur l'orientation automatique par la boussole.
map.on('rotatestart', (e) => {
  if (e.originalEvent && state.follow === 'heading') setFollow('north');
});
// Bouton boussole : visible dès que le nord n'est plus en haut ; l'aiguille
// montre le nord, un appui remet le nord en haut.
function showNorth() {
  const b = map.getBearing();
  $('btn-north').hidden = Math.abs(b) < 1;
  $('btn-north').firstElementChild.style.transform = `rotate(${-b}deg)`;
}
map.on('rotate', showNorth);
$('btn-north').onclick = () => {
  if (state.follow === 'heading') setFollow('north');
  map.easeTo({ bearing: 0, duration: 400, freezeElevation: settings.threeD });
};
// Un zoom fait au doigt prime sur le zoom automatique.
map.on('zoomstart', (e) => {
  if (e.originalEvent) zoomTarget = null;
});

// À ce zoom, la carte affiche les tuiles de niveau 16 (la résolution d'origine
// de la TOP 25) légèrement réduites : net sur les écrans de téléphone.
const FOLLOW_ZOOM = 14.6;
let startingNav = false;
let zoomTarget = null; // zoom à atteindre tant que l'utilisateur n'a pas zoomé lui-même

// Modes de suivi : 'free' (carte libre), 'north' (carte centrée sur la position,
// orientation laissée telle que l'utilisateur l'a choisie), 'heading' (carte
// centrée et tournée dans la direction du regard).
function setFollow(mode) {
  state.follow = mode;
  $('btn-follow').dataset.mode = mode;
  if (mode === 'free') zoomTarget = null;
  else {
    if (map.getZoom() < 13.6 || startingNav) zoomTarget = FOLLOW_ZOOM;
    recenter(true);
  }
}

function recenter(first = false) {
  if (state.follow === 'free' || !state.pos) return;
  const opts = { center: [state.pos.lon, state.pos.lat], duration: first ? 500 : 900, easing: (t) => t };
  if (zoomTarget != null) {
    if (Math.abs(map.getZoom() - zoomTarget) < 0.03) zoomTarget = null;
    else opts.zoom = zoomTarget;
  }
  if (state.follow === 'heading' && state.heading != null) opts.bearing = state.heading;
  // Position un peu sous le centre : on voit plus loin devant soi.
  opts.padding = mapPadding();
  if (settings.threeD) opts.freezeElevation = true;
  map.easeTo(opts);
}

// Vue 3D : la carte est plaquée sur le relief et inclinée.
function set3d(on, atStart = false) {
  settings.threeD = on;
  saveSettings();
  schedulePreload();
  $('btn-3d').classList.toggle('on', on);
  mapReady.then(() => {
    if (on) {
      map.setMaxPitch(70);
      map.setTerrain({ source: 'relief', exaggeration: 1.2 });
      map.touchPitch.enable();
      // freezeElevation : sans cette option, la carte ignore le relief qui finit
      // de se charger après l'animation et la caméra reste au niveau de la mer.
      if (atStart) return;
      map.easeTo({ pitch: 60, duration: 600, freezeElevation: true });
      try {
        if (!localStorage.getItem('astuce-rotation')) {
          localStorage.setItem('astuce-rotation', '1');
          toast('Tourne la carte avec deux doigts pour te mettre face à la montagne.', 7000);
        }
      } catch {}
    } else {
      map.jumpTo({ pitch: 0 });
      map.setTerrain(null);
      map.setMaxPitch(0);
      map.touchPitch.disable();
    }
  });
}

// Hauteurs du bandeau et du panneau. Les mesurer oblige le navigateur à refaire
// toute la mise en page : on ne le fait donc qu'une fois, puis de nouveau
// seulement quand l'un des deux a changé de taille (et non à chaque point GPS).
let marges = null;
let padPose = -1;
function mesure() {
  if (!marges) marges = { bottom: $('panel').offsetHeight, top: $('guide').hidden ? 0 : $('guide').offsetHeight };
  return marges;
}
function mapPadding() {
  const { top, bottom } = mesure();
  return { top, bottom, left: 0, right: 0 };
}

function layoutMap(remesure = true) {
  if (remesure) marges = null;
  const { bottom } = mesure();
  if (bottom === padPose) return;
  padPose = bottom;
  document.documentElement.style.setProperty('--map-pad', `${bottom}px`);
}
const suiviTaille = typeof ResizeObserver === 'function' ? new ResizeObserver(() => layoutMap()) : null;
suiviTaille?.observe($('panel'));
suiviTaille?.observe($('guide'));

// ------------------------------------------------------------------- Trace

async function setTrack(meta, { fit = true, save = true } = {}) {
  state.meta = meta;
  state.track = meta ? buildTrack(meta.points, [...(meta.waypoints || []), ...delicatWaypoints(meta)]) : null;
  state.hint = null;
  state.lastS = 0;
  state.backFrom = null;
  state.prog = null;
  state.reached = false;
  state.off = false;
  state.arrived = false;
  state.said.clear();
  if (save) {
    if (meta) await store.set('trace', meta);
    else await store.del('trace');
  }

  pins.forEach((p) => p.remove());
  pins = [];
  const tr = state.track;
  setSource('done', emptyLine);
  const coordsDelicats = (meta?.delicats || []).map(([a, b]) => meta.points.slice(a, b + 1).map((p) => [p.lon, p.lat])).filter((c) => c.length > 1);
  setSource('track-delicat', { type: 'Feature', geometry: { type: 'MultiLineString', coordinates: coordsDelicats }, properties: {} });
  if (!tr) {
    setSource('track', emptyLine);
    render();
    return;
  }
  const coords = tr.points.map((p) => [p.lon, p.lat]);
  setSource('track', { type: 'Feature', geometry: { type: 'LineString', coordinates: coords }, properties: {} });

  const pin = (p, label, cls) => {
    const el = document.createElement('div');
    el.className = `pin ${cls}`;
    el.textContent = label;
    pins.push(new maplibregl.Marker({ element: el, anchor: 'bottom', offset: [0, -6] }).setLngLat([p.lon, p.lat]).addTo(map));
  };
  for (const w of tr.waypoints) pin(w, w.warn ? '!' : w.name, w.warn ? 'warn' : '');
  pin(tr.points[tr.n - 1], 'Arrivée', 'end');
  pin(tr.points[0], 'Départ', 'start');

  render();
  if (fit) {
    const b = new maplibregl.LngLatBounds();
    coords.forEach((c) => b.extend(c));
    const pad = mapPadding();
    mapReady.then(() =>
      map.fitBounds(b, {
        padding: { top: pad.top + 70, bottom: pad.bottom + 40, left: 40, right: 70 },
        maxZoom: 15, duration: 0, bearing: map.getBearing(),
      }),
    );
    setFollow('free');
  }
}

async function loadFile(file) {
  try {
    const text = await file.text();
    const gpx = parseGpx(text);
    const name = gpx.name || file.name.replace(/\.gpx$/i, '');
    if (state.navigating) stopNav();
    await setTrack({ name, points: gpx.points, waypoints: gpx.waypoints });
    closeSheets();
    toast(`Trace chargée : ${fmtKm(state.track.total)}, ${Math.round(state.track.totalUp)} m de D+`);
  } catch (e) {
    toast(e.message || 'Impossible de lire ce fichier.');
  }
}

// --------------------------------------------------------------------- GPS

function startGps() {
  if (state.watchId != null) return;
  if (!navigator.geolocation) {
    toast("Ce navigateur ne donne pas accès au GPS.");
    return;
  }
  state.watchId = navigator.geolocation.watchPosition(onPosition, onGpsError, {
    enableHighAccuracy: true,
    maximumAge: 1000,
    timeout: 30000,
  });
}

function onGpsError(err) {
  if (err.code === 1) {
    toast("Localisation refusée. Autorise-la pour ce site dans les réglages du téléphone.", 8000);
    if (state.watchId != null) navigator.geolocation.clearWatch(state.watchId);
    state.watchId = null;
    setFollow('free');
  }
  render();
}

const isAndroid = /Android/i.test(navigator.userAgent);

function correctedAltitude(c) {
  if (c.altitude == null) return null;
  const apply = settings.geoid === 'on' || (settings.geoid === 'auto' && isAndroid);
  if (!apply) return c.altitude;
  const h = geoidHeight(c.latitude, c.longitude);
  return h == null ? c.altitude : c.altitude - h;
}

function onPosition(p) {
  const c = p.coords;
  const pos = {
    lat: c.latitude,
    lon: c.longitude,
    acc: c.accuracy ?? null,
    alt: correctedAltitude(c),
    speed: c.speed != null && c.speed >= 0 ? c.speed : null,
    t: p.timestamp || Date.now(),
  };

  // Cap : la route GPS dès qu'on avance franchement, sinon la boussole,
  // sinon le cap déduit des dernières positions.
  if (c.heading != null && !Number.isNaN(c.heading) && pos.speed != null && pos.speed >= 1.5) {
    state.heading = c.heading;
  } else if (state.compass && Date.now() - state.compass.t < 3000) {
    state.heading = state.compass.deg;
  }
  if (!state.lastMove) state.lastMove = pos;
  else {
    const d = distance(state.lastMove.lat, state.lastMove.lon, pos.lat, pos.lon);
    if (d >= Math.max(12, (pos.acc || 0) * 0.8)) {
      const hasBetter = (pos.speed != null && pos.speed >= 1.5 && c.heading != null) || (state.compass && Date.now() - state.compass.t < 3000);
      if (!hasBetter) state.heading = bearing(state.lastMove.lat, state.lastMove.lon, pos.lat, pos.lon);
      state.lastMove = pos;
    }
  }

  // Dernières positions, pour connaître le sens réel du déplacement (jamais la
  // boussole) : il sert quand la trace repasse au même endroit.
  state.trail.push({ lat: pos.lat, lon: pos.lon, t: pos.t });
  while (state.trail.length > 60 || pos.t - state.trail[0].t > 180000) state.trail.shift();
  state.course = courseFrom(state.trail, pos.acc || 0);

  state.pos = pos;
  drawMe();
  if (state.navigating) {
    record(pos);
    guide();
  }
  recenter();
  render();
}

function drawMe() {
  const pos = state.pos;
  if (!pos) return;
  meMarker.setLngLat([pos.lon, pos.lat]);
  if (!meOnMap) {
    meMarker.addTo(map);
    meOnMap = true;
  }
  meEl.classList.toggle('no-heading', state.heading == null);
  meEl.classList.remove('stale');
  if (state.heading != null) meMarker.setRotation(state.heading);
  setSource(
    'acc',
    pos.acc && pos.acc > 8
      ? { type: 'Feature', geometry: { type: 'Polygon', coordinates: [circleRing(pos.lat, pos.lon, pos.acc)] }, properties: {} }
      : emptyPoly,
  );
}

// Boussole du téléphone
function onOrientation(e) {
  let deg = null;
  if (typeof e.webkitCompassHeading === 'number' && !Number.isNaN(e.webkitCompassHeading)) {
    deg = e.webkitCompassHeading; // iPhone
  } else if (e.absolute && e.alpha != null) {
    deg = 360 - e.alpha; // Android
  }
  if (deg == null) return;
  deg = (deg + (screen.orientation?.angle || 0) + 360) % 360;
  // Lissage pour éviter que la flèche ne tremble.
  if (state.compass) deg = (state.compass.deg + angleDiff(deg, state.compass.deg) * 0.25 + 360) % 360;
  state.compass = { deg, t: Date.now() };
}

let compassStarted = false;
async function startCompass() {
  if (compassStarted) return;
  compassStarted = true;
  try {
    if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
      const res = await DeviceOrientationEvent.requestPermission(); // iPhone : demande à l'utilisateur
      if (res !== 'granted') return;
    }
    window.addEventListener('deviceorientationabsolute', onOrientation, true);
    window.addEventListener('deviceorientation', onOrientation, true);
  } catch {}
}

// Rafraîchit la flèche avec la boussole entre deux positions GPS.
setInterval(() => {
  if (!state.pos) return;
  const stale = Date.now() - state.pos.t > 15000;
  meEl.classList.toggle('stale', stale);
  const slow = state.pos.speed == null || state.pos.speed < 1.5;
  if (slow && state.compass && Date.now() - state.compass.t < 3000) {
    if (state.heading == null || Math.abs(angleDiff(state.compass.deg, state.heading)) > 3) {
      state.heading = state.compass.deg;
      drawMe();
      if (state.navigating) renderGuide();
      if (state.follow === 'heading') recenter();
    }
  }
  if (stale && state.navigating) renderGuide();
}, 500);

// ----------------------------------------------------------------- Guidage

// Trace du guidage en cours, pour le reprendre après une extinction : heure
// et distance déjà parcourue sur la trace.
function saveNavState() {
  try {
    localStorage.setItem('guidage', JSON.stringify({ t: Date.now(), s: Math.round(state.lastS || 0) }));
  } catch {}
}

async function startNav() {
  if (!state.track) return;
  unlockAudio();
  startCompass();
  startGps();
  requestWakeLock();
  try {
    navigator.storage?.persist?.();
  } catch {}

  state.navigating = true;
  saveNavState();
  state.hint = null;
  state.lastS = 0;
  state.backFrom = null;
  state.reached = false;
  state.off = false;
  state.offCount = 0;
  state.arrived = false;
  state.said.clear();
  state.lastStatus = Date.now();
  state.expanded = false;
  document.body.classList.add('navigating');
  state.browse = null;
  showExplore();

  // On reprend l'enregistrement s'il date de moins de 12 h, sinon on repart de zéro.
  const saved = await store.get('parcours');
  if (saved && saved.points?.length && Date.now() - saved.points[saved.points.length - 1].t < 12 * 3600e3) {
    state.rec = saved.points;
    state.recStart = saved.start;
  } else {
    state.rec = [];
    state.recStart = Date.now();
  }
  drawRec();

  const tr = state.track;
  speak(
    `Guidage démarré. ${sayDistance(tr.total)}` + (tr.hasEle ? `, ${Math.round(tr.totalUp / 10) * 10} mètres de dénivelé positif.` : '.'),
  );
  render();
  startingNav = true;
  setFollow(state.compass || state.heading != null ? 'heading' : 'north');
  startingNav = false;
  if (state.pos) guide();
}

function stopNav() {
  state.navigating = false;
  try {
    localStorage.removeItem('guidage');
  } catch {}
  state.off = false;
  document.body.classList.remove('navigating');
  showExplore();
  releaseWakeLock();
  window.speechSynthesis?.cancel();
  store.set('parcours', { start: state.recStart, points: state.rec });
  setSource('done', emptyLine);
  if (state.track) {
    setSource('track', {
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: state.track.points.map((p) => [p.lon, p.lat]) },
      properties: {},
    });
  }
  if (state.follow === 'heading') map.easeTo({ bearing: 0, duration: 300, freezeElevation: settings.threeD });
  setFollow('free');
  render();
}

function guide() {
  const tr = state.track;
  const pos = state.pos;
  if (!tr || !pos) return;
  const thr = settings.threshold;
  const now = Date.now();
  const prev = state.lastS ?? 0;
  // D'abord la continuité : on avance le long de la trace depuis la dernière position.
  let pr = progress(tr, pos.lat, pos.lon, { hint: state.hint, prev, lookahead: 60 });
  // Puis le sens de marche. S'il désigne une autre branche de la trace (demi-tour
  // sur un aller-retour, descente par la trace de montée…), on n'y bascule que si
  // on a réellement reculé d'au moins 40 m sur la branche suivie jusque-là.
  if (state.course != null) {
    const alt = progress(tr, pos.lat, pos.lon, { hint: state.hint, course: state.course, prev, lookahead: 60 });
    if (Math.abs(alt.s - pr.s) > 40) {
      if (state.backFrom == null) state.backFrom = prev;
      if (state.backFrom - pr.s >= 40) {
        pr = alt;
        state.backFrom = null;
      }
    } else {
      state.backFrom = null;
    }
  }
  state.prog = pr;
  state.hint = pr.offset < Math.max(150, thr * 2) ? pr.s : null;
  if (state.hint != null) state.lastS = pr.s;
  if (now - (guide.lastSave || 0) > 20000) {
    guide.lastSave = now;
    saveNavState();
  }

  // --- Sur la trace / hors trace ---
  const sure = pr.offset > (pos.acc || 0); // l'écart dépasse l'incertitude du GPS
  if (!state.reached) {
    if (pr.offset <= thr) {
      state.reached = true;
      speak('Tu es sur la trace.');
    } else if (!state.said.has('approche')) {
      state.said.add('approche');
      speak(`La trace est à ${sayDistance(pr.offset)}${sideText(pr.backBearing, true)}.`);
    }
  } else if (!state.off) {
    state.offCount = pr.offset > thr && sure ? state.offCount + 1 : 0;
    if (state.offCount >= 3) {
      state.off = true;
      state.lastOffSpeech = 0;
    }
  } else if (pr.offset < thr * 0.6) {
    state.off = false;
    state.offCount = 0;
    beep([[660, 0.12], [880, 0.18]]);
    speak('De retour sur la trace.', true);
  }
  if (state.off && now - state.lastOffSpeech > 40000) {
    state.lastOffSpeech = now;
    beep([[880, 0.18], [880, 0.18], [880, 0.3]]);
    vibrate([300, 150, 300, 150, 500]);
    speak(`Hors trace. La trace est à ${sayDistance(pr.offset)}${sideText(pr.backBearing, true)}.`, true);
  }

  // --- Annonces le long de la trace ---
  if (state.reached && !state.off) {
    if (settings.turns) {
      tr.turns.forEach((turn, i) => {
        const d = turn.s - pr.s;
        if (d > 15 && d <= 80 && !state.said.has(`v${i}`)) {
          state.said.add(`v${i}`);
          speak(`Dans ${sayDistance(d)}, ${turnText(turn.angle)}.`);
        }
      });
    }
    tr.waypoints.forEach((w, i) => {
      if (w.s == null) return;
      const d = w.s - pr.s;
      if (d > -20 && d <= 100 && !state.said.has(`w${i}`)) {
        state.said.add(`w${i}`);
        if (w.warn) {
          vibrate([200, 100, 200]);
          speak(`Attention, passage délicat${d > 30 ? ` dans ${sayDistance(d)}` : ''}. Risque de glissade.`);
        } else speak(d > 30 ? `${w.name} dans ${sayDistance(d)}.` : `${w.name}.`);
      }
    });
    if (!state.arrived && pr.remaining < 30) {
      state.arrived = true;
      beep([[660, 0.15], [880, 0.15], [1100, 0.3]]);
      speak('Tu es arrivé au bout de la trace.');
    }
    if (state.arrived && pr.remaining > 150) state.arrived = false;
  }

  // --- Point vocal régulier ---
  if (settings.statusEvery > 0 && now - state.lastStatus > settings.statusEvery * 60000) {
    state.lastStatus = now;
    let msg = `Il reste ${sayDistance(pr.remaining)}`;
    if (tr.hasEle) msg += ` et ${Math.round(pr.upLeft / 10) * 10} mètres de dénivelé positif`;
    if (pos.alt != null) msg += `. Altitude ${Math.round(pos.alt / 10) * 10} mètres`;
    speak(`${msg}.`);
  }

  // --- Partie déjà parcourue, en gris ---
  if (state.reached && now - (guide.lastSplit || 0) > 4000) {
    guide.lastSplit = now;
    const i = Math.min(tr.n - 2, Math.max(0, indexOf(tr, pr.s)));
    const here = [pr.snapLon, pr.snapLat];
    const done = tr.points.slice(0, i + 1).map((p) => [p.lon, p.lat]);
    done.push(here);
    setSource('done', { type: 'Feature', geometry: { type: 'LineString', coordinates: done }, properties: {} });
  }
}

function indexOf(tr, s) {
  let lo = 0;
  let hi = tr.n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (tr.dist[mid] <= s) lo = mid;
    else hi = mid;
  }
  return lo;
}

/** « sur ta droite », « devant toi »… ou une direction cardinale si le cap est inconnu. */
function sideText(brg, spoken = false) {
  if (brg == null) return '';
  if (state.heading == null) return spoken ? `, direction ${cardinal(brg)}` : ` · ${cardinal(brg, true)}`;
  const d = angleDiff(brg, state.heading);
  const a = Math.abs(d);
  let txt;
  if (a <= 25) txt = spoken ? 'devant toi' : 'devant';
  else if (a >= 155) txt = spoken ? 'derrière toi' : 'derrière';
  else txt = d > 0 ? (spoken ? 'sur ta droite' : 'à droite') : spoken ? 'sur ta gauche' : 'à gauche';
  return spoken ? `, ${txt}` : ` · ${txt}`;
}

function turnText(angle) {
  const side = angle > 0 ? 'droite' : 'gauche';
  if (Math.abs(angle) >= 140) return `conversion à ${side}`;
  if (Math.abs(angle) >= 100) return `la trace tourne franchement à ${side}`;
  return `la trace tourne à ${side}`;
}

// ----------------------------------------------------------- Enregistrement

function record(pos) {
  if (pos.acc != null && pos.acc > 60) return;
  const last = state.rec[state.rec.length - 1];
  if (last && distance(last.lat, last.lon, pos.lat, pos.lon) < Math.max(6, (pos.acc || 0) / 3)) return;
  state.rec.push({ lat: pos.lat, lon: pos.lon, ele: pos.alt, t: pos.t });
  if (state.rec.length % 15 === 0) store.set('parcours', { start: state.recStart, points: state.rec });
  drawRec();
}

function drawRec() {
  setSource('rec', {
    type: 'Feature',
    geometry: { type: 'LineString', coordinates: state.rec.map((p) => [p.lon, p.lat]) },
    properties: {},
  });
}

async function exportRec() {
  let points = state.rec;
  let start = state.recStart;
  if (!points.length) {
    const saved = await store.get('parcours');
    if (saved?.points?.length) ({ points, start } = saved);
  }
  if (!points || points.length < 2) {
    toast('Aucun parcours enregistré pour le moment.');
    return;
  }
  const d = new Date(start || points[0].t);
  const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const name = `parcours-${stamp}`;
  const file = new File([buildGpx(name, points)], `${name}.gpx`, { type: 'application/gpx+xml' });
  try {
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title: name });
      return;
    }
  } catch (e) {
    if (e.name === 'AbortError') return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

// ---------------------------------------------------------- Écran allumé

async function requestWakeLock() {
  try {
    if ('wakeLock' in navigator && !state.wakeLock) {
      state.wakeLock = await navigator.wakeLock.request('screen');
      state.wakeLock.addEventListener('release', () => {
        state.wakeLock = null;
      });
    }
  } catch {}
}
function releaseWakeLock() {
  try {
    state.wakeLock?.release();
  } catch {}
  state.wakeLock = null;
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    if (state.navigating) requestWakeLock();
  } else if (state.navigating) {
    store.set('parcours', { start: state.recStart, points: state.rec });
  }
});

// ---------------------------------------------------------------- Affichage

const fmtKm = (m) => (m >= 9950 ? `${Math.round(m / 1000)} km` : m >= 1000 ? `${(m / 1000).toFixed(1).replace('.', ',')} km` : `${Math.round(m)} m`);
const fmtM = (m) => `${Math.round(m)} m`;
function fmtDur(s) {
  const min = Math.max(0, Math.round(s / 60));
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`;
}
const horloge = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' });
const fmtClock = (ms) => horloge.format(ms);
const speeds = () => ({ up: settings.up, down: settings.down, flat: settings.flat });

function render() {
  const tr = state.track;
  const browsing = !!state.browse && !state.navigating;
  $('view-browse').hidden = !browsing;
  $('view-empty').hidden = !!tr || browsing;
  $('view-ready').hidden = !tr || state.navigating || browsing;
  $('view-nav').hidden = !state.navigating;
  $('guide').hidden = !state.navigating;
  document.querySelectorAll('[data-needs-track]').forEach((b) => (b.disabled = !tr));

  if (tr && !state.navigating) {
    $('ready-name').textContent = state.meta.name || 'Trace';
    const nd = state.meta.delicats?.length || 0;
    $('ready-delicat').hidden = !nd;
    $('ready-delicat').textContent = nd ? `${nd > 1 ? `${nd} passages délicats` : 'Un passage délicat'} en rouge sur la trace : risque de glissade dangereuse.` : '';
    $('ready-dist').textContent = fmtKm(tr.total);
    $('ready-up').textContent = tr.hasEle ? fmtM(tr.totalUp) : '–';
    $('ready-down').textContent = tr.hasEle ? fmtM(tr.totalDown) : '–';
    $('ready-time').textContent = fmtDur(estimateTime(tr.total, tr.totalUp, tr.totalDown, speeds()));
    $('profile-ready').hidden = !tr.hasEle;
    if (state.checkedFor !== tr) {
      state.checkedFor = tr;
      $('ready-offline').textContent = '';
      checkOffline();
      setTimeout(preloadBase, 3000);
    }
    if (tr.hasEle) drawProfile($('profile-ready'), null);
  }
  if (state.navigating) {
    renderGuide();
    renderNavStats();
  }
  // En guidage, cette fonction repasse à chaque point GPS : on ne remesure alors
  // que si l'écran affiché a changé (le suivi de taille s'occupe du reste).
  const ecran = `${browsing}|${!!tr}|${state.navigating}|${!!state.expanded}`;
  layoutMap(!suiviTaille || !state.navigating || ecran !== ecranMesure);
  ecranMesure = ecran;
}
let ecranMesure = '';

function renderGuide() {
  const g = $('guide');
  const main = $('guide-main');
  const sub = $('guide-sub');
  const arrow = $('guide-arrow');
  const pr = state.prog;
  const pos = state.pos;
  g.className = '';

  if (!pos || !pr) {
    main.textContent = 'Recherche GPS…';
    sub.textContent = 'Reste à ciel ouvert quelques instants';
    arrow.classList.add('none');
    return;
  }
  const stale = Date.now() - pos.t > 15000;
  let target;
  if (stale) {
    main.textContent = 'Signal GPS perdu';
    sub.textContent = `Dernière position il y a ${Math.round((Date.now() - pos.t) / 1000)} s`;
    target = null;
  } else if (!state.reached) {
    g.className = 'approach';
    main.textContent = `Rejoindre la trace · ${fmtKm(pr.offset)}`;
    sub.textContent = pr.backBearing != null ? `Cap ${Math.round(pr.backBearing)}° ${cardinal(pr.backBearing, true)}` : '';
    target = pr.backBearing;
  } else if (state.off) {
    g.className = 'off';
    main.textContent = `HORS TRACE · ${fmtKm(pr.offset)}`;
    sub.textContent = `La trace est${sideText(pr.backBearing).replace(' · ', ' ')} (${cardinal(pr.backBearing, true)})`;
    target = pr.backBearing;
  } else if (state.arrived) {
    g.className = 'ok';
    main.textContent = 'Arrivée';
    sub.textContent = 'Bout de la trace atteint';
    target = null;
  } else {
    g.className = 'ok';
    main.textContent = 'Sur la trace';
    sub.textContent = nextEvent(pr) || `Écart ${fmtM(pr.offset)}` + (pr.trackBearing != null ? ` · cap ${cardinal(pr.trackBearing, true)}` : '');
    target = pr.trackBearing;
  }

  if (target == null) {
    arrow.classList.add('none');
  } else {
    arrow.classList.remove('none');
    // Flèche relative au regard si on connaît le cap, sinon relative à la carte.
    const ref = state.heading != null ? state.heading : map.getBearing();
    arrow.firstElementChild.style.transform = `rotate(${angleDiff(target, ref)}deg)`;
  }
}

/** Prochain événement sur la trace (virage ou point de passage) à moins de 300 m. */
function nextEvent(pr) {
  const tr = state.track;
  let best = null;
  for (const turn of tr.turns) {
    const d = turn.s - pr.s;
    if (d > 10 && d <= 300 && (!best || d < best.d)) best = { d, text: turnText(turn.angle).replace('la trace tourne', 'virage') };
  }
  for (const w of tr.waypoints) {
    if (w.s == null) continue;
    const d = w.s - pr.s;
    if (d > 10 && d <= 300 && (!best || d < best.d)) best = { d, text: w.name };
  }
  return best ? `Dans ${fmtM(Math.round(best.d / 10) * 10)} : ${best.text}` : '';
}

// Bilan du parcours enregistré : distance, montée et descente. L'altitude du
// GPS tremble de quelques mètres : un dénivelé ne compte qu'au-delà de 8 m.
let bilanFait = { n: -1 };
function bilan() {
  const p = state.rec;
  if (bilanFait.n === p.length && bilanFait.depuis === state.recStart) return bilanFait;
  let dist = 0;
  let up = 0;
  let down = 0;
  let ref = null;
  for (let i = 0; i < p.length; i++) {
    if (i) dist += distance(p[i - 1].lat, p[i - 1].lon, p[i].lat, p[i].lon);
    const e = p[i].ele;
    if (e == null) continue;
    if (ref == null) ref = e;
    else if (e - ref >= 8) {
      up += e - ref;
      ref = e;
    } else if (ref - e >= 8) {
      down += ref - e;
      ref = e;
    }
  }
  bilanFait = { n: p.length, depuis: state.recStart, dist, up, down, alt: ref != null };
  return bilanFait;
}

function renderNavStats() {
  const tr = state.track;
  const pr = state.prog;
  const pos = state.pos;
  $('nav-more').hidden = !state.expanded;
  if (!pr) {
    for (const id of ['nav-left', 'nav-up', 'nav-eta', 'nav-done', 'nav-down']) $(id).textContent = '–';
  } else {
    $('nav-left').textContent = fmtKm(pr.remaining);
    $('nav-up').textContent = tr.hasEle ? fmtM(pr.upLeft) : '–';
    const secs = estimateTime(pr.remaining, pr.upLeft, pr.downLeft, speeds());
    $('nav-eta').textContent = fmtClock(Date.now() + secs * 1000);
    $('nav-eta-label').textContent = `Arrivée (${fmtDur(secs)})`;
    $('nav-done').textContent = fmtKm(pr.s);
    $('nav-down').textContent = tr.hasEle ? fmtM(pr.downLeft) : '–';
  }
  if (pos?.alt != null) {
    $('nav-alt').textContent = fmtM(pos.alt);
    $('nav-alt-label').textContent = 'Altitude GPS';
  } else if (pr?.trackEle != null) {
    $('nav-alt').textContent = fmtM(pr.trackEle);
    $('nav-alt-label').textContent = 'Altitude trace';
  } else {
    $('nav-alt').textContent = '–';
  }
  if (state.expanded) {
    const fait = bilan();
    $('fait-duree').textContent = state.recStart ? fmtDur(Math.max(0, (Date.now() - state.recStart) / 1000)) : '–';
    $('fait-dist').textContent = fmtKm(fait.dist);
    $('fait-up').textContent = fait.alt ? fmtM(fait.up) : '–';
    $('fait-down').textContent = fait.alt ? fmtM(fait.down) : '–';
  }
  $('nav-speed').textContent = pos?.speed != null ? `${(pos.speed * 3.6).toFixed(1).replace('.', ',')} km/h` : '–';
  $('nav-acc').textContent = pos?.acc != null ? `± ${Math.round(pos.acc)} m` : '–';
  if (state.expanded && tr.hasEle) drawProfile($('profile-nav'), pr ? pr.s : null);
  $('profile-nav').hidden = !tr.hasEle;
}

// Couleurs du profil : celles du mode clair ou sombre en cours, relues seulement
// quand le téléphone change de mode.
const teintes = {};
function lireTeintes() {
  const cs = getComputedStyle(document.documentElement);
  teintes.text = cs.getPropertyValue('--text').trim() || '#1c1c1e';
  teintes.fait = cs.getPropertyValue('--fait').trim() || '#c7c7cc';
}
lireTeintes();
window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => {
  lireTeintes();
  render();
});

function drawProfile(canvas, s) {
  const tr = state.track;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (!w || !h) return;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const g = canvas.getContext('2d');
  g.scale(dpr, dpr);
  const padT = 16;
  const padB = 4;
  const span = Math.max(50, tr.maxEle - tr.minEle);
  const yOf = (e) => padT + (1 - (e - tr.minEle) / span) * (h - padT - padB);
  const xOf = (d) => (d / tr.total) * w;

  const path = (to) => {
    g.beginPath();
    g.moveTo(0, h);
    for (let px = 0; px <= Math.ceil(xOf(to)); px++) {
      const d = Math.min(to, (px / w) * tr.total);
      g.lineTo(xOf(d), yOf(at(tr, d).ele));
    }
    g.lineTo(xOf(to), h);
    g.closePath();
  };
  path(tr.total);
  g.fillStyle = '#ff7a3d';
  g.fill();
  if (s != null) {
    path(s);
    g.fillStyle = teintes.fait;
    g.fill();
    const x = xOf(s);
    g.strokeStyle = teintes.text;
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x, h);
    g.stroke();
  }
  g.fillStyle = teintes.text;
  g.font = '600 11px system-ui, sans-serif';
  g.textBaseline = 'top';
  g.textAlign = 'left';
  g.fillText(`${Math.round(tr.minEle)} m`, 6, 3);
  g.textAlign = 'right';
  g.fillText(`max ${Math.round(tr.maxEle)} m`, w - 6, 3);
}

let toastTimer = 0;
function toast(msg, ms = 4000) {
  const t = $('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), ms);
}

// ------------------------------------------------------------------ Feuilles

const calme = window.matchMedia?.('(prefers-reduced-motion: reduce)');
function openSheet(id) {
  closeSheets(false);
  const sheet = $(id);
  clearTimeout(sheet.fermeture);
  sheet.classList.remove('ferme');
  sheet.style.backgroundColor = '';
  const body = sheet.querySelector('.sheet-body');
  body.style.transform = body.style.transition = '';
  sheet.hidden = false;
  body.scrollTop = 0;
  // Pour VoiceOver et le clavier : la lecture reprend dans la feuille, pas derrière.
  body.focus?.({ preventScroll: true });
}
// La feuille redescend avant de disparaître ; `anime = false` la retire tout de suite.
function hideSheet(sheet, anime = true) {
  if (sheet.hidden) return;
  clearTimeout(sheet.fermeture);
  const fin = () => {
    sheet.hidden = true;
    sheet.classList.remove('ferme');
  };
  if (!anime || calme?.matches || sheet.classList.contains('ferme')) return fin();
  sheet.classList.add('ferme');
  sheet.fermeture = setTimeout(fin, 240);
}
function closeSheets(anime = true) {
  document.querySelectorAll('.sheet').forEach((s) => hideSheet(s, anime));
}
document.querySelectorAll('.sheet').forEach((sheet) => {
  sheet.addEventListener('click', (e) => {
    if (e.target === sheet || e.target.closest('[data-close]')) hideSheet(sheet);
  });
  // Tirer l'en-tête vers le bas referme la feuille ; relâcher trop tôt la remet en place.
  const body = sheet.querySelector('.sheet-body');
  const head = sheet.querySelector('header');
  if (!body || !head) return;
  let y0 = null;
  let t0 = 0;
  let dy = 0;
  head.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button, a, input, select')) return;
    y0 = e.clientY;
    t0 = e.timeStamp;
    dy = 0;
    body.style.transition = 'none';
    head.setPointerCapture?.(e.pointerId);
  });
  head.addEventListener('pointermove', (e) => {
    if (y0 == null) return;
    dy = Math.max(0, e.clientY - y0);
    body.style.transform = `translateY(${dy}px)`;
    sheet.style.backgroundColor = `rgba(0, 0, 0, ${(0.4 * (1 - Math.min(1, dy / body.offsetHeight))).toFixed(3)})`;
  });
  const lache = (e) => {
    if (y0 == null) return;
    const vitesse = dy / Math.max(1, e.timeStamp - t0); // pixels par milliseconde
    y0 = null;
    const ferme = e.type === 'pointerup' && (dy > 120 || (dy > 30 && vitesse > 0.6));
    body.style.transition = ferme ? 'transform .2s ease-in' : 'transform .3s cubic-bezier(.32, .72, 0, 1)';
    body.style.transform = ferme ? 'translateY(100%)' : '';
    sheet.style.transition = 'background-color .2s';
    sheet.style.backgroundColor = ferme ? 'rgba(0, 0, 0, 0)' : '';
    clearTimeout(sheet.fermeture);
    sheet.fermeture = setTimeout(() => {
      if (ferme) sheet.hidden = true;
      body.style.transition = body.style.transform = sheet.style.transition = sheet.style.backgroundColor = '';
    }, ferme ? 210 : 310);
  };
  head.addEventListener('pointerup', lache);
  head.addEventListener('pointercancel', lache);
});

// Fonds de carte
function renderLayers() {
  const list = $('basemap-list');
  list.innerHTML = '';
  for (const b of BASEMAPS) {
    const btn = document.createElement('button');
    btn.className = `item${b.id === settings.basemap ? ' selected' : ''}`;
    btn.innerHTML = `${b.name}${b.vector ? ' <span class="pastille">Nouveau</span>' : ''}<small>${b.hint}</small>`;
    btn.onclick = () => {
      settings.basemap = b.id;
      saveSettings();
      layersChanged();
      montrerFond();
      renderLayers();
    };
    list.appendChild(btn);
  }
  const ov = $('overlay-list');
  ov.innerHTML = '';
  if (massif) {
    const btn = document.createElement('button');
    btn.className = `item${settings.routes ? ' selected' : ''}`;
    btn.innerHTML = `Itinéraires Camptocamp<small>${massif.massif} · ${massif.routes.size} itinéraires de ski de rando, cols et sommets</small>`;
    btn.onclick = () => {
      settings.routes = !settings.routes;
      saveSettings();
      showExplore();
      renderLayers();
    };
    ov.appendChild(btn);
  }
  if (hiver) {
    const btn = document.createElement('button');
    btn.className = `item${settings.hiver ? ' selected' : ''}`;
    btn.innerHTML = `Traces hivernales IGN<small>${hiver.massif} · ${hiver.routes.size} traces de la Fondation Petzl pour le ski et la raquette, passages délicats en rouge</small>`;
    btn.onclick = () => {
      settings.hiver = !settings.hiver;
      saveSettings();
      if (!settings.hiver && state.browse?.kind === 'hiver') closeBrowse();
      showExplore();
      renderLayers();
    };
    ov.appendChild(btn);
  }
  for (const o of [HILLSHADE, ...OVERLAYS]) {
    const on = settings.overlays.includes(o.id);
    const btn = document.createElement('button');
    btn.className = `item${on ? ' selected' : ''}`;
    btn.innerHTML = `${o.name}<small>${o.hint}</small>`;
    btn.onclick = () => {
      settings.overlays = on ? settings.overlays.filter((x) => x !== o.id) : [...settings.overlays, o.id];
      saveSettings();
      layersChanged();
      map.setLayoutProperty(o.id, 'visibility', on ? 'none' : 'visible');
      montrerLegende();
      renderLayers();
    };
    ov.appendChild(btn);
  }
}

// Préchargement autour de la vue : quand on dézoome (surtout en 3D), la carte
// et le relief des niveaux moins détaillés sont déjà dans le téléphone.
let preAbort = null;
let preTimer = 0;
let preKey = '';
function schedulePreload() {
  clearTimeout(preTimer);
  if (!settings.preload || !navigator.onLine || navigator.connection?.saveData || !('caches' in window)) return;
  preTimer = setTimeout(preloadAround, 600);
}
async function preloadAround() {
  if (offAbort) return; // un téléchargement hors-ligne est en cours : on ne le concurrence pas
  const c = map.getCenter();
  const tileZoom = Math.round(map.getZoom()) + 1;
  const needRelief = settings.threeD || settings.overlays.includes(HILLSHADE.id);
  // Même zone et même niveau que la dernière fois : rien à faire.
  const key = [tileZoom, c.lng.toFixed(2), c.lat.toFixed(2), settings.basemap, settings.overlays.join(), needRelief].join('|');
  if (key === preKey) return;
  preKey = key;
  preAbort?.abort();
  preAbort = new AbortController();
  const layers = activeLayers().filter((l) => l !== RELIEF);
  const jobs = aroundPlan(c.lat, c.lng, tileZoom, layers, needRelief ? RELIEF : null, settings.threeD);
  try {
    await downloadTiles(jobs, () => {}, preAbort.signal);
  } catch {}
}
map.on('moveend', schedulePreload);
map.on('moveend', () => {
  const c = map.getCenter();
  try {
    localStorage.setItem('vue', JSON.stringify({ lon: +c.lng.toFixed(5), lat: +c.lat.toFixed(5), z: +map.getZoom().toFixed(2), b: Math.round(map.getBearing()) }));
  } catch {}
});
mapReady.then(schedulePreload);

// Hors-ligne
let offAbort = null;
function activeLayers() {
  // Le relief sert à la vue 3D et à l'ombrage : il est toujours inclus.
  return [BASEMAPS.find((b) => b.id === settings.basemap), ...OVERLAYS.filter((o) => settings.overlays.includes(o.id)), RELIEF];
}
function offJobs() {
  // Autour de la trace, un large cadre en vue lointaine : en dézoomant très
  // loin, la carte ne montre jamais de zone vide.
  return [...frameJobs(trackBox()), ...offlinePlan(state.track.points, activeLayers(), settings.buffer, settings.offlineZoom)];
}
// Rectangle [ouest, sud, est, nord] qui contient la trace.
function trackBox() {
  let west = 180, south = 90, east = -180, north = -90;
  for (const p of state.track.points) {
    west = Math.min(west, p.lon);
    east = Math.max(east, p.lon);
    south = Math.min(south, p.lat);
    north = Math.max(north, p.lat);
  }
  return [west, south, east, north];
}
// Large cadre en vue lointaine autour d'un rectangle. La marge de chaque niveau
// couvre la demi-diagonale de l'écran au zoom le plus large où ce niveau
// s'affiche : l'écran reste plein quel que soit le cap de la carte. Le calcul se
// fait en coordonnées de la projection (et non en degrés) : à ces distances,
// un degré de latitude ne vaut pas le même nombre de pixels au nord et au sud.
const FRAME_PX = Math.max(520, Math.ceil(Math.hypot(screen.width || 0, screen.height || 0) / 2) + 16);
function frameJobs([west, south, east, north]) {
  const basemap = BASEMAPS.find((b) => b.id === settings.basemap);
  const mx = (lon) => (lon + 180) / 360;
  const my = (lat) => (1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2;
  const jobs = [];
  // Carte en images : le niveau z s'affiche à partir du zoom z − 1 ; le niveau 5
  // ne sert que de repli sous le 6. Carte nette : le niveau z s'affiche à partir du zoom z.
  const d = decalage(basemap);
  for (let z = 5; z <= FAR_ZOOM - d; z++) {
    const m = FRAME_PX / (512 * 2 ** (Math.max(z, 6 - d) - 1 + d));
    const n = 2 ** z;
    const clamp = (v) => Math.min(n - 1, Math.max(0, Math.floor(v * n)));
    const x0 = clamp(mx(west) - m);
    const x1 = clamp(mx(east) + m);
    const y0 = clamp(my(north) - m);
    const y1 = clamp(my(south) + m);
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) jobs.push({ url: tileUrl(basemap, z, x, y), layer: basemap, z });
    }
  }
  return jobs;
}
const MAX_TILES = 12000;
const OFFLINE_FAR_ZOOM = 8;
async function renderOffline() {
  $('off-ios').hidden = !(isIOS && !isStandalone);
  $('off-buffer').value = settings.buffer;
  $('off-zoom').value = settings.offlineZoom;
  if (state.track) {
    const jobs = offJobs();
    const n = jobs.length;
    const mb = planMb(jobs);
    const names = activeLayers().map((l) => l.name).join(' + ');
    $('off-estimate').textContent =
      n > MAX_TILES
        ? `${names} : ${n} morceaux de carte, c'est trop. Réduis la largeur ou le niveau de détail.`
        : `${names} : ${n} morceaux de carte, environ ${mb} Mo.`;
    $('off-go').disabled = n > MAX_TILES || !!offAbort;
  } else {
    $('off-estimate').textContent = "Charge d'abord une trace ou choisis un itinéraire.";
    $('off-go').disabled = true;
  }
  $('off-massif-zoom').value = settings.massifZoom;
  if (massif) {
    const jobs = massifJobs();
    const mb = planMb(jobs);
    $('off-massif-estimate').textContent = `Tout le ${massif.massif} : ${jobs.length} morceaux de carte, environ ${mb} Mo. Plusieurs minutes en wifi.`;
    $('off-massif').disabled = !!offAbort;
  } else {
    $('off-massif').disabled = true;
  }
  const st = await cacheStats();
  $('off-cache').textContent =
    st.tiles === 0
      ? 'Aucune carte enregistrée dans le téléphone.'
      : `${st.tiles} morceaux de carte enregistrés` + (st.bytes != null ? ` (${Math.round(st.bytes / 1048576)} Mo utilisés).` : '.');
}

// Rectangle du massif élargi de `margin` degrés.
function massifBox(margin) {
  const [w, s, e, n] = massif.bbox;
  return [w - margin, s - margin, e + margin, n + margin];
}
function massifJobs() {
  return areaPlan(massifBox(0.03), activeLayers(), OFFLINE_FAR_ZOOM, settings.massifZoom);
}

// Fond général : tout le massif jusqu'au niveau 12 (sans les pentes, lourdes et
// peu lisibles de loin) et ses alentours en vue lointaine. Téléchargé une fois, en arrière-plan, pour qu'aucune zone du
// massif ne reste vide, même sans réseau et sans trace chargée.
let baseAbort = null;
function baseJobs() {
  const basemap = BASEMAPS.find((b) => b.id === settings.basemap);
  return [
    ...frameJobs(massif.bbox),
    // Le même cadre autour de la trace chargée, où qu'elle soit.
    ...(state.track ? frameJobs(trackBox()) : []),
    ...areaPlan(massifBox(0.05), [basemap], 11 - decalage(basemap), 12),
    ...areaPlan(massifBox(0.05), [RELIEF], OFFLINE_FAR_ZOOM, 11),
  ];
}
async function preloadBase() {
  if (!massif || !settings.preload || !navigator.onLine || navigator.connection?.saveData || !('caches' in window)) return;
  if (offAbort || baseAbort) return;
  // « c3 » : cadre lointain élargi (carte tournée) ; le changer relance le complément.
  const key = `c3|${massif.massif}|${settings.basemap}|${state.track ? trackBox().map((v) => v.toFixed(1)).join() : ''}`;
  if (localStorage.getItem('fond') === key) return;
  baseAbort = new AbortController();
  const res = await downloadTiles(baseJobs(), () => {}, baseAbort.signal).catch(() => null);
  baseAbort = null;
  if (res && !res.aborted && res.failed === 0) {
    try {
      localStorage.setItem('fond', key);
    } catch {}
    checkOffline();
  }
}

// Les calques affichés ont changé : la carte à garder n'est plus la même.
let layersTimer = 0;
function layersChanged() {
  clearTimeout(layersTimer);
  layersTimer = setTimeout(() => {
    checkOffline();
    preloadBase();
  }, 1500);
}

// Contrôle « prêt sans réseau » : on vérifie dans le téléphone, pièce par
// pièce, que l'appli, la trace et la carte autour de la trace y sont bien.
let checkSeq = 0;
async function checkOffline() {
  const el = $('ready-offline');
  if (!state.track) {
    el.textContent = '';
    return;
  }
  const seq = ++checkSeq;
  const jobs = offJobs();
  const [missing, appReady, saved] = await Promise.all([countMissing(jobs), showOfflineState(), store.get('trace')]);
  if (seq !== checkSeq) return;
  const total = jobs.length;
  // Il ne manque presque rien et il y a du réseau : on complète tout seul, une fois.
  if (missing > 0 && missing <= 250 && navigator.onLine && !offAbort && state.fixedFor !== state.track) {
    state.fixedFor = state.track;
    // Le dire tout de suite : l'ancien message (« il manque… ») ne serait plus vrai.
    el.classList.remove('ok');
    el.textContent = `Carte presque complète : je récupère ${missing > 1 ? `les ${missing} morceaux qui manquent` : 'le morceau qui manque'}…`;
    await downloadTiles(jobs, () => {}).catch(() => {});
    if (seq === checkSeq) checkOffline();
    return;
  }
  let text;
  let ok = false;
  if (!appReady) text = "⚠ Appli pas encore enregistrée dans le téléphone : garde-la ouverte quelques secondes avec du réseau.";
  else if (!saved) text = "⚠ La trace n'a pas pu être enregistrée dans le téléphone.";
  else if (missing === total) text = '⚠ Carte pas encore téléchargée pour cette trace. Touche « Carte hors-ligne » avant de partir.';
  else if (missing > 0) text = `⚠ Carte incomplète : il manque ${missing} morceaux sur ${total}. Relance « Carte hors-ligne ».`;
  else {
    ok = true;
    text = `✓ Prêt sans réseau : appli, trace et carte vérifiées dans le téléphone (${total} morceaux).`;
  }
  if (ok && isIOS && !isStandalone) {
    // Sur iPhone, l'appli installée ne voit pas ce que Safari a enregistré.
    ok = false;
    text = "⚠ Carte enregistrée dans Safari seulement. Installe l'appli (« Télécharger l'appli ») et refais ce téléchargement depuis son icône : sur iPhone, l'appli installée ne voit pas les cartes de Safari.";
  }
  el.textContent = text;
  el.classList.toggle('ok', ok);
  state.offlineOk = ok;
}

async function runOffline(jobs = offJobs(), what = 'la carte autour de la trace') {
  if (baseAbort) baseAbort.abort();
  preAbort?.abort();
  if (!('caches' in window)) {
    toast("Ce navigateur ne permet pas d'enregistrer les cartes.");
    return;
  }
  try {
    navigator.storage?.persist?.();
  } catch {}
  offAbort = new AbortController();
  $('off-progress').hidden = false;
  $('off-cancel').hidden = false;
  $('off-go').disabled = true;
  $('off-status').textContent = 'Téléchargement…';
  let lastPaint = 0;
  const res = await downloadTiles(
    jobs,
    ({ done, total }) => {
      const now = performance.now();
      if (now - lastPaint < 150 && done < total) return;
      lastPaint = now;
      $('off-bar').style.width = `${(done / total) * 100}%`;
      $('off-status').textContent = `${done} / ${total}`;
    },
    offAbort.signal,
  );
  offAbort = null;
  $('off-cancel').hidden = true;
  if (res.full) $('off-status').textContent = "Plus de place dans le téléphone : le téléchargement s'est arrêté. Libère de l'espace, puis relance.";
  else if (res.aborted) $('off-status').textContent = 'Téléchargement annulé. Ce qui est déjà récupéré est conservé.';
  else if (res.failed > 0) {
    $('off-status').textContent =
      res.failed === res.total
        ? "Échec : aucune carte n'a pu être téléchargée. Vérifie la connexion."
        : `Terminé, mais ${res.failed} morceaux sur ${res.total} n'ont pas pu être téléchargés. Relance pour compléter.`;
  } else {
    $('off-bar').style.width = '100%';
    $('off-status').textContent = `Terminé : ${what} est disponible sans réseau.`;
  }
  renderOffline();
  checkOffline();
  setTimeout(preloadBase, 2000); // le fond général, interrompu par ce téléchargement, reprend
}

$('off-buffer').onchange = (e) => {
  settings.buffer = +e.target.value;
  saveSettings();
  renderOffline();
};
$('off-zoom').onchange = (e) => {
  settings.offlineZoom = +e.target.value;
  saveSettings();
  renderOffline();
};
$('off-go').onclick = () => runOffline();
$('off-massif').onclick = () => runOffline(massifJobs(), 'la carte de tout le massif');
$('off-massif-zoom').onchange = (e) => {
  settings.massifZoom = +e.target.value;
  saveSettings();
  renderOffline();
};
$('off-cancel').onclick = () => offAbort?.abort();

// Effacement en deux appuis (les boîtes de confirmation du navigateur ne
// s'affichent pas toujours dans une application installée).
let clearArmed = 0;
$('off-clear').onclick = async () => {
  if (Date.now() - clearArmed > 4000) {
    clearArmed = Date.now();
    $('off-clear').textContent = 'Appuie encore pour confirmer';
    setTimeout(() => ($('off-clear').textContent = 'Effacer les cartes enregistrées'), 4000);
    return;
  }
  clearArmed = 0;
  await clearTiles();
  $('off-clear').textContent = 'Effacer les cartes enregistrées';
  toast('Cartes effacées.');
  renderOffline();
};

// Position
function dms(v, pos, neg) {
  const a = Math.abs(v);
  const d = Math.floor(a);
  const m = Math.floor((a - d) * 60);
  const s = ((a - d) * 60 - m) * 60;
  return `${d}° ${String(m).padStart(2, '0')}′ ${s.toFixed(1).padStart(4, '0')}″ ${v >= 0 ? pos : neg}`;
}
function renderPosition() {
  const p = state.pos;
  if (!p) {
    $('pos-dd').textContent = 'Position inconnue';
    $('pos-dms').textContent = 'Recherche du signal GPS…';
    for (const id of ['pos-alt', 'pos-acc', 'pos-age']) $(id).textContent = '–';
    return;
  }
  $('pos-dd').textContent = `${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}`;
  $('pos-dms').textContent = `${dms(p.lat, 'N', 'S')}  ${dms(p.lon, 'E', 'O')}`;
  $('pos-alt').textContent = p.alt != null ? fmtM(p.alt) : '–';
  $('pos-acc').textContent = p.acc != null ? `± ${Math.round(p.acc)} m` : '–';
  const age = Math.round((Date.now() - p.t) / 1000);
  $('pos-age').textContent = age < 5 ? "à l'instant" : age < 120 ? `il y a ${age} s` : `il y a ${Math.round(age / 60)} min`;
}
setInterval(() => {
  if (!$('sheet-position').hidden) renderPosition();
}, 1000);
$('pos-copy').onclick = async () => {
  const p = state.pos;
  if (!p) return;
  const text = `${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}` + (p.alt != null ? ` (altitude ${Math.round(p.alt)} m)` : '');
  try {
    await navigator.clipboard.writeText(text);
    toast('Coordonnées copiées.');
  } catch {
    toast(text, 8000);
  }
};

// Réglages
function bindSetting(id, key, parse = Number) {
  const el = $(id);
  if (el.type === 'checkbox') el.checked = settings[key];
  else el.value = settings[key];
  el.onchange = () => {
    settings[key] = el.type === 'checkbox' ? el.checked : parse(el.value);
    saveSettings();
    if (key === 'voice') setVoiceEnabled(settings.voice);
    render();
  };
}
bindSetting('set-threshold', 'threshold');
bindSetting('set-voice', 'voice');
bindSetting('set-turns', 'turns');
bindSetting('set-status', 'statusEvery');
bindSetting('set-up', 'up');
bindSetting('set-down', 'down');
bindSetting('set-geoid', 'geoid', String);
bindSetting('set-preload', 'preload');

// ----------------------------------------------- Itinéraires sur la carte

let massif = null; // itinéraires Camptocamp
let hiver = null; // traces hivernales de l'IGN
const C2C_LAYERS = ['c2c-bord', 'c2c-lignes', 'c2c-touche', 'c2c-lieux'];
const HIVER_LAYERS = ['hiver-bord', 'hiver-lignes', 'hiver-delicat', 'hiver-touche'];
const c2cOn = () => !!massif && settings.routes && !state.navigating;
const hiverOn = () => !!hiver && settings.hiver && !state.navigating;

/** Affiche ou masque les itinéraires (masqués pendant le guidage). */
function showExplore() {
  mapReady.then(() => {
    for (const id of C2C_LAYERS) map.setLayoutProperty(id, 'visibility', c2cOn() ? 'visible' : 'none');
    for (const id of HIVER_LAYERS) map.setLayoutProperty(id, 'visibility', hiverOn() ? 'visible' : 'none');
    if (!c2cOn() && !hiverOn()) map.getSource('c2c-choix').setData({ type: 'FeatureCollection', features: [] });
  });
}

function highlight(routes) {
  setSource('c2c-choix', routesGeojson(routes));
}

function fitRoutes(routes) {
  const b = new maplibregl.LngLatBounds();
  for (const r of routes) for (const p of r.points || []) b.extend([p.lon, p.lat]);
  if (b.isEmpty()) return;
  setFollow('free');
  // Le panneau vient de changer de hauteur : on attend qu'il soit mesurable.
  requestAnimationFrame(() => {
    const pad = mapPadding();
    map.fitBounds(b, { padding: { top: pad.top + 60, bottom: pad.bottom + 40, left: 40, right: 76 }, maxZoom: 15, duration: 500, bearing: map.getBearing() });
  });
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function routeLine(r) {
  const bits = [];
  if (r.up) bits.push(`D+ ${r.up} m`);
  if (r.ski) bits.push(`ski ${r.ski}`);
  if (r.out?.[0]?.d) bits.push(`dernière sortie ${frDate(r.out[0].d)}`);
  return bits.join(' · ');
}

function hiverLine(r) {
  const v = r.v[0];
  const bits = ['Trace hivernale IGN', fmtKm(v.len), `D+ ${v.up} m`];
  if (r.v.length > 1) bits.push(`${r.v.length} variantes`);
  if (r.v.some((x) => x.del)) bits.push('passage délicat');
  return bits.join(' · ');
}

function routeButton(r) {
  const b = el('button', 'item');
  if (r.kind === 'hiver') {
    b.append(r.n, el('small', null, hiverLine(r)));
    b.onclick = () => openHiver(r.id);
  } else {
    b.append(r.n, el('small', null, routeLine(r)));
    b.onclick = () => openRoute(r.id);
  }
  return b;
}

const SOURCE_HIVER = () => `Tracé : Fondation Petzl, Skitourenguru et IGN${hiver.edition ? `, édition du ${frDate(hiver.edition)}` : ''} (Licence Ouverte). Altitudes calculées d'après le relief.`;

/** Fiche d'une trace hivernale de l'IGN ; k est le numéro de la variante affichée. */
function openHiver(id, k = 0, fit = true) {
  const r = hiver?.routes.get(id);
  if (!r) return;
  if (!r.v[k]) k = 0;
  const v = r.v[k];
  const line = variantLine(hiver, v);
  state.browse = { kind: 'hiver', route: r, variant: k, line };
  $('br-kicker').textContent = 'Trace hivernale IGN';
  $('br-title').textContent = r.n;
  $('br-stats').hidden = false;
  $('br-up').textContent = `${v.up} m`;
  $('br-max').textContent = `${v.max} m`;
  $('br-l3').textContent = 'Distance';
  $('br-ski').textContent = fmtKm(v.len);
  $('br-l4').textContent = 'Délicat';
  $('br-ori').textContent = v.del ? fmtM(Math.max(10, Math.round(v.del / 10) * 10)) : 'aucun';

  const body = $('br-body');
  body.innerHTML = '';
  if (v.del) {
    body.append(el('p', 'note danger', `Cette trace comporte ${line.delicats.length > 1 ? `${line.delicats.length} passages délicats` : 'un passage délicat'}, en rouge sur la carte : risque de glissade dangereuse. Crampons, piolet, voire corde peuvent y être nécessaires.`));
  }
  if (r.v.length > 1) {
    body.append(el('h3', null, `${r.v.length} variantes`));
    r.v.forEach((x, i) => {
      const b = el('button', `item${i === k ? ' selected' : ''}`);
      b.append(`Variante ${i + 1}`, el('small', null, `${fmtKm(x.len)} · D+ ${x.up} m${x.down > 50 ? ` · D− ${x.down} m` : ''}${x.del ? ` · passage délicat ${fmtM(Math.max(10, Math.round(x.del / 10) * 10))}` : ''}`));
      b.onclick = () => openHiver(id, i, false);
      body.append(b);
    });
  }
  body.append(el('p', 'note', "Trace tracée à la montée, du départ à l'arrivée, pour limiter l'exposition aux avalanches et aux glissades. Elle ne dit rien des conditions du jour : lis le bulletin d'estimation du risque d'avalanche avant de partir, et renonce si le terrain ne correspond pas."));
  body.append(el('p', 'note', SOURCE_HIVER()));

  $('br-actions').hidden = false;
  $('br-topo').hidden = true;
  setSource('c2c-choix', { type: 'FeatureCollection', features: variantGeojson(line, hiver, r) });
  render();
  if (fit) {
    $('view-browse').scrollTop = 0;
    fitRoutes([{ points: line.points }]);
  }
}

function openRoute(id, fit = true) {
  const r = massif?.routes.get(id);
  if (!r) return;
  state.browse = { kind: 'route', route: r };
  $('br-kicker').textContent = 'Itinéraire · ski de rando';
  $('br-title').textContent = r.n;
  const stats = $('br-stats');
  stats.hidden = false;
  $('br-up').textContent = r.up ? `${r.up} m` : '–';
  $('br-max').textContent = r.max ? `${r.max} m` : '–';
  $('br-l3').textContent = 'Cotation ski';
  $('br-ski').textContent = [r.ski, r.lab].filter(Boolean).join(' · ') || '–';
  $('br-l4').textContent = 'Orientation';
  $('br-ori').textContent = r.ori?.length ? r.ori.join(' ') : '–';

  const body = $('br-body');
  body.innerHTML = '';
  if (r.out?.length) {
    body.append(el('h3', null, 'Dernières sorties'));
    for (const o of r.out) {
      const a = el('a', 'outing');
      a.href = `https://www.camptocamp.org/outings/${o.id}`;
      a.target = '_blank';
      a.rel = 'noopener';
      a.append(el('b', null, frDate(o.d)), ` ${o.t}`);
      const c = conditionText(o.c);
      if (c) a.append(el('small', null, c));
      body.append(a);
    }
  } else {
    body.append(el('p', 'note', 'Aucune sortie récente connue pour cet itinéraire.'));
  }
  body.append(el('p', 'note', `${r.nout ? `${r.nout} sorties sur Camptocamp. ` : ''}Données du ${frDate(massif.date)}, © Camptocamp.org (CC BY-SA 3.0).`));

  $('br-actions').hidden = false;
  $('br-topo').hidden = false;
  $('br-topo').href = `https://www.camptocamp.org/routes/${r.id}`;
  highlight([r]);
  render();
  $('view-browse').scrollTop = 0;
  if (fit) fitRoutes([r]);
}

function openPlace(id) {
  const p = massif?.places.get(id);
  if (!p) return;
  const routes = p.r.map((rid) => massif.routes.get(rid)).filter(Boolean);
  routes.sort((a, b) => (a.up || 0) - (b.up || 0));
  state.browse = { kind: 'place', place: p };
  $('br-kicker').textContent = `${PLACE_TYPES[p.t] || 'Lieu'}${p.e ? ` · ${p.e} m` : ''}`;
  $('br-title').textContent = p.n;
  $('br-stats').hidden = true;
  $('br-actions').hidden = true;
  const body = $('br-body');
  body.innerHTML = '';
  body.append(el('h3', null, routes.length > 1 ? `${routes.length} itinéraires passent ici` : 'Un itinéraire passe ici'));
  for (const r of routes) body.append(routeButton(r));
  body.append(el('p', 'note', `Données du ${frDate(massif.date)}, © Camptocamp.org (CC BY-SA 3.0).`));
  // Traces hivernales de l'IGN qui partent d'ici ou y arrivent.
  const proches = hiverOn() ? hiverNear(hiver, p.lat, p.lon, 200).sort((a, b) => a.n.localeCompare(b.n, 'fr')) : [];
  if (proches.length) {
    body.append(el('h3', null, proches.length > 1 ? `${proches.length} traces hivernales IGN` : 'Une trace hivernale IGN'));
    for (const r of proches) body.append(routeButton(r));
    body.append(el('p', 'note', SOURCE_HIVER()));
  }
  highlight(routes);
  render();
  $('view-browse').scrollTop = 0;
  fitRoutes(routes);
}

function openList(routes) {
  state.browse = { kind: 'list' };
  $('br-kicker').textContent = 'Plusieurs itinéraires passent ici';
  $('br-title').textContent = 'Lequel veux-tu voir ?';
  $('br-stats').hidden = true;
  $('br-actions').hidden = true;
  const body = $('br-body');
  body.innerHTML = '';
  for (const r of routes) body.append(routeButton(r));
  // En surbrillance : les itinéraires Camptocamp et la première variante de chaque trace IGN.
  const features = routesGeojson(routes.filter((r) => r.kind !== 'hiver')).features;
  for (const r of routes) if (r.kind === 'hiver') features.push(...variantGeojson(variantLine(hiver, r.v[0])));
  setSource('c2c-choix', { type: 'FeatureCollection', features });
  render();
  $('view-browse').scrollTop = 0;
}

function closeBrowse() {
  state.browse = null;
  highlight([]);
  render();
}

/** L'itinéraire affiché devient la trace à suivre. */
async function chooseRoute() {
  const r = state.browse?.route;
  if (!r) return;
  if (state.browse.kind === 'hiver') {
    const { line, variant } = state.browse;
    state.browse = null;
    highlight([]);
    await setTrack({ name: r.n, points: line.points, waypoints: [], delicats: line.delicats, ign: r.id, variante: variant });
    toast(line.delicats.length ? 'Trace choisie. Passages délicats en rouge. Pense à télécharger la carte hors-ligne.' : 'Trace choisie. Pense à télécharger la carte hors-ligne.');
    return;
  }
  const waypoints = r.wp
    .map((id) => massif.places.get(id))
    .filter((p) => p && p.t !== 'access')
    .map((p) => ({ lat: p.lat, lon: p.lon, ele: p.e, name: p.n }));
  state.browse = null;
  highlight([]);
  await setTrack({ name: r.n, points: r.points, waypoints, c2c: r.id });
  toast('Itinéraire choisi. Pense à télécharger la carte hors-ligne.');
}

// Appui sur la carte : un lieu d'abord, sinon le ou les itinéraires sous le doigt.
map.on('click', (e) => {
  if (!c2cOn() && !hiverOn()) return;
  const { x, y } = e.point;
  const box = [[x - 14, y - 14], [x + 14, y + 14]];
  const found = [];
  if (c2cOn()) {
    const places = map.queryRenderedFeatures(box, { layers: ['c2c-lieux'] });
    if (places.length) {
      openPlace(places[0].properties.id);
      return;
    }
    const ids = new Set(map.queryRenderedFeatures(box, { layers: ['c2c-touche'] }).map((f) => f.properties.id));
    for (const id of ids) if (massif.routes.has(id)) found.push(massif.routes.get(id));
  }
  if (hiverOn()) {
    const ids = new Set();
    for (const f of map.queryRenderedFeatures(box, { layers: ['hiver-touche'] })) {
      for (const id of hiver.bySeg.get(f.properties.i) || []) ids.add(id);
    }
    found.push(...[...ids].map((id) => hiver.routes.get(id)).sort((a, b) => a.n.localeCompare(b.n, 'fr')));
  }
  if (found.length === 1) {
    if (found[0].kind === 'hiver') openHiver(found[0].id);
    else openRoute(found[0].id);
  } else if (found.length > 1) openList(found);
  else if (state.browse) closeBrowse();
});

function renderSearch() {
  const list = $('search-results');
  list.innerHTML = '';
  if (!massif) {
    list.append(el('p', 'note', 'Les itinéraires ne sont pas disponibles.'));
    return;
  }
  const q = $('search-input').value.trim();
  if (q.length < 2) {
    list.append(el('p', 'note', `Tape le nom d'un sommet, d'un col ou d'un itinéraire (${massif.massif}).`));
    return;
  }
  const found = search(massif, q);
  if (hiverOn()) {
    const words = normalize(q).split(/\s+/).filter(Boolean);
    let n = 0;
    for (const r of hiver.routes.values()) {
      const name = normalize(r.n);
      if (n < 40 && words.every((w) => name.includes(w))) {
        found.push({ kind: 'hiver', item: r });
        n++;
      }
    }
  }
  if (!found.length) {
    list.append(el('p', 'note', 'Rien trouvé avec ce nom.'));
    return;
  }
  for (const { kind, item } of found) {
    const b = el('button', 'item');
    if (kind === 'place') {
      b.append(item.n, el('small', null, `${PLACE_TYPES[item.t] || 'Lieu'}${item.e ? ` · ${item.e} m` : ''} · ${item.r.length} itinéraire${item.r.length > 1 ? 's' : ''}`));
      b.onclick = () => {
        closeSheets();
        openPlace(item.id);
      };
    } else if (kind === 'hiver') {
      b.append(item.n, el('small', null, hiverLine(item)));
      b.onclick = () => {
        closeSheets();
        openHiver(item.id);
      };
    } else {
      b.append(item.n, el('small', null, routeLine(item)));
      b.onclick = () => {
        closeSheets();
        openRoute(item.id);
      };
    }
    list.append(b);
  }
}
$('search-input').oninput = renderSearch;

loadHiver('donnees/queyras-hiver.json').then((h) => {
  hiver = h;
  if (!h) return;
  setSource('hiver', hiverGeojson(h));
  showExplore();
});

loadMassif('donnees/queyras.json').then((m) => {
  massif = m;
  if (!m) return;
  const geo = massifGeojson(m);
  setSource('c2c-lignes', geo.lines);
  setSource('c2c-lieux', geo.points);
  showExplore();
  // Une fois la carte affichée, on met tout le massif en réserve.
  mapReady.then(() => setTimeout(preloadBase, 4000));
});

// ------------------------------------------------------------ Installation

const isStandalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
let installPrompt = null; // invite d'installation fournie par le navigateur (Android, ordinateur)

const appUrl = location.origin + location.pathname;

function showInstall() {
  // Sur l'écran d'accueil de l'appli tant qu'elle n'est pas installée ;
  // toujours dans le menu, pour pouvoir l'expliquer à quelqu'un d'autre.
  $('btn-install').hidden = isStandalone;
}
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installPrompt = e;
});
window.addEventListener('appinstalled', () => {
  installPrompt = null;
  $('btn-install').hidden = true;
  closeSheets();
});

async function install() {
  if (installPrompt) {
    // Le navigateur sait installer l'appli lui-même : un seul appui suffit.
    installPrompt.prompt();
    try {
      await installPrompt.userChoice;
    } catch {}
    installPrompt = null;
    return;
  }
  // Sinon (iPhone notamment), seul l'utilisateur peut le faire : on le guide.
  $('install-ios').hidden = !isIOS;
  $('install-other').hidden = isIOS;
  $('install-done').hidden = !isStandalone;
  $('install-url').textContent = appUrl.replace(/^https?:\/\//, '');
  openSheet('sheet-install');
}
$('install-copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(appUrl);
    toast('Lien copié.');
  } catch {
    toast(appUrl, 8000);
  }
};
showInstall();

// ------------------------------------------------------------------ Actions

// Mesure de fluidité : la carte se déplace seule quelques secondes et on compte
// les images réellement dessinées. Sert à juger, sur le téléphone lui-même, un
// fond de carte ou la vue 3D.
let mesureEnCours = false;
async function mesurerFluidite() {
  if (mesureEnCours) return;
  if (state.navigating) {
    toast('Arrête le guidage avant de mesurer.');
    return;
  }
  mesureEnCours = true;
  closeSheets();
  await new Promise((ok) => setTimeout(ok, 450));
  const depart = { center: map.getCenter(), zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() };
  const ecarts = [];
  let dernier = 0;
  let actif = true;
  const image = (t) => {
    if (!actif) return;
    if (dernier) ecarts.push(t - dernier);
    dernier = t;
    requestAnimationFrame(image);
  };
  requestAnimationFrame(image);
  const etape = (vue) =>
    new Promise((ok) => {
      const fin = setTimeout(ok, 2500); // garde-fou si le mouvement est interrompu
      map.once('moveend', () => {
        clearTimeout(fin);
        ok();
      });
      map.easeTo({ ...vue, duration: 1500, easing: (x) => x, freezeElevation: settings.threeD });
    });
  const cote = map.unproject([map.getCanvas().clientWidth * 1.1, map.getCanvas().clientHeight / 2]);
  await etape({ center: cote }); // glisser d'un écran
  await etape({ zoom: depart.zoom - 1 }); // dézoomer
  await etape({ bearing: depart.bearing + 90 }); // tourner
  await etape(depart); // revenir
  actif = false;
  mesureEnCours = false;
  const total = ecarts.reduce((a, b) => a + b, 0);
  if (!ecarts.length || !total) return;
  const ips = Math.round((ecarts.length / total) * 1000);
  const lentes = Math.round((ecarts.filter((e) => e > 34).length / ecarts.length) * 100);
  const pire = Math.round(Math.max(...ecarts));
  const avis = ips >= 50 && lentes <= 5 ? 'Très fluide' : ips >= 30 ? 'Fluide' : 'Saccadé : essaie sans la 3D, ou avec un autre fond de carte';
  const fond = BASEMAPS.find((b) => b.id === settings.basemap)?.name || '';
  const texte = `${avis}. ${ips} images par seconde, ${lentes} % d'images lentes, pire image ${pire} ms. Fond : ${fond}${settings.threeD ? ', vue 3D' : ''}, écran ×${map.getPixelRatio()}.`;
  $('fluidite-resultat').textContent = texte;
  openSheet('sheet-settings');
  $('fluidite-resultat').scrollIntoView({ block: 'end' });
}

const actions = {
  install,
  'browse-close': () => closeBrowse(),
  'browse-choose': () => chooseRoute(),
  search: () => {
    openSheet('sheet-search');
    $('search-input').value = '';
    renderSearch();
    setTimeout(() => $('search-input').focus(), 50);
  },
  load: () => $('file').click(),
  start: startNav,
  stop: stopNav,
  offline: () => {
    openSheet('sheet-offline');
    $('off-progress').hidden = !offAbort;
    renderOffline();
  },
  position: () => {
    startGps();
    openSheet('sheet-position');
    renderPosition();
  },
  settings: () => openSheet('sheet-settings'),
  fluidite: mesurerFluidite,
  export: () => {
    closeSheets();
    exportRec();
  },
  reverse: async () => {
    if (state.navigating) stopNav();
    const m = state.meta;
    const n = m.points.length;
    const delicats = (m.delicats || []).map(([a, b]) => [n - 1 - b, n - 1 - a]).reverse();
    await setTrack({ ...m, points: reversePoints(m.points), delicats });
    closeSheets();
    toast('Sens de la trace inversé.');
  },
  unload: async () => {
    if (state.navigating) stopNav();
    await setTrack(null);
    closeSheets();
  },
};
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-action]');
  if (b && !b.disabled) actions[b.dataset.action]?.();
});

$('file').onchange = (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (f) loadFile(f);
};

$('btn-menu').onclick = async () => {
  const saved = state.rec.length ? { points: state.rec } : await store.get('parcours');
  const n = saved?.points?.length || 0;
  $('export-info').textContent = n >= 2 ? `${n} points enregistrés, au format GPX` : 'Aucun parcours enregistré';
  openSheet('sheet-menu');
};
$('btn-layers').onclick = () => {
  renderLayers();
  openSheet('sheet-layers');
};
$('btn-follow').onclick = () => {
  unlockAudio();
  startCompass();
  startGps();
  if (!state.pos) toast('Recherche du signal GPS…');
  if (state.follow === 'north') {
    setFollow('heading');
    toast(state.heading != null ? 'Carte tournée dans la direction où tu regardes.' : 'Boussole indisponible : tourne la carte avec deux doigts.');
  } else {
    // En quittant l'orientation par la boussole, on revient au nord en haut.
    if (state.follow === 'heading') map.easeTo({ bearing: 0, duration: 300, freezeElevation: settings.threeD });
    setFollow('north');
  }
};
$('btn-3d').onclick = () => set3d(!settings.threeD);
$('nav-handle').onclick = () => {
  state.expanded = !state.expanded;
  render();
  recenter();
};

window.addEventListener('resize', () => {
  layoutMap();
  render();
});

// --------------------------------------------------------------- Démarrage

$('btn-follow').dataset.mode = 'free';
showNorth();
if (settings.threeD) set3d(true, true);
render();

(async () => {
  const saved = await store.get('trace');
  if (saved?.points?.length >= 2) await setTrack(saved, { save: false });

  // Le guidage était en cours quand l'appli a été fermée (téléphone éteint,
  // batterie vide, appli arrêtée par le système) : on le reprend tout seul.
  let resume = null;
  try {
    resume = JSON.parse(localStorage.getItem('guidage'));
  } catch {}
  if (state.track && resume?.t && Date.now() - resume.t < 24 * 3600e3) {
    await startNav();
    // On repart de l'endroit déjà atteint : sur un aller-retour, cela évite de
    // confondre la descente avec la montée.
    state.lastS = Math.min(state.track.total, Math.max(0, resume.s || 0));
    toast('Guidage repris. Touche l\'écran pour réactiver la voix.', 7000);
    // La voix, la boussole et l'écran allumé demandent un geste de l'utilisateur.
    document.addEventListener('pointerdown', () => {
      unlockAudio();
      startCompass();
      requestWakeLock();
    }, { once: true });
  }

  // Si la localisation est déjà autorisée, on affiche la position tout de suite.
  try {
    const perm = await navigator.permissions?.query({ name: 'geolocation' });
    if (perm?.state === 'granted') startGps();
  } catch {}
})();

// ------------------------------------------------------------- Sans réseau

// L'appli elle-même est gardée dans le téléphone par le service worker.
async function showOfflineState() {
  const el = $('offline-state');
  let version = '';
  try {
    const versions = (await caches.keys()).filter((k) => /^appli-v\d+$/.test(k)).map((k) => +k.slice(7));
    if (versions.length) version = `v${Math.max(...versions)}`;
  } catch {}
  const ready = !!version && !!navigator.serviceWorker?.controller;
  el.textContent = ready
    ? `✓ Appli enregistrée dans le téléphone : elle s'ouvre sans réseau. Version ${version.replace('v', '')}.`
    : 'Appli pas encore enregistrée dans le téléphone : garde-la ouverte quelques secondes avec du réseau.';
  el.classList.toggle('ok', ready);
  return ready;
}

if ('serviceWorker' in navigator) {
  const sw = navigator.serviceWorker;
  const hadController = !!sw.controller;
  sw.register('sw.js').catch(() => {});
  sw.addEventListener('controllerchange', async () => {
    if (!hadController) {
      // Première installation : l'appli vient d'être enregistrée dans le téléphone.
      if (await showOfflineState()) toast('Appli prête : elle s\'ouvrira aussi sans réseau.', 6000);
      checkOffline();
      navigator.storage?.persist?.().catch(() => {});
      return;
    }
    // Une mise à jour vient d'être installée. On l'applique tout de suite, sauf
    // en plein guidage ou enregistrement, où on ne recharge jamais la page.
    if (state.navigating || state.rec.length || sessionStorage.getItem('maj')) {
      toast('Mise à jour installée : elle s\'appliquera à la prochaine ouverture.', 6000);
      return;
    }
    sessionStorage.setItem('maj', '1');
    location.reload();
  });
  sw.ready.then(() => (state.track ? checkOffline() : showOfflineState()));
  navigator.storage?.persist?.().catch(() => {});
} else {
  showOfflineState();
}

// Accès aux fonctions internes pour les tests automatiques.
window.__app = { state, settings, setTrack, loadFile, openRoute, openPlace, openHiver, offJobs, get massif() { return massif; }, get hiver() { return hiver; } };

// Édition « potes » (onglets Accueil et Profil, partage des sorties) : chargée à
// part, après tout le reste. Si elle manque ou échoue, la carte et le guidage
// fonctionnent exactement comme sans elle.
import('./potes/potes.js')
  .then((m) => m.demarrer({ state, settings, map, mapReady, setTrack, startNav, stopNav, startGps, toast, closeSheets, openRoute, openHiver }))
  .catch((e) => console.warn('Édition potes indisponible :', e?.message || e));
