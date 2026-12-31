// Met à jour les bulletins d'avalanche (BRA) de tous les massifs français.
//
//   MF_API_KEY=… node outils/bra-maj.mjs
//
// Lit l'API publique de Météo-France (clé personnelle, gratuite, à garder
// secrète : elle ne doit jamais se retrouver dans l'appli ni dans le dépôt),
// et écrit un fichier par massif dans donnees/bra/ (ou dans BRA_DIR). Un massif dont la lecture
// échoue garde son fichier précédent : l'appli vérifie elle-même les dates et
// n'affiche jamais un bulletin périmé comme actuel.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseBra } from '../js/bra.js';

const racine = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// BRA_DIR : dossier de sortie (la mise à jour automatique écrit dans une branche à part).
const dossier = path.resolve(process.env.BRA_DIR || path.join(racine, 'donnees', 'bra'));
const API = process.env.BRA_URL || 'https://public-api.meteofrance.fr/public/DPBRA/v1';
const cle = process.env.MF_API_KEY;
if (!cle) {
  console.error('Clé absente : définir MF_API_KEY (clé « API Key » du portail portail-api.meteofrance.fr).');
  process.exit(2);
}
const massifs = JSON.parse(fs.readFileSync(path.join(racine, 'donnees', 'massifs-bra.json'), 'utf8')).massifs;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

async function lire(id) {
  // Trois essais : l'API répond parfois 429 ou 5xx de façon passagère.
  let derniere = '';
  for (let essai = 0; essai < 3; essai++) {
    if (essai) await pause(Number(process.env.BRA_PAUSE ?? 4000) * essai);
    try {
      const r = await fetch(`${API}/massif/BRA?id-massif=${id}&format=xml`, { headers: { apikey: cle, accept: '*/*' }, signal: AbortSignal.timeout(30000) });
      if (r.status === 401 || r.status === 403) throw Object.assign(new Error(`clé refusée (${r.status})`), { fatal: true });
      if (!r.ok) { derniere = `réponse ${r.status}`; continue; }
      const bra = parseBra(await r.text());
      if (bra.massif.id !== id) throw new Error(`bulletin du massif ${bra.massif.id} reçu à la place du ${id}`);
      return bra;
    } catch (e) {
      if (e.fatal) throw e;
      derniere = e.message;
    }
  }
  throw new Error(derniere);
}

fs.mkdirSync(dossier, { recursive: true });
const index = { maj: new Date().toISOString(), source: 'Météo-France', massifs: {} };
let change = 0;
let rates = 0;
for (const m of massifs) {
  const fichier = path.join(dossier, `${m.id}.json`);
  let bra = null;
  try {
    bra = await lire(m.id);
    const texte = JSON.stringify(bra);
    if (!fs.existsSync(fichier) || fs.readFileSync(fichier, 'utf8') !== texte) {
      fs.writeFileSync(fichier, texte);
      change++;
    }
  } catch (e) {
    rates++;
    console.error(`${m.nom} (${m.id}) : ${e.message}`);
    if (e.fatal) process.exit(3);
    try { bra = JSON.parse(fs.readFileSync(fichier, 'utf8')); } catch {}
  }
  if (bra) index.massifs[m.id] = { nom: m.nom, emis: bra.emis, valide: bra.valide, max: bra.risque.max };
  await pause(Number(process.env.BRA_PAUSE ?? 1300)); // bien en dessous des 50 appels par minute permis
}
// L'index ne change que si un bulletin a changé : pas de mise en ligne pour rien.
const fi = path.join(dossier, 'index.json');
if (change || !fs.existsSync(fi)) fs.writeFileSync(fi, JSON.stringify(index));
console.log(`${massifs.length} massifs, ${change} bulletin(s) mis à jour, ${rates} échec(s).`);
// Tout a échoué : on le signale (l'exécution apparaît en rouge), sans rien effacer.
process.exit(rates === massifs.length ? 1 : 0);
