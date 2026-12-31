// Mots de passe, jetons de session, codes lisibles et limitation des essais.
import crypto from 'node:crypto';
import { ErreurApi } from './validation.js';

// ---------- Mots de passe (scrypt + sel aléatoire par utilisateur) ----------

export const COUT_SCRYPT_DEFAUT = 32768; // N = 2^15, r = 8, p = 1 : environ 33 Mo et ~0,1 s par calcul
const LONGUEUR_CLE = 64;

// Les calculs scrypt passent par le petit groupe de fils d'exécution de Node, qui sert aussi
// aux fichiers. On n'en lance que deux à la fois pour ne jamais bloquer les écritures sur disque.
// Au-delà de 100 calculs en attente (attaque ou énorme affluence), on répond « réessayez » plutôt
// que d'empiler sans fin.
const SCRYPT_SIMULTANES = 2;
const SCRYPT_ATTENTE_MAX = 100;
let scryptEnCours = 0;
const scryptEnAttente = [];

async function avecPlaceScrypt(fn) {
  if (scryptEnCours >= SCRYPT_SIMULTANES) {
    if (scryptEnAttente.length >= SCRYPT_ATTENTE_MAX) {
      throw new ErreurApi(503, 'serveur_occupe', 'Le serveur est très sollicité. Réessayez dans un instant.', {
        reessayerDans: 5,
      });
    }
    await new Promise((ok) => scryptEnAttente.push(ok));
  } else scryptEnCours++;
  try {
    return await fn();
  } finally {
    const suivant = scryptEnAttente.shift();
    if (suivant) suivant(); // la place est transmise directement au suivant
    else scryptEnCours--;
  }
}

function scrypt(motDePasse, sel, { N, r, p }) {
  return avecPlaceScrypt(
    () =>
      new Promise((resolve, reject) => {
        crypto.scrypt(
          motDePasse.normalize('NFKC'),
          sel,
          LONGUEUR_CLE,
          { N, r, p, maxmem: 256 * N * r },
          (err, cle) => (err ? reject(err) : resolve(cle)),
        );
      }),
  );
}

export async function hacherMotDePasse(motDePasse, N = COUT_SCRYPT_DEFAUT) {
  const sel = crypto.randomBytes(16);
  const params = { N, r: 8, p: 1 };
  const cle = await scrypt(motDePasse, sel, params);
  return { sel: sel.toString('base64'), hache: cle.toString('base64'), ...params };
}

// Comparaison en temps constant. Ne lève jamais d'erreur : un enregistrement abîmé = refus.
export async function verifierMotDePasse(motDePasse, enr) {
  try {
    const attendu = Buffer.from(enr.hache, 'base64');
    if (attendu.length !== LONGUEUR_CLE) return false;
    const cle = await scrypt(motDePasse, Buffer.from(enr.sel, 'base64'), { N: enr.N, r: enr.r, p: enr.p });
    return crypto.timingSafeEqual(cle, attendu);
  } catch (e) {
    if (e instanceof ErreurApi) throw e; // serveur saturé : ce n'est pas un mauvais mot de passe
    return false;
  }
}

// ---------- Jetons de session ----------

export const RE_JETON = /^[A-Za-z0-9_-]{43}$/;

export function nouveauJeton() {
  return crypto.randomBytes(32).toString('base64url');
}

// Seule cette empreinte est enregistrée : un vol du fichier de données ne donne aucun jeton.
export function hacherJeton(jeton) {
  return crypto.createHash('sha256').update(jeton).digest('hex');
}

export function identifiantAleatoire(octets = 10) {
  return crypto.randomBytes(octets).toString('hex');
}

// ---------- Codes lisibles (invitations, code administrateur, mot de passe temporaire) ----------

// 31 caractères, sans I, L, O, 0 ni 1 pour éviter les confusions à la lecture.
export const ALPHABET_CODE = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const RE_CODE_ADMIN = /^([A-HJKMNP-Z2-9]{4}-){3}[A-HJKMNP-Z2-9]{4}$/;
export const RE_CODE_INVITATION = /^([A-HJKMNP-Z2-9]{4}-){2}[A-HJKMNP-Z2-9]{4}$/;

export function codeLisible(groupes) {
  const morceaux = [];
  for (let g = 0; g < groupes; g++) {
    let s = '';
    for (let i = 0; i < 4; i++) s += ALPHABET_CODE[crypto.randomInt(ALPHABET_CODE.length)];
    morceaux.push(s);
  }
  return morceaux.join('-');
}

// Accepte « abcd efgh-jkmn », renvoie « ABCD-EFGH-JKMN » ; null si ce n'est pas un code possible.
export function normaliserCode(v) {
  if (typeof v !== 'string' || v.length > 64) return null;
  const brut = v.toUpperCase().replace(/[\s\-_.]/g, '');
  if (!/^[A-Z0-9]{8,32}$/.test(brut) || brut.length % 4 !== 0) return null;
  return brut.match(/.{4}/g).join('-');
}

export function codesEgaux(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

// ---------- Limitation des essais (en mémoire, fenêtre glissante) ----------

export class Limiteur {
  constructor({ max = 10, fenetreMs = 15 * 60_000, maintenant = Date.now, tailleMax = 20_000 } = {}) {
    this.max = max;
    this.fenetreMs = fenetreMs;
    this.maintenant = maintenant;
    this.tailleMax = tailleMax;
    this.essais = new Map(); // clé -> liste des instants des échecs récents
  }

  #liste(cle) {
    const liste = this.essais.get(cle);
    if (!liste) return null;
    const seuil = this.maintenant() - this.fenetreMs;
    while (liste.length && liste[0] <= seuil) liste.shift();
    if (!liste.length) {
      this.essais.delete(cle);
      return null;
    }
    return liste;
  }

  // Nombre de secondes à attendre avant un nouvel essai (0 = essai permis).
  attente(cle) {
    const liste = this.#liste(cle);
    if (!liste || liste.length < this.max) return 0;
    return Math.max(1, Math.ceil((liste[0] + this.fenetreMs - this.maintenant()) / 1000));
  }

  // Compte un échec.
  noter(cle) {
    const liste = this.#liste(cle);
    if (liste) {
      liste.push(this.maintenant());
      if (liste.length > this.max) liste.shift();
      return;
    }
    this.essais.set(cle, [this.maintenant()]);
    if (this.essais.size > this.tailleMax) this.purger();
  }

  // Retire un échec compté d'avance (l'essai a finalement réussi).
  annuler(cle) {
    const liste = this.essais.get(cle);
    if (!liste) return;
    liste.pop();
    if (!liste.length) this.essais.delete(cle);
  }

  effacer(cle) {
    this.essais.delete(cle);
  }

  // Garde la mémoire bornée même si quelqu'un invente des milliers d'identifiants.
  purger() {
    for (const cle of [...this.essais.keys()]) this.#liste(cle);
    if (this.essais.size > this.tailleMax) {
      let aRetirer = Math.ceil(this.tailleMax / 10);
      for (const cle of this.essais.keys()) {
        if (aRetirer-- <= 0) break;
        this.essais.delete(cle);
      }
    }
  }
}

export function messageAttente(secondes) {
  const minutes = Math.ceil(secondes / 60);
  return `Trop d'essais. Réessayez dans ${minutes} minute${minutes > 1 ? 's' : ''}.`;
}
