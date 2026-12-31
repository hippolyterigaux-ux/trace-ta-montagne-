// Tous les échanges avec le serveur des potes passent par ici : jeton de
// connexion, délai maximal, distinction « pas de réseau » / « erreur du
// serveur », retour à l'écran de connexion quand la session est terminée.

import { API } from './config.js';

const CLE_JETON = 'potes-jeton';
const CLE_MOI = 'potes-moi';

/** Erreur d'un appel : `reseau` vrai quand le serveur n'a pas pu être joint. */
export class ErreurApi extends Error {
  constructor(message, { code = null, statut = 0, champ = null, reseau = false } = {}) {
    super(message);
    this.code = code;
    this.statut = statut;
    this.champ = champ;
    this.reseau = reseau;
  }
}

function lire(cle) {
  try {
    return localStorage.getItem(cle);
  } catch {
    return null;
  }
}
function ecrire(cle, valeur) {
  try {
    if (valeur == null) localStorage.removeItem(cle);
    else localStorage.setItem(cle, valeur);
  } catch {}
}

let jeton = lire(CLE_JETON);
let moi = null;
try {
  moi = jeton ? JSON.parse(lire(CLE_MOI)) : null;
} catch {}
const ecouteurs = new Set();
const prevenir = (raison) => ecouteurs.forEach((f) => f(raison));

/** La session en cours. Le jeton ne sort jamais de ce fichier. */
export const session = {
  get moi() {
    return moi;
  },
  get connecte() {
    return !!jeton;
  },
  /** f(raison) est appelée à chaque connexion ('ouverte'), mise à jour ('moi') ou fin ('fermee', 'expiree'). */
  surChangement(f) {
    ecouteurs.add(f);
  },
  ouvrir(reponse) {
    jeton = reponse.jeton;
    moi = reponse.moi;
    ecrire(CLE_JETON, jeton);
    ecrire(CLE_MOI, JSON.stringify(moi));
    prevenir('ouverte');
  },
  majMoi(nouveau) {
    moi = nouveau;
    ecrire(CLE_MOI, JSON.stringify(moi));
    prevenir('moi');
  },
  /** Déconnexion voulue : le serveur oublie le jeton si on peut le joindre. */
  async fermer() {
    try {
      await appel('POST', '/deconnexion', { delai: 6000 });
    } catch {}
    if (jeton) terminer('fermee');
  },
};

function terminer(raison) {
  jeton = null;
  moi = null;
  ecrire(CLE_JETON, null);
  ecrire(CLE_MOI, null);
  viderImages();
  prevenir(raison);
}

/**
 * Appel de l'API. chemin : ce qui suit « /api » (« /sorties?limite=10 »).
 * options : corps (objet envoyé en JSON), image (Blob envoyé tel quel), delai (ms).
 * Retourne le JSON de la réponse, ou lève une ErreurApi dont le message est
 * une phrase en français affichable telle quelle.
 */
export async function appel(methode, chemin, { corps, image, delai = 15000 } = {}) {
  // Sans réseau, inutile d'attendre le délai : on le dit tout de suite.
  if (navigator.onLine === false) throw new ErreurApi('Pas de réseau.', { reseau: true });
  const utilise = jeton;
  const enTetes = {};
  if (utilise) enTetes.Authorization = `Bearer ${utilise}`;
  let body;
  if (image) {
    body = image;
    enTetes['Content-Type'] = image.type;
  } else if (corps !== undefined) {
    body = JSON.stringify(corps);
    enTetes['Content-Type'] = 'application/json';
  }
  const coupe = new AbortController();
  const minuterie = setTimeout(() => coupe.abort(), delai);
  let rep;
  let json = null;
  try {
    rep = await fetch(`${API}/api${chemin}`, { method: methode, headers: enTetes, body, signal: coupe.signal, cache: 'no-store' });
    json = await rep.json().catch(() => null);
  } catch {
    throw new ErreurApi(coupe.signal.aborted ? 'Le serveur ne répond pas : réseau trop faible ?' : 'Pas de réseau.', { reseau: true });
  } finally {
    clearTimeout(minuterie);
  }
  if (!rep.ok) {
    const e = new ErreurApi(json?.erreur || `Le serveur a répondu par une erreur (${rep.status}).`, {
      code: json?.code, statut: rep.status, champ: json?.champ,
    });
    // Session terminée (jeton expiré, compte désactivé) : retour à la connexion.
    if (rep.status === 401 && e.code === 'non_connecte' && utilise && utilise === jeton) terminer('expiree');
    throw e;
  }
  return json ?? {};
}

// ------------------------------------------------------------------ Images
// Photos et avatars demandent le jeton : on les télécharge avec l'en-tête
// Authorization (jamais le jeton dans l'adresse) et on les affiche par une
// adresse locale « blob: ». Une petite réserve en mémoire évite de les
// redemander ; les plus anciennes sont libérées.

const MAX_IMAGES = 80;
const images = new Map(); // chemin -> { promesse, url }

function viderImages() {
  for (const e of images.values()) if (e.url) URL.revokeObjectURL(e.url);
  images.clear();
}

/** Adresse locale de l'image `chemin` (« /photos/… », « /avatars/… »), ou null si elle est indisponible. */
export function image(chemin) {
  let e = images.get(chemin);
  if (e) {
    // Remise en fin de file : c'est la plus récemment utilisée.
    images.delete(chemin);
    images.set(chemin, e);
    return e.promesse;
  }
  e = { url: null, promesse: null };
  e.promesse = (async () => {
    const utilise = jeton;
    if (!utilise) return null;
    const coupe = new AbortController();
    const minuterie = setTimeout(() => coupe.abort(), 30000);
    try {
      // Le cache du navigateur peut servir l'image sans réseau si elle a déjà été vue.
      const rep = await fetch(`${API}/api${chemin}`, { headers: { Authorization: `Bearer ${utilise}` }, signal: coupe.signal });
      if (!rep.ok) throw new Error('image');
      const blob = await rep.blob();
      if (images.get(chemin) !== e) return null; // vidée entre-temps (déconnexion)
      e.url = URL.createObjectURL(blob);
      return e.url;
    } catch {
      if (images.get(chemin) === e) images.delete(chemin); // on pourra réessayer
      return null;
    } finally {
      clearTimeout(minuterie);
    }
  })();
  images.set(chemin, e);
  while (images.size > MAX_IMAGES) {
    const [vieux, v] = images.entries().next().value;
    images.delete(vieux);
    if (v.url) URL.revokeObjectURL(v.url);
  }
  return e.promesse;
}

/** Oublie une image (avatar remplacé, photo supprimée). */
export function oublierImage(chemin) {
  const e = images.get(chemin);
  if (!e) return;
  images.delete(chemin);
  if (e.url) URL.revokeObjectURL(e.url);
}

export const cheminPhoto = (sortieId, photoId) => `/photos/${sortieId}/${photoId}`;
export const cheminAvatar = (m) => `/avatars/${encodeURIComponent(m.identifiant)}?v=${m.avatarV || 0}`;
