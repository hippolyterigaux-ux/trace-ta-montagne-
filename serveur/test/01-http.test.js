// Règles HTTP générales : état, routes inconnues, CORS, fichiers statiques, limites de taille, délais.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import path from 'node:path';
import { mkdir, writeFile, symlink, rm } from 'node:fs/promises';
import { lancer, requeteBrute, dossierTemporaire, creerAdmin, MDP } from './_aide.js';

describe('état et routes', () => {
  let s;
  before(async () => { s = await lancer({ nom: 'Les chamois' }); });
  after(() => s.nettoyer());

  it('GET /api/etat répond sans connexion', async () => {
    const r = await s.api('GET', '/api/etat');
    assert.equal(r.statut, 200);
    assert.deepEqual(r.corps, { ok: true, nom: 'Les chamois', version: '1.0.0', inscription: 'invitation' });
    assert.match(r.enTetes.get('content-type'), /^application\/json; charset=utf-8$/);
  });

  it('route inconnue sous /api : 404 en JSON', async () => {
    for (const chemin of ['/api', '/api/', '/api/nimporte', '/api/etat/', '/api/etat/x', '/api/sorties/a/b/c/d/e']) {
      const r = await s.api('GET', chemin);
      assert.equal(r.statut, 404, chemin);
      assert.equal(r.corps.code, 'introuvable');
    }
  });

  it('mauvaise méthode : 405 avec la liste des méthodes permises', async () => {
    const r = await s.api('DELETE', '/api/etat');
    assert.equal(r.statut, 405);
    assert.equal(r.corps.code, 'methode_non_autorisee');
    assert.equal(r.enTetes.get('allow'), 'GET');
    const r2 = await s.api('PATCH', '/api/sorties');
    assert.equal(r2.statut, 405);
    assert.equal(r2.enTetes.get('allow'), 'GET, POST');
  });

  it('adresse mal encodée : 400 propre', async () => {
    const r = await requeteBrute(s.url, { chemin: '/api/sorties/%E0%A4%A' });
    assert.equal(r.statut, 400);
    assert.equal(JSON.parse(r.corps).code, 'requete_invalide');
    assert.equal(r.enTetes['x-content-type-options'], 'nosniff');
  });

  it('sans APP_DIR : / dit que le serveur marche, le reste est introuvable', async () => {
    const r = await s.api('GET', '/');
    assert.equal(r.statut, 200);
    assert.match(r.tampon.toString(), /Les chamois/);
    const r2 = await s.api('GET', '/index.html');
    assert.equal(r2.statut, 404);
  });

  it('requête HTTP illisible : 400 avec les en-têtes de sécurité', async () => {
    const reponse = await new Promise((resolve, reject) => {
      const c = net.connect(s.app.port, '127.0.0.1', () => c.write('N IMPORTE QUOI\r\n\r\n'));
      let recu = '';
      c.on('data', (d) => { recu += d; });
      c.on('end', () => resolve(recu));
      c.on('error', reject);
    });
    assert.match(reponse, /^HTTP\/1\.1 400 /);
    assert.match(reponse, /X-Content-Type-Options: nosniff/);
    assert.match(reponse, /"code":"requete_invalide"/);
  });
});

describe('CORS', () => {
  let s;
  const ORIGINE = 'https://app.exemple.fr';
  before(async () => { s = await lancer({ origines: [ORIGINE, 'http://localhost:5173'] }); });
  after(() => s.nettoyer());

  it('pré-vérification depuis une origine permise', async () => {
    const r = await s.api('OPTIONS', '/api/sorties', {
      enTetes: {
        Origin: ORIGINE,
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'authorization, content-type',
      },
    });
    assert.equal(r.statut, 204);
    assert.equal(r.enTetes.get('access-control-allow-origin'), ORIGINE);
    const permis = r.enTetes.get('access-control-allow-headers').toLowerCase();
    assert.match(permis, /authorization/);
    assert.match(permis, /content-type/);
    for (const m of ['GET', 'POST', 'PUT', 'DELETE']) {
      assert.match(r.enTetes.get('access-control-allow-methods'), new RegExp(m));
    }
    assert.match(r.enTetes.get('vary'), /Origin/);
    assert.ok(Number(r.enTetes.get('access-control-max-age')) > 0);
  });

  it('pré-vérification depuis une origine inconnue : refusée, sans en-tête CORS', async () => {
    const r = await s.api('OPTIONS', '/api/sorties', {
      enTetes: { Origin: 'https://mechant.exemple', 'Access-Control-Request-Method': 'POST' },
    });
    assert.equal(r.statut, 403);
    assert.equal(r.corps.code, 'origine_refusee');
    assert.equal(r.enTetes.get('access-control-allow-origin'), null);
  });

  it('requête normale : l\'origine permise est renvoyée, y compris sur une erreur', async () => {
    const r = await s.api('GET', '/api/etat', { enTetes: { Origin: 'http://localhost:5173' } });
    assert.equal(r.enTetes.get('access-control-allow-origin'), 'http://localhost:5173');
    const r2 = await s.api('GET', '/api/moi', { enTetes: { Origin: ORIGINE } });
    assert.equal(r2.statut, 401);
    assert.equal(r2.enTetes.get('access-control-allow-origin'), ORIGINE);
    const r3 = await s.api('GET', '/api/etat', { enTetes: { Origin: 'https://mechant.exemple' } });
    assert.equal(r3.statut, 200);
    assert.equal(r3.enTetes.get('access-control-allow-origin'), null);
  });

  it('OPTIONS sans origine : simple réponse 204', async () => {
    const r = await s.api('OPTIONS', '/api/etat');
    assert.equal(r.statut, 204);
    assert.equal(r.enTetes.get('access-control-allow-origin'), null);
  });

  it('sans ORIGINS : aucun en-tête CORS ; avec « * » : tout le monde', async () => {
    const sans = await lancer();
    const r = await sans.api('GET', '/api/etat', { enTetes: { Origin: ORIGINE } });
    assert.equal(r.enTetes.get('access-control-allow-origin'), null);
    const pre = await sans.api('OPTIONS', '/api/etat', {
      enTetes: { Origin: ORIGINE, 'Access-Control-Request-Method': 'GET' },
    });
    assert.equal(pre.statut, 403);
    await sans.nettoyer();

    const tous = await lancer({ origines: ['*'] });
    const r2 = await tous.api('GET', '/api/etat', { enTetes: { Origin: 'https://nimporte.exemple' } });
    assert.equal(r2.enTetes.get('access-control-allow-origin'), '*');
    await tous.nettoyer();
  });
});

describe('fichiers statiques (APP_DIR)', () => {
  let s;
  let racine;
  const SECRET = 'TRES-SECRET-HORS-DOSSIER';
  before(async () => {
    racine = await dossierTemporaire('potes-app-');
    const app = path.join(racine, 'app');
    await mkdir(path.join(app, 'sous'), { recursive: true });
    await mkdir(path.join(app, '.git'), { recursive: true });
    await mkdir(path.join(app, '.well-known'), { recursive: true });
    await writeFile(path.join(racine, 'secret.txt'), SECRET);
    await writeFile(path.join(app, 'index.html'), '<!doctype html><title>Appli</title>');
    await writeFile(path.join(app, 'app.js'), 'console.log("ok")');
    await writeFile(path.join(app, 'style.css'), 'body{}');
    await writeFile(path.join(app, 'manifest.webmanifest'), '{}');
    await writeFile(path.join(app, 'icone.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    await writeFile(path.join(app, 'inconnu.xyz'), 'x');
    await writeFile(path.join(app, 'sous', 'index.html'), '<p>sous</p>');
    await writeFile(path.join(app, '.env'), SECRET);
    await writeFile(path.join(app, '.git', 'config'), SECRET);
    await writeFile(path.join(app, '.well-known', 'assetlinks.json'), '[]');
    await symlink(path.join(racine, 'secret.txt'), path.join(app, 'lien-dehors.txt'));
    await symlink(racine, path.join(app, 'dossier-dehors'));
    s = await lancer({ dossierApp: app });
  });
  after(async () => {
    await s.nettoyer();
    await rm(racine, { recursive: true, force: true });
  });

  it('/ renvoie index.html', async () => {
    const r = await s.api('GET', '/');
    assert.equal(r.statut, 200);
    assert.equal(r.enTetes.get('content-type'), 'text/html; charset=utf-8');
    assert.match(r.tampon.toString(), /Appli/);
  });

  it('types MIME corrects', async () => {
    const attendus = {
      '/index.html': 'text/html; charset=utf-8',
      '/app.js': 'text/javascript; charset=utf-8',
      '/style.css': 'text/css; charset=utf-8',
      '/manifest.webmanifest': 'application/manifest+json; charset=utf-8',
      '/icone.png': 'image/png',
      '/inconnu.xyz': 'application/octet-stream',
      '/.well-known/assetlinks.json': 'application/json; charset=utf-8',
    };
    for (const [chemin, type] of Object.entries(attendus)) {
      const r = await s.api('GET', chemin);
      assert.equal(r.statut, 200, chemin);
      assert.equal(r.enTetes.get('content-type'), type, chemin);
    }
  });

  it('sous-dossier : index.html, et redirection si la barre finale manque', async () => {
    const r = await s.api('GET', '/sous/');
    assert.equal(r.statut, 200);
    assert.match(r.tampon.toString(), /sous/);
    const r2 = await s.api('GET', '/sous');
    assert.equal(r2.statut, 308);
    assert.equal(r2.enTetes.get('location'), '/sous/');
  });

  it('ETag et 304, HEAD sans corps, POST refusé, fichier absent', async () => {
    const r = await s.api('GET', '/app.js');
    const etiquette = r.enTetes.get('etag');
    assert.ok(etiquette);
    const r2 = await s.api('GET', '/app.js', { enTetes: { 'If-None-Match': etiquette } });
    assert.equal(r2.statut, 304);
    assert.equal(r2.tampon.length, 0);
    const r3 = await s.api('HEAD', '/app.js');
    assert.equal(r3.statut, 200);
    assert.equal(r3.tampon.length, 0);
    assert.equal(r3.enTetes.get('content-length'), String('console.log("ok")'.length));
    const r4 = await s.api('POST', '/app.js', { corps: 'x' });
    assert.equal(r4.statut, 405);
    const r5 = await s.api('GET', '/absent.js');
    assert.equal(r5.statut, 404);
  });

  it('impossible de sortir du dossier ou de lire un fichier caché', async () => {
    const tentatives = [
      '/../secret.txt',
      '/sous/../../secret.txt',
      '/..%2fsecret.txt',
      '/..%2Fsecret.txt',
      '/%2e%2e/secret.txt',
      '/%2e%2e%2fsecret.txt',
      '/%2E%2E%2Fsecret.txt',
      '/sous/%2e%2e/%2e%2e/secret.txt',
      '/..\\secret.txt',
      '/..%5csecret.txt',
      '/%5c..%5csecret.txt',
      '/....//secret.txt',
      '/%252e%252e/secret.txt',
      '/%252e%252e%252fsecret.txt',
      '/.%2e/secret.txt',
      '/./../secret.txt',
      '/index.html%00.txt',
      '/%00/../secret.txt',
      '//etc/passwd',
      '/%2f%2fetc/passwd',
      '/.env',
      '/.git/config',
      '/%2egit/config',
      '/lien-dehors.txt',
      '/dossier-dehors/secret.txt',
      '/%c0%ae%c0%ae/secret.txt',
      '/%',
    ];
    for (const chemin of tentatives) {
      const r = await requeteBrute(s.url, { chemin });
      assert.equal(r.statut, 404, `${chemin} -> ${r.statut}`);
      assert.ok(!r.corps.toString().includes(SECRET), chemin);
      assert.ok(!r.corps.toString().includes('root:'), chemin);
      assert.equal(r.enTetes['x-content-type-options'], 'nosniff');
    }
    // Même tentative du côté de l'API : jamais de fichier, toujours du JSON.
    for (const chemin of ['/api/../secret.txt', '/api/%2e%2e/secret.txt', '/api/photos/..%2f..%2fbase.json/x']) {
      const r = await requeteBrute(s.url, { chemin });
      assert.ok([401, 404].includes(r.statut), `${chemin} -> ${r.statut}`);
      assert.match(r.enTetes['content-type'], /application\/json/);
    }
  });

  it('l\'API reste disponible à côté des fichiers', async () => {
    const r = await s.api('GET', '/api/etat');
    assert.equal(r.statut, 200);
    assert.equal(r.corps.ok, true);
  });
});

describe('taille et forme des envois', () => {
  let s;
  let jeton;
  before(async () => {
    s = await lancer();
    jeton = await creerAdmin(s);
  });
  after(() => s.nettoyer());

  it('plus de 16 ko hors sorties : 413', async () => {
    const r = await s.api('POST', '/api/connexion', {
      corps: { identifiant: 'chef', motDePasse: 'x'.repeat(17 * 1024) },
    });
    assert.equal(r.statut, 413);
    assert.equal(r.corps.code, 'trop_gros');
    assert.match(r.corps.erreur, /16 ko/);
    // Juste en dessous de la limite : la requête est traitée normalement (ici, mauvais mot de passe).
    const r2 = await s.api('POST', '/api/connexion', {
      corps: { identifiant: 'chef', motDePasse: 'x'.repeat(15 * 1024) },
    });
    assert.equal(r2.statut, 401);
  });

  it('plus de 3 Mo pour une sortie : 413 ; juste en dessous : traité', async () => {
    const r = await s.api('POST', '/api/sorties', {
      jeton, corps: { titre: 'Trop', date: s.jour(), note: 'x'.repeat(3 * 1024 * 1024 + 10) },
    });
    assert.equal(r.statut, 413);
    assert.match(r.corps.erreur, /3 Mo/);
    const r2 = await s.api('POST', '/api/sorties', {
      jeton, corps: { titre: 'Presque', date: s.jour(), note: 'x'.repeat(3 * 1024 * 1024 - 200) },
    });
    assert.equal(r2.statut, 400); // lu en entier, puis refusé pour la longueur de la note
    assert.equal(r2.corps.champ, 'note');
  });

  it('envoi annoncé énorme : refusé tout de suite et connexion fermée', async () => {
    const r = await requeteBrute(s.url, {
      methode: 'POST',
      chemin: '/api/connexion',
      enTetes: { 'Content-Type': 'application/json', 'Content-Length': String(500 * 1024 * 1024) },
    }).catch((e) => ({ erreur: e }));
    // Selon l'instant où la connexion est coupée, le client lit la réponse 413 ou une coupure : jamais autre chose.
    if (!r.erreur) {
      assert.equal(r.statut, 413);
      assert.equal(r.enTetes.connection, 'close');
    }
    const r2 = await s.api('GET', '/api/etat');
    assert.equal(r2.statut, 200);
  });

  it('JSON invalide, JSON qui n\'est pas un objet, type non JSON', async () => {
    const mauvais = ['{', '{"a":', 'bonjour', '\u0000\u0001', '{"a":1}}'];
    for (const corps of mauvais) {
      const r = await s.api('POST', '/api/connexion', { corps, enTetes: { 'Content-Type': 'application/json' } });
      assert.equal(r.statut, 400, corps);
      assert.equal(r.corps.code, 'json_invalide');
    }
    for (const corps of ['[1,2]', '"texte"', '42', 'null', 'true']) {
      const r = await s.api('POST', '/api/connexion', { corps, enTetes: { 'Content-Type': 'application/json' } });
      assert.equal(r.statut, 400, corps);
      assert.equal(r.corps.code, 'json_invalide');
    }
    for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x', 'text/html']) {
      const r = await s.api('POST', '/api/connexion', {
        corps: 'identifiant=chef&motDePasse=x', enTetes: { 'Content-Type': type },
      });
      assert.equal(r.statut, 415, type);
      assert.equal(r.corps.code, 'type_non_json');
    }
    // JSON très imbriqué : refus propre, pas de plantage.
    const profond = '['.repeat(200000) + ']'.repeat(200000);
    const r = await s.api('POST', '/api/sorties', {
      jeton, corps: `{"titre":"x","date":"${s.jour()}","trace":${profond}}`, enTetes: { 'Content-Type': 'application/json' },
    });
    assert.equal(r.statut, 400);
  });

  it('corps vide : traité comme un objet vide', async () => {
    const r = await s.api('POST', '/api/connexion');
    assert.equal(r.statut, 400);
    assert.equal(r.corps.code, 'champ_invalide');
  });

  it('« charset » accepté dans le type JSON', async () => {
    const r = await s.api('POST', '/api/connexion', {
      corps: JSON.stringify({ identifiant: 'chef', motDePasse: MDP }),
      enTetes: { 'Content-Type': 'application/json; charset=utf-8' },
    });
    assert.equal(r.statut, 200);
  });

  it('une erreur avec un corps non lu (session invalide + gros envoi) arrive quand même proprement', async () => {
    const r = await s.api('POST', '/api/sorties', {
      jeton: 'x'.repeat(43), corps: { titre: 'x', date: s.jour(), note: 'y'.repeat(1024 * 1024) },
    });
    assert.equal(r.statut, 401);
    assert.equal(r.corps.code, 'non_connecte');
  });
});

describe('délais : un client lent ne garde pas la connexion', () => {
  let s;
  before(async () => { s = await lancer({ delaiRequeteMs: 800 }); });
  after(() => s.nettoyer());

  // Ouvre une connexion, envoie `debut`, puis ne dit plus rien. Renvoie ce que le serveur a répondu
  // et le temps mis par le serveur pour fermer.
  function clientMuet(debut) {
    return new Promise((resolve, reject) => {
      const depart = Date.now();
      let recu = '';
      const c = net.connect(s.app.port, '127.0.0.1', () => c.write(debut));
      c.on('data', (d) => { recu += d; });
      c.on('close', () => resolve({ recu, duree: Date.now() - depart }));
      c.on('error', reject);
      setTimeout(() => { c.destroy(); reject(new Error('le serveur n\'a pas fermé la connexion')); }, 10_000).unref();
    });
  }

  it('en-têtes jamais terminés : connexion fermée', async () => {
    const r = await clientMuet('POST /api/connexion HTTP/1.1\r\nHost: x\r\nContent-Type: appli');
    assert.ok(r.duree < 8000, `fermé après ${r.duree} ms`);
    assert.match(r.recu, /^HTTP\/1\.1 408 /);
  });

  it('corps jamais terminé : connexion fermée', async () => {
    const r = await clientMuet(
      'POST /api/connexion HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: 500\r\n\r\n{"identifiant":',
    );
    assert.ok(r.duree < 8000, `fermé après ${r.duree} ms`);
    assert.match(r.recu, /^HTTP\/1\.1 408 /);
    assert.match(r.recu, /delai_depasse/);
  });

  it('le serveur répond toujours normalement ensuite', async () => {
    const r = await s.api('GET', '/api/etat');
    assert.equal(r.statut, 200);
  });
});
