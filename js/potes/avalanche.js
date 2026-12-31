// Bulletin d'avalanche du massif où l'on se trouve, sur l'accueil.
//
// Le massif vient de la position GPS (à défaut, du centre de la carte) et des
// contours officiels de Météo-France. Le dernier bulletin lu est gardé dans le
// téléphone pour le revoir sans réseau ; l'affichage signale toujours un bulletin
// dont la validité est passée. Tant qu'aucun bulletin n'a pu être lu, rien ne s'affiche.
import { app } from './contexte.js';
import { ouvrirPage } from './navigation.js';
import { vider } from './outils.js';
import { BRA_URL } from './config.js';
import { massifAt, braValide } from '../bra.js';
import { braCarte, braDetail } from '../bra-vue.js';

const CLE = 'potes-bra';
const RELIRE_MS = 20 * 60 * 1000; // un bulletin valable est relu au plus toutes les 20 minutes
const REESSAI_MS = 60 * 1000;

let massifs = null;
async function contours() {
  if (!massifs) massifs = (await (await fetch('donnees/massifs-bra.json')).json()).massifs;
  return massifs;
}
function garde(id) {
  try {
    const g = JSON.parse(localStorage.getItem(CLE) || 'null');
    return g && g.id === id && g.bra ? g : null;
  } catch {
    return null;
  }
}
// Un fichier mal formé ne doit jamais s'afficher comme un bulletin.
function plausible(b, id) {
  return !!b && b.massif?.id === id && typeof b.emis === 'string' && typeof b.valide === 'string'
    && Number.isInteger(b.risque?.max) && b.risque.max >= 1 && b.risque.max <= 5
    && Number.isInteger(b.risque?.bas?.niveau) && Array.isArray(b.pentes) && !!b.stabilite && !!b.neigeFraiche && !!b.enneigement && !!b.meteo;
}

function ouSuisJe() {
  const p = app.state?.pos;
  if (p && Number.isFinite(p.lat)) return { lat: p.lat, lon: p.lon };
  try {
    const c = app.map.getCenter();
    return { lat: c.lat, lon: c.lng };
  } catch {
    return null;
  }
}

/** Remplit `el` (caché tant qu'il n'y a rien à montrer). Retourne { rafraichir() }. */
export function brancherBulletin(el) {
  let montre = null; // identifiant + date d'émission + validité de ce qui est affiché
  let dernierEssai = 0;
  let enCours = false;

  function peindre(bra) {
    const cle = `${bra.massif.id}|${bra.emis}|${braValide(bra)}`;
    if (cle === montre) return;
    montre = cle;
    vider(el);
    el.append(braCarte(bra, {
      onOpen() {
        const page = ouvrirPage(`Avalanche · ${bra.massif.nom}`, { classe: 'p-bra' });
        page.corps.append(braDetail(bra));
      },
    }));
    el.hidden = false;
  }
  function cacher() {
    montre = null;
    vider(el);
    el.hidden = true;
  }

  async function rafraichir() {
    if (enCours) return;
    enCours = true;
    try {
      const ou = ouSuisJe();
      const m = ou ? massifAt(await contours(), ou.lat, ou.lon) : null;
      if (!m) return void cacher(); // hors des massifs couverts par un bulletin
      const g = garde(m.id);
      if (g) peindre(g.bra);
      else cacher();
      const frais = g && braValide(g.bra) && Date.now() - g.lu < RELIRE_MS;
      if (frais || !navigator.onLine || Date.now() - dernierEssai < REESSAI_MS) return;
      dernierEssai = Date.now();
      const r = await fetch(`${BRA_URL}/${m.id}.json`, { cache: 'no-store', signal: AbortSignal.timeout(12000) });
      if (!r.ok) return; // pas encore publié : on garde ce qu'on a
      const bra = await r.json();
      if (!plausible(bra, m.id)) return;
      try {
        localStorage.setItem(CLE, JSON.stringify({ id: m.id, lu: Date.now(), bra }));
      } catch {}
      peindre(bra);
    } catch {
      // Pas de réseau ou réponse illisible : le bulletin gardé reste affiché, avec ses dates.
    } finally {
      enCours = false;
    }
  }
  return { rafraichir };
}
