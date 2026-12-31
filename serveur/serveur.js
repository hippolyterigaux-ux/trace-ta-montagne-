#!/usr/bin/env node
// Serveur « potes » : partage de sorties en montagne entre amis.
// Aucune dépendance : uniquement les modules fournis avec Node.js (18 ou plus récent).
//
//   node serveur.js            démarre le serveur (réglages par variables d'environnement, voir README.md)
//   creerServeur(options)      pour les tests : port 0, dossier de données temporaire…
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import { promises as fs, readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Base, ecrireAtomique } from './lib/stockage.js';
import { ErreurApi, estObjet } from './lib/validation.js';
import {
  COUT_SCRYPT_DEFAUT, Limiteur, hacherMotDePasse, codeLisible, normaliserCode, RE_CODE_ADMIN,
} from './lib/securite.js';
import { creerApi, aUnAdminActif } from './lib/api.js';
import { creerStatique, envoyerFichier } from './lib/statique.js';
import { creerExpediteur, validerReglagesSmtp, courrielPlausible, normaliserCourriel } from './lib/courriel.js';

const ICI = path.dirname(fileURLToPath(import.meta.url));
export const VERSION = JSON.parse(readFileSync(path.join(ICI, 'package.json'), 'utf8')).version;

// Au-delà de la limite d'une route, on continue à lire (sans rien garder) jusqu'à cette marge
// pour pouvoir répondre proprement « trop gros » ; au-delà, la connexion est coupée.
const MARGE_LECTURE = 8 * 1024 * 1024;
const ABANDON = Symbol('abandon'); // le client est parti avant la fin de sa requête

const journalConsole = {
  info: (message) => console.log(message),
  erreur: (message, e) => console.error(message, e instanceof Error ? e.stack || e.message : e ?? ''),
};

function envoyerJson(res, statut, objet, enTetes = {}) {
  const corps = Buffer.from(JSON.stringify(objet), 'utf8');
  res.writeHead(statut, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': corps.length,
    ...enTetes,
  });
  res.end(corps);
}

// Lit le corps de la requête, au plus `limite` octets. Lève une ErreurApi 413 au-delà.
function lireCorps(req, limite) {
  return new Promise((resolve, reject) => {
    const tropGros = (couper) => {
      const mo = limite >= 1024 * 1024 ? `${Math.round(limite / (1024 * 1024))} Mo` : `${Math.round(limite / 1024)} ko`;
      const e = new ErreurApi(413, 'trop_gros', `Envoi trop volumineux : ${mo} au maximum.`);
      e.couper = couper;
      return e;
    };
    const plafond = limite + MARGE_LECTURE;
    const annonce = Number(req.headers['content-length']);
    if (annonce > plafond) return reject(tropGros(true));
    if (req.destroyed) return reject(ABANDON); // le client est déjà parti
    let taille = 0;
    let depasse = annonce > limite;
    let morceaux = [];
    let fini = false;
    const terminer = (fn, valeur) => {
      if (fini) return;
      fini = true;
      req.off('data', surDonnees);
      fn(valeur);
    };
    const surDonnees = (m) => {
      taille += m.length;
      if (taille > limite) {
        depasse = true;
        morceaux = [];
      }
      if (taille > plafond) terminer(reject, tropGros(true));
      else if (!depasse) morceaux.push(m);
    };
    req.on('data', surDonnees);
    req.once('end', () => (depasse ? terminer(reject, tropGros(false)) : terminer(resolve, Buffer.concat(morceaux))));
    req.once('error', () => terminer(reject, ABANDON));
    req.once('close', () => terminer(reject, ABANDON));
  });
}

// Avant de répondre, laisse le client finir d'envoyer ce qu'il avait commencé (sans rien garder) :
// un téléphone lit mal une réponse qui arrive au milieu de son envoi. Renvoie false s'il en envoie trop.
function evacuer(req, plafond = MARGE_LECTURE) {
  if (req.complete || req.destroyed) return Promise.resolve(true);
  return new Promise((resolve) => {
    let recu = 0;
    let fini = false;
    const terminer = (ok) => {
      if (fini) return;
      fini = true;
      req.off('data', surDonnees);
      resolve(ok);
    };
    const surDonnees = (m) => {
      recu += m.length;
      if (recu > plafond) terminer(false);
    };
    req.on('data', surDonnees);
    req.once('end', () => terminer(true));
    req.once('error', () => terminer(true));
    req.once('close', () => terminer(true));
    req.resume();
  });
}

function analyserJson(tampon, typeContenu) {
  if (tampon.length === 0) return {};
  if (!/^application\/([a-z0-9.-]+\+)?json$/.test(typeContenu)) {
    throw new ErreurApi(415, 'type_non_json', 'Le serveur attend des données au format JSON (Content-Type: application/json).');
  }
  let valeur;
  try {
    valeur = JSON.parse(tampon.toString('utf8'));
  } catch {
    throw new ErreurApi(400, 'json_invalide', 'Les données envoyées sont illisibles (JSON invalide).');
  }
  if (!estObjet(valeur)) {
    throw new ErreurApi(400, 'json_invalide', 'Les données envoyées doivent être un objet JSON.');
  }
  return valeur;
}

export async function creerServeur(options = {}) {
  const config = {
    port: options.port ?? 8787,
    hote: options.hote ?? '127.0.0.1',
    dossierDonnees: path.resolve(options.dossierDonnees ?? './donnees'),
    dossierApp: options.dossierApp ? path.resolve(options.dossierApp) : null,
    origines: options.origines ?? [],
    nom: options.nom ?? 'Les potes',
    proxy: options.proxy === true,
    quotaPhotosMo: options.quotaPhotosMo ?? 2000,
    // « invitation » : il faut un code donné par un administrateur. « courriel » : inscription
    // ouverte à tous, avec une adresse vérifiée par un code envoyé par courriel.
    inscription: options.inscription ?? 'invitation',
    // envoyerCourriel({ a, sujet, texte }) : fourni tel quel (tests) ou fabriqué à partir de `smtp`.
    envoyerCourriel: options.envoyerCourriel ?? (options.smtp ? creerExpediteur(options.smtp) : null),
    courrielsParJour: options.courrielsParJour ?? 300,
    // Réglages surtout utiles aux tests :
    demandesCodeMax: options.demandesCodeMax ?? 5,
    dureeCodeCourrielMs: options.dureeCodeCourrielMs ?? 15 * 60_000,
    maintenant: options.maintenant ?? Date.now,
    journal: options.journal ?? journalConsole,
    coutScrypt: options.coutScrypt ?? COUT_SCRYPT_DEFAUT,
    essaisMax: options.essaisMax ?? 10,
    fenetreEssaisMs: options.fenetreEssaisMs ?? 15 * 60_000,
    delaiRequeteMs: options.delaiRequeteMs ?? 120_000,
    // Plus long que le délai d'inactivité de Caddy (2 min) : c'est toujours le proxy qui ferme en premier.
    delaiInactiviteMs: options.delaiInactiviteMs ?? 125_000,
    version: VERSION,
  };
  const { journal } = config;
  if (config.inscription !== 'invitation' && config.inscription !== 'courriel') {
    throw new Error(`Mode d'inscription inconnu : « ${config.inscription} » (attendu : invitation ou courriel).`);
  }
  if (config.inscription === 'courriel' && typeof config.envoyerCourriel !== 'function') {
    throw new Error("L'inscription par courriel demande les réglages d'envoi (SMTP_HOTE, SMTP_UTILISATEUR, SMTP_MOT_DE_PASSE).");
  }
  const toutesOrigines = config.origines.includes('*');

  const base = new Base(config.dossierDonnees, journal);
  await base.ouvrir();

  // ----- Premier administrateur : code à usage unique, gardé d'un démarrage à l'autre -----
  const amorce = { code: null, fichier: path.join(config.dossierDonnees, 'code-admin.txt') };
  if (aUnAdminActif(base.donnees)) {
    await fs.unlink(amorce.fichier).catch(() => {});
  } else {
    let code = null;
    try {
      code = normaliserCode((await fs.readFile(amorce.fichier, 'utf8')).trim());
      if (code === null || !RE_CODE_ADMIN.test(code)) code = null;
    } catch (e) {
      if (e.code !== 'ENOENT') throw new Error(`Impossible de lire ${amorce.fichier} : ${e.message}`);
    }
    if (code === null) {
      code = codeLisible(4);
      await ecrireAtomique(amorce.fichier, code + '\n', 0o600);
    } else {
      await fs.chmod(amorce.fichier, 0o600).catch(() => {});
    }
    amorce.code = code;
    journal.info(
      [
        '',
        '==================================================================',
        "  Aucun administrateur n'existe encore.",
        '',
        `  CODE ADMINISTRATEUR (à usage unique) :   ${code}`,
        '',
        "  Dans l'application, choisissez « Créer un compte » et saisissez",
        '  ce code : votre compte sera administrateur du groupe.',
        `  Le code est aussi enregistré dans : ${amorce.fichier}`,
        '==================================================================',
        '',
      ].join('\n'),
    );
  }

  const limiteur = new Limiteur({
    max: config.essaisMax, fenetreMs: config.fenetreEssaisMs, maintenant: config.maintenant,
  });
  // Faux mot de passe : sert à faire le même calcul quand l'identifiant n'existe pas.
  const leurre = await hacherMotDePasse(crypto.randomBytes(16).toString('hex'), config.coutScrypt);
  // Demandes de code par courriel : toutes comptent, pas seulement les échecs.
  const limiteurCourriel = new Limiteur({
    max: config.demandesCodeMax, fenetreMs: config.fenetreEssaisMs, maintenant: config.maintenant,
  });
  const api = creerApi({ base, config, limiteur, limiteurCourriel, journal, leurre, amorce });

  let statique = null;
  if (config.dossierApp) {
    try {
      statique = await creerStatique(config.dossierApp);
    } catch {
      throw new Error(`Le dossier de l'application (APP_DIR) est introuvable : ${config.dossierApp}`);
    }
  }

  function ipClient(req) {
    if (config.proxy) {
      // Le dernier élément est celui ajouté par notre propre proxy (Caddy, nginx) : c'est le seul fiable.
      const xff = req.headers['x-forwarded-for'];
      if (typeof xff === 'string') {
        const adresses = xff.split(',').map((s) => s.trim()).filter(Boolean);
        if (adresses.length) return adresses[adresses.length - 1].slice(0, 64);
      }
    }
    return req.socket.remoteAddress || 'inconnue';
  }

  async function envoyerImage(res, fichier, cache) {
    let stat;
    try {
      stat = await fs.stat(fichier.chemin);
    } catch {
      throw fichier.absent();
    }
    res.writeHead(200, {
      'Content-Type': fichier.type,
      'Content-Length': stat.size,
      'Content-Disposition': 'inline',
      'Cache-Control': cache,
    });
    envoyerFichier(res, fichier.chemin);
  }

  async function traiterApi(req, res, chemin, requete) {
    res.setHeader('Cache-Control', 'no-store');

    // ----- CORS : seules les adresses listées dans ORIGINS peuvent appeler l'API depuis un navigateur -----
    const origine = req.headers.origin;
    let permise = false;
    if (config.origines.length) {
      res.setHeader('Vary', 'Origin');
      if (origine && (toutesOrigines || config.origines.includes(origine))) {
        permise = true;
        res.setHeader('Access-Control-Allow-Origin', toutesOrigines ? '*' : origine);
        res.setHeader('Access-Control-Expose-Headers', 'Retry-After');
      }
    }
    if (req.method === 'OPTIONS') {
      if (origine && req.headers['access-control-request-method']) {
        if (!permise) {
          throw new ErreurApi(403, 'origine_refusee', "Cette adresse d'application n'est pas autorisée à utiliser ce serveur.");
        }
        res.writeHead(204, {
          'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
          'Access-Control-Allow-Headers': 'Authorization, Content-Type',
          'Access-Control-Max-Age': '86400',
        });
      } else {
        res.writeHead(204, { Allow: 'GET, POST, PUT, DELETE, OPTIONS' });
      }
      return res.end();
    }

    let segments;
    try {
      segments = chemin.split('/').slice(2).map(decodeURIComponent);
    } catch {
      throw new ErreurApi(400, 'requete_invalide', "L'adresse demandée est invalide.");
    }
    const trouve = api.trouverRoute(req.method, segments);
    if (!trouve.route) {
      if (trouve.methodes) {
        const e = new ErreurApi(405, 'methode_non_autorisee', "Cette action n'est pas possible à cette adresse.");
        e.enTetes = { Allow: [...new Set(trouve.methodes)].join(', ') };
        throw e;
      }
      throw new ErreurApi(404, 'introuvable', "Cette adresse n'existe pas sur le serveur.");
    }
    const { route, params } = trouve;
    const ctx = {
      req, params, requete, ip: ipClient(req), corps: null, typeContenu: null, moi: null, hacheSession: null,
    };
    if (route.acces !== 'public') {
      Object.assign(ctx, await api.authentifier(req, requete, route.jetonDansAdresse));
      if (route.acces === 'admin' && ctx.moi.role !== 'admin') throw api.reserveAdmin();
    }
    if (route.corps) {
      const tampon = await lireCorps(req, route.limite);
      ctx.typeContenu = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      ctx.corps = route.corps === 'binaire' ? tampon : analyserJson(tampon, ctx.typeContenu);
    }
    const r = await route.action(ctx);
    if (!req.complete) await evacuer(req);
    if (r.fichier) return envoyerImage(res, r.fichier, route.cache);
    envoyerJson(res, r.statut ?? 200, r.corps);
  }

  async function traiter(req, res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    const url = req.url || '';
    if (!url.startsWith('/')) throw new ErreurApi(400, 'requete_invalide', "L'adresse demandée est invalide.");
    const i = url.indexOf('?');
    const chemin = i < 0 ? url : url.slice(0, i);
    if (chemin === '/api' || chemin.startsWith('/api/')) {
      return traiterApi(req, res, chemin, new URLSearchParams(i < 0 ? '' : url.slice(i + 1)));
    }
    if (statique) return statique(req, res, chemin);
    if (chemin === '/' && (req.method === 'GET' || req.method === 'HEAD')) {
      const corps = Buffer.from(`Serveur « ${config.nom} » en marche. L'API est sous /api.\n`, 'utf8');
      res.writeHead(200, {
        'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': corps.length, 'Cache-Control': 'no-store',
      });
      return res.end(req.method === 'HEAD' ? undefined : corps);
    }
    throw new ErreurApi(404, 'introuvable', "Cette adresse n'existe pas sur le serveur.");
  }

  async function repondreErreur(req, res, e) {
    if (e === ABANDON) return void res.destroy();
    if (res.headersSent) return void res.destroy();
    let statut = 500;
    let corps = { erreur: 'Erreur interne du serveur. Réessayez dans un instant.', code: 'erreur_interne' };
    let couper = false;
    const enTetes = { 'Cache-Control': 'no-store' };
    if (e instanceof ErreurApi) {
      statut = e.statut;
      corps = { ...e.extra, erreur: e.message, code: e.code };
      couper = e.couper;
      if (e.extra?.reessayerDans) enTetes['Retry-After'] = String(e.extra.reessayerDans);
      if (e.enTetes) Object.assign(enTetes, e.enTetes);
    } else {
      // Jamais de détail technique vers le téléphone ; tout est dans le journal du serveur.
      // (L'adresse est notée sans ses paramètres : ils peuvent contenir un jeton.)
      journal.erreur(`Erreur inattendue (${req.method} ${String(req.url).split('?')[0]})`, e);
    }
    if (!couper && !(await evacuer(req))) couper = true;
    if (res.destroyed) return;
    if (couper) {
      enTetes.Connection = 'close';
      res.once('finish', () => req.destroy());
    }
    envoyerJson(res, statut, corps, enTetes);
  }

  const serveur = http.createServer(
    {
      // Un client lent ou muet ne peut pas garder une connexion indéfiniment.
      requestTimeout: config.delaiRequeteMs,
      headersTimeout: Math.min(15_000, config.delaiRequeteMs),
      keepAliveTimeout: config.delaiInactiviteMs,
      connectionsCheckingInterval: Math.max(200, Math.min(5_000, Math.floor(config.delaiRequeteMs / 4))),
    },
    (req, res) => {
      traiter(req, res)
        .catch((e) => repondreErreur(req, res, e))
        .catch((e) => {
          journal.erreur('Erreur pendant la réponse', e);
          res.destroy();
        });
    },
  );
  serveur.timeout = Math.max(config.delaiRequeteMs, config.delaiInactiviteMs) + 5_000; // inactivité totale d'une connexion
  serveur.maxConnections = 512;
  serveur.on('clientError', (err, socket) => {
    // Requête illisible ou trop lente : réponse minimale, puis on ferme.
    if (err.code === 'ECONNRESET' || !socket.writable) return socket.destroy();
    const [statut, texte, message, code] =
      err.code === 'ERR_HTTP_REQUEST_TIMEOUT'
        ? [408, 'Request Timeout', 'La requête a mis trop de temps à arriver. Réessayez.', 'delai_depasse']
        : err.code === 'HPE_HEADER_OVERFLOW'
          ? [431, 'Request Header Fields Too Large', 'Requête trop volumineuse.', 'trop_gros']
          : [400, 'Bad Request', 'Requête invalide.', 'requete_invalide'];
    const corps = JSON.stringify({ erreur: message, code });
    socket.end(
      `HTTP/1.1 ${statut} ${texte}\r\nConnection: close\r\nContent-Type: application/json; charset=utf-8\r\n` +
        `Content-Length: ${Buffer.byteLength(corps)}\r\nX-Content-Type-Options: nosniff\r\n` +
        `Referrer-Policy: no-referrer\r\nCache-Control: no-store\r\n\r\n${corps}`,
    );
  });

  // Suivi des connexions ouvertes, pour pouvoir les fermer à l'arrêt même sur un Node 18 ancien.
  const connexions = new Set();
  serveur.on('connection', (prise) => {
    connexions.add(prise);
    prise.once('close', () => connexions.delete(prise));
  });

  let arret = null;
  const instance = {
    serveur,
    config,
    base,
    port: null,
    url: null,
    get codeAdmin() {
      return amorce.code;
    },
    demarrer() {
      return new Promise((resolve, reject) => {
        const surErreur = (e) => {
          reject(
            e.code === 'EADDRINUSE'
              ? new Error(`Le port ${config.port} est déjà utilisé (un autre serveur tourne peut-être déjà).`)
              : e,
          );
        };
        serveur.once('error', surErreur);
        serveur.listen(config.port, config.hote, () => {
          serveur.off('error', surErreur);
          instance.port = serveur.address().port;
          const hote = config.hote.includes(':') ? `[${config.hote}]` : config.hote;
          instance.url = `http://${hote}:${instance.port}`;
          resolve(instance);
        });
      });
    },
    // Arrêt propre : on finit les requêtes en cours et les écritures, puis on ferme.
    arreter() {
      if (!arret) {
        arret = (async () => {
          if (serveur.listening) {
            await new Promise((resolve) => {
              // Les requêtes en cours ont 3 secondes pour finir ; ensuite on ferme tout.
              const force = setTimeout(() => {
                for (const prise of connexions) prise.destroy();
              }, 3000);
              serveur.close(() => {
                clearTimeout(force);
                resolve();
              });
              serveur.closeIdleConnections?.();
            });
          }
          await base.vider();
        })();
      }
      return arret;
    },
  };
  return instance;
}

// ---------- Lancement en ligne de commande ----------

function lireEnvironnement(env) {
  const erreurs = [];
  const port = env.PORT === undefined || env.PORT === '' ? 8787 : Number(env.PORT);
  if (!Number.isInteger(port) || port < 0 || port > 65535) erreurs.push(`PORT invalide : « ${env.PORT} » (attendu : un nombre entre 0 et 65535).`);
  const origines = (env.ORIGINS || '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  for (const o of origines) {
    if (o !== '*' && !/^https?:\/\/[^/\s]+$/.test(o)) {
      erreurs.push(`ORIGINS : « ${o} » n'est pas une adresse valide (exemple : https://app.exemple.fr).`);
    }
  }
  const quota = env.QUOTA_PHOTOS_MO === undefined || env.QUOTA_PHOTOS_MO === '' ? 2000 : Number(env.QUOTA_PHOTOS_MO);
  if (!Number.isFinite(quota) || quota < 0) erreurs.push(`QUOTA_PHOTOS_MO invalide : « ${env.QUOTA_PHOTOS_MO} » (attendu : un nombre de Mo).`);
  const inscription = env.INSCRIPTION || 'invitation';
  if (inscription !== 'invitation' && inscription !== 'courriel') {
    erreurs.push(`INSCRIPTION invalide : « ${env.INSCRIPTION} » (attendu : invitation ou courriel).`);
  }
  // Les réglages d'envoi ne sont lus que s'ils servent : SMTP_HOTE donné, ou inscription par courriel.
  let smtp = null;
  if (env.SMTP_HOTE || inscription === 'courriel') {
    const r = validerReglagesSmtp({
      hote: env.SMTP_HOTE, port: env.SMTP_PORT, utilisateur: env.SMTP_UTILISATEUR, motDePasse: env.SMTP_MOT_DE_PASSE,
      de: env.COURRIEL_DE, nomDe: env.COURRIEL_NOM || env.NOM || 'Les potes', securite: env.SMTP_SECURITE,
    });
    if (r.erreurs) erreurs.push(...r.erreurs);
    else smtp = r.reglages;
  }
  const parJour = env.COURRIELS_PAR_JOUR === undefined || env.COURRIELS_PAR_JOUR === '' ? 300 : Number(env.COURRIELS_PAR_JOUR);
  if (!Number.isInteger(parJour) || parJour < 1) erreurs.push(`COURRIELS_PAR_JOUR invalide : « ${env.COURRIELS_PAR_JOUR} » (attendu : un nombre entier).`);
  if (erreurs.length) throw new Error(erreurs.join('\n'));
  return {
    inscription,
    smtp,
    courrielsParJour: parJour,
    port,
    hote: env.HOST || '127.0.0.1',
    dossierDonnees: env.DATA_DIR || './donnees',
    dossierApp: env.APP_DIR || null,
    origines,
    nom: env.NOM || 'Les potes',
    proxy: env.PROXY === '1',
    quotaPhotosMo: quota,
  };
}

// node serveur.js --essai-courriel adresse : envoie un courriel d'essai avec les réglages SMTP, sans démarrer le serveur.
async function essaiCourriel(adresse) {
  try {
    const reglages = lireEnvironnement({ ...process.env, INSCRIPTION: 'courriel' });
    const a = normaliserCourriel(adresse);
    if (!courrielPlausible(a)) throw new Error(`« ${adresse ?? ''} » n'est pas une adresse de courriel.`);
    await creerExpediteur(reglages.smtp)({
      a,
      sujet: `Essai : les courriels de ${reglages.nom} fonctionnent`,
      texte: `Bonjour,\n\nCe message confirme que le serveur « ${reglages.nom} » sait envoyer des courriels.\nRien d'autre à faire.`,
    });
    console.log(`Courriel d'essai envoyé à ${a}.`);
    process.exit(0);
  } catch (e) {
    console.error(`Envoi impossible : ${e.message}`);
    process.exit(1);
  }
}

async function principal() {
  const i = process.argv.indexOf('--essai-courriel');
  if (i >= 0) return essaiCourriel(process.argv[i + 1]);
  let app;
  try {
    app = await creerServeur(lireEnvironnement(process.env));
    await app.demarrer();
  } catch (e) {
    console.error(`Démarrage impossible : ${e.message}`);
    process.exit(1);
  }
  console.log(
    `Serveur « ${app.config.nom} » (version ${VERSION}) en marche sur ${app.url} — données dans ${app.config.dossierDonnees}`,
  );
  console.log(
    app.config.inscription === 'courriel'
      ? 'Inscription ouverte à tous, avec vérification de l\'adresse par courriel.'
      : 'Inscription sur invitation.',
  );
  let arretDemande = false;
  const arreter = (signal) => {
    if (arretDemande) return;
    arretDemande = true;
    console.log(`Signal ${signal} reçu : arrêt du serveur…`);
    app.arreter().then(
      () => process.exit(0),
      (e) => {
        console.error("Erreur pendant l'arrêt", e);
        process.exit(1);
      },
    );
  };
  process.on('SIGTERM', () => arreter('SIGTERM'));
  process.on('SIGINT', () => arreter('SIGINT'));
}

function lanceDirectement() {
  try {
    return !!process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
}

if (lanceDirectement()) await principal();
