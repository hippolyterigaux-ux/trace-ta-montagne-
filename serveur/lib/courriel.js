// Courriels : vérification d'une adresse, composition d'un message, envoi par SMTP,
// et codes de vérification à 6 chiffres.
// Aucune dépendance : le dialogue SMTP est écrit ici, avec les modules net et tls de Node.
import net from 'node:net';
import tls from 'node:tls';
import os from 'node:os';
import crypto from 'node:crypto';
import { champInvalide } from './validation.js';

// ---------- Adresses ----------

// Volontairement plus strict que la norme : aucun espace, guillemet ni chevron ne peut passer,
// donc une adresse acceptée ne peut rien injecter dans un en-tête ou une commande SMTP.
export const RE_COURRIEL =
  /^[a-z0-9_%+-]+(?:\.[a-z0-9_%+-]+)*@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

// Met une adresse sous sa forme enregistrée (minuscules, sans espaces autour), sans la vérifier.
export function normaliserCourriel(v) {
  return typeof v === 'string' ? v.trim().toLowerCase() : '';
}

export function courrielPlausible(c) {
  return c.length <= 254 && c.indexOf('@') <= 64 && RE_COURRIEL.test(c);
}

export function validerCourriel(v, champ = 'courriel') {
  if (typeof v !== 'string' || v.trim() === '') throw champInvalide(champ, "L'adresse de courriel est obligatoire.");
  const c = normaliserCourriel(v);
  if (!courrielPlausible(c)) {
    throw champInvalide(champ, "Cette adresse de courriel n'est pas valable (exemple : prenom@exemple.fr).");
  }
  return c;
}

// ---------- Composition du message ----------

// En-tête contenant autre chose que de l'ASCII : « mots encodés » (RFC 2047), assez courts pour que
// la ligne, nom de l'en-tête compris, tienne en 78 caractères.
function motsEncodes(texte) {
  if (/^[\x20-\x7e]*$/.test(texte)) return texte;
  const mots = [];
  let lot = '';
  for (const caractere of texte) {
    if (Buffer.byteLength(lot + caractere, 'utf8') > 30) {
      mots.push(lot);
      lot = '';
    }
    lot += caractere;
  }
  if (lot) mots.push(lot);
  return mots.map((m) => `=?UTF-8?B?${Buffer.from(m, 'utf8').toString('base64')}?=`).join('\r\n ');
}

const sansRetours = (s) => String(s).replace(/[\r\n\t]+/g, ' ').trim();

function nomAffiche(nom) {
  const n = sansRetours(nom);
  if (!n) return '';
  if (/^[\x20-\x7e]*$/.test(n)) return `"${n.replace(/["\\]/g, '')}"`;
  return motsEncodes(n);
}

// Renvoie le message complet (en-têtes + corps), lignes terminées par CRLF, prêt pour la commande DATA.
export function composerMessage({ de, nomDe = '', a, sujet, texte, date = new Date() }) {
  const domaine = de.slice(de.indexOf('@') + 1);
  const nom = nomAffiche(nomDe);
  const corps = Buffer.from(String(texte).replace(/\r\n?/g, '\n').replace(/\n/g, '\r\n'), 'utf8')
    .toString('base64')
    .match(/.{1,76}/g) ?? [''];
  return [
    // L'adresse passe à la ligne (repli d'en-tête) quand le nom est long.
    `From: ${nom}${nom ? (nom.length + de.length > 68 || nom.includes('\r\n') ? '\r\n ' : ' ') : ''}<${de}>`,
    `To: <${a}>`,
    `Subject: ${motsEncodes(sansRetours(sujet))}`,
    `Date: ${date.toUTCString().replace(/GMT$/, '+0000')}`,
    `Message-ID: <${crypto.randomBytes(16).toString('hex')}@${domaine}>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    'Auto-Submitted: auto-generated',
    '',
    ...corps,
    '',
  ].join('\r\n');
}

// ---------- Envoi par SMTP ----------

export const SECURITES = ['tls', 'starttls', 'aucune'];
const HOTES_LOCAUX = ['localhost', '127.0.0.1', '::1'];

// Vérifie des réglages SMTP. Renvoie { reglages } ou { erreurs: [phrases] }.
export function validerReglagesSmtp({ hote, port, utilisateur, motDePasse, de, nomDe, securite }) {
  const erreurs = [];
  if (!hote || /\s/.test(hote)) erreurs.push('SMTP_HOTE est obligatoire (exemple : smtp.gmail.com).');
  const p = port === undefined || port === '' ? 465 : Number(port);
  if (!Number.isInteger(p) || p < 1 || p > 65535) erreurs.push(`SMTP_PORT invalide : « ${port} » (attendu : 465 ou 587).`);
  const s = securite || (p === 465 ? 'tls' : 'starttls');
  if (!SECURITES.includes(s)) erreurs.push(`SMTP_SECURITE invalide : « ${securite} » (attendu : tls, starttls ou aucune).`);
  if (s === 'aucune' && hote && !HOTES_LOCAUX.includes(hote)) {
    erreurs.push('SMTP_SECURITE=aucune n\'est permis que vers un relais local (localhost) : le mot de passe circulerait en clair.');
  }
  if (!!utilisateur !== !!motDePasse) erreurs.push('SMTP_UTILISATEUR et SMTP_MOT_DE_PASSE vont ensemble.');
  const expediteur = normaliserCourriel(de || utilisateur || '');
  if (!courrielPlausible(expediteur)) {
    erreurs.push("COURRIEL_DE doit être l'adresse d'expédition (exemple : potes@exemple.fr).");
  }
  if (erreurs.length) return { erreurs };
  return {
    reglages: {
      hote, port: p, securite: s, utilisateur: utilisateur || null, motDePasse: motDePasse || null,
      de: expediteur, nomDe: nomDe || '',
    },
  };
}

class ErreurSmtp extends Error {
  constructor(message) {
    super(message);
    this.name = 'ErreurSmtp';
  }
}

// Lit les réponses du serveur SMTP (une réponse = une ou plusieurs lignes « 250-… », la dernière « 250 … »).
class Dialogue {
  constructor() {
    this.prise = null;
    this.tampon = '';
    this.lignes = [];
    this.reponses = [];
    this.attente = null;
    this.erreur = null;
    this.surDonnees = (m) => this.#recu(m);
    this.surErreur = (e) => this.#echec(new ErreurSmtp(`connexion perdue (${e.code || e.message})`));
    this.surFin = () => this.#echec(new ErreurSmtp('le serveur de courriel a fermé la connexion'));
  }

  brancher(prise) {
    this.prise = prise;
    prise.on('data', this.surDonnees);
    prise.on('error', this.surErreur);
    prise.on('close', this.surFin);
  }

  debrancher() {
    this.prise.off('data', this.surDonnees);
    this.prise.off('error', this.surErreur);
    this.prise.off('close', this.surFin);
  }

  #recu(morceau) {
    this.tampon += morceau.toString('utf8');
    if (this.tampon.length > 65536) return this.#echec(new ErreurSmtp('réponse démesurée du serveur de courriel'));
    let i;
    while ((i = this.tampon.indexOf('\n')) >= 0) {
      const ligne = this.tampon.slice(0, i).replace(/\r$/, '');
      this.tampon = this.tampon.slice(i + 1);
      this.lignes.push(ligne);
      if (/^\d{3}( |$)/.test(ligne)) {
        const reponse = { code: Number(ligne.slice(0, 3)), lignes: this.lignes };
        this.lignes = [];
        if (this.attente) {
          const { resolve } = this.attente;
          this.attente = null;
          resolve(reponse);
        } else this.reponses.push(reponse);
      }
    }
  }

  #echec(e) {
    if (this.erreur) return;
    this.erreur = e;
    if (this.attente) {
      const { reject } = this.attente;
      this.attente = null;
      reject(e);
    }
  }

  echouer(e) {
    this.#echec(e);
  }

  lire() {
    if (this.reponses.length) return Promise.resolve(this.reponses.shift());
    if (this.erreur) return Promise.reject(this.erreur);
    return new Promise((resolve, reject) => {
      this.attente = { resolve, reject };
    });
  }

  // Envoie une commande et attend un code parmi `attendus`. `etape` sert au message d'erreur :
  // la commande elle-même n'y figure jamais (elle peut contenir le mot de passe).
  async commande(ligne, attendus, etape) {
    if (ligne !== null) this.prise.write(`${ligne}\r\n`);
    const r = await this.lire();
    if (!attendus.includes(r.code)) {
      throw new ErreurSmtp(`refus à l'étape « ${etape} » : ${r.lignes.join(' / ').slice(0, 300)}`);
    }
    return r;
  }
}

function ouvrir(creer, evenement) {
  return new Promise((resolve, reject) => {
    const prise = creer();
    const surErreur = (e) => reject(new ErreurSmtp(`connexion impossible (${e.code || e.message})`));
    prise.once('error', surErreur);
    prise.once(evenement, () => {
      prise.off('error', surErreur);
      resolve(prise);
    });
  });
}

// Renvoie une fonction envoyer({ a, sujet, texte }) qui ouvre une connexion, envoie un message et la referme.
export function creerExpediteur(reglages, { delaiMs = 20_000, optionsTls = {} } = {}) {
  const { hote, port, securite, utilisateur, motDePasse, de, nomDe } = reglages;
  const nomLocal = /^[a-z0-9.-]+$/i.test(os.hostname()) ? os.hostname() : 'localhost';
  const tlsDe = (extra) => ({ servername: net.isIP(hote) ? undefined : hote, ...optionsTls, ...extra });

  return async function envoyer({ a, sujet, texte }) {
    if (!courrielPlausible(a)) throw new ErreurSmtp('adresse du destinataire invalide');
    const d = new Dialogue();
    let prise = null;
    const minuterie = setTimeout(() => {
      d.echouer(new ErreurSmtp('le serveur de courriel ne répond pas (délai dépassé)'));
      prise?.destroy();
    }, delaiMs);
    try {
      prise =
        securite === 'tls'
          ? await ouvrir(() => tls.connect(tlsDe({ host: hote, port })), 'secureConnect')
          : await ouvrir(() => net.connect({ host: hote, port }), 'connect');
      d.brancher(prise);
      await d.commande(null, [220], 'accueil');
      let capacites = (await d.commande(`EHLO ${nomLocal}`, [250], 'EHLO')).lignes.join('\n').toUpperCase();
      if (securite === 'starttls') {
        if (!/^250[ -]STARTTLS\b/m.test(capacites)) throw new ErreurSmtp('le serveur de courriel ne propose pas de connexion chiffrée (STARTTLS)');
        await d.commande('STARTTLS', [220], 'STARTTLS');
        d.debrancher();
        const claire = prise;
        prise = await ouvrir(() => tls.connect(tlsDe({ socket: claire })), 'secureConnect');
        d.brancher(prise);
        capacites = (await d.commande(`EHLO ${nomLocal}`, [250], 'EHLO')).lignes.join('\n').toUpperCase();
      }
      if (utilisateur) {
        const methodes = /^250[ -]AUTH[ =](.*)$/m.exec(capacites)?.[1].split(/\s+/) ?? [];
        const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
        if (methodes.includes('PLAIN') || !methodes.includes('LOGIN')) {
          await d.commande(`AUTH PLAIN ${b64(`\0${utilisateur}\0${motDePasse}`)}`, [235], 'identification');
        } else {
          await d.commande('AUTH LOGIN', [334], 'identification');
          await d.commande(b64(utilisateur), [334], 'identification');
          await d.commande(b64(motDePasse), [235], 'identification');
        }
      }
      await d.commande(`MAIL FROM:<${de}>`, [250], 'expéditeur');
      await d.commande(`RCPT TO:<${a}>`, [250, 251], 'destinataire');
      await d.commande('DATA', [354], 'DATA');
      const message = composerMessage({ de, nomDe, a, sujet, texte }).replace(/^\./gm, '..');
      await d.commande(`${message}.`, [250], 'message');
      prise.write('QUIT\r\n');
    } finally {
      clearTimeout(minuterie);
      if (prise) {
        d.debrancher();
        prise.on('error', () => {});
        prise.end();
        setTimeout(() => prise.destroy(), 2000).unref();
      }
    }
  };
}

// ---------- Codes de vérification (en mémoire) ----------

export const RE_CODE_COURRIEL = /^\d{6}$/;

// Accepte « 123 456 », renvoie « 123456 » ; null si ce n'est pas un code possible.
export function normaliserCodeCourriel(v) {
  if (typeof v !== 'string' || v.length > 32) return null;
  const c = v.replace(/[\s-]/g, '');
  return RE_CODE_COURRIEL.test(c) ? c : null;
}

// Un code par (usage, adresse) : le dernier demandé remplace le précédent. Seule son empreinte est
// gardée. Après `essaisMax` erreurs, le code est jeté : il faut en redemander un.
export class CodesCourriel {
  constructor({ dureeMs = 15 * 60_000, essaisMax = 5, maintenant = Date.now, tailleMax = 5000 } = {}) {
    this.dureeMs = dureeMs;
    this.essaisMax = essaisMax;
    this.maintenant = maintenant;
    this.tailleMax = tailleMax;
    this.codes = new Map(); // « usage|adresse » -> { empreinte, expire, essais }
  }

  #empreinte(cle, code) {
    return crypto.createHash('sha256').update(`${cle}|${code}`).digest();
  }

  creer(usage, courriel) {
    const cle = `${usage}|${courriel}`;
    const code = String(crypto.randomInt(1_000_000)).padStart(6, '0');
    const t = this.maintenant();
    this.codes.delete(cle);
    this.codes.set(cle, { empreinte: this.#empreinte(cle, code), expire: t + this.dureeMs, essais: 0 });
    if (this.codes.size > this.tailleMax) {
      for (const [k, v] of this.codes) if (v.expire <= t) this.codes.delete(k);
      // Toujours trop : les plus anciens partent (la Map garde l'ordre de création).
      for (const k of this.codes.keys()) {
        if (this.codes.size <= this.tailleMax) break;
        this.codes.delete(k);
      }
    }
    return code;
  }

  // true si le code est le bon. Un code faux compte comme un essai.
  verifier(usage, courriel, code) {
    const cle = `${usage}|${courriel}`;
    const e = this.codes.get(cle);
    if (!e) return false;
    if (e.expire <= this.maintenant()) {
      this.codes.delete(cle);
      return false;
    }
    if (code !== null && crypto.timingSafeEqual(this.#empreinte(cle, code), e.empreinte)) return true;
    if (++e.essais >= this.essaisMax) this.codes.delete(cle);
    return false;
  }

  oublier(usage, courriel) {
    this.codes.delete(`${usage}|${courriel}`);
  }
}
