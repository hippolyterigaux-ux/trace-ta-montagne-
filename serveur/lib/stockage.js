// Stockage sur disque : des fichiers JSON, écrits de façon atomique, une écriture à la fois.
//
//   DATA_DIR/base.json                    comptes, sessions, invitations, résumés des sorties
//   DATA_DIR/traces/<id>.json             la trace complète d'une sortie
//   DATA_DIR/photos/<idSortie>/<id>.<ext> les photos d'une sortie
//   DATA_DIR/avatars/<id>.<ext>          les photos de profil
//   DATA_DIR/orphelins/                   fichiers sans sortie retrouvés au démarrage (rien n'est jeté)
//
// Écriture atomique = on écrit un fichier temporaire, on force son écriture sur le disque (fsync),
// puis on le renomme. Si le serveur est tué à n'importe quel instant, on retrouve soit l'ancien
// fichier complet, soit le nouveau complet, jamais un fichier à moitié écrit.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { ErreurApi, RE_ID } from './validation.js';

let compteurTemporaire = 0;

async function synchroniserDossier(dossier) {
  let fh;
  try {
    fh = await fs.open(dossier, 'r');
    await fh.sync();
  } catch {
    // Certains systèmes de fichiers ne le permettent pas : sans gravité.
  } finally {
    if (fh) await fh.close().catch(() => {});
  }
}

export async function ecrireAtomique(fichier, contenu, mode = 0o600) {
  const tmp = `${fichier}.${process.pid}.${Date.now().toString(36)}.${(compteurTemporaire++).toString(36)}.tmp`;
  let fh = null;
  try {
    fh = await fs.open(tmp, 'wx', mode);
    await fh.writeFile(contenu);
    await fh.sync();
    await fh.close();
    fh = null;
    await fs.rename(tmp, fichier);
  } catch (e) {
    if (fh) await fh.close().catch(() => {});
    await fs.unlink(tmp).catch(() => {});
    throw e;
  }
  await synchroniserDossier(path.dirname(fichier));
}

function vide() {
  return {
    utilisateurs: new Map(), sessions: new Map(), invitations: new Map(), sorties: new Map(),
    signalements: new Map(),
  };
}

// En mémoire on utilise des Map (aucun risque avec un identifiant du genre « __proto__ ») ;
// sur disque, de simples listes.
function decoder(texte) {
  const j = JSON.parse(texte);
  if (j === null || typeof j !== 'object' || j.version !== 1) throw new Error('format inconnu');
  const d = vide();
  const liste = (nom) => {
    if (!Array.isArray(j[nom])) throw new Error(`liste « ${nom} » absente`);
    return j[nom];
  };
  for (const u of liste('utilisateurs')) {
    if (!Array.isArray(u.suit)) u.suit = [];
    if (!Array.isArray(u.aFaire)) u.aFaire = [];
    if (u.bio === undefined) u.bio = null;
    if (u.lieu === undefined) u.lieu = null;
    if (u.avatar === undefined) u.avatar = null;
    if (!Number.isInteger(u.avatarV)) u.avatarV = 0;
    if (u.courriel === undefined) u.courriel = null;
    d.utilisateurs.set(u.identifiant, u);
  }
  for (const s of liste('sessions')) d.sessions.set(s.hache, s);
  for (const i of liste('invitations')) d.invitations.set(i.code, i);
  for (const s of liste('sorties')) {
    if (!Array.isArray(s.commentaires)) s.commentaires = [];
    if (!Array.isArray(s.photos)) s.photos = [];
    if (!Array.isArray(s.chams)) s.chams = [];
    d.sorties.set(s.id, s);
  }
  for (const s of Array.isArray(j.signalements) ? j.signalements : []) d.signalements.set(s.id, s);
  return d;
}

function encoder(d) {
  return JSON.stringify({
    version: 1,
    utilisateurs: [...d.utilisateurs.values()],
    sessions: [...d.sessions.values()],
    invitations: [...d.invitations.values()],
    sorties: [...d.sorties.values()],
    signalements: [...d.signalements.values()],
  });
}

async function supprimerTemporaires(dossier) {
  let noms;
  try {
    noms = await fs.readdir(dossier);
  } catch {
    return;
  }
  for (const nom of noms) {
    if (nom.endsWith('.tmp')) await fs.unlink(path.join(dossier, nom)).catch(() => {});
  }
}

export class Base {
  constructor(dossier, journal) {
    this.dossier = dossier;
    this.journal = journal;
    this.fichier = path.join(dossier, 'base.json');
    this.dossierTraces = path.join(dossier, 'traces');
    this.dossierPhotos = path.join(dossier, 'photos');
    this.dossierAvatars = path.join(dossier, 'avatars');
    this.donnees = null;
    this.ecrire = ecrireAtomique; // remplaçable dans les tests pour simuler un disque plein
    this.ecritures = 0;
    this.file = Promise.resolve();
  }

  async ouvrir() {
    await fs.mkdir(this.dossier, { recursive: true, mode: 0o700 });
    await fs.mkdir(this.dossierTraces, { recursive: true, mode: 0o700 });
    await fs.mkdir(this.dossierPhotos, { recursive: true, mode: 0o700 });
    await fs.mkdir(this.dossierAvatars, { recursive: true, mode: 0o700 });

    // Restes d'une écriture interrompue (coupure de courant, kill -9) : sans valeur, on les enlève.
    await supprimerTemporaires(this.dossier);
    await supprimerTemporaires(this.dossierTraces);
    await supprimerTemporaires(this.dossierAvatars);
    for (const nom of await fs.readdir(this.dossierPhotos).catch(() => [])) {
      await supprimerTemporaires(path.join(this.dossierPhotos, nom));
    }

    const { donnees, existait } = await this.#lire();
    this.donnees = donnees;
    // Si base.json n'existe pas, on ne touche à aucun autre fichier (cas d'une restauration partielle).
    if (existait) await this.#rangerOrphelins();
  }

  async #lire() {
    let texte;
    try {
      texte = await fs.readFile(this.fichier, 'utf8');
    } catch (e) {
      if (e.code === 'ENOENT') return { donnees: vide(), existait: false };
      throw new Error(`Impossible de lire le fichier de données ${this.fichier} : ${e.message}`);
    }
    try {
      return { donnees: decoder(texte), existait: true };
    } catch (e) {
      throw new Error(
        `Le fichier de données ${this.fichier} est illisible (${e.message}). ` +
          'Le serveur refuse de démarrer pour ne rien écraser : restaurez une sauvegarde de ce fichier.',
      );
    }
  }

  // Exécute `fn(donnees, tx)` quand toutes les opérations précédentes sont terminées, puis
  // enregistre base.json. La promesse n'est tenue qu'une fois les données réellement sur le disque.
  //  - fn lève une ErreurApi : rien n'a été modifié (convention), rien n'est écrit.
  //  - fn lève autre chose, ou l'écriture échoue : on recharge l'état du disque (retour arrière).
  //  - fn met tx.sansEcriture = true : simple lecture, rien n'est écrit.
  //  - fn remplit tx.apres avec des fonctions : elles sont lancées une fois l'écriture réussie,
  //    toujours à l'intérieur de la file (suppression des fichiers devenus inutiles, par exemple).
  transaction(fn) {
    const p = this.file.then(() => this.#executer(fn));
    this.file = p.catch(() => {});
    return p;
  }

  async #executer(fn) {
    const tx = { sansEcriture: false, apres: [] };
    let resultat;
    try {
      resultat = await fn(this.donnees, tx);
    } catch (e) {
      if (!(e instanceof ErreurApi)) await this.#recharger();
      throw e;
    }
    if (tx.sansEcriture) return resultat;
    try {
      await this.ecrire(this.fichier, encoder(this.donnees));
      this.ecritures++;
    } catch (e) {
      this.journal.erreur("Échec de l'écriture de base.json", e);
      await this.#recharger();
      throw new ErreurApi(
        500,
        'stockage',
        "Le serveur n'a pas pu enregistrer (disque plein ?). Rien n'a été modifié. Réessayez plus tard.",
      );
    }
    for (const suite of tx.apres) {
      try {
        await suite();
      } catch (e) {
        this.journal.erreur('Ménage après écriture incomplet', e); // sans gravité : rattrapé au prochain démarrage
      }
    }
    return resultat;
  }

  async #recharger() {
    try {
      this.donnees = (await this.#lire()).donnees;
    } catch (e) {
      this.journal.erreur('Impossible de relire base.json après une erreur', e);
    }
  }

  // Attend la fin de toutes les opérations en cours.
  async vider() {
    await this.file;
  }

  // ---------- Traces ----------

  cheminTrace(id) {
    if (!RE_ID.test(id)) throw new Error('identifiant de sortie invalide');
    return path.join(this.dossierTraces, `${id}.json`);
  }

  // Écrit un fichier annexe (trace, photo, avatar). À appeler dans une transaction AVANT de modifier
  // les données : en cas d'échec, l'ErreurApi levée signifie « rien n'a changé ».
  async #ecrireAnnexe(fichier, contenu) {
    try {
      await fs.mkdir(path.dirname(fichier), { recursive: true, mode: 0o700 });
      await this.ecrire(fichier, contenu);
    } catch (e) {
      this.journal.erreur(`Échec de l'écriture de ${fichier}`, e);
      throw new ErreurApi(
        500,
        'stockage',
        "Le serveur n'a pas pu enregistrer (disque plein ?). Rien n'a été modifié. Réessayez plus tard.",
      );
    }
  }

  async ecrireTrace(id, rev, points) {
    await this.#ecrireAnnexe(this.cheminTrace(id), JSON.stringify({ id, rev, points }));
  }

  // Renvoie { rev, points } ou null si le fichier manque ou est abîmé.
  async lireTrace(id) {
    let texte;
    try {
      texte = await fs.readFile(this.cheminTrace(id), 'utf8');
    } catch (e) {
      if (e.code !== 'ENOENT') this.journal.erreur(`Trace ${id} illisible`, e);
      return null;
    }
    try {
      const j = JSON.parse(texte);
      if (!Array.isArray(j.points)) throw new Error('points absents');
      return { rev: j.rev, points: j.points };
    } catch (e) {
      this.journal.erreur(`Trace ${id} abîmée`, e);
      return null;
    }
  }

  async supprimerTrace(id) {
    await fs.unlink(this.cheminTrace(id)).catch(() => {});
  }

  // ---------- Photos ----------

  cheminPhoto(idSortie, idPhoto, ext) {
    if (!RE_ID.test(idSortie) || !RE_ID.test(idPhoto) || !/^(jpg|png|webp)$/.test(ext)) {
      throw new Error('chemin de photo invalide');
    }
    return path.join(this.dossierPhotos, idSortie, `${idPhoto}.${ext}`);
  }

  async ecrirePhoto(idSortie, idPhoto, ext, tampon) {
    await this.#ecrireAnnexe(this.cheminPhoto(idSortie, idPhoto, ext), tampon);
  }

  async supprimerPhoto(idSortie, idPhoto, ext) {
    await fs.unlink(this.cheminPhoto(idSortie, idPhoto, ext)).catch(() => {});
  }

  async supprimerPhotosSortie(idSortie) {
    if (!RE_ID.test(idSortie)) return;
    await fs.rm(path.join(this.dossierPhotos, idSortie), { recursive: true, force: true }).catch(() => {});
  }

  // ---------- Avatars ----------

  cheminAvatar(id, ext) {
    if (!RE_ID.test(id) || !/^(jpg|png|webp)$/.test(ext)) throw new Error("chemin d'avatar invalide");
    return path.join(this.dossierAvatars, `${id}.${ext}`);
  }

  async ecrireAvatar(id, ext, tampon) {
    await this.#ecrireAnnexe(this.cheminAvatar(id, ext), tampon);
  }

  async supprimerAvatar(id, ext) {
    await fs.unlink(this.cheminAvatar(id, ext)).catch(() => {});
  }

  // ---------- Ménage au démarrage ----------

  // Un fichier de trace ou de photo qui ne correspond plus à rien (serveur tué entre deux étapes)
  // est déplacé dans orphelins/ : on ne supprime jamais de données automatiquement.
  async #rangerOrphelins() {
    const sorties = this.donnees.sorties;
    const destination = path.join(this.dossier, 'orphelins', new Date().toISOString().replace(/[:.]/g, '-'));
    let nb = 0;
    const ranger = async (source) => {
      try {
        const cible = path.join(destination, path.relative(this.dossier, source));
        await fs.mkdir(path.dirname(cible), { recursive: true, mode: 0o700 });
        await fs.rename(source, cible);
        nb++;
      } catch (e) {
        this.journal.erreur(`Impossible de ranger ${source}`, e);
      }
    };
    try {
      for (const nom of await fs.readdir(this.dossierTraces)) {
        const m = /^([0-9a-f]{20})\.json$/.exec(nom);
        if (!m) continue;
        const s = sorties.get(m[1]);
        if (!s || !s.traceRev) await ranger(path.join(this.dossierTraces, nom));
      }
      for (const nomDossier of await fs.readdir(this.dossierPhotos)) {
        if (!RE_ID.test(nomDossier)) continue;
        const dossier = path.join(this.dossierPhotos, nomDossier);
        const s = sorties.get(nomDossier);
        if (!s) {
          await ranger(dossier);
          continue;
        }
        const attendus = new Set(s.photos.map((p) => `${p.id}.${p.ext}`));
        for (const nom of await fs.readdir(dossier)) {
          if (!attendus.has(nom)) await ranger(path.join(dossier, nom));
        }
      }
      const avatars = new Set();
      for (const u of this.donnees.utilisateurs.values()) if (u.avatar) avatars.add(`${u.avatar.id}.${u.avatar.ext}`);
      for (const nom of await fs.readdir(this.dossierAvatars)) {
        if (!avatars.has(nom)) await ranger(path.join(this.dossierAvatars, nom));
      }
    } catch (e) {
      this.journal.erreur('Ménage des fichiers orphelins interrompu', e);
    }
    if (nb > 0) {
      this.journal.info(`${nb} fichier(s) sans sortie associée déplacé(s) dans ${destination}`);
    }
  }
}
