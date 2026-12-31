// Bulletin d'estimation du risque d'avalanche (BRA) de Météo-France :
// lecture du fichier XML officiel et mise en forme pour l'application.
// Rien n'est reformulé ni recalculé : les textes et les indices sont ceux du
// prévisionniste (Licence Ouverte 2.0, source : Météo-France).

const ORIENTATIONS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
export const NIVEAUX = { 1: 'Faible', 2: 'Limité', 3: 'Marqué', 4: 'Fort', 5: 'Très fort' };

function decodeEntities(s) {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, '&');
}
function attrs(tag) {
  const out = {};
  for (const m of tag.matchAll(/([A-Za-z_][\w:.-]*)\s*=\s*"([^"]*)"/g)) out[m[1]] = decodeEntities(m[2]);
  return out;
}
/** Première balise ouvrante `<NOM ...>` ; retourne ses attributs ou null. */
function open(xml, name) {
  const m = xml.match(new RegExp(`<${name}(\\s[^>]*)?/?>`));
  return m ? attrs(m[1] || '') : null;
}
/** Contenu texte de `<NOM>…</NOM>` (CDATA ou non), ou ''. */
function text(xml, name) {
  const m = xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`));
  if (!m) return '';
  const cd = m[1].match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/);
  return (cd ? cd[1] : decodeEntities(m[1].replace(/<[^>]+>/g, ''))).trim();
}
function block(xml, name) {
  const m = xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`));
  return m ? m[1] : '';
}
const niveau = (v) => { const n = Number(v); return Number.isInteger(n) && n >= 1 && n <= 5 ? n : null; };
const entier = (v) => (v === '' || v == null || !Number.isFinite(Number(v)) ? null : Number(v));

/**
 * Lit un bulletin. Lève une erreur si le fichier n'est pas un BRA lisible :
 * mieux vaut « bulletin indisponible » qu'un bulletin mal compris.
 * Les dates du fichier sont à l'heure de Paris, sans décalage indiqué.
 */
export function parseBra(xml) {
  const root = open(xml, 'BULLETINS_NEIGE_AVALANCHE');
  if (!root || root.TYPEBULLETIN !== 'BRA') throw new Error("ce fichier n'est pas un bulletin d'avalanche");
  const r = open(xml, 'RISQUE');
  if (!r) throw new Error('bulletin sans indice de risque');
  const max = niveau(r.RISQUEMAXI);
  const bas = niveau(r.RISQUE1);
  if (!max || !bas) throw new Error('indice de risque illisible');
  const haut = niveau(r.RISQUE2);
  const date = (v) => (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(v || '') ? v : null);
  const emis = date(root.DATEBULLETIN);
  const valide = date(root.DATEVALIDITE);
  if (!emis || !valide) throw new Error('dates du bulletin illisibles');

  const pente = open(xml, 'PENTE') || {};
  const stab = block(xml, 'STABILITE');
  const sat = open(stab, 'SitAvalTyp') || {};
  const ens = open(xml, 'ENNEIGEMENT') || {};
  // Le premier bloc seulement : le fichier en répète un second, historique, plus bas.
  const fraiche = [...block(xml, 'NEIGEFRAICHE').matchAll(/<NEIGE24H\s([^>]*)\/?>/g)].map((m) => attrs(m[1])).map((a) => ({ date: date(a.DATE), min: entier(a.SS24Min), max: entier(a.SS24Max) })).filter((x) => x.date);
  const meteo = [...block(xml, 'METEO').matchAll(/<ECHEANCE\s([^>]*)\/?>/g)].map((m) => attrs(m[1])).map((a) => ({
    date: date(a.DATE), iso0: entier(a.ISO0), pluieNeige: entier(a.PLUIENEIGE), vent2000: entier(a.FF1), dir2000: a.DD1 || null, vent3000: entier(a.FF2), dir3000: a.DD2 || null,
  })).filter((x) => x.date);

  return {
    massif: { id: Number(root.ID), nom: root.MASSIF },
    emis, valide, diffuse: date(root.DATEDIFFUSION), amende: root.AMENDEMENT === 'true',
    risque: {
      max,
      // Un seul indice pour tout le massif quand « altitude » est vide.
      altitude: entier(r.ALTITUDE),
      bas: { niveau: bas, evolution: niveau(r.EVOLURISQUE1), zone: r.LOC1 || null },
      haut: haut ? { niveau: haut, evolution: niveau(r.EVOLURISQUE2), zone: r.LOC2 || null } : null,
      commentaire: r.COMMENTAIRE || '',
    },
    pentes: ORIENTATIONS.filter((o) => pente[o] === 'true'),
    pentesCommentaire: pente.COMMENTAIRE || '',
    resume: text(xml, 'RESUME'),
    naturel: text(xml, 'NATUREL'),
    accidentel: text(xml, 'ACCIDENTEL'),
    avis: text(xml, 'AVIS'),
    demain: niveau(r.RISQUEMAXIJ2) ? { max: niveau(r.RISQUEMAXIJ2), date: date(r.DATE_RISQUE_J2), titre: text(xml, 'RisqueJ2'), commentaire: text(xml, 'CommentaireRisqueJ2') } : null,
    stabilite: { titre: text(stab, 'TITRE'), texte: text(stab, 'TEXTESANSTITRE') || text(stab, 'TEXTE'), situations: [sat.SAT1, sat.SAT2].map(entier).filter((x) => x) },
    qualite: text(block(xml, 'QUALITE'), 'TEXTE'),
    enneigement: { limiteNord: entier(ens.LimiteNord), limiteSud: entier(ens.LimiteSud), niveaux: [...xml.matchAll(/<NIVEAU\s([^>]*)\/?>/g)].map((m) => attrs(m[1])).map((a) => ({ alti: entier(a.ALTI), nord: entier(a.N), sud: entier(a.S) })).filter((x) => x.alti) },
    neigeFraiche: { altitude: entier((open(xml, 'NEIGEFRAICHE') || {}).ALTITUDESS), jours: fraiche },
    meteo: { commentaire: text(block(xml, 'METEO'), 'COMMENTAIRE'), echeances: meteo },
    source: 'Météo-France',
  };
}

/** Instant (ms) d'une date du bulletin, donnée à l'heure de Paris. */
export function parisMs(local) {
  const [d, t] = local.split('T');
  const [Y, M, D] = d.split('-').map(Number);
  const [h, m, s] = t.split(':').map(Number);
  const utc = Date.UTC(Y, M - 1, D, h, m, s);
  // Décalage de Paris à cette date (1 h l'hiver, 2 h l'été), lu dans le fuseau lui-même.
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(utc));
  const g = (k) => Number(parts.find((p) => p.type === k).value);
  const shown = Date.UTC(g('year'), g('month') - 1, g('day'), g('hour') % 24, g('minute'), g('second'));
  return utc - (shown - utc);
}

/** Le bulletin est-il encore valable à l'instant donné ? Jamais de bulletin périmé présenté comme actuel. */
export function braValide(bra, now = Date.now()) {
  return !!bra && now <= parisMs(bra.valide) && now >= parisMs(bra.emis) - 3600e3;
}

/** Massif contenant un point, d'après les contours officiels (donnees/massifs-bra.json). */
export function massifAt(massifs, lat, lon) {
  const inRing = (ring) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };
  for (const m of massifs) {
    for (const poly of m.polys) {
      if (inRing(poly[0]) && !poly.slice(1).some(inRing)) return m;
    }
  }
  return null;
}
