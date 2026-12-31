// Solidité : tout survit à un redémarrage, les écritures simultanées ne se marchent pas dessus,
// un kill -9 ne laisse jamais de fichier à moitié écrit, les pannes de disque sont annulées proprement.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFile, writeFile, readdir, mkdir, access, rm, stat } from 'node:fs/promises';
import {
  lancer, appel, creerAdmin, inviter, inscrire, connecter, creerSortie, ajouterPhoto, image, trace,
  dossierTemporaire, MDP,
} from './_aide.js';
import { creerServeur } from '../serveur.js';
import { hacherMotDePasse, verifierMotDePasse } from '../lib/securite.js';

const existe = (f) => access(f).then(() => true, () => false);
const SERVEUR = fileURLToPath(new URL('../serveur.js', import.meta.url));

describe('persistance : arrêt puis redémarrage sur le même dossier', () => {
  it('tout est encore là, à l\'identique', async () => {
    let s = await lancer();
    const admin = await creerAdmin(s);
    const lea = await inscrire(s, admin, 'lea', 'Léa');
    const marc = await inscrire(s, admin, 'marc', 'Marc');
    await inscrire(s, admin, 'parti', 'Parti');
    await s.api('PUT', '/api/admin/membres/parti', { jeton: admin, corps: { actif: false } });
    const invitationLibre = await inviter(s, admin, { note: 'Pour plus tard', utilisations: 2 });
    await s.api('PUT', '/api/moi', { jeton: lea, corps: { bio: 'Bio de Léa', lieu: 'Argentière' } });
    await s.api('PUT', '/api/moi/avatar', { jeton: lea, corps: image('image/png', 900), enTetes: { 'Content-Type': 'image/png' } });
    await s.api('POST', '/api/abonnements/lea', { jeton: marc });

    const a = await creerSortie(s, lea, {
      titre: 'Aiguilles Rouges', date: s.jour(-1), activite: 'alpinisme', denivele: 1400, denivelePerdu: 1400, altMax: 2965,
      distance: 14000, duree: 21000, conditions: 'excellent', note: 'Top', itineraire: 'Par le lac Blanc', trace: trace(800),
    });
    s.horloge.t += 1000;
    const b = await creerSortie(s, marc, { titre: 'Sans trace', date: s.jour(-4) });
    const photo = await ajouterPhoto(s, lea, a.id, { taille: 5000, requete: '?lat=45.98&lon=6.89&legende=Le%20lac' });
    await ajouterPhoto(s, lea, a.id, { type: 'image/webp' });
    await s.api('POST', `/api/sorties/${a.id}/commentaires`, { jeton: marc, corps: { texte: 'Magnifique' } });
    await s.api('POST', `/api/sorties/${a.id}/cham`, { jeton: marc });
    await s.api('POST', `/api/sorties/${a.id}/signalements`, { jeton: marc, corps: { motif: 'Pour tester' } });
    await s.api('PUT', `/api/afaire/sortie:${a.id}`, { jeton: marc, corps: { type: 'sortie', ref: a.id, nom: 'À refaire' } });
    await s.api('PUT', '/api/afaire/c2c:1', { jeton: marc, corps: { type: 'c2c', ref: '1', nom: 'Un jour' } });

    const lectures = [
      ['/api/moi', lea], ['/api/moi', marc], ['/api/sorties', lea], ['/api/sorties?fil=abonnements', marc],
      [`/api/sorties/${a.id}`, marc], [`/api/sorties/${b.id}`, lea], ['/api/membres', marc], ['/api/membres/lea', marc],
      ['/api/membres/lea/stats?jours=0', marc], ['/api/afaire', marc], ['/api/admin/membres', admin],
      ['/api/admin/invitations', admin], ['/api/admin/signalements', admin], ['/api/admin/resume', admin],
    ];
    const avant = [];
    for (const [chemin, jeton] of lectures) avant.push((await s.api('GET', chemin, { jeton })).corps);
    const photoAvant = (await s.api('GET', `/api/photos/${a.id}/${photo.id}`, { jeton: marc })).tampon;
    const avatarAvant = (await s.api('GET', '/api/avatars/lea', { jeton: marc })).tampon;
    assert.equal(avant[4].sortie.trace.length, 800);

    await s.arreter();
    await assert.rejects(fetch(`${s.url}/api/etat`), 'le serveur est bien arrêté');
    s = await lancer({ dossierDonnees: s.dossier, horloge: s.horloge });

    for (let i = 0; i < lectures.length; i++) {
      const [chemin, jeton] = lectures[i];
      const r = await s.api('GET', chemin, { jeton });
      assert.equal(r.statut, 200, chemin);
      assert.deepEqual(r.corps, avant[i], `${chemin} a changé après redémarrage`);
    }
    assert.deepEqual((await s.api('GET', `/api/photos/${a.id}/${photo.id}`, { jeton: marc })).tampon, photoAvant);
    assert.deepEqual((await s.api('GET', '/api/avatars/lea', { jeton: marc })).tampon, avatarAvant);
    // Les mots de passe, le compte désactivé et l'invitation en attente aussi.
    assert.equal((await s.api('POST', '/api/connexion', { corps: { identifiant: 'lea', motDePasse: MDP } })).statut, 200);
    assert.equal((await s.api('POST', '/api/connexion', { corps: { identifiant: 'lea', motDePasse: 'mauvais-mdp' } })).statut, 401);
    assert.equal((await s.api('POST', '/api/connexion', { corps: { identifiant: 'parti', motDePasse: MDP } })).statut, 403);
    const nouveau = await s.api('POST', '/api/inscription', { corps: { code: invitationLibre, identifiant: 'zoe', nom: 'Zoé', motDePasse: MDP } });
    assert.equal(nouveau.statut, 201);
    assert.equal(await existe(path.join(s.dossier, 'orphelins')), false, 'aucun fichier considéré à tort comme orphelin');
    await s.nettoyer();
  });

  it('arrêt demandé pendant des écritures : tout ce qui a été confirmé est conservé', async () => {
    let s = await lancer();
    const admin = await creerAdmin(s);
    const envois = Array.from({ length: 30 }, (_, i) =>
      s.api('POST', '/api/sorties', { jeton: admin, corps: { titre: `Sortie ${i}`, date: s.jour(), trace: trace(50) } })
        .then((r) => (r.statut === 201 ? r.corps.sortie.id : null), () => null),
    );
    await new Promise((ok) => setTimeout(ok, 15));
    await s.arreter();
    const confirmees = (await Promise.all(envois)).filter(Boolean);
    s = await lancer({ dossierDonnees: s.dossier });
    const liste = await s.api('GET', '/api/sorties?limite=50', { jeton: admin });
    const presentes = new Set(liste.corps.sorties.map((x) => x.id));
    for (const id of confirmees) assert.ok(presentes.has(id), `sortie confirmée ${id} perdue`);
    for (const x of liste.corps.sorties) {
      assert.equal((await s.api('GET', `/api/sorties/${x.id}`, { jeton: admin })).corps.sortie.trace.length, 50);
    }
    await s.nettoyer();
  });
});

describe('écritures simultanées', () => {
  let s, admin, jetons;
  before(async () => {
    s = await lancer();
    admin = await creerAdmin(s);
    jetons = [admin, await inscrire(s, admin, 'lea', 'Léa'), await inscrire(s, admin, 'marc', 'Marc')];
  });
  after(() => s.nettoyer());

  it('50 créations de sorties en même temps : toutes réussies, chacune enregistrée une seule fois', async () => {
    const reponses = await Promise.all(
      Array.from({ length: 50 }, (_, i) =>
        s.api('POST', '/api/sorties', {
          jeton: jetons[i % 3],
          corps: { titre: `Parallèle ${i}`, date: s.jour(-(i % 4)), denivele: i, trace: trace(100 + i) },
        }),
      ),
    );
    assert.ok(reponses.every((r) => r.statut === 201), reponses.map((r) => r.statut).join());
    const ids = reponses.map((r) => r.corps.sortie.id);
    assert.equal(new Set(ids).size, 50);

    const vues = [];
    let curseur = '';
    do {
      const p = await s.api('GET', `/api/sorties?limite=20${curseur}`, { jeton: admin });
      vues.push(...p.corps.sorties);
      curseur = p.corps.suivant ? `&avant=${p.corps.suivant}` : '';
    } while (curseur);
    assert.equal(vues.length, 50);
    assert.deepEqual(vues.map((x) => x.titre).sort(), Array.from({ length: 50 }, (_, i) => `Parallèle ${i}`).sort());

    const base = await s.lireBase();
    assert.equal(base.sorties.length, 50);
    assert.equal(new Set(base.sorties.map((x) => x.id)).size, 50);
    const fichiers = await readdir(path.join(s.dossier, 'traces'));
    assert.deepEqual(fichiers.sort(), ids.map((id) => `${id}.json`).sort(), 'une trace par sortie, rien d\'autre');
    // Chaque trace est bien celle de SA sortie.
    for (let i = 0; i < 50; i += 7) {
      const d = await s.api('GET', `/api/sorties/${ids[i]}`, { jeton: admin });
      assert.equal(d.corps.sortie.trace.length, 100 + i);
      assert.equal(d.corps.sortie.denivele, i);
    }
  });

  it('60 commentaires en même temps sur la même sortie : tous enregistrés une seule fois', async () => {
    const x = await creerSortie(s, admin);
    const reponses = await Promise.all(
      Array.from({ length: 60 }, (_, i) =>
        s.api('POST', `/api/sorties/${x.id}/commentaires`, { jeton: jetons[i % 3], corps: { texte: `Commentaire ${i}` } }),
      ),
    );
    assert.ok(reponses.every((r) => r.statut === 201));
    const d = await s.api('GET', `/api/sorties/${x.id}`, { jeton: admin });
    assert.equal(d.corps.sortie.nbCommentaires, 60);
    assert.deepEqual(
      d.corps.sortie.commentaires.map((c) => c.texte).sort(),
      Array.from({ length: 60 }, (_, i) => `Commentaire ${i}`).sort(),
    );
    assert.equal(new Set(d.corps.sortie.commentaires.map((c) => c.id)).size, 60);
    assert.deepEqual(reponses.map((r) => r.corps.nbCommentaires).sort((a, b) => a - b), Array.from({ length: 60 }, (_, i) => i + 1));
    const enBase = (await s.lireBase()).sorties.find((y) => y.id === x.id);
    assert.equal(enBase.commentaires.length, 60);
  });

  it('mélange d\'actions simultanées sur la même sortie : rien ne se perd', async () => {
    const x = await creerSortie(s, admin, { trace: trace(10) });
    const actions = [];
    for (let i = 0; i < 15; i++) {
      actions.push(s.api('POST', `/api/sorties/${x.id}/commentaires`, { jeton: jetons[1], corps: { texte: `c${i}` } }));
      actions.push(s.api('PUT', `/api/sorties/${x.id}`, { jeton: admin, corps: { denivele: 1000 + i, trace: trace(20 + i) } }));
      actions.push(s.api(i % 2 ? 'DELETE' : 'POST', `/api/sorties/${x.id}/cham`, { jeton: jetons[2] }));
      actions.push(s.api('POST', `/api/sorties/${x.id}/photos`, { jeton: admin, corps: image('image/jpeg', 300), enTetes: { 'Content-Type': 'image/jpeg' } }));
      actions.push(s.api('GET', `/api/sorties/${x.id}`, { jeton: jetons[2] }));
    }
    const reponses = await Promise.all(actions);
    assert.ok(reponses.every((r) => [200, 201, 409].includes(r.statut)), reponses.map((r) => r.statut).join());
    // Chaque lecture faite au milieu de tout ça est cohérente : la trace correspond au résumé.
    for (const r of reponses) {
      if (r.corps?.sortie?.trace) assert.equal(r.corps.sortie.trace.length, r.corps.sortie.nbPoints);
    }
    const d = (await s.api('GET', `/api/sorties/${x.id}`, { jeton: admin })).corps.sortie;
    assert.equal(d.nbCommentaires, 15);
    assert.equal(d.nbPhotos, 12);
    assert.equal(d.trace.length, d.nbPoints);
    assert.equal(d.denivele - 1000, d.nbPoints - 20, 'dénivelé et trace viennent de la même modification');
    assert.equal((await readdir(path.join(s.dossier, 'photos', x.id))).length, 12);
  });
});

describe('retrait et remplacement de trace en même temps', () => {
  it('le fichier de trace correspond toujours au résumé', async () => {
    const s = await lancer();
    const admin = await creerAdmin(s);
    const x = await creerSortie(s, admin, { trace: trace(10) });
    const fichier = path.join(s.dossier, 'traces', `${x.id}.json`);
    for (let tour = 0; tour < 25; tour++) {
      const actions = [
        s.api('PUT', `/api/sorties/${x.id}`, { jeton: admin, corps: { trace: null } }),
        s.api('PUT', `/api/sorties/${x.id}`, { jeton: admin, corps: { trace: trace(15 + tour) } }),
      ];
      if (tour % 2) actions.reverse();
      if (tour % 3 === 0) actions.push(s.api('PUT', `/api/sorties/${x.id}`, { jeton: admin, corps: { trace: null } }));
      const reponses = await Promise.all(actions);
      assert.ok(reponses.every((r) => r.statut === 200));
      const d = (await s.api('GET', `/api/sorties/${x.id}`, { jeton: admin })).corps.sortie;
      assert.equal(d.trace === null ? 0 : d.trace.length, d.nbPoints, `tour ${tour}`);
      assert.equal(await existe(fichier), d.nbPoints > 0, `tour ${tour} : fichier de trace`);
    }
    await s.nettoyer();
  });
});

describe('fichiers abîmés ou restes d\'écriture au démarrage', () => {
  it('un fichier temporaire oublié (complet, tronqué ou vide) ne gêne pas le démarrage', async () => {
    let s = await lancer();
    const admin = await creerAdmin(s);
    const x = await creerSortie(s, admin, { trace: trace(30) });
    const p = await ajouterPhoto(s, admin, x.id);
    await s.arreter();

    const bon = await readFile(path.join(s.dossier, 'base.json'), 'utf8');
    const restes = [
      ['base.json.4242.abc.0.tmp', bon.slice(0, Math.floor(bon.length / 2))], // écriture coupée au milieu
      ['base.json.4242.abc.1.tmp', ''],
      ['base.json.4242.abc.2.tmp', bon.replace('Le Chef', 'PIRATE')], // complet mais jamais validé
      ['code-admin.txt.1.x.0.tmp', 'AAAA-'],
      [path.join('traces', `${x.id}.json.4242.abc.3.tmp`), '{"id":"x","points":[[1,'],
      [path.join('traces', '0123456789abcdef0123.json.1.a.0.tmp'), '{}'],
      [path.join('photos', x.id, `${p.id}.jpg.4242.abc.4.tmp`), 'moitié de photo'],
      [path.join('avatars', '0123456789abcdef0123.png.1.a.0.tmp'), 'x'],
    ];
    for (const [nom, contenu] of restes) await writeFile(path.join(s.dossier, nom), contenu);

    s = await lancer({ dossierDonnees: s.dossier });
    for (const [nom] of restes) assert.equal(await existe(path.join(s.dossier, nom)), false, `${nom} aurait dû être enlevé`);
    assert.equal(await readFile(path.join(s.dossier, 'base.json'), 'utf8'), bon, 'base.json intact');
    const moi = await s.api('GET', '/api/moi', { jeton: admin });
    assert.equal(moi.corps.moi.nom, 'Le Chef');
    const d = await s.api('GET', `/api/sorties/${x.id}`, { jeton: admin });
    assert.equal(d.corps.sortie.trace.length, 30);
    assert.equal((await s.api('GET', `/api/photos/${x.id}/${p.id}`, { jeton: admin })).statut, 200);
    assert.equal(await existe(path.join(s.dossier, 'orphelins')), false);
    await s.nettoyer();
  });

  it('tué pendant la toute première écriture (un temporaire, pas encore de base.json) : démarrage à vide', async () => {
    const dossier = await dossierTemporaire();
    await writeFile(path.join(dossier, 'base.json.99.zz.0.tmp'), '{"version":1,"utilisateurs":[{"identi');
    const s = await lancer({ dossierDonnees: dossier });
    assert.equal(await existe(path.join(dossier, 'base.json.99.zz.0.tmp')), false);
    await creerAdmin(s);
    await s.nettoyer();
  });

  it('base.json illisible : le serveur refuse de démarrer et ne touche à rien', async () => {
    let s = await lancer();
    await creerAdmin(s);
    await s.arreter();
    const fichier = path.join(s.dossier, 'base.json');
    const bon = await readFile(fichier, 'utf8');
    for (const abime of [bon.slice(0, bon.length - 20), '', 'pas du json', '[]', '{"version":2}', '{"version":1}']) {
      await writeFile(fichier, abime);
      await assert.rejects(
        creerServeur({ dossierDonnees: s.dossier, port: 0, journal: { info() {}, erreur() {} } }),
        (e) => {
          assert.match(e.message, /illisible/);
          assert.match(e.message, /sauvegarde/);
          return true;
        },
        JSON.stringify(abime.slice(0, 20)),
      );
      assert.equal(await readFile(fichier, 'utf8'), abime, 'le fichier abîmé n\'est pas écrasé');
      assert.equal(await existe(path.join(s.dossier, 'code-admin.txt')), false, 'pas de nouveau code admin créé par erreur');
    }
    // Une fois la sauvegarde restaurée, tout repart.
    await writeFile(fichier, bon);
    s = await lancer({ dossierDonnees: s.dossier });
    assert.equal((await s.api('POST', '/api/connexion', { corps: { identifiant: 'chef', motDePasse: MDP } })).statut, 200);
    await s.nettoyer();
  });

  it('fichiers sans sortie : mis de côté dans orphelins/, jamais supprimés', async () => {
    let s = await lancer();
    const admin = await creerAdmin(s);
    const x = await creerSortie(s, admin, { trace: trace(10) });
    const p = await ajouterPhoto(s, admin, x.id);
    await s.api('PUT', '/api/moi/avatar', { jeton: admin, corps: image('image/png'), enTetes: { 'Content-Type': 'image/png' } });
    await s.arreter();
    const fantome = 'fedcba9876543210fedc';
    await writeFile(path.join(s.dossier, 'traces', `${fantome}.json`), '{"id":"x","rev":"y","points":[[1,2,null,null]]}');
    await mkdir(path.join(s.dossier, 'photos', fantome));
    await writeFile(path.join(s.dossier, 'photos', fantome, 'aaaaaaaaaaaaaaaaaaaa.jpg'), 'photo sans sortie');
    await writeFile(path.join(s.dossier, 'photos', x.id, 'bbbbbbbbbbbbbbbbbbbb.png'), 'photo non référencée');
    await writeFile(path.join(s.dossier, 'avatars', 'cccccccccccccccccccc.webp'), 'avatar non référencé');

    s = await lancer({ dossierDonnees: s.dossier });
    assert.equal(await existe(path.join(s.dossier, 'traces', `${fantome}.json`)), false);
    assert.equal(await existe(path.join(s.dossier, 'photos', fantome)), false);
    assert.equal(await existe(path.join(s.dossier, 'photos', x.id, 'bbbbbbbbbbbbbbbbbbbb.png')), false);
    assert.equal(await existe(path.join(s.dossier, 'avatars', 'cccccccccccccccccccc.webp')), false);
    const lots = await readdir(path.join(s.dossier, 'orphelins'));
    assert.equal(lots.length, 1);
    const lot = path.join(s.dossier, 'orphelins', lots[0]);
    assert.equal(await readFile(path.join(lot, 'photos', fantome, 'aaaaaaaaaaaaaaaaaaaa.jpg'), 'utf8'), 'photo sans sortie');
    assert.equal(await existe(path.join(lot, 'traces', `${fantome}.json`)), true);
    assert.equal(await existe(path.join(lot, 'photos', x.id, 'bbbbbbbbbbbbbbbbbbbb.png')), true);
    assert.equal(await existe(path.join(lot, 'avatars', 'cccccccccccccccccccc.webp')), true);
    assert.ok(s.lignes.some((l) => l.includes('orphelins')), 'c\'est signalé dans le journal');
    // Les vrais fichiers n'ont pas bougé.
    assert.equal((await s.api('GET', `/api/sorties/${x.id}`, { jeton: admin })).corps.sortie.trace.length, 10);
    assert.equal((await s.api('GET', `/api/photos/${x.id}/${p.id}`, { jeton: admin })).statut, 200);
    assert.equal((await s.api('GET', '/api/avatars/chef', { jeton: admin })).statut, 200);
    await s.nettoyer();
  });

  it('base.json absent mais des traces présentes (restauration partielle) : rien n\'est déplacé', async () => {
    const dossier = await dossierTemporaire();
    await mkdir(path.join(dossier, 'traces'));
    await writeFile(path.join(dossier, 'traces', 'fedcba9876543210fedc.json'), '{"points":[]}');
    const s = await lancer({ dossierDonnees: dossier });
    assert.equal(await existe(path.join(dossier, 'traces', 'fedcba9876543210fedc.json')), true);
    assert.equal(await existe(path.join(dossier, 'orphelins')), false);
    await s.nettoyer();
  });

  it('fichier de trace disparu ou abîmé : la sortie reste lisible, sans trace', async () => {
    const s = await lancer();
    const admin = await creerAdmin(s);
    const x = await creerSortie(s, admin, { trace: trace(10) });
    const y = await creerSortie(s, admin, { trace: trace(10) });
    await rm(path.join(s.dossier, 'traces', `${x.id}.json`));
    await writeFile(path.join(s.dossier, 'traces', `${y.id}.json`), '{"points":[[1,2');
    for (const id of [x.id, y.id]) {
      const d = await s.api('GET', `/api/sorties/${id}`, { jeton: admin });
      assert.equal(d.statut, 200);
      assert.equal(d.corps.sortie.trace, null);
      assert.equal(d.corps.sortie.titre, 'Col de la Balme');
    }
    // Renvoyer la trace répare la sortie.
    const r = await s.api('PUT', `/api/sorties/${y.id}`, { jeton: admin, corps: { trace: trace(12) } });
    assert.equal(r.statut, 200);
    assert.equal((await s.api('GET', `/api/sorties/${y.id}`, { jeton: admin })).corps.sortie.trace.length, 12);
    // Photo dont le fichier a disparu : 404 propre.
    const p = await ajouterPhoto(s, admin, x.id);
    await rm(path.join(s.dossier, 'photos', x.id, `${p.id}.jpg`));
    const g = await s.api('GET', `/api/photos/${x.id}/${p.id}`, { jeton: admin });
    assert.equal(g.statut, 404);
    assert.equal(g.corps.code, 'introuvable');
    await s.nettoyer();
  });

  it('serveur tué entre l\'écriture d\'une trace et celle du résumé : le résumé se recale sur la trace', async () => {
    let s = await lancer();
    const admin = await creerAdmin(s);
    const x = await creerSortie(s, admin, { trace: trace(10) });
    await s.arreter();
    // État après un tel arrêt brutal : le fichier de trace est le nouveau, base.json parle encore de l'ancien.
    const nouvelle = trace(40, { lat: 46.2, lon: 7.1 }).map(([la, lo, e, t]) => [Math.round(la * 1e6) / 1e6, Math.round(lo * 1e6) / 1e6, e, t]);
    await writeFile(path.join(s.dossier, 'traces', `${x.id}.json`), JSON.stringify({ id: x.id, rev: 'ffffffff', points: nouvelle }));
    s = await lancer({ dossierDonnees: s.dossier });
    const d = await s.api('GET', `/api/sorties/${x.id}`, { jeton: admin });
    assert.equal(d.corps.sortie.trace.length, 40);
    assert.equal(d.corps.sortie.nbPoints, 40);
    assert.ok(d.corps.sortie.bbox[0] >= 46.2);
    assert.deepEqual(d.corps.sortie.apercu[0], [46.2, 7.1]);
    const resume = (await s.api('GET', '/api/sorties', { jeton: admin })).corps.sorties[0];
    assert.equal(resume.nbPoints, 40);
    assert.deepEqual(resume.apercu, d.corps.sortie.apercu);
    const ecritures = s.app.base.ecritures;
    await s.api('GET', `/api/sorties/${x.id}`, { jeton: admin });
    assert.equal(s.app.base.ecritures, ecritures, 'réparé une fois pour toutes');
    await s.nettoyer();
  });
});

describe('panne d\'écriture (disque plein) et erreur imprévue', () => {
  let s, admin;
  before(async () => {
    s = await lancer();
    admin = await creerAdmin(s);
  });
  after(() => s.nettoyer());

  // Pendant `fn`, toute écriture de base.json échoue (les autres fichiers s'écrivent normalement).
  async function avecDisquePlein(fn, { tout = false } = {}) {
    const vraie = s.app.base.ecrire;
    s.app.base.ecrire = (fichier, contenu) =>
      tout || fichier.endsWith('base.json') ? Promise.reject(new Error('ENOSPC: no space left on device')) : vraie(fichier, contenu);
    try {
      return await fn();
    } finally {
      s.app.base.ecrire = vraie;
    }
  }

  it('échec de l\'écriture : erreur 500 en français, et tout revient à l\'état d\'avant', async () => {
    const x = await creerSortie(s, admin, { titre: 'Avant la panne', trace: trace(10) });
    const baseAvant = await readFile(path.join(s.dossier, 'base.json'), 'utf8');
    const listeAvant = (await s.api('GET', '/api/sorties', { jeton: admin })).corps;

    await avecDisquePlein(async () => {
      const essais = [
        ['POST', '/api/sorties', { titre: 'Pendant la panne', date: s.jour(), trace: trace(20) }],
        ['PUT', `/api/sorties/${x.id}`, { titre: 'Modifié pendant la panne' }],
        ['POST', `/api/sorties/${x.id}/commentaires`, { texte: 'Perdu' }],
        ['POST', `/api/sorties/${x.id}/cham`, undefined],
        ['PUT', '/api/moi', { nom: 'Changé' }],
        ['POST', '/api/admin/invitations', {}],
        ['DELETE', `/api/sorties/${x.id}`, undefined],
        ['PUT', '/api/afaire/x', { type: 'ign', ref: 'x', nom: 'x' }],
      ];
      for (const [methode, chemin, corps] of essais) {
        const r = await s.api(methode, chemin, { jeton: admin, corps });
        assert.equal(r.statut, 500, `${methode} ${chemin}`);
        assert.equal(r.corps.code, 'stockage');
        assert.match(r.corps.erreur, /Rien n'a été modifié/);
      }
      const photo = await s.api('POST', `/api/sorties/${x.id}/photos`, { jeton: admin, corps: image('image/jpeg'), enTetes: { 'Content-Type': 'image/jpeg' } });
      assert.equal(photo.statut, 500);
      const avatar = await s.api('PUT', '/api/moi/avatar', { jeton: admin, corps: image('image/png'), enTetes: { 'Content-Type': 'image/png' } });
      assert.equal(avatar.statut, 500);
      // Les lectures continuent de marcher pendant la panne, et montrent l'état d'avant.
      assert.deepEqual((await s.api('GET', '/api/sorties', { jeton: admin })).corps, listeAvant);
    });

    assert.equal(await readFile(path.join(s.dossier, 'base.json'), 'utf8'), baseAvant);
    assert.deepEqual((await s.api('GET', '/api/sorties', { jeton: admin })).corps, listeAvant);
    assert.equal((await s.api('GET', '/api/moi', { jeton: admin })).corps.moi.nom, 'Le Chef');
    assert.deepEqual(await readdir(path.join(s.dossier, 'traces')), [`${x.id}.json`], 'la trace de la sortie refusée a été retirée');
    assert.equal((await readdir(path.join(s.dossier, 'photos', x.id))).length, 0, 'pas de photo orpheline');
    assert.equal((await readdir(path.join(s.dossier, 'avatars'))).length, 0, 'pas d\'avatar orphelin');
    assert.equal((await s.api('GET', `/api/sorties/${x.id}`, { jeton: admin })).corps.sortie.trace.length, 10);
    assert.ok(!(await readdir(s.dossier)).some((n) => n.endsWith('.tmp')));
    // Une fois la place revenue, tout remarche.
    await creerSortie(s, admin, { titre: 'Après la panne' });
    assert.equal((await s.api('GET', '/api/sorties', { jeton: admin })).corps.sorties.length, 2);
  });

  it('échec dès l\'écriture de la trace ou de la photo : même résultat', async () => {
    const avant = (await s.api('GET', '/api/sorties', { jeton: admin })).corps;
    const x = avant.sorties[0];
    await avecDisquePlein(async () => {
      const r = await s.api('POST', '/api/sorties', { jeton: admin, corps: { titre: 'x', date: s.jour(), trace: trace(5) } });
      assert.equal(r.statut, 500);
      assert.equal(r.corps.code, 'stockage');
      const p = await s.api('POST', `/api/sorties/${x.id}/photos`, { jeton: admin, corps: image('image/jpeg'), enTetes: { 'Content-Type': 'image/jpeg' } });
      assert.equal(p.statut, 500);
    }, { tout: true });
    assert.deepEqual((await s.api('GET', '/api/sorties', { jeton: admin })).corps, avant);
  });

  it('erreur imprévue dans le serveur : 500 sans détail technique, le serveur continue', async () => {
    const x = await creerSortie(s, admin, { trace: trace(5) });
    const vraie = s.app.base.lireTrace;
    s.app.base.lireTrace = () => { throw new TypeError('détail interne /chemin/secret'); };
    const r = await s.api('GET', `/api/sorties/${x.id}`, { jeton: admin });
    s.app.base.lireTrace = vraie;
    assert.equal(r.statut, 500);
    assert.deepEqual(r.corps, { erreur: 'Erreur interne du serveur. Réessayez dans un instant.', code: 'erreur_interne' });
    assert.ok(!r.tampon.toString().includes('secret'));
    assert.ok(s.lignes.some((l) => l.includes('ERREUR') && l.includes('détail interne')), 'le détail est dans le journal du serveur');
    const ok = await s.api('GET', `/api/sorties/${x.id}`, { jeton: admin });
    assert.equal(ok.statut, 200);
    assert.equal(ok.corps.sortie.trace.length, 5);
  });
});

describe('avalanche de connexions', () => {
  it('file d\'attente des mots de passe pleine : 503 « réessayez », sans compter d\'essai raté', async () => {
    const s = await lancer();
    await creerAdmin(s);
    // On occupe toute la file (2 calculs en cours + 100 en attente) et on la garde pleine.
    const enregistrement = await hacherMotDePasse('peu importe', 1024);
    let garder = true;
    const enVol = new Set();
    const occuper = () => {
      const p = verifierMotDePasse('peu importe', enregistrement).then(
        () => { enVol.delete(p); if (garder) occuper(); },
        () => { enVol.delete(p); },
      );
      enVol.add(p);
    };
    for (let i = 0; i < 102; i++) occuper();

    for (let i = 0; i < 12; i++) {
      const r = await s.api('POST', '/api/connexion', { corps: { identifiant: 'chef', motDePasse: i % 2 ? MDP : 'mauvais-mot-de-passe' } });
      assert.equal(r.statut, 503, `essai ${i}`);
      assert.equal(r.corps.code, 'serveur_occupe');
      assert.equal(r.corps.reessayerDans, 5);
      assert.equal(r.enTetes.get('retry-after'), '5');
      assert.match(r.corps.erreur, /Réessayez dans un instant/);
    }
    garder = false;
    while (enVol.size) await Promise.allSettled([...enVol]);

    // 12 refus « serveur occupé » ne sont pas 12 essais ratés : pas de blocage ensuite.
    const mauvais = await s.api('POST', '/api/connexion', { corps: { identifiant: 'chef', motDePasse: 'mauvais-mot-de-passe' } });
    assert.equal(mauvais.statut, 401);
    const bon = await s.api('POST', '/api/connexion', { corps: { identifiant: 'chef', motDePasse: MDP } });
    assert.equal(bon.statut, 200);
    await s.nettoyer();
  });
});

// ---------- Le vrai programme, lancé comme en production ----------

function lancerProcessus(env) {
  const proc = spawn(process.execPath, [SERVEUR], {
    env: { PATH: process.env.PATH, PORT: '0', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let sortie = '';
  let erreurs = '';
  proc.stdout.on('data', (d) => { sortie += d; });
  proc.stderr.on('data', (d) => { erreurs += d; });
  const fin = new Promise((resolve) => proc.on('exit', (code, signal) => resolve({ code, signal })));
  const pret = new Promise((resolve, reject) => {
    const verifier = () => {
      const m = /en marche sur (http:\/\/[\d.]+:\d+)/.exec(sortie);
      if (m) resolve(m[1]);
    };
    proc.stdout.on('data', verifier);
    fin.then(({ code }) => reject(new Error(`serveur arrêté (code ${code}) : ${erreurs || sortie}`)));
    setTimeout(() => reject(new Error(`serveur pas prêt : ${sortie} ${erreurs}`)), 15_000).unref();
  });
  return { proc, pret, fin, lireSortie: () => sortie, lireErreurs: () => erreurs };
}

describe('programme réel (node serveur.js)', () => {
  it('kill -9 à des instants quelconques : jamais de fichier à moitié écrit, rien de confirmé n\'est perdu', async () => {
    const dossier = await dossierTemporaire();
    const confirmees = new Map(); // id de sortie -> nombre de points de sa trace
    const commentaires = new Map(); // id de commentaire -> id de sortie
    let jeton = null;

    for (let tour = 0; tour < 6; tour++) {
      const p = lancerProcessus({ DATA_DIR: dossier, NOM: 'Test kill' });
      const url = await p.pret;
      const api = (methode, chemin, opts) => appel(url, methode, chemin, opts);

      if (tour === 0) {
        const code = /CODE ADMINISTRATEUR[^\n]*:\s+([A-Z0-9-]{19})/.exec(p.lireSortie())?.[1];
        assert.ok(code, 'le code administrateur est affiché sur la console');
        assert.equal((await readFile(path.join(dossier, 'code-admin.txt'), 'utf8')).trim(), code);
        const r = await api('POST', '/api/inscription', { corps: { code, identifiant: 'chef', nom: 'Chef', motDePasse: MDP } });
        assert.equal(r.statut, 201);
        jeton = r.corps.jeton;
        assert.equal((await api('GET', '/api/etat')).corps.nom, 'Test kill');
      } else {
        // Après un kill -9 : le serveur redémarre, la session marche toujours, tout ce qui était confirmé est là.
        assert.doesNotMatch(p.lireSortie(), /CODE ADMINISTRATEUR/, 'pas de nouveau code admin');
        const liste = [];
        let curseur = '';
        do {
          const page = await api('GET', `/api/sorties?limite=50${curseur}`, { jeton });
          assert.equal(page.statut, 200);
          liste.push(...page.corps.sorties);
          curseur = page.corps.suivant ? `&avant=${page.corps.suivant}` : '';
        } while (curseur);
        const presentes = new Map(liste.map((x) => [x.id, x]));
        for (const [id, nbPoints] of confirmees) {
          assert.ok(presentes.has(id), `tour ${tour} : sortie confirmée ${id} perdue`);
          assert.equal(presentes.get(id).nbPoints, nbPoints);
        }
        // Chaque sortie listée est lisible en entier, avec une trace cohérente avec son résumé.
        for (const x of liste) {
          const d = await api('GET', `/api/sorties/${x.id}`, { jeton });
          assert.equal(d.statut, 200);
          assert.equal(d.corps.sortie.trace.length, d.corps.sortie.nbPoints, `tour ${tour} : trace incohérente`);
          assert.equal(d.corps.sortie.photos.length, d.corps.sortie.nbPhotos);
          for (const ph of d.corps.sortie.photos) {
            const g = await api('GET', `/api/photos/${x.id}/${ph.id}`, { jeton });
            assert.equal(g.statut, 200);
            assert.equal(g.tampon.length, 20_000, 'photo complète');
          }
          const ids = new Set(d.corps.sortie.commentaires.map((c) => c.id));
          for (const [cid, sid] of commentaires) if (sid === x.id) assert.ok(ids.has(cid), `commentaire confirmé ${cid} perdu`);
        }
      }

      // Rafale d'écritures, puis kill -9 au milieu.
      let actif = true;
      let nbConfirmees = 0;
      const ouvriers = Array.from({ length: 6 }, async (_, n) => {
        for (let i = 0; actif; i++) {
          try {
            const nbPoints = 200 + ((tour * 100 + n * 10 + i) % 300);
            const r = await api('POST', '/api/sorties', {
              jeton, corps: { titre: `T${tour} O${n} N${i}`, date: new Date().toISOString().slice(0, 10), trace: trace(nbPoints) },
            });
            if (r.statut !== 201) continue;
            const id = r.corps.sortie.id;
            confirmees.set(id, nbPoints);
            nbConfirmees++;
            const c = await api('POST', `/api/sorties/${id}/commentaires`, { jeton, corps: { texte: `Commentaire ${i}` } });
            if (c.statut === 201) commentaires.set(c.corps.commentaire.id, id);
            if (i % 3 === 0) {
              await api('POST', `/api/sorties/${id}/photos`, { jeton, corps: image('image/jpeg', 20_000), enTetes: { 'Content-Type': 'image/jpeg' } });
            }
          } catch (e) {
            if (e instanceof assert.AssertionError) throw e;
            return; // connexion coupée par le kill : normal
          }
        }
      });
      // On attend quelques confirmations, puis on tue à un instant variable.
      const limite = Date.now() + 20_000;
      while (nbConfirmees < 5) {
        assert.ok(Date.now() < limite, 'aucune écriture confirmée en 20 s');
        await new Promise((ok) => setTimeout(ok, 2));
      }
      await new Promise((ok) => setTimeout(ok, Math.floor(Math.random() * 40)));
      p.proc.kill('SIGKILL');
      actif = false;
      const { signal } = await p.fin;
      assert.equal(signal, 'SIGKILL');
      await Promise.all(ouvriers);

      // Sur le disque, juste après le kill : base.json est un JSON complet, chaque trace aussi.
      const base = JSON.parse(await readFile(path.join(dossier, 'base.json'), 'utf8'));
      assert.equal(base.version, 1);
      for (const nom of await readdir(path.join(dossier, 'traces'))) {
        if (nom.endsWith('.tmp')) continue; // un temporaire peut rester : il sera enlevé au redémarrage
        const t = JSON.parse(await readFile(path.join(dossier, 'traces', nom), 'utf8'));
        assert.ok(Array.isArray(t.points) && t.points.length >= 200);
      }
    }
    assert.ok(confirmees.size >= 30, `seulement ${confirmees.size} sorties confirmées`);

    // Dernier démarrage, arrêt propre cette fois (SIGTERM) : code de sortie 0, plus aucun temporaire.
    const p = lancerProcessus({ DATA_DIR: dossier });
    const url = await p.pret;
    assert.equal((await appel(url, 'GET', '/api/moi', { jeton })).statut, 200);
    for (const sous of ['', 'traces']) {
      assert.ok(!(await readdir(path.join(dossier, sous))).some((n) => n.endsWith('.tmp')), 'temporaires enlevés au démarrage');
    }
    p.proc.kill('SIGTERM');
    assert.deepEqual(await p.fin, { code: 0, signal: null });
    await rm(dossier, { recursive: true, force: true });
  });

  it('variables d\'environnement : valeurs prises en compte, erreurs expliquées en français', async () => {
    const dossier = await dossierTemporaire();
    const app = await dossierTemporaire('potes-app-');
    await writeFile(path.join(app, 'index.html'), '<h1>Appli</h1>');
    const p = lancerProcessus({ DATA_DIR: dossier, APP_DIR: app, NOM: 'Les marmottes', ORIGINS: 'https://a.exemple, https://b.exemple/', PROXY: '1', QUOTA_PHOTOS_MO: '7' });
    const url = await p.pret;
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/, 'écoute sur 127.0.0.1 par défaut');
    assert.equal((await appel(url, 'GET', '/api/etat')).corps.nom, 'Les marmottes');
    assert.match((await appel(url, 'GET', '/')).tampon.toString(), /Appli/);
    const cors = await appel(url, 'GET', '/api/etat', { enTetes: { Origin: 'https://b.exemple' } });
    assert.equal(cors.enTetes.get('access-control-allow-origin'), 'https://b.exemple');
    assert.equal((await stat(path.join(dossier, 'code-admin.txt'))).mode & 0o777, 0o600);
    assert.equal((await stat(dossier)).mode & 0o077, 0, 'le dossier de données n\'est lisible que par son propriétaire');

    // Deuxième serveur sur le même port : message clair, code de sortie 1.
    const port = new URL(url).port;
    const jetables = [await dossierTemporaire()];
    const double = lancerProcessus({ DATA_DIR: jetables[0], PORT: port });
    await assert.rejects(double.pret);
    assert.equal((await double.fin).code, 1);
    assert.match(double.lireErreurs(), /Démarrage impossible : Le port \d+ est déjà utilisé/);

    p.proc.kill('SIGINT');
    assert.equal((await p.fin).code, 0);

    const mauvais = [
      [{ PORT: 'abc' }, /PORT invalide/],
      [{ PORT: '70000' }, /PORT invalide/],
      [{ ORIGINS: 'app.exemple.fr' }, /ORIGINS/],
      [{ QUOTA_PHOTOS_MO: 'beaucoup' }, /QUOTA_PHOTOS_MO invalide/],
      [{ APP_DIR: path.join(app, 'absent') }, /APP_DIR/],
    ];
    for (const [env, message] of mauvais) {
      jetables.push(await dossierTemporaire());
      const q = lancerProcessus({ DATA_DIR: jetables[jetables.length - 1], ...env });
      await assert.rejects(q.pret);
      assert.equal((await q.fin).code, 1, JSON.stringify(env));
      assert.match(q.lireErreurs(), /Démarrage impossible/);
      assert.match(q.lireErreurs(), message);
      assert.doesNotMatch(q.lireErreurs(), /\bat .+:\d+:\d+/, 'pas de trace technique');
    }
    for (const d of [dossier, app, ...jetables]) await rm(d, { recursive: true, force: true });
  });
});
