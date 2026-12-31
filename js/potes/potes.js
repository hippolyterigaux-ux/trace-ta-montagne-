// Édition « potes » : onglets Accueil / Carte / Profil autour de la carte
// existante. Ce fichier est chargé à part par js/app.js : s'il manque ou s'il
// échoue, la carte et le guidage fonctionnent exactement comme avant.

import { definirApp, app, toast, bus } from './contexte.js';
import { appel, session } from './api.js';
import { h, icone, vider, ajouter } from './outils.js';
import { toutFermer } from './navigation.js';
import { rendreConnexion } from './connexion.js';
import { rendreAccueil, oublierReserves } from './accueil.js';
import { fermerApercu } from './carte.js';
import { rendreMonProfil } from './profil.js';

const CLE_ONGLET = 'potes-onglet';
const ONGLETS = [
  { id: 'accueil', nom: 'Accueil', icone: 'accueil' },
  { id: 'carte', nom: 'Carte', icone: 'carte' },
  { id: 'profil', nom: 'Profil', icone: 'profil' },
];

let onglet = 'carte';
let ecran = null; // recouvre la carte quand l'onglet n'est pas « Carte »
const boutons = {};
const vues = {}; // accueil, profil : { el, rendu }

function construire() {
  const barre = h('nav', { id: 'onglets', 'aria-label': 'Sections' });
  for (const o of ONGLETS) {
    boutons[o.id] = h('button', { type: 'button', data: { onglet: o.id }, on: { click: () => allerOnglet(o.id) } }, icone(o.icone), h('span', { text: o.nom }));
    ajouter(barre, boutons[o.id]);
  }
  ecran = h('div', { id: 'potes-ecran', hidden: true });
  for (const id of ['accueil', 'profil']) {
    vues[id] = { el: h('section', { class: 'p-ecran', id: `p-${id}`, hidden: true }), rendu: null };
    ajouter(ecran, vues[id].el);
  }
  ajouter(document.body, ecran, barre);
}

/** Affiche un onglet. « carte » découvre simplement la carte, restée en place dessous. */
export function allerOnglet(id) {
  // Pendant le guidage, on reste sur la carte.
  if (app.state.navigating) id = 'carte';
  const deja = onglet === id && !ecran.hidden; // nouvel appui sur l'onglet affiché : retour en haut
  onglet = id;
  try {
    localStorage.setItem(CLE_ONGLET, id);
  } catch {}
  for (const o of ONGLETS) {
    boutons[o.id].classList.toggle('actif', o.id === id);
    if (o.id === id) boutons[o.id].setAttribute('aria-current', 'page');
    else boutons[o.id].removeAttribute('aria-current');
  }
  ecran.hidden = id === 'carte';
  document.body.classList.toggle('potes-couvre', id !== 'carte');
  for (const [nom, v] of Object.entries(vues)) v.el.hidden = nom !== id;
  if (id === 'carte') {
    // Les feuilles de la carte ont pu rester ouvertes sous l'écran : la carte se remet à jour.
    window.dispatchEvent(new Event('resize'));
    return;
  }
  app.closeSheets();
  rendre(id, deja);
}

// Dessine l'onglet : l'écran de connexion tant qu'on n'est pas connecté.
function rendre(id, deja = false) {
  const v = vues[id];
  const voulu = session.connecte ? id : 'connexion';
  if (v.rendu?.genre === voulu) {
    v.rendu.revenir?.(deja);
    return;
  }
  v.rendu?.quitter?.();
  vider(v.el);
  if (voulu === 'connexion') v.rendu = { genre: voulu, ...rendreConnexion(v.el) };
  else if (id === 'accueil') v.rendu = { genre: voulu, ...rendreAccueil(v.el) };
  else v.rendu = { genre: voulu, ...rendreMonProfil(v.el) };
}

function toutRedessiner() {
  for (const v of Object.values(vues)) {
    v.rendu?.quitter?.();
    v.rendu = null;
    vider(v.el);
  }
  if (onglet !== 'carte') rendre(onglet);
}

// Nom du groupe (titre de l'accueil, message d'invitation) : demandé au serveur
// quand un membre est connecté, puis gardé dans le téléphone.
function majGroupe() {
  appel('GET', '/etat').then((e) => {
    if (!e.nom) return;
    try {
      localStorage.setItem('potes-groupe', e.nom);
    } catch {}
    bus.emettre('groupe', e.nom);
  }).catch(() => {});
}

export function demarrer(a) {
  definirApp({ ...a, allerOnglet });
  construire();
  document.body.classList.add('potes');
  // Le panneau de la carte vient de changer de hauteur (il laisse la place aux onglets).
  window.dispatchEvent(new Event('resize'));

  // Guidage démarré (ou repris tout seul à l'ouverture) : la carte passe devant
  // et les onglets s'effacent (voir potes.css), pour laisser tout l'écran au guidage.
  new MutationObserver(() => {
    if (document.body.classList.contains('navigating') && onglet !== 'carte') {
      toutFermer();
      allerOnglet('carte');
    }
  }).observe(document.body, { attributes: true, attributeFilter: ['class'] });

  session.surChangement(async (raison) => {
    if (raison === 'moi') return void bus.emettre('moi', session.moi);
    // Fin de session : rien de ce compte ne reste affiché ni gardé dans le téléphone.
    if (raison !== 'ouverte') {
      oublierReserves();
      fermerApercu();
    }
    else majGroupe();
    await toutFermer();
    toutRedessiner();
    if (raison === 'expiree') toast('Session terminée : reconnecte-toi pour retrouver tes potes.', 6000);
  });

  if (session.connecte) majGroupe();

  // À l'ouverture : la carte, comme avant. On ne rouvre l'accueil ou le profil
  // que pour un membre connecté qui y était, qui a du réseau et aucun guidage à
  // reprendre : en montagne, sans réseau, c'est la carte qu'on veut tout de suite.
  let guidage = false;
  let dernier = null;
  try {
    guidage = !!localStorage.getItem('guidage');
    dernier = localStorage.getItem(CLE_ONGLET);
  } catch {}
  const social = dernier === 'accueil' || dernier === 'profil';
  const depart = social && session.connecte && navigator.onLine !== false && !guidage ? dernier : 'carte';
  allerOnglet(depart);
}
