// Passerelle vers la carte existante : charger la trace d'une sortie comme
// trace à suivre (par le même chemin qu'un GPX : setTrack), ou simplement la
// montrer sur la carte sans toucher à la trace en cours.

import { app, toast } from './contexte.js';
import { h, ajouter } from './outils.js';
import { toutFermer } from './navigation.js';

const SOURCE = 'potes-apercu';
let bandeau = null;
let enCours = null; // { sortie, points }

/** Points utilisables par le guidage : {lat, lon, ele} seulement. */
const pointsCarte = (points) => points.map((p) => ({ lat: p.lat, lon: p.lon, ele: p.ele ?? null }));

/** « Suivre cette trace » : elle devient la trace de la carte (guidage, carte hors-ligne…). */
export async function suivreTrace(sortie, points) {
  if (!points || points.length < 2) return void toast("Cette sortie n'a pas de trace.");
  if (app.state.navigating) app.stopNav();
  fermerApercu();
  await app.setTrack({ name: sortie.titre, points: pointsCarte(points), waypoints: [], potes: sortie.id });
  await toutFermer();
  app.allerOnglet('carte');
  toast('Trace chargée. Pense à télécharger la carte hors-ligne avant de partir.', 6000);
}

function preparer() {
  const map = app.map;
  if (map.getSource(SOURCE)) return;
  map.addSource(SOURCE, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  const trait = { 'line-cap': 'round', 'line-join': 'round' };
  // Sous la trace à suivre, pour ne jamais la masquer.
  const avant = map.getLayer('track-bord') ? 'track-bord' : undefined;
  map.addLayer({ id: `${SOURCE}-bord`, type: 'line', source: SOURCE, layout: trait, paint: { 'line-color': '#fff', 'line-width': 8 } }, avant);
  map.addLayer({ id: SOURCE, type: 'line', source: SOURCE, layout: trait, paint: { 'line-color': '#c2409a', 'line-width': 4.5 } }, avant);
}

export function fermerApercu() {
  enCours = null;
  if (bandeau) bandeau.hidden = true;
  app.map?.getSource(SOURCE)?.setData({ type: 'FeatureCollection', features: [] });
}

/** « Voir sur la carte » : la trace en violet sur la grande carte, la trace à suivre reste en place. */
export async function voirSurCarte(sortie, points) {
  if (!points || points.length < 2) return void toast("Cette sortie n'a pas de trace.");
  await app.mapReady;
  preparer();
  const coords = points.map((p) => [p.lon, p.lat]);
  app.map.getSource(SOURCE).setData({ type: 'Feature', geometry: { type: 'LineString', coordinates: coords }, properties: {} });
  enCours = { sortie, points };

  if (!bandeau) {
    bandeau = h('div', { id: 'potes-apercu', hidden: true });
    ajouter(document.body, bandeau);
  }
  bandeau.textContent = '';
  ajouter(bandeau,
    h('div', { class: 'p-apercu-texte' }, h('b', { text: sortie.titre }), h('small', { text: `Sortie de ${sortie.auteurNom}` })),
    h('button', { type: 'button', class: 'primary', text: 'Suivre', on: { click: () => enCours && suivreTrace(enCours.sortie, enCours.points) } }),
    h('button', { type: 'button', class: 'close', 'aria-label': "Retirer l'aperçu", on: { click: fermerApercu } }, '×'),
  );
  bandeau.hidden = false;

  await toutFermer();
  app.allerOnglet('carte');
  const b = new window.maplibregl.LngLatBounds();
  coords.forEach((c) => b.extend(c));
  const bas = document.getElementById('panel')?.offsetHeight || 0;
  app.map.fitBounds(b, { padding: { top: 110, bottom: bas + 40, left: 40, right: 76 }, maxZoom: 15, duration: 0, bearing: app.map.getBearing() });
}
