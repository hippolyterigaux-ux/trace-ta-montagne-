// Liste de sorties sous forme de cartes (fil d'accueil, onglet « Sorties » d'un
// profil), chargée page par page à mesure qu'on descend.

import { appel, image, cheminPhoto } from './api.js';
import { bus, toast } from './contexte.js';
import { h, icone, avatar, auteurDe, ACTIVITES, fmtKm, fmtM, fmtDuree, fmtJour, auBesoin, occupe, vider, ajouter } from './outils.js';
import { miniCarte } from './trace.js';
import { ouvrirSortie } from './sortie.js';
import { ouvrirProfil } from './profil.js';

/** Bouton « cham » avec son compteur. surChange({chams, chamMoi}) après la réponse du serveur. */
export function boutonCham(sortie, surChange) {
  const compte = h('span');
  const b = h('button', { type: 'button', class: 'p-cham' }, icone('cham'), compte);
  const peindre = () => {
    b.classList.toggle('donne', !!sortie.chamMoi);
    b.setAttribute('aria-pressed', sortie.chamMoi ? 'true' : 'false');
    b.setAttribute('aria-label', sortie.chamMoi ? 'Retirer mon cham' : 'Donner un cham');
    compte.textContent = sortie.chams > 0 ? `${sortie.chams} cham${sortie.chams > 1 ? 's' : ''}` : 'Cham';
  };
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    occupe(b, async () => {
      try {
        const r = await appel(sortie.chamMoi ? 'DELETE' : 'POST', `/sorties/${sortie.id}/cham`);
        Object.assign(sortie, r);
        peindre();
        surChange?.(r);
        bus.emettre('sortie', sortie);
      } catch (err) {
        toast(err.reseau ? `${err.message} Le cham attendra le retour du réseau.` : err.message);
      }
    });
  });
  peindre();
  b.peindre = peindre;
  return b;
}

/** Les trois chiffres d'une sortie : D+, distance, durée (seulement ceux qui existent). */
function chiffres(s) {
  const cases = [];
  if (s.denivele != null) cases.push(['D+', fmtM(s.denivele)]);
  if (s.distance != null) cases.push(['Distance', fmtKm(s.distance)]);
  if (s.duree != null) cases.push(['Durée', fmtDuree(s.duree)]);
  if (!cases.length) return null;
  return h('div', { class: 'p-chiffres' }, cases.map(([nom, v]) => h('div', null, h('b', { text: v }), h('span', { text: nom }))));
}

/** Photo d'une sortie, chargée quand elle approche de l'écran. */
export function photo(sortieId, p, classe = '') {
  const boite = h('div', { class: `p-photo ${classe}`.trim() });
  auBesoin(boite, async () => {
    const url = await image(cheminPhoto(sortieId, p.id));
    if (url) ajouter(boite, h('img', { src: url, alt: p.legende || 'Photo de la sortie' }));
    else boite.classList.add('absente');
  });
  return boite;
}

// Champs d'un résumé de sortie (ceux que renvoie la liste du serveur).
const CHAMPS_RESUME = ['id', 'auteur', 'auteurNom', 'auteurAvatar', 'auteurAvatarV', 'titre', 'date', 'activite', 'itineraire',
  'denivele', 'denivelePerdu', 'altMax', 'distance', 'duree', 'conditions', 'note', 'nbPoints', 'bbox', 'apercu', 'cree', 'modifie',
  'nbCommentaires', 'photos', 'nbPhotos', 'chams', 'chamMoi', 'aFaire'];

/** Ne garde d'une sortie complète que son résumé (sans la trace ni les commentaires). */
export function resumeDe(sortie) {
  const r = {};
  for (const c of CHAMPS_RESUME) if (c in sortie) r[c] = sortie[c];
  return r;
}

export function carteSortie(s) {
  const el = h('article', { class: 'p-carte-sortie', tabindex: 0, role: 'link', 'aria-label': `Sortie : ${s.titre}` });
  let cham = null;
  let nbCommentaires = null;
  let dessine = '';
  // Ce qui, en changeant, oblige à redessiner la carte (le reste se met à jour sur place).
  const empreinte = () => JSON.stringify([s.titre, s.date, s.activite, s.itineraire, s.denivele, s.distance, s.duree, s.nbPhotos, s.photos?.[0]?.id, s.nbPoints, s.modifie, s.auteurNom, s.auteurAvatarV]);
  const peindre = () => {
    vider(el);
    dessine = empreinte();
    const auteur = auteurDe(s);
    const media = [];
    if (s.photos?.length) media.push(photo(s.id, s.photos[0]));
    if (s.apercu) media.push(miniCarte(s.apercu, s.bbox));
    cham = boutonCham(s);
    nbCommentaires = h('span', { text: String(s.nbCommentaires) });
    ajouter(el,
      h('header', null,
        h('button', { type: 'button', class: 'p-auteur', on: { click: (e) => { e.stopPropagation(); ouvrirProfil(s.auteur); } } },
          avatar(auteur),
          h('span', null, h('b', { text: s.auteurNom }), h('small', { text: fmtJour(s.date) })),
        ),
        h('span', { class: 'p-puce', text: ACTIVITES[s.activite] || 'Sortie' }),
      ),
      h('h3', { text: s.titre }),
      s.itineraire ? h('p', { class: 'p-itineraire', text: s.itineraire }) : null,
      media.length ? h('div', { class: `p-media${media.length > 1 ? ' deux' : ''}` }, media) : null,
      chiffres(s),
      h('footer', null,
        cham,
        h('span', { class: 'p-compteur', title: 'Commentaires' }, icone('bulle'), nbCommentaires),
        s.nbPhotos > 1 ? h('span', { class: 'p-compteur', title: 'Photos' }, icone('photo'), String(s.nbPhotos)) : null,
      ),
    );
  };
  peindre();
  const ouvrir = () => ouvrirSortie(s.id, s);
  el.addEventListener('click', ouvrir);
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target === el) ouvrir();
  });
  return {
    el,
    maj(nouvelle) {
      if (nouvelle !== s) Object.assign(s, resumeDe(nouvelle));
      if (empreinte() !== dessine) return void peindre();
      cham.peindre();
      nbCommentaires.textContent = String(s.nbCommentaires);
    },
  };
}

/**
 * Fil de sorties. charger(avant) -> { sorties, suivant }. vide : texte affiché
 * s'il n'y a aucune sortie. Retourne { el, afficher(page), recharger(), detruire() }.
 */
export function creerFil({ charger, vide, surPremierePage, surErreur }) {
  const liste = h('div', { class: 'p-fil' });
  const fin = h('div', { class: 'p-fil-fin' });
  const el = h('div', null, liste, fin);
  const cartes = new Map();
  let suivant = null;
  let enCours = false;
  let numero = 0; // pour ignorer la réponse d'un chargement périmé

  const veille = 'IntersectionObserver' in window
    ? new IntersectionObserver((e) => {
        if (e.some((x) => x.isIntersecting)) suite();
      }, { rootMargin: '400px' })
    : null;

  function ajouterCartes(sorties) {
    for (const s of sorties) {
      if (cartes.has(s.id)) continue;
      const c = carteSortie(s);
      cartes.set(s.id, c);
      ajouter(liste, c.el);
    }
  }

  function pied() {
    vider(fin);
    veille?.disconnect();
    if (enCours) ajouter(fin, h('p', { class: 'p-attente', text: 'Chargement…' }));
    else if (suivant) {
      // Le bouton sert aussi de repère : arrivé près de lui, la suite se charge toute seule.
      const b = h('button', { type: 'button', class: 'secondary', text: 'Afficher la suite', on: { click: () => suite() } });
      ajouter(fin, b);
      veille?.observe(b);
    } else if (!cartes.size && vide) ajouter(fin, h('p', { class: 'p-vide', text: vide }));
  }

  /** Remplace le contenu par une première page (venue du serveur ou de la réserve locale). */
  function afficher(page) {
    numero++;
    vider(liste);
    cartes.clear();
    suivant = page.suivant || null;
    enCours = false;
    ajouterCartes(page.sorties);
    pied();
  }

  async function recharger() {
    const n = ++numero;
    enCours = true;
    if (!cartes.size) pied();
    try {
      const page = await charger(null);
      if (n !== numero) return;
      afficher(page);
      surPremierePage?.(page);
    } catch (err) {
      if (n !== numero) return;
      enCours = false;
      pied();
      surErreur?.(err, cartes.size > 0);
    }
  }

  async function suite() {
    if (enCours || !suivant) return;
    const n = numero;
    enCours = true;
    pied();
    try {
      const page = await charger(suivant);
      if (n !== numero) return;
      suivant = page.suivant || null;
      ajouterCartes(page.sorties);
    } catch (err) {
      if (n !== numero) return;
      // On garde le bouton « Afficher la suite » : il permet de réessayer.
      toast(err.reseau ? `${err.message} La suite du fil attendra.` : err.message);
      enCours = false;
      vider(fin);
      ajouter(fin, h('button', { type: 'button', class: 'secondary', text: 'Afficher la suite', on: { click: () => suite() } }));
      return;
    }
    enCours = false;
    pied();
  }

  const arrets = [
    bus.sur('sortie', (s) => cartes.get(s.id)?.maj(s)),
    bus.sur('sortie-supprimee', (id) => {
      cartes.get(id)?.el.remove();
      cartes.delete(id);
      pied();
    }),
  ];

  return {
    el, afficher, recharger,
    get nombre() {
      return cartes.size;
    },
    detruire() {
      numero++;
      veille?.disconnect();
      arrets.forEach((f) => f());
    },
  };
}
