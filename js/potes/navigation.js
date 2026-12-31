// Navigation de l'édition « potes » : onglets du bas, pages empilées
// (sortie, profil d'un membre, publication…), feuilles et visionneuse.
//
// Chaque page ou feuille ouverte ajoute une entrée à l'historique du
// navigateur : le bouton « retour » du téléphone la referme au lieu de
// quitter l'application.

import { h, icone } from './outils.js';

const pile = []; // { id, el, fermer }
let compteur = 0;

function empiler(el, apresFermeture) {
  const entree = { id: `${Date.now()}-${++compteur}`, el, apresFermeture };
  pile.push(entree);
  document.body.append(el);
  try {
    history.pushState({ potes: entree.id }, '');
  } catch {}
  return entree;
}

// La page repart en glissant, la feuille redescend ; l'élément quitte la page
// juste après. Rien ne peut plus y être touché pendant ce court instant.
const calme = window.matchMedia?.('(prefers-reduced-motion: reduce)');
function sortir(el) {
  if (calme?.matches || el.dataset.partie) return el.remove();
  el.classList.add(el.classList.contains('sheet') ? 'ferme' : 'p-sort');
  el.inert = true;
  el.setAttribute('aria-hidden', 'true');
  setTimeout(() => el.remove(), 240);
}

function depiler() {
  const e = pile.pop();
  if (!e) return;
  sortir(e.el);
  e.apresFermeture?.();
}

window.addEventListener('popstate', () => {
  // On referme tout ce qui est au-dessus de l'entrée d'historique retrouvée.
  const id = history.state?.potes;
  const i = pile.findIndex((e) => e.id === id);
  while (pile.length > i + 1) depiler();
});

// Recule de n entrées dans l'historique et attend que ce soit fait : ouvrir
// une page avant la fin du recul brouillerait l'ordre des entrées.
let recul = null; // recul en cours : un double appui ne doit pas refermer deux pages
function reculer(n) {
  if (recul) return recul;
  recul = new Promise((ok) => {
    const fin = () => {
      window.removeEventListener('popstate', fin);
      clearTimeout(minuterie);
      recul = null;
      ok();
    };
    const minuterie = setTimeout(fin, 600);
    window.addEventListener('popstate', fin);
    try {
      history.go(-n);
    } catch {
      fin();
    }
  });
  return recul;
}

/**
 * Referme la page ou la feuille du dessus (comme le bouton retour du
 * téléphone). La promesse est tenue une fois la page refermée : l'attendre
 * avant d'en ouvrir une autre.
 */
export function retour() {
  if (!pile.length) return Promise.resolve();
  if (history.state?.potes === pile[pile.length - 1].id) return reculer(1);
  depiler(); // historique indisponible : on referme quand même
  return Promise.resolve();
}

/** Referme toutes les pages et feuilles ouvertes (changement d'onglet, déconnexion). */
export function toutFermer() {
  if (!pile.length) return Promise.resolve();
  const n = pile.length;
  const suivi = history.state?.potes === pile[n - 1].id;
  while (pile.length) depiler();
  return suivi ? reculer(n) : Promise.resolve();
}

export const pagesOuvertes = () => pile.length;

/**
 * Page plein écran avec un bandeau (retour, titre, actions).
 * Retourne { el, corps, actions, titre(t), fermer() } ; la page s'affiche tout de suite.
 */
export function ouvrirPage(titre, { classe = '', apresFermeture } = {}) {
  const t = h('h2', { text: titre });
  const actions = h('div', { class: 'p-entete-actions' });
  const corps = h('div', { class: 'p-corps' });
  const el = h('section', { class: `p-page ${classe}`.trim() },
    h('header', { class: 'p-entete' },
      h('button', { class: 'p-retour', 'aria-label': 'Retour', on: { click: () => retour() } }, icone('retour')),
      t,
      actions,
    ),
    corps,
  );
  const entree = empiler(el, apresFermeture);
  return {
    el, corps, actions,
    titre: (texte) => (t.textContent = texte),
    get ouverte() {
      return pile.includes(entree);
    },
    fermer() {
      // Seulement si c'est bien elle qui est au-dessus.
      return pile[pile.length - 1] === entree ? retour() : Promise.resolve();
    },
  };
}

/**
 * Feuille qui monte du bas, comme celles de la carte (mêmes classes CSS).
 * Retourne { el, corps, fermer() }.
 */
export function ouvrirFeuille(titre, { haute = false } = {}) {
  const corps = h('div', { class: 'p-feuille-corps' });
  const el = h('div', { class: 'sheet p-feuille', role: 'dialog', 'aria-modal': 'true', 'aria-label': titre },
    h('div', { class: `sheet-body${haute ? ' tall' : ''}`, tabindex: '-1' },
      h('header', null, h('h2', { text: titre }), h('button', { class: 'close', 'aria-label': 'Fermer', on: { click: () => retour() } }, '×')),
      corps,
    ),
  );
  el.addEventListener('click', (e) => {
    if (e.target === el) retour();
  });
  tirette(el);
  const entree = empiler(el);
  return {
    el, corps,
    fermer() {
      return pile[pile.length - 1] === entree ? retour() : Promise.resolve();
    },
  };
}

// Tirer l'en-tête d'une feuille vers le bas la referme ; relâcher trop tôt la remet en place.
function tirette(feuille) {
  const corps = feuille.querySelector('.sheet-body');
  const tete = feuille.querySelector('header');
  let y0 = null;
  let t0 = 0;
  let dy = 0;
  tete.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button, a, input, select')) return;
    y0 = e.clientY;
    t0 = e.timeStamp;
    dy = 0;
    corps.style.transition = 'none';
    tete.setPointerCapture?.(e.pointerId);
  });
  tete.addEventListener('pointermove', (e) => {
    if (y0 == null) return;
    dy = Math.max(0, e.clientY - y0);
    corps.style.transform = `translateY(${dy}px)`;
  });
  const lache = (e) => {
    if (y0 == null) return;
    const vitesse = dy / Math.max(1, e.timeStamp - t0);
    y0 = null;
    const ferme = e.type === 'pointerup' && (dy > 120 || (dy > 30 && vitesse > 0.6));
    corps.style.transition = ferme ? 'transform .2s ease-in' : 'transform .3s cubic-bezier(.32, .72, 0, 1)';
    corps.style.transform = ferme ? 'translateY(100%)' : '';
    if (!ferme) return;
    feuille.style.transition = 'background-color .2s';
    feuille.style.backgroundColor = 'rgba(0, 0, 0, 0)';
    feuille.style.pointerEvents = 'none';
    setTimeout(() => {
      feuille.dataset.partie = '1'; // déjà descendue : pas de seconde animation
      if (pile[pile.length - 1]?.el === feuille) retour();
    }, 200);
  };
  tete.addEventListener('pointerup', lache);
  tete.addEventListener('pointercancel', lache);
}

/** Photo en grand : un appui la referme. */
export function ouvrirVisionneuse(url, legende) {
  const el = h('div', { class: 'p-visionneuse', role: 'dialog', 'aria-label': 'Photo', on: { click: () => retour() } },
    h('img', { src: url, alt: legende || 'Photo de la sortie' }),
    legende ? h('p', { text: legende }) : null,
    h('button', { class: 'close', 'aria-label': 'Fermer' }, '×'),
  );
  empiler(el);
}
