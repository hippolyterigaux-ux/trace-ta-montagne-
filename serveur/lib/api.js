// Toutes les routes /api. Chaque action reçoit un contexte déjà vérifié (session, corps)
// et renvoie { statut?, corps } ou { fichier } ; les erreurs prévues sont des ErreurApi.
import { promises as fs } from 'node:fs';
import {
  ErreurApi, champInvalide, RE_IDENTIFIANT, RE_ID, ROLES, ACTIVITES, RE_CLE_A_FAIRE, TYPES_A_FAIRE,
  normaliserIdentifiant, validerIdentifiant, validerNom, validerMotDePasse, texte,
  validerChampsSortie, validerPositionPhoto, validerImage,
} from './validation.js';
import {
  hacherMotDePasse, verifierMotDePasse, nouveauJeton, hacherJeton, RE_JETON, identifiantAleatoire,
  codeLisible, normaliserCode, codesEgaux, messageAttente,
} from './securite.js';
import { validerTrace, calculerBbox, calculerApercu } from './trace.js';
import {
  validerCourriel, normaliserCourriel, courrielPlausible, normaliserCodeCourriel, CodesCourriel,
} from './courriel.js';

const JOUR = 86_400_000;
export const DUREE_SESSION = 90 * JOUR;
const SESSIONS_MAX_PAR_COMPTE = 20;
const COMMENTAIRES_MAX = 500;
const INVITATIONS_MAX = 200;
export const PHOTOS_MAX = 12;
const PHOTOS_DANS_LE_FIL = 4;
export const A_FAIRE_MAX = 300;
const SEMAINES_MAX = 260;

export const LIMITE_CORPS = 16 * 1024;
export const LIMITE_CORPS_SORTIE = 3 * 1024 * 1024;
export const LIMITE_PHOTO = 4 * 1024 * 1024;
export const LIMITE_AVATAR = 2 * 1024 * 1024;

const iso = (t) => new Date(t).toISOString();
const jourIso = (t) => new Date(t).toISOString().slice(0, 10);
const debutJourUtc = (t) => Math.floor(t / JOUR) * JOUR;
// Lundi (à 0 h UTC) de la semaine qui contient cet instant.
const lundiDe = (t) => {
  const jour = debutJourUtc(t);
  return jour - ((new Date(jour).getUTCDay() + 6) % 7) * JOUR;
};

const introuvable = (message) => new ErreurApi(404, 'introuvable', message);
const sortieIntrouvable = () => introuvable("Cette sortie n'existe pas (ou a été supprimée).");
const membreIntrouvable = () => introuvable("Ce membre n'existe pas.");
const photoIntrouvable = () => introuvable("Cette photo n'existe pas (ou a été supprimée).");
const nonConnecte = () => new ErreurApi(401, 'non_connecte', 'Session expirée ou invalide. Reconnectez-vous.');
const reserveAdmin = () => new ErreurApi(403, 'reserve_admin', 'Cette action est réservée aux administrateurs.');
const rienAModifier = () => new ErreurApi(400, 'rien_a_modifier', 'Aucune modification demandée.');
const tropDEssais = (secondes) =>
  new ErreurApi(429, 'trop_d_essais', messageAttente(secondes), { reessayerDans: secondes });

export function aUnAdminActif(d) {
  for (const u of d.utilisateurs.values()) if (u.role === 'admin' && u.actif) return true;
  return false;
}

export function creerApi({ base, config, limiteur, limiteurCourriel, journal, leurre, amorce }) {
  const maintenant = config.maintenant;
  const parCourriel = config.inscription === 'courriel';
  const codesCourriel = new CodesCourriel({ dureeMs: config.dureeCodeCourrielMs, maintenant });
  const hacher = (mdp) => hacherMotDePasse(mdp, config.coutScrypt);
  const quotaPhotos = config.quotaPhotosMo * 1024 * 1024;

  // ---------- Petites fonctions de lecture ----------

  const estActif = (d, identifiant) => d.utilisateurs.get(identifiant)?.actif === true;
  const nomDe = (d, identifiant) => d.utilisateurs.get(identifiant)?.nom ?? identifiant;
  const avatarDe = (d, identifiant) => {
    const u = d.utilisateurs.get(identifiant);
    return { avatar: !!u?.avatar, avatarV: u?.avatarV ?? 0 };
  };

  // Dans une transaction : la personne connectée existe-t-elle toujours et est-elle active ?
  function exigerMoi(d, identifiant) {
    const u = d.utilisateurs.get(identifiant);
    if (!u || !u.actif) throw nonConnecte();
    return u;
  }

  function idSortie(v) {
    if (!RE_ID.test(v)) throw sortieIntrouvable();
    return v;
  }

  function identifiantChemin(v) {
    const id = normaliserIdentifiant(v);
    if (!RE_IDENTIFIANT.test(id)) throw membreIntrouvable();
    return id;
  }

  // Ce que tout le monde peut voir d'un membre.
  const vueMembre = (u) => ({
    identifiant: u.identifiant, nom: u.nom, role: u.role, avatar: !!u.avatar, avatarV: u.avatarV,
  });

  // `courriel` n'est montré qu'à la personne elle-même et aux administrateurs.
  const vueMoi = (u) => ({ ...vueMembre(u), bio: u.bio, lieu: u.lieu, courriel: u.courriel ?? null, cree: iso(u.cree) });

  function membreParCourriel(d, courriel) {
    for (const u of d.utilisateurs.values()) if (u.courriel === courriel) return u;
    return undefined;
  }

  // Abonnements visibles : seulement vers des comptes actifs.
  const suivisActifs = (d, u) => u.suit.filter((id) => estActif(d, id));
  function nbAbonnes(d, identifiant) {
    let n = 0;
    for (const u of d.utilisateurs.values()) if (u.actif && u.suit.includes(identifiant)) n++;
    return n;
  }

  function statistiques(d) {
    const stats = new Map();
    for (const s of d.sorties.values()) {
      let e = stats.get(s.auteur);
      if (!e) stats.set(s.auteur, (e = { sorties: 0, denivele: 0, distance: 0, derniereSortie: null }));
      e.sorties++;
      e.denivele += s.denivele ?? 0;
      e.distance += s.distance ?? 0;
      if (e.derniereSortie === null || s.date > e.derniereSortie) e.derniereSortie = s.date;
    }
    return stats;
  }
  const STATS_VIDES = { sorties: 0, denivele: 0, distance: 0, derniereSortie: null };

  function relation(d, moi, u) {
    const autre = u.identifiant !== moi.identifiant;
    return {
      suivi: autre && moi.suit.includes(u.identifiant),
      meSuit: autre && u.suit.includes(moi.identifiant),
      abonnes: nbAbonnes(d, u.identifiant),
      abonnements: suivisActifs(d, u).length,
    };
  }

  const vuePhoto = (p) => ({ id: p.id, lat: p.lat, lon: p.lon, legende: p.legende });

  // `moi` : la fiche de la personne qui regarde (pour chamMoi et aFaire).
  function vueResume(d, s, moi, toutesLesPhotos = false) {
    const a = avatarDe(d, s.auteur);
    return {
      id: s.id,
      auteur: s.auteur,
      auteurNom: nomDe(d, s.auteur),
      auteurAvatar: a.avatar,
      auteurAvatarV: a.avatarV,
      titre: s.titre,
      date: s.date,
      activite: s.activite,
      itineraire: s.itineraire,
      denivele: s.denivele,
      denivelePerdu: s.denivelePerdu,
      altMax: s.altMax,
      distance: s.distance,
      duree: s.duree,
      conditions: s.conditions,
      note: s.note,
      nbPoints: s.nbPoints,
      bbox: s.bbox,
      apercu: s.apercu,
      cree: s.cree,
      modifie: s.modifie,
      nbCommentaires: s.commentaires.length,
      photos: (toutesLesPhotos ? s.photos : s.photos.slice(0, PHOTOS_DANS_LE_FIL)).map(vuePhoto),
      nbPhotos: s.photos.length,
      chams: s.chams.filter((id) => estActif(d, id)).length,
      chamMoi: s.chams.includes(moi.identifiant),
      aFaire: moi.aFaire.some((e) => e.type === 'sortie' && e.ref === s.id),
    };
  }

  const vueCommentaire = (d, c) => {
    const a = avatarDe(d, c.auteur);
    return {
      id: c.id, auteur: c.auteur, auteurNom: nomDe(d, c.auteur), auteurAvatar: a.avatar, auteurAvatarV: a.avatarV,
      texte: c.texte, cree: c.cree,
    };
  };

  function vueDetail(d, s, moi, trace) {
    return {
      ...vueResume(d, s, moi, true),
      chamsDe: s.chams
        .filter((id) => estActif(d, id))
        .map((id) => ({ identifiant: id, nom: nomDe(d, id), ...avatarDe(d, id) })),
      commentaires: s.commentaires.map((c) => vueCommentaire(d, c)),
      trace,
    };
  }

  function etatInvitation(inv, t) {
    if (inv.expire <= t) return 'expiree';
    if (inv.utilisees >= inv.utilisations) return 'epuisee';
    return 'valide';
  }

  const vueInvitation = (inv, t) => ({
    code: inv.code,
    note: inv.note,
    utilisations: inv.utilisations,
    utilisees: inv.utilisees,
    utiliseePar: [...inv.utiliseePar],
    creePar: inv.creePar,
    cree: iso(inv.cree),
    expire: iso(inv.expire),
    etat: etatInvitation(inv, t),
  });

  // Ordre du fil : date de sortie, puis date de création, puis id ; les plus récentes d'abord.
  function ordre(a, b) {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    if (a.cree !== b.cree) return a.cree < b.cree ? 1 : -1;
    return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
  }
  const encoderCurseur = (s) => Buffer.from(`${s.date}|${s.cree}|${s.id}`).toString('base64url');
  function decoderCurseur(v) {
    const m = /^[A-Za-z0-9_-]{1,120}$/.test(v)
      ? /^(\d{4}-\d{2}-\d{2})\|(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)\|([0-9a-f]{20})$/.exec(
          Buffer.from(v, 'base64url').toString('utf8'),
        )
      : null;
    if (!m) throw champInvalide('avant', "Le paramètre « avant » n'est pas un curseur valide.");
    return { date: m[1], cree: m[2], id: m[3] };
  }

  // ---------- Sessions ----------

  function supprimerSessions(d, identifiant, saufHache = null) {
    for (const [hache, s] of d.sessions) {
      if (s.identifiant === identifiant && hache !== saufHache) d.sessions.delete(hache);
    }
  }

  // À appeler dans une transaction. Renvoie le jeton (qui n'est enregistré nulle part en clair).
  function ouvrirSession(d, u, t) {
    const miennes = [];
    for (const [hache, s] of d.sessions) {
      if (s.expire <= t) d.sessions.delete(hache);
      else if (s.identifiant === u.identifiant) miennes.push(s);
    }
    miennes.sort((a, b) => a.vu - b.vu);
    while (miennes.length >= SESSIONS_MAX_PAR_COMPTE) d.sessions.delete(miennes.shift().hache);
    const jeton = nouveauJeton();
    const hache = hacherJeton(jeton);
    d.sessions.set(hache, { hache, identifiant: u.identifiant, cree: t, vu: t, expire: t + DUREE_SESSION });
    u.vu = t;
    return jeton;
  }

  // Vérifie le jeton de la requête. Renvoie { moi, hacheSession } ou lève une erreur 401.
  async function authentifier(req, requete, jetonDansAdresse = false) {
    let jeton = null;
    const m = /^Bearer +(\S+)$/i.exec(req.headers.authorization || '');
    if (m) jeton = m[1];
    else if (jetonDansAdresse) jeton = requete.get('jeton');
    if (!jeton || !RE_JETON.test(jeton)) throw nonConnecte();
    const hache = hacherJeton(jeton);
    const t = maintenant();
    const s = base.donnees.sessions.get(hache);
    if (!s || s.expire <= t) throw nonConnecte();
    const u = base.donnees.utilisateurs.get(s.identifiant);
    if (!u || !u.actif) throw nonConnecte();
    if (t - s.vu >= JOUR) {
      // Prolongation glissante : au plus une écriture par jour et par session.
      try {
        await base.transaction((d, tx) => {
          const s2 = d.sessions.get(hache);
          const u2 = d.utilisateurs.get(s.identifiant);
          if (!s2 || !u2 || t - s2.vu < JOUR) {
            tx.sansEcriture = true;
            return;
          }
          s2.vu = t;
          s2.expire = t + DUREE_SESSION;
          u2.vu = t;
        });
      } catch (e) {
        journal.erreur('Prolongation de session impossible', e);
      }
      const u3 = base.donnees.utilisateurs.get(s.identifiant);
      if (!u3 || !u3.actif || !base.donnees.sessions.has(hache)) throw nonConnecte();
      return { moi: u3, hacheSession: hache };
    }
    return { moi: u, hacheSession: hache };
  }

  // ---------- Invitations et inscription ----------

  // Renvoie { admin: true } ou { invitation } ; lève une erreur 403 si le code ne convient pas.
  function examinerCode(d, code, t) {
    const invalide = () =>
      new ErreurApi(403, 'code_invalide', "Ce code d'invitation n'est pas valable. Vérifiez-le ou demandez-en un nouveau.");
    if (!code) throw invalide();
    if (amorce.code && codesEgaux(code, amorce.code) && !aUnAdminActif(d)) return { admin: true };
    const inv = d.invitations.get(code);
    if (!inv) throw invalide();
    if (inv.expire <= t) {
      throw new ErreurApi(403, 'code_expire', "Ce code d'invitation a expiré. Demandez-en un nouveau.");
    }
    if (inv.utilisees >= inv.utilisations) {
      throw new ErreurApi(403, 'code_epuise', "Ce code d'invitation a déjà été utilisé. Demandez-en un nouveau.");
    }
    return { invitation: inv };
  }

  // ---------- Codes envoyés par courriel (mode d'inscription « courriel ») ----------

  const codeCourrielInvalide = () =>
    new ErreurApi(403, 'code_courriel_invalide', "Ce code de vérification n'est pas le bon, ou il a expiré. Demandez-en un nouveau.");
  const courrielIndisponible = (message) => new ErreurApi(503, 'courriel_indisponible', message);
  const minutesCode = Math.round(config.dureeCodeCourrielMs / 60_000);
  const envois = { jour: null, nombre: 0 }; // plafond quotidien : protège le compte d'expédition

  function exigerModeCourriel() {
    if (!parCourriel) {
      throw new ErreurApi(403, 'courriel_inactif', "Ce groupe n'utilise pas les courriels : l'inscription se fait sur invitation.");
    }
  }

  function lireCodeCourriel(v) {
    if (typeof v !== 'string' || v.trim() === '') {
      throw champInvalide('codeCourriel', 'Le code reçu par courriel est obligatoire.');
    }
    return normaliserCodeCourriel(v); // null : forme impossible, traité comme un code faux
  }

  function compterEnvoi() {
    const jour = jourIso(maintenant());
    if (envois.jour !== jour) Object.assign(envois, { jour, nombre: 0 });
    if (envois.nombre >= config.courrielsParJour) {
      throw courrielIndisponible("Trop de courriels envoyés aujourd'hui. Réessayez demain.");
    }
    envois.nombre++;
  }

  const messages = {
    inscription: (code) => ({
      sujet: `${code} : votre code pour ${config.nom}`,
      texte: [
        'Bonjour,',
        '',
        `Voici votre code pour créer votre compte « ${config.nom} » :`,
        '',
        `    ${code.slice(0, 3)} ${code.slice(3)}`,
        '',
        `Il est valable ${minutesCode} minutes. Saisissez-le dans l'application.`,
        '',
        "Si vous n'avez rien demandé, ignorez ce message : sans ce code, aucun compte n'est créé.",
      ].join('\n'),
    }),
    dejaInscrit: (u) => ({
      sujet: `Vous avez déjà un compte ${config.nom}`,
      texte: [
        'Bonjour,',
        '',
        `Quelqu'un (vous, sans doute) a voulu créer un compte « ${config.nom} » avec cette adresse,`,
        `mais elle a déjà un compte : votre identifiant est « ${u.identifiant} ».`,
        '',
        "Connectez-vous avec cet identifiant ou avec cette adresse. Mot de passe perdu ?",
        "Choisissez « Mot de passe oublié » sur l'écran de connexion.",
      ].join('\n'),
    }),
    motDePasse: (code) => ({
      sujet: `${code} : votre code pour changer de mot de passe`,
      texte: [
        'Bonjour,',
        '',
        `Voici votre code pour choisir un nouveau mot de passe « ${config.nom} » :`,
        '',
        `    ${code.slice(0, 3)} ${code.slice(3)}`,
        '',
        `Il est valable ${minutesCode} minutes. Saisissez-le dans l'application.`,
        '',
        "Si vous n'avez rien demandé, ignorez ce message : votre mot de passe ne change pas.",
      ].join('\n'),
    }),
  };

  async function demanderCodeCourriel({ corps, ip }) {
    exigerModeCourriel();
    const usage = corps.usage ?? 'inscription';
    if (usage !== 'inscription' && usage !== 'mot_de_passe') {
      throw champInvalide('usage', 'Le champ « usage » doit valoir « inscription » ou « mot_de_passe ».');
    }
    const courriel = validerCourriel(corps.courriel);
    // Chaque demande compte, réussie ou non : on ne peut pas faire envoyer des courriels en rafale.
    const cles = [`code|ip|${ip}`, `code|adresse|${courriel}`];
    const attente = Math.max(...cles.map((c) => limiteurCourriel.attente(c)));
    if (attente) throw tropDEssais(attente);
    for (const c of cles) limiteurCourriel.noter(c);

    const u = membreParCourriel(base.donnees, courriel);
    const reponse = { corps: { ok: true, valideMinutes: minutesCode } };
    if (usage === 'mot_de_passe') {
      // La réponse est la même, et aussi rapide, que l'adresse ait un compte ou non.
      if (u && u.actif) {
        try {
          compterEnvoi();
        } catch {
          return reponse;
        }
        const code = codesCourriel.creer('mot_de_passe', courriel);
        config.envoyerCourriel({ a: courriel, ...messages.motDePasse(code) }).catch((e) => {
          journal.erreur("Envoi du courriel « mot de passe oublié » impossible", e);
        });
      }
      return reponse;
    }
    compterEnvoi();
    // Adresse déjà inscrite : la réponse est la même, et le courriel explique la situation.
    const message = u ? messages.dejaInscrit(u) : messages.inscription(codesCourriel.creer('inscription', courriel));
    try {
      await config.envoyerCourriel({ a: courriel, ...message });
    } catch (e) {
      journal.erreur("Envoi du courriel d'inscription impossible", e);
      codesCourriel.oublier('inscription', courriel);
      throw courrielIndisponible("Le courriel n'a pas pu être envoyé. Vérifiez l'adresse, ou réessayez dans quelques minutes.");
    }
    return reponse;
  }

  async function inscription({ corps, ip }) {
    const cleIp = `inscription|ip|${ip}`;
    const attente = limiteur.attente(cleIp);
    if (attente) throw tropDEssais(attente);
    const aUnCode = typeof corps.code === 'string' && corps.code.trim() !== '';
    // Sur invitation : le code est obligatoire. Par courriel : l'adresse vérifiée est obligatoire,
    // et un code (administrateur ou invitation) reste accepté en plus.
    if (!parCourriel && !aUnCode) throw champInvalide('code', "Le code d'invitation est obligatoire.");
    const courriel = parCourriel ? validerCourriel(corps.courriel) : null;
    const codeCourriel = parCourriel ? lireCodeCourriel(corps.codeCourriel) : null;
    const identifiant = validerIdentifiant(corps.identifiant);
    const nom = validerNom(corps.nom);
    const motDePasse = validerMotDePasse(corps.motDePasse);
    const code = aUnCode ? normaliserCode(corps.code) : null;
    const identifiantPris = () =>
      new ErreurApi(409, 'identifiant_pris', 'Cet identifiant est déjà pris. Choisissez-en un autre.');
    const courrielPris = () =>
      new ErreurApi(409, 'courriel_pris', 'Cette adresse a déjà un compte. Connectez-vous, ou choisissez « Mot de passe oublié ».');

    // Les codes d'abord : sans code valable, on n'apprend rien sur les identifiants existants
    // et on ne fait pas travailler le serveur. Un mauvais code compte comme un essai raté.
    try {
      if (parCourriel && !codesCourriel.verifier('inscription', courriel, codeCourriel)) throw codeCourrielInvalide();
      if (aUnCode) examinerCode(base.donnees, code, maintenant());
    } catch (e) {
      limiteur.noter(cleIp);
      throw e;
    }
    if (base.donnees.utilisateurs.has(identifiant)) throw identifiantPris();

    const mdp = await hacher(motDePasse);
    let jeton;
    let parCodeAdmin = false;
    const moi = await base.transaction((d) => {
      const t = maintenant();
      const r = aUnCode ? examinerCode(d, code, t) : {};
      if (d.utilisateurs.has(identifiant)) throw identifiantPris();
      if (courriel && membreParCourriel(d, courriel)) throw courrielPris();
      const u = {
        identifiant, nom, role: r.admin ? 'admin' : 'membre', actif: true, bio: null, lieu: null,
        avatar: null, avatarV: 0, mdp, suit: [], aFaire: [], courriel, cree: t, vu: t,
      };
      d.utilisateurs.set(identifiant, u);
      if (r.admin) parCodeAdmin = true;
      else if (r.invitation) {
        r.invitation.utilisees++;
        r.invitation.utiliseePar.push(identifiant);
      }
      jeton = ouvrirSession(d, u, t);
      return vueMoi(u);
    });
    if (courriel) codesCourriel.oublier('inscription', courriel);
    if (parCodeAdmin) {
      // Le code administrateur ne sert qu'une fois : on l'oublie et on supprime son fichier.
      amorce.code = null;
      await fs.unlink(amorce.fichier).catch(() => {});
      journal.info(`Compte administrateur « ${identifiant} » créé. Le code administrateur n'est plus valable.`);
    }
    return { statut: 201, corps: { jeton, moi } };
  }

  // Mot de passe oublié : le code reçu par courriel permet d'en choisir un nouveau.
  async function reinitialiserParCourriel({ corps, ip }) {
    exigerModeCourriel();
    const cleIp = `reinitialisation|ip|${ip}`;
    const attente = limiteur.attente(cleIp);
    if (attente) throw tropDEssais(attente);
    const courriel = validerCourriel(corps.courriel);
    const codeCourriel = lireCodeCourriel(corps.codeCourriel);
    const motDePasse = validerMotDePasse(corps.motDePasse);
    if (!codesCourriel.verifier('mot_de_passe', courriel, codeCourriel)) {
      limiteur.noter(cleIp);
      throw codeCourrielInvalide();
    }
    const mdp = await hacher(motDePasse);
    let jeton;
    const moi = await base.transaction((d) => {
      const u = membreParCourriel(d, courriel);
      if (!u || !u.actif) throw codeCourrielInvalide();
      u.mdp = mdp;
      supprimerSessions(d, u.identifiant); // tous les appareils sont déconnectés
      jeton = ouvrirSession(d, u, maintenant());
      return vueMoi(u);
    });
    codesCourriel.oublier('mot_de_passe', courriel);
    limiteur.effacer(`connexion|id|${moi.identifiant}`);
    return { corps: { jeton, moi } };
  }

  async function connexion({ corps, ip }) {
    if (typeof corps.identifiant !== 'string' || corps.identifiant.trim() === '') {
      throw champInvalide('identifiant', "L'identifiant est obligatoire.");
    }
    if (typeof corps.motDePasse !== 'string' || corps.motDePasse === '') {
      throw champInvalide('motDePasse', 'Le mot de passe est obligatoire.');
    }
    // On se connecte avec son identifiant ou, si le groupe utilise les courriels, avec son adresse.
    const saisi = normaliserIdentifiant(corps.identifiant);
    const parAdresse = parCourriel && saisi.includes('@');
    const plausible = parAdresse ? courrielPlausible(normaliserCourriel(saisi)) : RE_IDENTIFIANT.test(saisi);
    const u = !plausible ? undefined
      : parAdresse ? membreParCourriel(base.donnees, saisi) : base.donnees.utilisateurs.get(saisi);
    // La limite suit le compte visé : alterner identifiant et adresse ne donne pas plus d'essais.
    const identifiant = u ? u.identifiant : saisi;
    const cleIp = `connexion|ip|${ip}`;
    const cleId = plausible ? `connexion|id|${identifiant}` : null;
    const attente = Math.max(limiteur.attente(cleIp), cleId ? limiteur.attente(cleId) : 0);
    if (attente) throw tropDEssais(attente);
    // L'essai est compté d'avance (et décompté s'il réussit) : des essais lancés en même temps
    // ne peuvent pas contourner la limite.
    limiteur.noter(cleIp);
    if (cleId) limiteur.noter(cleId);

    // Même travail que le compte existe ou non : la durée de la réponse ne renseigne pas.
    let bon;
    try {
      bon = await verifierMotDePasse(corps.motDePasse, u ? u.mdp : leurre);
    } catch (e) {
      // Serveur saturé : l'essai n'a pas eu lieu, il ne compte pas.
      limiteur.annuler(cleIp);
      if (cleId) limiteur.annuler(cleId);
      throw e;
    }
    if (!u || !bon) {
      throw new ErreurApi(401, 'identifiants_incorrects', 'Identifiant ou mot de passe incorrect.');
    }
    limiteur.annuler(cleIp);
    limiteur.effacer(cleId);

    let jeton;
    const moi = await base.transaction((d) => {
      const u2 = d.utilisateurs.get(identifiant);
      if (!u2 || !u2.actif) {
        throw new ErreurApi(403, 'compte_desactive', 'Ce compte a été désactivé. Contactez un administrateur du groupe.');
      }
      jeton = ouvrirSession(d, u2, maintenant());
      return vueMoi(u2);
    });
    return { corps: { jeton, moi } };
  }

  async function deconnexion({ hacheSession }) {
    await base.transaction((d, tx) => {
      if (!d.sessions.delete(hacheSession)) tx.sansEcriture = true;
    });
    return { corps: { ok: true } };
  }

  async function modifierMoi({ corps, moi, hacheSession }) {
    const modifs = {};
    if (corps.nom !== undefined) modifs.nom = validerNom(corps.nom);
    if (corps.bio !== undefined) {
      modifs.bio = texte(corps.bio, 'bio', { libelle: 'La présentation', max: 300, multiligne: true });
    }
    if (corps.lieu !== undefined) modifs.lieu = texte(corps.lieu, 'lieu', { libelle: 'Le lieu', max: 60 });
    let mdp = null;
    if (corps.nouveauMotDePasse !== undefined && corps.nouveauMotDePasse !== null) {
      validerMotDePasse(corps.nouveauMotDePasse, 'nouveauMotDePasse');
      if (typeof corps.motDePasseActuel !== 'string' || corps.motDePasseActuel === '') {
        throw champInvalide('motDePasseActuel', 'Pour changer de mot de passe, indiquez aussi le mot de passe actuel.');
      }
      const cle = `mdp|${moi.identifiant}`;
      const attente = limiteur.attente(cle);
      if (attente) throw tropDEssais(attente);
      limiteur.noter(cle);
      if (!(await verifierMotDePasse(corps.motDePasseActuel, moi.mdp))) {
        throw new ErreurApi(403, 'mot_de_passe_incorrect', "Le mot de passe actuel n'est pas le bon.");
      }
      limiteur.effacer(cle);
      mdp = await hacher(corps.nouveauMotDePasse);
    }
    if (!mdp && Object.keys(modifs).length === 0) throw rienAModifier();
    const vue = await base.transaction((d) => {
      const u = exigerMoi(d, moi.identifiant);
      Object.assign(u, modifs);
      if (mdp) {
        u.mdp = mdp;
        supprimerSessions(d, u.identifiant, hacheSession); // les autres appareils sont déconnectés
      }
      return vueMoi(u);
    });
    return { corps: { moi: vue } };
  }

  // ---------- Avatar ----------

  async function changerAvatar({ corps, typeContenu, moi }) {
    const ext = validerImage(corps, typeContenu);
    const avatar = { id: identifiantAleatoire(), ext, type: typeContenu, taille: corps.length };
    let vue;
    try {
      vue = await base.transaction(async (d, tx) => {
        const u = exigerMoi(d, moi.identifiant);
        await base.ecrireAvatar(avatar.id, ext, corps);
        const ancien = u.avatar;
        if (ancien) tx.apres.push(() => base.supprimerAvatar(ancien.id, ancien.ext));
        u.avatar = avatar;
        u.avatarV++;
        return vueMoi(u);
      });
    } catch (e) {
      await base.supprimerAvatar(avatar.id, ext); // identifiant tout neuf : sans risque
      throw e;
    }
    return { corps: { moi: vue } };
  }

  async function retirerAvatar({ moi }) {
    const vue = await base.transaction((d, tx) => {
      const u = exigerMoi(d, moi.identifiant);
      if (!u.avatar) tx.sansEcriture = true;
      else {
        const ancien = u.avatar;
        tx.apres.push(() => base.supprimerAvatar(ancien.id, ancien.ext));
        u.avatar = null;
        u.avatarV++;
      }
      return vueMoi(u);
    });
    return { corps: { moi: vue } };
  }

  function lireAvatar({ params }) {
    const absent = () => introuvable("Ce membre n'a pas de photo de profil.");
    const u = base.donnees.utilisateurs.get(identifiantChemin(params.identifiant));
    if (!u || !u.avatar) throw absent();
    return { fichier: { chemin: base.cheminAvatar(u.avatar.id, u.avatar.ext), type: u.avatar.type, absent } };
  }

  // ---------- Sorties ----------

  function deriverTrace(points) {
    return {
      nbPoints: points.length,
      bbox: calculerBbox(points),
      apercu: calculerApercu(points),
      traceRev: identifiantAleatoire(4),
    };
  }

  function listerSorties({ requete, moi }) {
    const d = base.donnees;
    let limite = 20;
    if (requete.has('limite')) {
      const v = requete.get('limite');
      limite = /^\d{1,2}$/.test(v) ? Number(v) : 0;
      if (limite < 1 || limite > 50) throw champInvalide('limite', 'Le paramètre « limite » doit être un nombre entre 1 et 50.');
    }
    const fil = requete.get('fil') ?? 'tous';
    if (fil !== 'tous' && fil !== 'abonnements') {
      throw champInvalide('fil', 'Le paramètre « fil » doit valoir « tous » ou « abonnements ».');
    }
    const activite = requete.get('activite');
    if (activite !== null && !ACTIVITES.includes(activite)) {
      throw champInvalide('activite', `Le paramètre « activite » doit être l'une de ces valeurs : ${ACTIVITES.join(', ')}.`);
    }
    const auteur = requete.has('auteur') ? validerIdentifiant(requete.get('auteur'), 'auteur') : null;
    const curseur = requete.has('avant') ? decoderCurseur(requete.get('avant')) : null;

    let suivis = null;
    if (fil === 'abonnements') suivis = new Set([moi.identifiant, ...suivisActifs(d, moi)]);
    const liste = [];
    for (const s of d.sorties.values()) {
      if (auteur && s.auteur !== auteur) continue;
      if (activite && s.activite !== activite) continue;
      if (suivis && !suivis.has(s.auteur)) continue;
      if (curseur && ordre(curseur, s) >= 0) continue; // on ne garde que ce qui vient après le curseur
      liste.push(s);
    }
    liste.sort(ordre);
    const page = liste.slice(0, limite);
    return {
      corps: {
        sorties: page.map((s) => vueResume(d, s, moi)),
        suivant: liste.length > limite ? encoderCurseur(page[page.length - 1]) : null,
      },
    };
  }

  async function creerSortie({ corps, moi }) {
    const t = maintenant();
    const champs = validerChampsSortie(corps, { partiel: false, maintenant: t });
    const points = validerTrace(corps.trace);
    const id = identifiantAleatoire();
    const sortie = {
      id,
      auteur: moi.identifiant,
      ...champs,
      nbPoints: 0, bbox: null, apercu: null, traceRev: null,
      cree: iso(t),
      modifie: iso(t),
      commentaires: [], photos: [], chams: [],
    };
    if (points) Object.assign(sortie, deriverTrace(points));
    let vue;
    try {
      vue = await base.transaction(async (d) => {
        exigerMoi(d, moi.identifiant);
        if (points) await base.ecrireTrace(id, sortie.traceRev, points);
        d.sorties.set(id, sortie);
        return vueResume(d, sortie, exigerMoi(d, moi.identifiant), true);
      });
    } catch (e) {
      if (points) await base.supprimerTrace(id);
      throw e;
    }
    return { statut: 201, corps: { sortie: vue } };
  }

  // Passe par la file d'attente des écritures : la trace lue correspond toujours au résumé.
  async function lireSortie({ params, moi }) {
    const id = idSortie(params.id);
    const sortie = await base.transaction(async (d, tx) => {
      tx.sansEcriture = true;
      const s = d.sorties.get(id);
      if (!s) throw sortieIntrouvable();
      let trace = null;
      if (s.traceRev) {
        const f = await base.lireTrace(id);
        if (f) {
          trace = f.points;
          if (typeof f.rev === 'string' && f.rev !== s.traceRev) {
            // Le serveur a été interrompu entre l'écriture de la trace et celle du résumé :
            // on recalcule l'aperçu à partir de la trace réellement enregistrée.
            s.nbPoints = f.points.length;
            s.bbox = calculerBbox(f.points);
            s.apercu = calculerApercu(f.points);
            s.traceRev = f.rev;
            tx.sansEcriture = false;
          }
        }
      }
      return vueDetail(d, s, exigerMoi(d, moi.identifiant), trace);
    });
    return { corps: { sortie } };
  }

  async function modifierSortie({ params, corps, moi }) {
    const id = idSortie(params.id);
    const t = maintenant();
    const champs = validerChampsSortie(corps, { partiel: true, maintenant: t });
    const changeTrace = corps.trace !== undefined;
    const points = changeTrace ? validerTrace(corps.trace) : null;
    if (!changeTrace && Object.keys(champs).length === 0) throw rienAModifier();
    const derive = points ? deriverTrace(points) : null;
    const sortie = await base.transaction(async (d, tx) => {
      exigerMoi(d, moi.identifiant);
      const avant = d.sorties.get(id);
      if (!avant) throw sortieIntrouvable();
      if (avant.auteur !== moi.identifiant) {
        throw new ErreurApi(403, 'pas_auteur', 'Seule la personne qui a créé cette sortie peut la modifier.');
      }
      if (points) await base.ecrireTrace(id, derive.traceRev, points);
      const s = d.sorties.get(id);
      Object.assign(s, champs);
      if (points) Object.assign(s, derive);
      else if (changeTrace) {
        // Le fichier est retiré dans la file d'attente : une nouvelle trace envoyée juste après
        // ne risque pas d'être effacée par erreur.
        if (s.traceRev !== null) tx.apres.push(() => base.supprimerTrace(id));
        Object.assign(s, { nbPoints: 0, bbox: null, apercu: null, traceRev: null });
      }
      s.modifie = iso(t);
      return vueResume(d, s, exigerMoi(d, moi.identifiant), true);
    });
    return { corps: { sortie } };
  }

  async function supprimerSortie({ params, moi }) {
    const id = idSortie(params.id);
    await base.transaction((d, tx) => {
      const u = exigerMoi(d, moi.identifiant);
      const s = d.sorties.get(id);
      if (!s) throw sortieIntrouvable();
      if (s.auteur !== u.identifiant && u.role !== 'admin') {
        throw new ErreurApi(403, 'pas_auteur', 'Seuls son auteur ou un administrateur peuvent supprimer cette sortie.');
      }
      tx.apres.push(() => base.supprimerTrace(id), () => base.supprimerPhotosSortie(id));
      const t = maintenant();
      d.sorties.delete(id); // les commentaires, les chams et la liste des photos partent avec
      for (const sg of d.signalements.values()) {
        if (sg.sortie !== id) continue;
        sg.titre = s.titre; // on garde le dernier titre connu, pour que l'admin sache de quoi il s'agissait
        if (!sg.traite) Object.assign(sg, { traite: true, traiteLe: t, traitePar: null });
      }
      for (const x of d.utilisateurs.values()) {
        if (x.aFaire.some((e) => e.type === 'sortie' && e.ref === id)) {
          x.aFaire = x.aFaire.filter((e) => !(e.type === 'sortie' && e.ref === id));
        }
      }
    });
    return { corps: { ok: true } };
  }

  // ---------- Commentaires ----------

  async function commenter({ params, corps, moi }) {
    const id = idSortie(params.id);
    const contenu = texte(corps.texte, 'texte', { libelle: 'Le commentaire', min: 1, max: 1000, multiligne: true });
    const r = await base.transaction((d) => {
      exigerMoi(d, moi.identifiant);
      const s = d.sorties.get(id);
      if (!s) throw sortieIntrouvable();
      if (s.commentaires.length >= COMMENTAIRES_MAX) {
        throw new ErreurApi(409, 'trop_de_commentaires', `Cette sortie a atteint la limite de ${COMMENTAIRES_MAX} commentaires.`);
      }
      const c = { id: identifiantAleatoire(), auteur: moi.identifiant, texte: contenu, cree: iso(maintenant()) };
      s.commentaires.push(c);
      return { commentaire: vueCommentaire(d, c), nbCommentaires: s.commentaires.length };
    });
    return { statut: 201, corps: r };
  }

  async function supprimerCommentaire({ params, moi }) {
    const id = idSortie(params.id);
    const absent = () => introuvable("Ce commentaire n'existe pas (ou a été supprimé).");
    if (!RE_ID.test(params.cid)) throw absent();
    const r = await base.transaction((d) => {
      const u = exigerMoi(d, moi.identifiant);
      const s = d.sorties.get(id);
      if (!s) throw sortieIntrouvable();
      const i = s.commentaires.findIndex((c) => c.id === params.cid);
      if (i < 0) throw absent();
      if (s.commentaires[i].auteur !== u.identifiant && u.role !== 'admin') {
        throw new ErreurApi(403, 'pas_auteur', 'Seuls son auteur ou un administrateur peuvent supprimer ce commentaire.');
      }
      s.commentaires.splice(i, 1);
      return { ok: true, nbCommentaires: s.commentaires.length };
    });
    return { corps: r };
  }

  // ---------- Chams (l'équivalent des « j'aime ») ----------

  function changerCham(donner) {
    return async ({ params, moi }) => {
      const id = idSortie(params.id);
      const r = await base.transaction((d, tx) => {
        exigerMoi(d, moi.identifiant);
        const s = d.sorties.get(id);
        if (!s) throw sortieIntrouvable();
        const i = s.chams.indexOf(moi.identifiant);
        if (donner && i < 0) s.chams.push(moi.identifiant);
        else if (!donner && i >= 0) s.chams.splice(i, 1);
        else tx.sansEcriture = true; // déjà dans l'état demandé
        return { chams: s.chams.filter((x) => estActif(d, x)).length, chamMoi: donner };
      });
      return { corps: r };
    };
  }

  // ---------- Photos ----------

  function octetsPhotos(d) {
    let nombre = 0;
    let octets = 0;
    for (const s of d.sorties.values()) {
      for (const p of s.photos) {
        nombre++;
        octets += p.taille;
      }
    }
    return { nombre, octets };
  }

  async function ajouterPhoto({ params, requete, corps, typeContenu, moi }) {
    const id = idSortie(params.id);
    const ext = validerImage(corps, typeContenu);
    const { lat, lon } = validerPositionPhoto(requete.get('lat'), requete.get('lon'));
    const legende = texte(requete.get('legende'), 'legende', { libelle: 'La légende', max: 200 });
    const photo = {
      id: identifiantAleatoire(), ext, type: typeContenu, taille: corps.length, lat, lon, legende,
      cree: iso(maintenant()),
    };
    let r;
    try {
      r = await base.transaction(async (d) => {
        exigerMoi(d, moi.identifiant);
        const avant = d.sorties.get(id);
        if (!avant) throw sortieIntrouvable();
        if (avant.auteur !== moi.identifiant) {
          throw new ErreurApi(403, 'pas_auteur', 'Seule la personne qui a créé cette sortie peut y ajouter des photos.');
        }
        if (avant.photos.length >= PHOTOS_MAX) {
          throw new ErreurApi(409, 'trop_de_photos', `Une sortie peut contenir ${PHOTOS_MAX} photos au maximum.`);
        }
        if (octetsPhotos(d).octets + photo.taille > quotaPhotos) {
          throw new ErreurApi(
            507,
            'quota_photos',
            "L'espace réservé aux photos est plein sur le serveur. Prévenez un administrateur du groupe.",
          );
        }
        await base.ecrirePhoto(id, photo.id, ext, corps);
        const s = d.sorties.get(id);
        s.photos.push(photo);
        s.modifie = photo.cree;
        return { photo: vuePhoto(photo), nbPhotos: s.photos.length };
      });
    } catch (e) {
      await base.supprimerPhoto(id, photo.id, ext);
      throw e;
    }
    return { statut: 201, corps: r };
  }

  function lirePhoto({ params }) {
    if (!RE_ID.test(params.sid) || !RE_ID.test(params.pid)) throw photoIntrouvable();
    const p = base.donnees.sorties.get(params.sid)?.photos.find((x) => x.id === params.pid);
    if (!p) throw photoIntrouvable();
    // Le chemin n'est construit qu'avec des identifiants créés par le serveur et retrouvés en base.
    return { fichier: { chemin: base.cheminPhoto(params.sid, p.id, p.ext), type: p.type, absent: photoIntrouvable } };
  }

  async function supprimerPhoto({ params, moi }) {
    const id = idSortie(params.id);
    if (!RE_ID.test(params.pid)) throw photoIntrouvable();
    const r = await base.transaction((d, tx) => {
      const u = exigerMoi(d, moi.identifiant);
      const s = d.sorties.get(id);
      if (!s) throw sortieIntrouvable();
      const i = s.photos.findIndex((p) => p.id === params.pid);
      if (i < 0) throw photoIntrouvable();
      if (s.auteur !== u.identifiant && u.role !== 'admin') {
        throw new ErreurApi(403, 'pas_auteur', "Seuls l'auteur de la sortie ou un administrateur peuvent supprimer cette photo.");
      }
      const { ext } = s.photos[i];
      tx.apres.push(() => base.supprimerPhoto(id, params.pid, ext));
      s.photos.splice(i, 1);
      return { ok: true, nbPhotos: s.photos.length };
    });
    return { corps: r };
  }

  // ---------- Signalements ----------

  async function signaler({ params, corps, moi }) {
    const id = idSortie(params.id);
    const motif = texte(corps.motif, 'motif', { libelle: 'Le motif du signalement', min: 1, max: 500, multiligne: true });
    let nouveau = false;
    const r = await base.transaction((d, tx) => {
      exigerMoi(d, moi.identifiant);
      const s = d.sorties.get(id);
      if (!s) throw sortieIntrouvable();
      for (const sg of d.signalements.values()) {
        if (sg.sortie === id && sg.par === moi.identifiant && !sg.traite) {
          tx.sansEcriture = true; // déjà signalé par cette personne : on ne crée pas de doublon
          return { ok: true, signalement: { id: sg.id, motif: sg.motif, cree: iso(sg.cree) } };
        }
      }
      const t = maintenant();
      // Ménage : les signalements traités depuis plus d'un an ne sont pas gardés.
      for (const [cle, sg] of d.signalements) if (sg.traite && sg.traiteLe + 365 * JOUR < t) d.signalements.delete(cle);
      const sg = {
        id: identifiantAleatoire(), sortie: id, titre: s.titre, auteur: s.auteur, par: moi.identifiant, motif,
        cree: t, traite: false, traiteLe: null, traitePar: null,
      };
      d.signalements.set(sg.id, sg);
      nouveau = true;
      return { ok: true, signalement: { id: sg.id, motif: sg.motif, cree: iso(sg.cree) } };
    });
    return { statut: nouveau ? 201 : 200, corps: r };
  }

  const vueSignalement = (d, sg) => ({
    id: sg.id,
    sortie: sg.sortie,
    sortieExiste: d.sorties.has(sg.sortie),
    titre: d.sorties.get(sg.sortie)?.titre ?? sg.titre,
    auteur: sg.auteur,
    auteurNom: nomDe(d, sg.auteur),
    par: sg.par,
    parNom: nomDe(d, sg.par),
    motif: sg.motif,
    cree: iso(sg.cree),
    traite: sg.traite,
    traiteLe: sg.traiteLe === null ? null : iso(sg.traiteLe),
    traitePar: sg.traitePar,
  });

  function listerSignalements() {
    const d = base.donnees;
    const signalements = [...d.signalements.values()]
      .sort((a, b) => Number(a.traite) - Number(b.traite) || b.cree - a.cree || (a.id < b.id ? -1 : 1))
      .map((sg) => vueSignalement(d, sg));
    return { corps: { signalements } };
  }

  async function traiterSignalement({ params, corps, moi }) {
    const absent = () => introuvable("Ce signalement n'existe pas.");
    if (!RE_ID.test(params.sid)) throw absent();
    if (corps.traite !== true) {
      throw champInvalide('traite', 'Envoyez { "traite": true } pour marquer ce signalement comme traité.');
    }
    const signalement = await base.transaction((d, tx) => {
      exigerAdmin(d, moi.identifiant);
      const sg = d.signalements.get(params.sid);
      if (!sg) throw absent();
      if (sg.traite) tx.sansEcriture = true;
      else Object.assign(sg, { traite: true, traiteLe: maintenant(), traitePar: moi.identifiant });
      return vueSignalement(d, sg);
    });
    return { corps: { signalement } };
  }

  // ---------- Membres, statistiques et abonnements ----------

  function listerMembres({ moi }) {
    const d = base.donnees;
    const stats = statistiques(d);
    const membres = [];
    for (const u of d.utilisateurs.values()) {
      if (!u.actif) continue;
      const st = stats.get(u.identifiant) ?? STATS_VIDES;
      membres.push({
        ...vueMembre(u),
        sorties: st.sorties,
        derniereSortie: st.derniereSortie,
        ...relation(d, moi, u),
      });
    }
    membres.sort((a, b) => a.nom.localeCompare(b.nom, 'fr') || (a.identifiant < b.identifiant ? -1 : 1));
    return { corps: { membres } };
  }

  function membreActif(d, v) {
    const u = d.utilisateurs.get(identifiantChemin(v));
    if (!u || !u.actif) throw membreIntrouvable();
    return u;
  }

  function profilMembre({ params, moi }) {
    const d = base.donnees;
    const u = membreActif(d, params.identifiant);
    const st = statistiques(d).get(u.identifiant) ?? STATS_VIDES;
    return {
      corps: {
        membre: { ...vueMembre(u), bio: u.bio, lieu: u.lieu, stats: { ...st }, ...relation(d, moi, u) },
      },
    };
  }

  function statsMembre({ params, requete }) {
    const d = base.donnees;
    const u = membreActif(d, params.identifiant);
    const v = requete.get('jours') ?? '30';
    if (!['30', '90', '365', '0'].includes(v)) {
      throw champInvalide('jours', 'Le paramètre « jours » doit valoir 30, 90, 365 ou 0 (depuis le début).');
    }
    const jours = Number(v);
    const aujourdhui = debutJourUtc(maintenant());
    const debut = jours === 0 ? null : jourIso(aujourdhui - (jours - 1) * JOUR);

    const r = { jours, sorties: 0, denivele: 0, distance: 0, duree: 0, parActivite: {}, parSemaine: [] };
    const semaines = new Map(); // lundi (ms) -> { sorties, denivele }
    let premier = null;
    let dernier = aujourdhui;
    for (const s of d.sorties.values()) {
      if (s.auteur !== u.identifiant) continue;
      if (debut !== null && s.date < debut) continue;
      r.sorties++;
      r.denivele += s.denivele ?? 0;
      r.distance += s.distance ?? 0;
      r.duree += s.duree ?? 0;
      r.parActivite[s.activite] = (r.parActivite[s.activite] ?? 0) + 1;
      const t = Date.parse(`${s.date}T00:00:00Z`);
      if (premier === null || t < premier) premier = t;
      if (t > dernier) dernier = t;
      const lundi = lundiDe(t);
      let e = semaines.get(lundi);
      if (!e) semaines.set(lundi, (e = { sorties: 0, denivele: 0 }));
      e.sorties++;
      e.denivele += s.denivele ?? 0;
    }
    // Semaines consécutives (du lundi au dimanche), semaines vides comprises.
    const fin = lundiDe(dernier);
    let depart = lundiDe(debut !== null ? aujourdhui - (jours - 1) * JOUR : premier ?? aujourdhui);
    depart = Math.max(depart, fin - (SEMAINES_MAX - 1) * 7 * JOUR);
    for (let l = depart; l <= fin; l += 7 * JOUR) {
      const e = semaines.get(l);
      r.parSemaine.push({ debut: jourIso(l), sorties: e ? e.sorties : 0, denivele: e ? e.denivele : 0 });
    }
    return { corps: r };
  }

  function changerAbonnement(suivre) {
    return async ({ params, moi }) => {
      const cible = identifiantChemin(params.identifiant);
      if (cible === moi.identifiant) {
        throw new ErreurApi(400, 'abonnement_soi_meme', "On ne peut pas s'abonner à soi-même.");
      }
      const r = await base.transaction((d, tx) => {
        const u = exigerMoi(d, moi.identifiant);
        const c = d.utilisateurs.get(cible);
        // Se désabonner d'un compte désactivé reste possible ; s'y abonner, non.
        if (!c || (suivre && !c.actif)) throw membreIntrouvable();
        const i = u.suit.indexOf(cible);
        if (suivre && i < 0) u.suit.push(cible);
        else if (!suivre && i >= 0) u.suit.splice(i, 1);
        else tx.sansEcriture = true;
        return { suivi: suivre, abonnes: nbAbonnes(d, cible) };
      });
      return { corps: r };
    };
  }

  // ---------- Liste « à faire » (privée) ----------

  const vueAFaire = (e) => ({ cle: e.cle, type: e.type, ref: e.ref, nom: e.nom, cree: iso(e.cree) });

  function cleAFaire(v) {
    if (!RE_CLE_A_FAIRE.test(v)) {
      throw champInvalide('cle', 'La clé doit faire 1 à 80 caractères : lettres minuscules, chiffres, « : », « _ » ou « - ».');
    }
    return v;
  }

  const listerAFaire = ({ moi }) => ({ corps: { aFaire: moi.aFaire.map(vueAFaire) } });

  async function mettreAFaire({ params, corps, moi }) {
    const cle = cleAFaire(params.cle);
    if (typeof corps.type !== 'string' || !TYPES_A_FAIRE.includes(corps.type)) {
      throw champInvalide('type', `Le type doit être l'une de ces valeurs : ${TYPES_A_FAIRE.join(', ')}.`);
    }
    const type = corps.type;
    const ref = texte(corps.ref, 'ref', { libelle: 'La référence', min: 1, max: 80 });
    const nom = texte(corps.nom, 'nom', { libelle: 'Le nom', min: 1, max: 160 });
    let nouveau = false;
    const r = await base.transaction((d) => {
      const u = exigerMoi(d, moi.identifiant);
      if (type === 'sortie' && !d.sorties.has(ref)) throw sortieIntrouvable();
      const existant = u.aFaire.find((e) => e.cle === cle);
      if (existant) {
        Object.assign(existant, { type, ref, nom });
        return { aFaire: vueAFaire(existant) };
      }
      if (u.aFaire.length >= A_FAIRE_MAX) {
        throw new ErreurApi(409, 'liste_pleine', `Votre liste « à faire » est pleine (${A_FAIRE_MAX} entrées). Retirez-en avant d'en ajouter.`);
      }
      const e = { cle, type, ref, nom, cree: maintenant() };
      u.aFaire.push(e);
      nouveau = true;
      return { aFaire: vueAFaire(e) };
    });
    return { statut: nouveau ? 201 : 200, corps: r };
  }

  async function retirerAFaire({ params, moi }) {
    const cle = cleAFaire(params.cle);
    await base.transaction((d, tx) => {
      const u = exigerMoi(d, moi.identifiant);
      const i = u.aFaire.findIndex((e) => e.cle === cle);
      if (i < 0) tx.sansEcriture = true;
      else u.aFaire.splice(i, 1);
    });
    return { corps: { ok: true } };
  }

  // ---------- Administration ----------

  function exigerAdmin(d, identifiant) {
    const u = exigerMoi(d, identifiant);
    if (u.role !== 'admin') throw reserveAdmin();
    return u;
  }

  function resumeAdmin() {
    const d = base.donnees;
    const t = maintenant();
    let membresActifs = 0;
    for (const u of d.utilisateurs.values()) if (u.actif) membresActifs++;
    let invitationsValides = 0;
    for (const inv of d.invitations.values()) if (etatInvitation(inv, t) === 'valide') invitationsValides++;
    let signalementsOuverts = 0;
    for (const sg of d.signalements.values()) if (!sg.traite) signalementsOuverts++;
    const { nombre, octets } = octetsPhotos(d);
    return {
      corps: {
        membresActifs,
        invitationsValides,
        signalementsOuverts,
        sorties: d.sorties.size,
        photos: nombre,
        photosMo: Math.round((octets / (1024 * 1024)) * 10) / 10,
        quotaPhotosMo: config.quotaPhotosMo,
      },
    };
  }

  function listerInvitations() {
    const t = maintenant();
    const invitations = [...base.donnees.invitations.values()]
      .sort((a, b) => b.cree - a.cree || (a.code < b.code ? -1 : 1))
      .map((inv) => vueInvitation(inv, t));
    return { corps: { invitations } };
  }

  function entierBorne(v, champ, libelle, min, max, defaut) {
    if (v === undefined || v === null) return defaut;
    if (!Number.isInteger(v) || v < min || v > max) {
      throw champInvalide(champ, `${libelle} : un nombre entier entre ${min} et ${max} est attendu.`);
    }
    return v;
  }

  async function creerInvitation({ corps, moi }) {
    const note = texte(corps.note, 'note', { libelle: 'La note', max: 80 });
    const utilisations = entierBorne(corps.utilisations, 'utilisations', "Le nombre d'utilisations", 1, 50, 1);
    const jours = entierBorne(corps.joursValidite, 'joursValidite', 'La durée de validité (en jours)', 1, 90, 14);
    const vue = await base.transaction((d) => {
      exigerAdmin(d, moi.identifiant);
      const t = maintenant();
      // Ménage : les invitations expirées depuis plus de 30 jours ne servent plus à rien.
      const perimees = [];
      for (const [code, inv] of d.invitations) if (inv.expire + 30 * JOUR < t) perimees.push(code);
      if (d.invitations.size - perimees.length >= INVITATIONS_MAX) {
        throw new ErreurApi(409, 'trop_d_invitations', "Il y a trop d'invitations enregistrées. Supprimez-en avant d'en créer de nouvelles.");
      }
      for (const code of perimees) d.invitations.delete(code);
      let code;
      do code = codeLisible(3);
      while (d.invitations.has(code));
      const inv = {
        code, note, utilisations, utilisees: 0, utiliseePar: [], creePar: moi.identifiant,
        cree: t, expire: t + jours * JOUR,
      };
      d.invitations.set(code, inv);
      return vueInvitation(inv, t);
    });
    return { statut: 201, corps: vue };
  }

  async function supprimerInvitation({ params, moi }) {
    const code = normaliserCode(params.code);
    await base.transaction((d) => {
      exigerAdmin(d, moi.identifiant);
      if (!code || !d.invitations.has(code)) throw introuvable("Cette invitation n'existe pas (ou a déjà été supprimée).");
      d.invitations.delete(code);
    });
    return { corps: { ok: true } };
  }

  const vueMembreAdmin = (u, stats) => ({
    ...vueMembre(u),
    actif: u.actif,
    cree: iso(u.cree),
    derniereActivite: iso(u.vu),
    sorties: (stats.get(u.identifiant) ?? STATS_VIDES).sorties,
    courriel: u.courriel ?? null,
  });

  function listerMembresAdmin() {
    const d = base.donnees;
    const stats = statistiques(d);
    const membres = [...d.utilisateurs.values()]
      .map((u) => vueMembreAdmin(u, stats))
      .sort((a, b) => (a.identifiant < b.identifiant ? -1 : 1));
    return { corps: { membres } };
  }

  async function modifierMembre({ params, corps, moi }) {
    const cible = identifiantChemin(params.identifiant);
    const { actif, role } = corps;
    if (actif !== undefined && typeof actif !== 'boolean') {
      throw champInvalide('actif', 'Le champ « actif » doit valoir true ou false.');
    }
    if (role !== undefined && !(typeof role === 'string' && ROLES.includes(role))) {
      throw champInvalide('role', 'Le rôle doit être « admin » ou « membre ».');
    }
    if (actif === undefined && role === undefined) throw rienAModifier();
    const membre = await base.transaction((d) => {
      // Revérifié ici, dans la file : deux admins ne peuvent pas se retirer l'un l'autre en même temps.
      const admin = exigerAdmin(d, moi.identifiant);
      const u = d.utilisateurs.get(cible);
      if (!u) throw membreIntrouvable();
      const retire = actif === false || role === 'membre';
      if (retire && u.role === 'admin' && u.actif) {
        let adminsActifs = 0;
        for (const x of d.utilisateurs.values()) if (x.role === 'admin' && x.actif) adminsActifs++;
        if (adminsActifs <= 1) {
          throw new ErreurApi(409, 'dernier_admin', 'Impossible : il doit toujours rester au moins un administrateur actif.');
        }
      }
      if (retire && u === admin) {
        throw new ErreurApi(
          403,
          'soi_meme',
          'Vous ne pouvez pas vous désactiver ni vous retirer le rôle administrateur vous-même. Demandez à un autre administrateur.',
        );
      }
      if (actif !== undefined) u.actif = actif;
      if (role !== undefined) u.role = role;
      if (actif === false) supprimerSessions(d, u.identifiant); // déconnexion immédiate partout
      return vueMembreAdmin(u, statistiques(d));
    });
    return { corps: { membre } };
  }

  async function reinitialiserMotDePasse({ params, moi }) {
    const cible = identifiantChemin(params.identifiant);
    if (!base.donnees.utilisateurs.has(cible)) throw membreIntrouvable();
    const motDePasseTemporaire = codeLisible(3);
    const mdp = await hacher(motDePasseTemporaire);
    await base.transaction((d) => {
      exigerAdmin(d, moi.identifiant);
      const u = d.utilisateurs.get(cible);
      if (!u) throw membreIntrouvable();
      u.mdp = mdp;
      supprimerSessions(d, cible);
    });
    return { corps: { identifiant: cible, motDePasseTemporaire } };
  }

  // ---------- Table des routes ----------

  // `premierCompte` (mode courriel) : aucun administrateur n'existe encore, l'application
  // propose alors de saisir le code administrateur à l'inscription.
  const etat = () => ({
    corps: {
      ok: true, nom: config.nom, version: config.version, inscription: config.inscription,
      ...(parCourriel ? { premierCompte: !aUnAdminActif(base.donnees) } : {}),
    },
  });
  const lireMoi = ({ moi }) => ({ corps: { moi: vueMoi(moi) } });

  // acces : 'public' | 'membre' | 'admin'.  corps : 'json' | 'binaire' (sinon aucun corps n'est lu).
  const r = (methode, chemin, acces, action, options = {}) => ({
    methode, motif: chemin.split('/'), acces, action,
    corps: null, limite: LIMITE_CORPS, jetonDansAdresse: false, cache: null,
    ...options,
  });
  const json = { corps: 'json' };
  const jsonSortie = { corps: 'json', limite: LIMITE_CORPS_SORTIE };
  const image = { jetonDansAdresse: true, cache: 'private, max-age=31536000, immutable' };

  const routes = [
    r('GET', 'etat', 'public', etat),
    r('POST', 'inscription', 'public', inscription, json),
    r('POST', 'connexion', 'public', connexion, json),
    r('POST', 'courriel/code', 'public', demanderCodeCourriel, json),
    r('POST', 'mot-de-passe/reinitialiser', 'public', reinitialiserParCourriel, json),
    r('POST', 'deconnexion', 'membre', deconnexion, json),
    r('GET', 'moi', 'membre', lireMoi),
    r('PUT', 'moi', 'membre', modifierMoi, json),
    r('PUT', 'moi/avatar', 'membre', changerAvatar, { corps: 'binaire', limite: LIMITE_AVATAR }),
    r('DELETE', 'moi/avatar', 'membre', retirerAvatar),
    r('GET', 'avatars/:identifiant', 'membre', lireAvatar, image),

    r('GET', 'sorties', 'membre', listerSorties),
    r('POST', 'sorties', 'membre', creerSortie, jsonSortie),
    r('GET', 'sorties/:id', 'membre', lireSortie),
    r('PUT', 'sorties/:id', 'membre', modifierSortie, jsonSortie),
    r('DELETE', 'sorties/:id', 'membre', supprimerSortie),
    r('POST', 'sorties/:id/commentaires', 'membre', commenter, json),
    r('DELETE', 'sorties/:id/commentaires/:cid', 'membre', supprimerCommentaire),
    r('POST', 'sorties/:id/cham', 'membre', changerCham(true), json),
    r('DELETE', 'sorties/:id/cham', 'membre', changerCham(false)),
    r('POST', 'sorties/:id/photos', 'membre', ajouterPhoto, { corps: 'binaire', limite: LIMITE_PHOTO }),
    r('DELETE', 'sorties/:id/photos/:pid', 'membre', supprimerPhoto),
    r('GET', 'photos/:sid/:pid', 'membre', lirePhoto, image),
    r('POST', 'sorties/:id/signalements', 'membre', signaler, json),

    r('GET', 'membres', 'membre', listerMembres),
    r('GET', 'membres/:identifiant', 'membre', profilMembre),
    r('GET', 'membres/:identifiant/stats', 'membre', statsMembre),
    r('POST', 'abonnements/:identifiant', 'membre', changerAbonnement(true), json),
    r('DELETE', 'abonnements/:identifiant', 'membre', changerAbonnement(false)),

    r('GET', 'afaire', 'membre', listerAFaire),
    r('PUT', 'afaire/:cle', 'membre', mettreAFaire, json),
    r('DELETE', 'afaire/:cle', 'membre', retirerAFaire),

    r('GET', 'admin/resume', 'admin', resumeAdmin),
    r('GET', 'admin/invitations', 'admin', listerInvitations),
    r('POST', 'admin/invitations', 'admin', creerInvitation, json),
    r('DELETE', 'admin/invitations/:code', 'admin', supprimerInvitation),
    r('GET', 'admin/membres', 'admin', listerMembresAdmin),
    r('PUT', 'admin/membres/:identifiant', 'admin', modifierMembre, json),
    r('POST', 'admin/membres/:identifiant/mot-de-passe', 'admin', reinitialiserMotDePasse, json),
    r('GET', 'admin/signalements', 'admin', listerSignalements),
    r('PUT', 'admin/signalements/:sid', 'admin', traiterSignalement, json),
  ];

  // Renvoie { route, params } ; ou { methodes } (chemin connu, mauvaise méthode) ; ou {} (inconnu).
  function trouverRoute(methode, segments) {
    const methodes = [];
    for (const route of routes) {
      if (route.motif.length !== segments.length) continue;
      const params = {};
      let ok = true;
      for (let i = 0; i < segments.length && ok; i++) {
        const m = route.motif[i];
        if (m.startsWith(':')) params[m.slice(1)] = segments[i];
        else if (m !== segments[i]) ok = false;
      }
      if (!ok) continue;
      if (route.methode === methode) return { route, params };
      methodes.push(route.methode);
    }
    return methodes.length ? { methodes } : {};
  }

  return { trouverRoute, authentifier, reserveAdmin };
}
