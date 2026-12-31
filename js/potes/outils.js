// Petits outils communs aux écrans des potes : construction du DOM, icônes,
// mise en forme des nombres et des dates, avatars.
//
// Règle de sécurité : tout texte venu d'un membre (nom, titre, note,
// commentaire, légende…) est inséré comme TEXTE par `h()`, jamais comme HTML.

import { image, cheminAvatar } from './api.js';

/**
 * Crée un élément. attrs : class, text, hidden, disabled, on: { click… },
 * data: { … }, et tout autre attribut HTML. Les enfants sont des éléments ou
 * des textes (insérés comme texte).
 */
export function h(tag, attrs, ...enfants) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k === 'on') for (const [evt, f] of Object.entries(v)) e.addEventListener(evt, f);
    else if (k === 'data') Object.assign(e.dataset, v);
    else if (k === 'value') e.value = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of enfants.flat()) if (c != null && c !== false) e.append(c);
  return e;
}

/** Comme element.append(), mais ignore null et false : pratique pour les morceaux facultatifs. */
export function ajouter(parent, ...enfants) {
  for (const c of enfants.flat()) if (c != null && c !== false) parent.append(c);
  return parent;
}

export function vider(e) {
  while (e.firstChild) e.firstChild.remove();
  return e;
}

// Icônes au trait, dans le style de celles de la carte. Les tracés sont des
// constantes de ce fichier : rien ne vient de l'extérieur.
const TRACES = {
  accueil: 'M4 11 12 4l8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1Z',
  carte: 'M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2Zm0 0v14m6-12v14',
  profil: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-8 9c0-4 3.6-6 8-6s8 2 8 6',
  cham: 'M3 20 9.5 8l3.5 6 2.5-4L21 20ZM9.5 8 8 4.5M9.5 8l1.8-3',
  bulle: 'M4 5h16v11H9l-5 4Z',
  plus: 'M12 5v14M5 12h14',
  retour: 'M15 5l-7 7 7 7',
  photo: 'M4 7h3l2-3h6l2 3h3v12H4Zm8 9a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z',
  membres: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm-7 9c0-3.5 3-5.5 7-5.5s7 2 7 5.5m0-9a3 3 0 1 0 0-6m2 15c0-2.5-.8-4-2.5-5',
  reglages: 'M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm8-3.5 2-1.5-2-3.5-2.4 1a7 7 0 0 0-1.7-1L15.5 4h-4l-.4 2.5a7 7 0 0 0-1.7 1l-2.4-1-2 3.5L7 11.5v1l-2 1.5 2 3.5 2.4-1a7 7 0 0 0 1.7 1l.4 2.5h4l.4-2.5a7 7 0 0 0 1.7-1l2.4 1 2-3.5-2-1.5Z',
  position: 'M12 21s7-6.2 7-11.5a7 7 0 1 0-14 0C5 14.8 12 21 12 21Zm0-9a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z',
  drapeau: 'M5 21V4h11l-1.5 4L16 12H5',
  poubelle: 'M5 7h14M10 7V4h4v3m-7 0 1 13h8l1-13',
  crayon: 'M4 20h4L19 9l-4-4L4 16Zm9-13 4 4',
  partage: 'M12 3v12M8 7l4-4 4 4M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1',
  horsLigne: 'M3 3l18 18M8.5 16.5a5 5 0 0 1 7 0M5 13a10 10 0 0 1 4-2.6m4-.4a10 10 0 0 1 6 3M2 9.5a15 15 0 0 1 4.5-3m4-1.3A15 15 0 0 1 22 9.5M12 20h.01',
  signet: 'M6 4h12v17l-6-4-6 4Z',
  bouclier: 'M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6Z',
};

export function icone(nom, classe = '') {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', `p-ico ${classe}`.trim());
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', TRACES[nom] || '');
  svg.append(p);
  return svg;
}

// ------------------------------------------------------------ Mise en forme

export const ACTIVITES = {
  ski_rando: 'Ski de rando',
  raquettes: 'Raquettes',
  alpinisme: 'Alpinisme',
  randonnee: 'Randonnée',
  ski_alpinisme: 'Ski-alpinisme',
  cascade_glace: 'Cascade de glace',
  escalade: 'Escalade',
  trail: 'Trail',
  autre: 'Autre',
};

export const CONDITIONS = {
  excellent: 'Excellentes',
  good: 'Bonnes',
  average: 'Moyennes',
  poor: 'Médiocres',
  awful: 'Mauvaises',
};

const nb = (n) => Math.round(n).toLocaleString('fr-FR').replace(/\u202f/g, '\u00a0');

// Une décimale jusqu'à 100 km : pour une sortie, « 12,4 km » en dit plus que « 12 km ».
export const fmtKm = (m) => (m >= 99950 ? `${nb(m / 1000)} km` : m >= 1000 ? `${(m / 1000).toFixed(1).replace('.', ',')} km` : `${Math.round(m)} m`);
export const fmtM = (m) => `${nb(m)} m`;
export function fmtDuree(s) {
  const min = Math.max(0, Math.round(s / 60));
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`;
}

/** Date locale « AAAA-MM-JJ » d'un instant. */
export function jourLocal(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** « 2026-12-28 » -> « 28 déc. 2026 » (« aujourd'hui », « hier » pour les plus récentes). */
export function fmtJour(iso) {
  if (!iso) return '';
  const [a, m, j] = iso.split('-').map(Number);
  const d = new Date(a, m - 1, j, 12);
  const ecart = Math.round((new Date(jourLocal() + 'T12:00').getTime() - d.getTime()) / 86400000);
  if (ecart === 0) return "aujourd'hui";
  if (ecart === 1) return 'hier';
  return d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Horodatage ISO -> « 30 déc. à 18:42 ». */
export function fmtMoment(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const jour = d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
  return `${jour} à ${d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`;
}

export const pluriel = (n, un, plusieurs) => `${n} ${n > 1 ? plusieurs : un}`;

// ------------------------------------------------------------------ Avatar

const TEINTES = ['#ff7a3d', '#17a05d', '#1a6fd8', '#c2409a', '#8f6bff', '#d99a00', '#0f9aa8'];

/** Pastille ronde : la photo de profil si le membre en a une, sinon ses initiales. */
export function avatar(m, classe = '') {
  const nom = m.nom || m.identifiant || '?';
  const mots = nom.trim().split(/\s+/);
  const initiales = ((mots[0]?.[0] || '') + (mots.length > 1 ? mots[mots.length - 1][0] : '')).toUpperCase() || '?';
  let somme = 0;
  for (const c of m.identifiant || nom) somme = (somme * 31 + c.charCodeAt(0)) % 997;
  const e = h('span', { class: `p-avatar ${classe}`.trim(), 'aria-hidden': 'true' }, initiales);
  e.style.background = TEINTES[somme % TEINTES.length];
  if (m.avatar) {
    image(cheminAvatar(m)).then((url) => {
      if (!url) return;
      const img = h('img', { alt: '', src: url });
      e.textContent = '';
      e.append(img);
    });
  }
  return e;
}

/** Forme commune « membre » à partir des champs auteur… d'une sortie ou d'un commentaire. */
export const auteurDe = (o) => ({ identifiant: o.auteur, nom: o.auteurNom, avatar: o.auteurAvatar, avatarV: o.auteurAvatarV });

// ----------------------------------------------------------------- Boutons

/**
 * Action à confirmer par un second appui (les boîtes de confirmation du
 * navigateur ne s'affichent pas toujours dans une application installée).
 */
export function confirmer(bouton, action, texte = 'Appuie encore pour confirmer') {
  let arme = 0;
  let initial = null;
  bouton.addEventListener('click', async () => {
    if (Date.now() - arme > 4000) {
      arme = Date.now();
      initial = bouton.textContent;
      bouton.textContent = texte;
      bouton.classList.add('p-arme');
      setTimeout(() => {
        if (arme && Date.now() - arme >= 3900) {
          arme = 0;
          bouton.textContent = initial;
          bouton.classList.remove('p-arme');
        }
      }, 4000);
      return;
    }
    arme = 0;
    bouton.textContent = initial;
    bouton.classList.remove('p-arme');
    await action();
  });
  return bouton;
}

/** Pendant une action réseau : bouton grisé, pour éviter les doubles envois. */
export async function occupe(bouton, action) {
  if (bouton.disabled) return undefined;
  bouton.disabled = true;
  try {
    return await action();
  } finally {
    bouton.disabled = false;
  }
}

/** Charge des images dès qu'elles approchent de l'écran (photos, mini-cartes). */
const veille = 'IntersectionObserver' in window
  ? new IntersectionObserver((entrees) => {
      for (const en of entrees) {
        if (!en.isIntersecting) continue;
        veille.unobserve(en.target);
        const f = en.target.__charger;
        en.target.__charger = null;
        f?.();
      }
    }, { rootMargin: '300px' })
  : null;

export function auBesoin(element, charger) {
  if (!veille) return void charger();
  element.__charger = charger;
  veille.observe(element);
}
