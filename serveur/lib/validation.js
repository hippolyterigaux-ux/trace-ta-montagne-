// Vérification de tout ce qui arrive du téléphone. Rien n'est enregistré sans être passé ici.

// Erreur « normale » : elle devient une réponse JSON { erreur, code } avec le bon statut HTTP.
// Convention : une ErreurApi levée dans une transaction l'est AVANT toute modification des données.
export class ErreurApi extends Error {
  constructor(statut, code, message, extra = null) {
    super(message);
    this.name = 'ErreurApi';
    this.statut = statut;
    this.code = code;
    this.extra = extra; // champs en plus dans la réponse (ex. { champ: 'titre' })
    this.couper = false; // true : fermer la connexion après la réponse
  }
}

export function champInvalide(champ, message) {
  return new ErreurApi(400, 'champ_invalide', message, { champ });
}

export function estObjet(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

export const RE_IDENTIFIANT = /^[a-z0-9._-]{3,20}$/;
export const RE_ID = /^[0-9a-f]{20}$/; // identifiants créés par le serveur (sorties, photos, commentaires)
// Caractères de contrôle interdits partout (le saut de ligne et la tabulation sont gérés à part).
const RE_CONTROLE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

export const CONDITIONS = ['excellent', 'good', 'average', 'poor', 'awful'];
export const ROLES = ['admin', 'membre'];
export const ACTIVITES = [
  'ski_rando', 'raquettes', 'alpinisme', 'randonnee', 'ski_alpinisme', 'cascade_glace', 'escalade', 'trail', 'autre',
];
export const ACTIVITE_DEFAUT = 'ski_rando';
export const RE_CLE_A_FAIRE = /^[a-z0-9:_-]{1,80}$/;
export const TYPES_A_FAIRE = ['sortie', 'c2c', 'ign'];

// Met un identifiant sous sa forme enregistrée (minuscules, sans espaces autour), sans le vérifier.
export function normaliserIdentifiant(v) {
  return typeof v === 'string' ? v.trim().toLowerCase() : '';
}

export function validerIdentifiant(v, champ = 'identifiant') {
  const id = normaliserIdentifiant(v);
  if (!RE_IDENTIFIANT.test(id)) {
    throw champInvalide(
      champ,
      "L'identifiant doit faire 3 à 20 caractères : lettres minuscules sans accent, chiffres, point, tiret ou tiret bas.",
    );
  }
  return id;
}

// Texte saisi par une personne. Renvoie le texte nettoyé, ou null s'il est vide et facultatif.
export function texte(valeur, champ, { libelle, min = 0, max, multiligne = false }) {
  if (valeur === undefined || valeur === null) {
    if (min === 0) return null;
    throw champInvalide(champ, `${libelle} : ce champ est obligatoire.`);
  }
  if (typeof valeur !== 'string') throw champInvalide(champ, `${libelle} : un texte est attendu.`);
  if (valeur.length > max * 4 + 100) {
    throw champInvalide(champ, `${libelle} : ${max} caractères au maximum.`);
  }
  let t = valeur.normalize('NFC').replace(/\r\n?/g, '\n');
  if (!multiligne) t = t.replace(/[\n\t]+/g, ' ');
  t = t.trim();
  if (RE_CONTROLE.test(t)) {
    throw champInvalide(champ, `${libelle} : le texte contient des caractères interdits.`);
  }
  const longueur = [...t].length; // compté en caractères visibles (un émoji compte pour un)
  if (longueur === 0 && min === 0) return null;
  if (longueur < min) {
    throw champInvalide(
      champ,
      min === 1 ? `${libelle} : ce champ est obligatoire.` : `${libelle} : ${min} caractères au minimum.`,
    );
  }
  if (longueur > max) throw champInvalide(champ, `${libelle} : ${max} caractères au maximum.`);
  return t;
}

export function validerNom(v, champ = 'nom') {
  return texte(v, champ, { libelle: 'Le nom affiché', min: 1, max: 40 });
}

export function validerMotDePasse(v, champ = 'motDePasse') {
  if (typeof v !== 'string') throw champInvalide(champ, 'Le mot de passe est obligatoire.');
  if (v.length < 8) throw champInvalide(champ, 'Le mot de passe doit faire au moins 8 caractères.');
  if (v.length > 200) throw champInvalide(champ, 'Le mot de passe doit faire au plus 200 caractères.');
  return v;
}

// Nombre facultatif dans un intervalle. null ou absent = « non renseigné ».
export function nombre(valeur, champ, { libelle, min, max, entier = false }) {
  if (valeur === undefined || valeur === null) return null;
  if (typeof valeur !== 'number' || !Number.isFinite(valeur)) {
    throw champInvalide(champ, `${libelle} : un nombre est attendu.`);
  }
  if (entier && !Number.isInteger(valeur)) {
    throw champInvalide(champ, `${libelle} : un nombre entier est attendu.`);
  }
  if (valeur < min || valeur > max) {
    throw champInvalide(champ, `${libelle} : la valeur doit être comprise entre ${min} et ${max}.`);
  }
  return Math.round(valeur);
}

const JOUR_MS = 86_400_000;

// Date de la sortie : AAAA-MM-JJ, une vraie date, au plus tard demain.
export function validerDate(valeur, maintenant, champ = 'date') {
  const m = typeof valeur === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(valeur) : null;
  if (!m) throw champInvalide(champ, 'La date doit être au format AAAA-MM-JJ (exemple : 2026-02-14).');
  const [a, mo, j] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = Date.UTC(a, mo - 1, j);
  const d = new Date(t);
  if (d.getUTCFullYear() !== a || d.getUTCMonth() !== mo - 1 || d.getUTCDate() !== j || a < 1900) {
    throw champInvalide(champ, "Cette date n'existe pas.");
  }
  if (t > maintenant + JOUR_MS) {
    throw champInvalide(champ, 'La date de la sortie ne peut pas être dans le futur.');
  }
  return valeur;
}

// Champs d'une sortie (hors trace). En mode partiel (modification), seuls les champs présents
// sont renvoyés ; null efface un champ facultatif.
export function validerChampsSortie(corps, { partiel, maintenant }) {
  const champs = {};
  const present = (cle) => (partiel ? corps[cle] !== undefined : true);

  if (present('titre')) {
    champs.titre = texte(corps.titre, 'titre', { libelle: 'Le titre', min: 1, max: 120 });
  }
  if (present('date')) {
    if (corps.date === undefined || corps.date === null) {
      throw champInvalide('date', 'La date de la sortie est obligatoire.');
    }
    champs.date = validerDate(corps.date, maintenant);
  }
  if (present('activite')) {
    const a = corps.activite;
    if (a === undefined || a === null) champs.activite = ACTIVITE_DEFAUT;
    else if (typeof a === 'string' && ACTIVITES.includes(a)) champs.activite = a;
    else {
      throw champInvalide('activite', `L'activité doit être l'une de ces valeurs : ${ACTIVITES.join(', ')}.`);
    }
  }
  if (present('itineraire')) {
    champs.itineraire = texte(corps.itineraire, 'itineraire', { libelle: "Le nom de l'itinéraire", max: 160 });
  }
  if (present('denivele')) {
    champs.denivele = nombre(corps.denivele, 'denivele', {
      libelle: 'Le dénivelé (en mètres)', min: 0, max: 9000, entier: true,
    });
  }
  if (present('denivelePerdu')) {
    champs.denivelePerdu = nombre(corps.denivelePerdu, 'denivelePerdu', {
      libelle: 'Le dénivelé négatif (en mètres)', min: 0, max: 9000, entier: true,
    });
  }
  if (present('altMax')) {
    champs.altMax = nombre(corps.altMax, 'altMax', {
      libelle: "L'altitude maximale (en mètres)", min: -500, max: 9000, entier: true,
    });
  }
  if (present('distance')) {
    champs.distance = nombre(corps.distance, 'distance', { libelle: 'La distance (en mètres)', min: 0, max: 300000 });
  }
  if (present('duree')) {
    champs.duree = nombre(corps.duree, 'duree', { libelle: 'La durée (en secondes)', min: 0, max: 172800 });
  }
  if (present('conditions')) {
    const c = corps.conditions;
    if (c === undefined || c === null) champs.conditions = null;
    else if (typeof c === 'string' && CONDITIONS.includes(c)) champs.conditions = c;
    else {
      throw champInvalide('conditions', `Les conditions doivent être l'une de ces valeurs : ${CONDITIONS.join(', ')}.`);
    }
  }
  if (present('note')) {
    champs.note = texte(corps.note, 'note', { libelle: 'La note', max: 4000, multiligne: true });
  }
  return champs;
}

// Position facultative d'une photo, reçue en texte dans l'adresse (?lat=..&lon=..).
export function validerPositionPhoto(latTexte, lonTexte) {
  if (latTexte === null && lonTexte === null) return { lat: null, lon: null };
  const RE_NOMBRE = /^-?\d{1,3}(\.\d{1,12})?$/;
  if (latTexte === null || lonTexte === null) {
    throw champInvalide(latTexte === null ? 'lat' : 'lon', 'Pour placer la photo, il faut la latitude ET la longitude.');
  }
  const lat = RE_NOMBRE.test(latTexte) ? Number(latTexte) : NaN;
  const lon = RE_NOMBRE.test(lonTexte) ? Number(lonTexte) : NaN;
  if (!(lat >= -90 && lat <= 90)) throw champInvalide('lat', 'Latitude de la photo invalide (entre -90 et 90).');
  if (!(lon >= -180 && lon <= 180)) throw champInvalide('lon', 'Longitude de la photo invalide (entre -180 et 180).');
  return { lat: Math.round(lat * 1e6) / 1e6, lon: Math.round(lon * 1e6) / 1e6 };
}

// Types d'image acceptés, avec leur extension de fichier.
export const TYPES_IMAGE = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

// Vérifie une image reçue en corps brut : type annoncé permis ET contenu qui lui correspond vraiment.
// Renvoie l'extension du fichier à écrire.
export function validerImage(tampon, typeAnnonce) {
  const ext = Object.hasOwn(TYPES_IMAGE, typeAnnonce) ? TYPES_IMAGE[typeAnnonce] : null;
  if (!ext) throw new ErreurApi(415, 'type_image', 'Seules les images JPEG, PNG ou WebP sont acceptées.');
  if (tampon.length === 0) throw new ErreurApi(400, 'image_invalide', "L'image envoyée est vide.");
  if (typeImageReel(tampon) !== typeAnnonce) {
    throw new ErreurApi(415, 'image_invalide', "Ce fichier n'est pas une vraie image JPEG, PNG ou WebP.");
  }
  return ext;
}

// Reconnaît le vrai type d'une image d'après ses premiers octets (jamais d'après ce que dit le client).
export function typeImageReel(tampon) {
  if (tampon.length >= 3 && tampon[0] === 0xff && tampon[1] === 0xd8 && tampon[2] === 0xff) return 'image/jpeg';
  if (tampon.length >= 8 && tampon.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'image/png';
  }
  if (
    tampon.length >= 12 &&
    tampon.subarray(0, 4).toString('latin1') === 'RIFF' &&
    tampon.subarray(8, 12).toString('latin1') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}
