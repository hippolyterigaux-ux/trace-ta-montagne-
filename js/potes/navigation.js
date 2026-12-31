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

function depiler() {
  const e = pile.pop();
  if (!e) return;
  e.el.remove();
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
  const el = h('div', { class: 'sheet p-feuille' },
    h('div', { class: `sheet-body${haute ? ' tall' : ''}` },
      h('header', null, h('h2', { text: titre }), h('button', { class: 'close', 'aria-label': 'Fermer', on: { click: () => retour() } }, '×')),
      corps,
    ),
  );
  el.addEventListener('click', (e) => {
    if (e.target === el) retour();
  });
  const entree = empiler(el);
  return {
    el, corps,
    fermer() {
      return pile[pile.length - 1] === entree ? retour() : Promise.resolve();
    },
  };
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
