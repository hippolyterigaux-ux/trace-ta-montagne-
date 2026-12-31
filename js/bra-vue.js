// Affichage du bulletin d'estimation du risque d'avalanche (BRA).
// Les textes sont ceux de Météo-France, repris mot pour mot ; seul l'habillage est
// de l'appli. Un bulletin dont la validité est passée est toujours signalé comme tel.
import { NIVEAUX, braValide } from './bra.js';

// Couleurs de l'échelle européenne de risque d'avalanche.
const COULEUR = { 1: '#ccff66', 2: '#ffff00', 3: '#ff9900', 4: '#ff0000', 5: '#a50021' };
const SOMBRE = { 1: true, 2: true, 3: true };
const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const ROSE = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const ROSE_FR = { N: 'nord', NE: 'nord-est', E: 'est', SE: 'sud-est', S: 'sud', SW: 'sud-ouest', W: 'ouest', NW: 'nord-ouest' };

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}
/** « jeudi 31 décembre, 18 h » à partir d'une date du bulletin (heure de Paris). */
export function dateBra(local, { heure = true } = {}) {
  const [d, t] = local.split('T');
  const [Y, M, D] = d.split('-').map(Number);
  const jour = JOURS[new Date(Date.UTC(Y, M - 1, D)).getUTCDay()];
  const [h, m] = t.split(':').map(Number);
  const hh = m ? `${h} h ${String(m).padStart(2, '0')}` : `${h} h`;
  return `${jour} ${D === 1 ? '1er' : D} ${MOIS[M - 1]}${heure ? `, ${hh}` : ''}`;
}
function pastille(niveau, grand) {
  const p = el('span', `bra-niv${grand ? ' grand' : ''}`, String(niveau));
  p.style.background = COULEUR[niveau];
  p.style.color = SOMBRE[niveau] ? '#1b1b1b' : '#fff';
  p.setAttribute('aria-label', `Risque ${niveau} sur 5, ${NIVEAUX[niveau].toLowerCase()}`);
  return p;
}
const zoneTexte = (z) => (/^<\s*(\d+)/.test(z || '') ? `En dessous de ${RegExp.$1} m` : /^>\s*(\d+)/.test(z || '') ? `Au-dessus de ${RegExp.$1} m` : 'Tout le massif');

function lignesRisque(bra) {
  const box = el('div', 'bra-risques');
  const ligne = (r, titre) => {
    const li = el('div', 'bra-risque');
    li.append(pastille(r.niveau, true));
    const tx = el('div');
    tx.append(el('b', '', titre), el('span', '', `${NIVEAUX[r.niveau]}${r.evolution ? `, puis ${NIVEAUX[r.evolution].toLowerCase()} (${r.evolution}) en cours de journée` : ''}`));
    li.append(tx);
    return li;
  };
  // Le haut de la montagne d'abord, comme sur le pictogramme officiel.
  if (bra.risque.haut) box.append(ligne(bra.risque.haut, zoneTexte(bra.risque.haut.zone)), ligne(bra.risque.bas, zoneTexte(bra.risque.bas.zone)));
  else box.append(ligne(bra.risque.bas, 'Tout le massif'));
  return box;
}

function bandeau(bra, now) {
  const ok = braValide(bra, now);
  const b = el('p', `bra-validite${ok ? '' : ' perime'}`);
  b.textContent = ok
    ? `Valable jusqu'au ${dateBra(bra.valide)}.`
    : `Bulletin périmé : il valait jusqu'au ${dateBra(bra.valide)}. Le nouveau n'a pas encore pu être chargé : ne t'y fie pas.`;
  return b;
}
function source(bra) {
  const p = el('p', 'bra-source', `Source : Météo-France. Bulletin rédigé le ${dateBra(bra.emis)}${bra.amende ? ' (modifié depuis)' : ''}.`);
  return p;
}

/** Carte résumée : massif, indices, validité. `onOpen` ouvre le bulletin complet. */
export function braCarte(bra, { now = Date.now(), onOpen } = {}) {
  const ok = braValide(bra, now);
  const c = el(onOpen ? 'button' : 'div', `bra-carte${ok ? '' : ' perime'}`);
  if (onOpen) { c.type = 'button'; c.addEventListener('click', onOpen); }
  const tete = el('div', 'bra-tete');
  tete.append(el('span', 'bra-kicker', 'Bulletin avalanche'), el('b', '', bra.massif.nom));
  c.append(tete, lignesRisque(bra));
  if (bra.stabilite.titre) c.append(el('p', 'bra-titre', bra.stabilite.titre));
  c.append(bandeau(bra, now), source(bra));
  return c;
}

function rose(pentes) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '-60 -60 120 120');
  svg.setAttribute('class', 'bra-rose');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', pentes.length === 8 ? 'Toutes les orientations sont concernées' : `Orientations concernées : ${pentes.map((o) => ROSE_FR[o]).join(', ')}`);
  ROSE.forEach((o, i) => {
    const a0 = ((i * 45 - 22.5 - 90) * Math.PI) / 180;
    const a1 = ((i * 45 + 22.5 - 90) * Math.PI) / 180;
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('d', `M0 0 L${(44 * Math.cos(a0)).toFixed(1)} ${(44 * Math.sin(a0)).toFixed(1)} A44 44 0 0 1 ${(44 * Math.cos(a1)).toFixed(1)} ${(44 * Math.sin(a1)).toFixed(1)} Z`);
    p.setAttribute('class', pentes.includes(o) ? 'on' : 'off');
    svg.append(p);
    if (i % 2 === 0) {
      const t = document.createElementNS(NS, 'text');
      const am = ((i * 45 - 90) * Math.PI) / 180;
      t.setAttribute('x', (53 * Math.cos(am)).toFixed(1));
      t.setAttribute('y', (53 * Math.sin(am) + 4).toFixed(1));
      t.setAttribute('text-anchor', 'middle');
      t.textContent = { N: 'N', E: 'E', S: 'S', W: 'O' }[o];
      svg.append(t);
    }
  });
  return svg;
}
function bloc(titre, texte) {
  const f = document.createDocumentFragment();
  if (!texte) return f;
  f.append(el('h3', '', titre));
  // Les retours à la ligne du prévisionniste sont conservés.
  for (const para of texte.split(/\n\s*\n|\n/)) if (para.trim()) f.append(el('p', 'bra-texte', para.trim()));
  return f;
}

/** Bulletin complet. */
export function braDetail(bra, { now = Date.now() } = {}) {
  const f = el('div', 'bra-detail');
  f.append(bandeau(bra, now), lignesRisque(bra));
  if (bra.risque.commentaire) f.append(el('p', 'bra-texte', bra.risque.commentaire));
  if (bra.avis) f.append(bloc('Avis', bra.avis));

  f.append(el('h3', '', 'Pentes les plus dangereuses'));
  const pentes = el('div', 'bra-pentes');
  pentes.append(rose(bra.pentes), el('p', 'bra-texte', bra.pentes.length === 8 ? 'Toutes les orientations.' : bra.pentes.length ? `Orientations ${bra.pentes.map((o) => ROSE_FR[o]).join(', ')}.` : 'Aucune orientation signalée.'));
  f.append(pentes);
  if (bra.pentesCommentaire) f.append(el('p', 'bra-texte', bra.pentesCommentaire));

  f.append(bloc('Déclenchements par les skieurs', bra.accidentel), bloc('Départs spontanés', bra.naturel));
  if (bra.stabilite.texte) {
    f.append(el('h3', '', 'Stabilité du manteau neigeux'));
    if (bra.stabilite.titre) f.append(el('p', 'bra-titre', bra.stabilite.titre));
    for (const para of bra.stabilite.texte.split(/\n\s*\n|\n/)) if (para.trim()) f.append(el('p', 'bra-texte', para.trim()));
  }
  if (bra.demain) {
    f.append(el('h3', '', `Tendance${bra.demain.date ? ` pour ${dateBra(bra.demain.date, { heure: false })}` : ''}`));
    const d = el('div', 'bra-risque');
    d.append(pastille(bra.demain.max, true));
    const tx = el('div');
    tx.append(el('b', '', bra.demain.titre || `Indice maximal ${bra.demain.max}`), el('span', '', bra.demain.commentaire));
    d.append(tx);
    f.append(d);
  }
  // Dans l'ordre du calendrier (le fichier ne les donne pas toujours ainsi) ; −1 veut dire « pas de mesure ».
  const jours = bra.neigeFraiche.jours.filter((j) => j.max != null && j.max >= 0).sort((a, b) => a.date.localeCompare(b.date));
  if (jours.length) {
    f.append(el('h3', '', `Neige fraîche${bra.neigeFraiche.altitude ? ` à ${bra.neigeFraiche.altitude} m` : ''}`));
    const t = el('div', 'bra-neige');
    for (const j of jours.slice(-7)) {
      const c = el('div');
      c.append(el('span', '', dateBra(j.date, { heure: false }).split(' ').slice(0, 2).join(' ')), el('b', '', j.min != null && j.min !== j.max ? `${j.min} à ${j.max} cm` : `${j.max} cm`));
      t.append(c);
    }
    f.append(t);
  }
  const e = bra.enneigement;
  if (e.limiteNord != null || e.limiteSud != null) {
    f.append(el('h3', '', 'Enneigement'));
    f.append(el('p', 'bra-texte', `Limite skiable : ${e.limiteNord != null ? `${e.limiteNord} m en versant nord` : ''}${e.limiteNord != null && e.limiteSud != null ? ', ' : ''}${e.limiteSud != null ? `${e.limiteSud} m en versant sud` : ''}.`));
    if (e.niveaux.length) f.append(el('p', 'bra-texte', `Épaisseur : ${e.niveaux.map((n) => `${n.alti} m : ${n.nord ?? '–'} cm au nord, ${n.sud ?? '–'} cm au sud`).join(' ; ')}.`));
  }
  f.append(bloc('Qualité de la neige', bra.qualite), bloc('Météo', bra.meteo.commentaire));
  f.append(source(bra));
  const a = el('a', 'bra-lien', 'Bulletin officiel sur meteofrance.com');
  a.href = 'https://meteofrance.com/meteo-montagne';
  a.target = '_blank';
  a.rel = 'noopener';
  f.append(a);
  return f;
}
