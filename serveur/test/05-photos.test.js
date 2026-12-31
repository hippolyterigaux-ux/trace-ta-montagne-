// Photos des sorties et photos de profil (avatars).
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFile, readdir, access } from 'node:fs/promises';
import { lancer, creerAdmin, inscrire, connecter, creerSortie, image, ajouterPhoto, requeteBrute } from './_aide.js';

const existe = (f) => access(f).then(() => true, () => false);
const MO = 1024 * 1024;

describe('photos d\'une sortie', () => {
  let s, admin, lea, marc, sortie;
  before(async () => {
    s = await lancer();
    admin = await creerAdmin(s);
    lea = await inscrire(s, admin, 'lea', 'Léa');
    marc = await inscrire(s, admin, 'marc', 'Marc');
    sortie = await creerSortie(s, lea);
  });
  after(() => s.nettoyer());
  const url = (x = sortie) => `/api/sorties/${x.id}/photos`;

  it('envoi JPEG, PNG et WebP par l\'auteur ; fichier rangé sous un nom choisi par le serveur', async () => {
    const x = await creerSortie(s, lea);
    for (const [type, ext] of [['image/jpeg', 'jpg'], ['image/png', 'png'], ['image/webp', 'webp']]) {
      const octets = image(type, 500);
      const r = await s.api('POST', `${url(x)}?nom=..%2F..%2Fpirate.php`, {
        jeton: lea,
        corps: octets,
        enTetes: { 'Content-Type': type, 'Content-Disposition': 'attachment; filename="../../pirate.php"', 'X-File-Name': '../pirate.php' },
      });
      assert.equal(r.statut, 201, type);
      assert.match(r.corps.photo.id, /^[0-9a-f]{20}$/);
      assert.deepEqual(r.corps.photo, { id: r.corps.photo.id, lat: null, lon: null, legende: null });
      const fichier = path.join(s.dossier, 'photos', x.id, `${r.corps.photo.id}.${ext}`);
      assert.deepEqual(await readFile(fichier), octets);
    }
    assert.equal((await readdir(path.join(s.dossier, 'photos', x.id))).length, 3);
    assert.ok(!(await readdir(s.dossier)).some((n) => n.includes('pirate')));
    assert.ok(!(await readdir(path.join(s.dossier, 'photos'))).some((n) => n.includes('pirate')));
    const d = await s.api('GET', `/api/sorties/${x.id}`, { jeton: marc });
    assert.equal(d.corps.sortie.nbPhotos, 3);
    assert.equal(d.corps.sortie.photos.length, 3);
  });

  it('position et légende facultatives, vérifiées', async () => {
    const legende = 'Au sommet ! Vue sur l\'Aiguille Verte & le Dru 🏔';
    const p = await ajouterPhoto(s, lea, sortie.id, { requete: `?lat=45.934567891&lon=6.9712&legende=${encodeURIComponent(legende)}` });
    assert.deepEqual(p, { id: p.id, lat: 45.934568, lon: 6.9712, legende });
    const p2 = await ajouterPhoto(s, lea, sortie.id, { requete: '?lat=-90&lon=180&legende=' });
    assert.deepEqual([p2.lat, p2.lon, p2.legende], [-90, 180, null]);

    const cas = {
      'lat=45.9': 'lon', 'lon=6.9': 'lat', 'lat=91&lon=6': 'lat', 'lat=-90.5&lon=6': 'lat', 'lat=abc&lon=6': 'lat',
      'lat=&lon=6': 'lat', 'lat=45&lon=181': 'lon', 'lat=45&lon=-180.1': 'lon', 'lat=45&lon=6e1': 'lon',
      'lat=45&lon=NaN': 'lon', 'lat=Infinity&lon=6': 'lat', 'lat=45,9&lon=6': 'lat',
      [`legende=${'x'.repeat(201)}`]: 'legende', 'legende=a%00b': 'legende',
    };
    const avant = (await s.api('GET', `/api/sorties/${sortie.id}`, { jeton: lea })).corps.sortie.nbPhotos;
    for (const [q, champ] of Object.entries(cas)) {
      const r = await s.api('POST', `${url()}?${q}`, { jeton: lea, corps: image('image/jpeg'), enTetes: { 'Content-Type': 'image/jpeg' } });
      assert.equal(r.statut, 400, q);
      assert.equal(r.corps.champ, champ, q);
    }
    assert.equal((await s.api('GET', `/api/sorties/${sortie.id}`, { jeton: lea })).corps.sortie.nbPhotos, avant);
    const limite = await ajouterPhoto(s, lea, sortie.id, { requete: `?legende=${'x'.repeat(200)}` });
    assert.equal(limite.legende.length, 200);
  });

  it('lecture : avec l\'en-tête ou avec ?jeton=, jamais sans ; bons en-têtes', async () => {
    const x = await creerSortie(s, lea);
    const octets = image('image/png', 3000);
    const r = await s.api('POST', url(x), { jeton: lea, corps: octets, enTetes: { 'Content-Type': 'image/png; charset=binary' } });
    assert.equal(r.statut, 201);
    const adresse = `/api/photos/${x.id}/${r.corps.photo.id}`;

    const parEnTete = await s.api('GET', adresse, { jeton: marc });
    assert.equal(parEnTete.statut, 200);
    assert.deepEqual(parEnTete.tampon, octets);
    assert.equal(parEnTete.enTetes.get('content-type'), 'image/png');
    assert.equal(parEnTete.enTetes.get('content-length'), '3000');
    assert.equal(parEnTete.enTetes.get('x-content-type-options'), 'nosniff');
    assert.equal(parEnTete.enTetes.get('content-disposition'), 'inline');
    assert.equal(parEnTete.enTetes.get('cache-control'), 'private, max-age=31536000, immutable');

    const parAdresse = await s.api('GET', `${adresse}?jeton=${marc}`);
    assert.equal(parAdresse.statut, 200);
    assert.deepEqual(parAdresse.tampon, octets);

    for (const suffixe of ['', '?jeton=', '?jeton=nimporte', `?jeton=${'A'.repeat(43)}`, `?JETON=${marc}`, `?jeton=${marc}x`]) {
      const refus = await s.api('GET', adresse + suffixe);
      assert.equal(refus.statut, 401, suffixe);
      assert.equal(refus.corps.code, 'non_connecte');
      assert.equal(refus.enTetes.get('cache-control'), 'no-store');
    }
  });

  it('le jeton d\'un compte désactivé ne donne plus accès aux photos', async () => {
    const zoe = await inscrire(s, admin, 'zoe', 'Zoé');
    const x = await creerSortie(s, lea);
    const p = await ajouterPhoto(s, lea, x.id);
    const adresse = `/api/photos/${x.id}/${p.id}`;
    assert.equal((await s.api('GET', `${adresse}?jeton=${zoe}`)).statut, 200);
    await s.api('PUT', '/api/admin/membres/zoe', { jeton: admin, corps: { actif: false } });
    assert.equal((await s.api('GET', `${adresse}?jeton=${zoe}`)).statut, 401);
    assert.equal((await s.api('GET', adresse, { jeton: zoe })).statut, 401);
    // Session expirée : pareil.
    const vieux = await connecter(s, 'marc');
    s.horloge.t += 91 * 86_400_000;
    assert.equal((await s.api('GET', `${adresse}?jeton=${vieux}`)).statut, 401);
    [admin, lea, marc] = [await connecter(s, 'chef'), await connecter(s, 'lea'), await connecter(s, 'marc')];
  });

  it('seules de vraies images JPEG/PNG/WebP sont acceptées (premiers octets vérifiés)', async () => {
    const x = await creerSortie(s, lea);
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>');
    const html = Buffer.from('<!doctype html><script>alert(1)</script>');
    const gif = Buffer.from('GIF89a' + 'x'.repeat(50), 'latin1');
    const refuses = [
      // [type annoncé, contenu, statut attendu, code]
      ['image/jpeg', image('image/png'), 415, 'image_invalide'],
      ['image/png', image('image/jpeg'), 415, 'image_invalide'],
      ['image/webp', image('image/png'), 415, 'image_invalide'],
      ['image/jpeg', svg, 415, 'image_invalide'],
      ['image/png', html, 415, 'image_invalide'],
      ['image/webp', Buffer.from('RIFF1234WAVEfmt '), 415, 'image_invalide'],
      ['image/jpeg', Buffer.from([0xff, 0xd8]), 415, 'image_invalide'],
      ['image/png', Buffer.from([0x89, 0x50, 0x4e, 0x47]), 415, 'image_invalide'],
      ['image/jpeg', Buffer.alloc(0), 400, 'image_invalide'],
      ['image/svg+xml', svg, 415, 'type_image'],
      ['text/html', html, 415, 'type_image'],
      ['image/gif', gif, 415, 'type_image'],
      ['application/octet-stream', image('image/jpeg'), 415, 'type_image'],
      ['application/json', Buffer.from('{}'), 415, 'type_image'],
      ['image/jpeg, image/png', image('image/jpeg'), 415, 'type_image'],
      ['IMAGE/JPG', image('image/jpeg'), 415, 'type_image'],
    ];
    for (const [type, corps, statut, code] of refuses) {
      const r = await s.api('POST', url(x), { jeton: lea, corps, enTetes: { 'Content-Type': type } });
      assert.equal(r.statut, statut, `${type} / ${corps.subarray(0, 8).toString('latin1')}`);
      assert.equal(r.corps.code, code, type);
    }
    const sansType = await requeteBrute(s.url, {
      methode: 'POST', chemin: url(x), enTetes: { Authorization: `Bearer ${lea}` }, corps: image('image/jpeg'),
    });
    assert.equal(sansType.statut, 415);
    assert.equal((await s.api('GET', `/api/sorties/${x.id}`, { jeton: lea })).corps.sortie.nbPhotos, 0);
    assert.equal(await existe(path.join(s.dossier, 'photos', x.id)) && (await readdir(path.join(s.dossier, 'photos', x.id))).length > 0, false);
  });

  it('seul l\'auteur de la sortie peut ajouter une photo', async () => {
    for (const jeton of [marc, admin]) {
      const r = await s.api('POST', url(), { jeton, corps: image('image/jpeg'), enTetes: { 'Content-Type': 'image/jpeg' } });
      assert.equal(r.statut, 403);
      assert.equal(r.corps.code, 'pas_auteur');
    }
    const sans = await s.api('POST', url(), { corps: image('image/jpeg'), enTetes: { 'Content-Type': 'image/jpeg' } });
    assert.equal(sans.statut, 401);
    for (const id of ['0123456789abcdef0123', 'abc', '..%2f..']) {
      const r = await s.api('POST', `/api/sorties/${id}/photos`, { jeton: lea, corps: image('image/jpeg'), enTetes: { 'Content-Type': 'image/jpeg' } });
      assert.equal(r.statut, 404, id);
    }
  });

  it('4 Mo au maximum par photo', async () => {
    const x = await creerSortie(s, lea);
    const trop = await s.api('POST', url(x), { jeton: lea, corps: image('image/jpeg', 4 * MO + 1), enTetes: { 'Content-Type': 'image/jpeg' } });
    assert.equal(trop.statut, 413);
    assert.equal(trop.corps.code, 'trop_gros');
    assert.match(trop.corps.erreur, /4 Mo/);
    const juste = await s.api('POST', url(x), { jeton: lea, corps: image('image/jpeg', 4 * MO), enTetes: { 'Content-Type': 'image/jpeg' } });
    assert.equal(juste.statut, 201);
    const relue = await s.api('GET', `/api/photos/${x.id}/${juste.corps.photo.id}`, { jeton: marc });
    assert.equal(relue.tampon.length, 4 * MO);
  });

  it('12 photos au maximum ; 4 dans le fil avec le total, toutes dans le détail', async () => {
    const x = await creerSortie(s, lea, { titre: 'Album' });
    const ids = [];
    for (let i = 0; i < 12; i++) ids.push((await ajouterPhoto(s, lea, x.id, { requete: `?legende=Photo%20${i}` })).id);
    const treizieme = await s.api('POST', url(x), { jeton: lea, corps: image('image/jpeg'), enTetes: { 'Content-Type': 'image/jpeg' } });
    assert.equal(treizieme.statut, 409);
    assert.equal(treizieme.corps.code, 'trop_de_photos');
    assert.match(treizieme.corps.erreur, /12 photos/);
    assert.equal((await readdir(path.join(s.dossier, 'photos', x.id))).length, 12);

    const liste = await s.api('GET', '/api/sorties?limite=50', { jeton: marc });
    const resume = liste.corps.sorties.find((y) => y.id === x.id);
    assert.equal(resume.nbPhotos, 12);
    assert.deepEqual(resume.photos.map((p) => p.id), ids.slice(0, 4));
    assert.deepEqual(Object.keys(resume.photos[0]).sort(), ['id', 'lat', 'legende', 'lon']);
    const detail = await s.api('GET', `/api/sorties/${x.id}`, { jeton: marc });
    assert.deepEqual(detail.corps.sortie.photos.map((p) => p.id), ids);
    assert.equal(detail.corps.sortie.photos[11].legende, 'Photo 11');

    // Après une suppression, on peut de nouveau en ajouter une.
    assert.equal((await s.api('DELETE', `${url(x)}/${ids[0]}`, { jeton: lea })).corps.nbPhotos, 11);
    await ajouterPhoto(s, lea, x.id);
  });

  it('17 envois en même temps : exactement 12 acceptés', async () => {
    const x = await creerSortie(s, lea);
    const reponses = await Promise.all(
      Array.from({ length: 17 }, () =>
        s.api('POST', url(x), { jeton: lea, corps: image('image/webp', 2000), enTetes: { 'Content-Type': 'image/webp' } }),
      ),
    );
    assert.equal(reponses.filter((r) => r.statut === 201).length, 12);
    assert.equal(reponses.filter((r) => r.statut === 409).length, 5);
    assert.equal((await readdir(path.join(s.dossier, 'photos', x.id))).length, 12, 'aucun fichier en trop sur le disque');
    const d = await s.api('GET', `/api/sorties/${x.id}`, { jeton: lea });
    assert.equal(new Set(d.corps.sortie.photos.map((p) => p.id)).size, 12);
  });

  it('suppression d\'une photo : auteur de la sortie ou admin', async () => {
    const x = await creerSortie(s, lea);
    const a = await ajouterPhoto(s, lea, x.id);
    const b = await ajouterPhoto(s, lea, x.id, { type: 'image/png' });
    const refus = await s.api('DELETE', `${url(x)}/${a.id}`, { jeton: marc });
    assert.equal(refus.statut, 403);
    assert.equal(refus.corps.code, 'pas_auteur');
    const ok = await s.api('DELETE', `${url(x)}/${a.id}`, { jeton: lea });
    assert.deepEqual(ok.corps, { ok: true, nbPhotos: 1 });
    assert.equal(await existe(path.join(s.dossier, 'photos', x.id, `${a.id}.jpg`)), false);
    assert.equal((await s.api('GET', `/api/photos/${x.id}/${a.id}`, { jeton: lea })).statut, 404);
    assert.equal((await s.api('DELETE', `${url(x)}/${a.id}`, { jeton: lea })).statut, 404);
    assert.equal((await s.api('DELETE', `${url(x)}/${b.id}`, { jeton: admin })).statut, 200, 'un admin peut supprimer');
    assert.equal((await s.api('GET', `/api/sorties/${x.id}`, { jeton: lea })).corps.sortie.nbPhotos, 0);
  });

  it('supprimer la sortie supprime son dossier de photos', async () => {
    const x = await creerSortie(s, lea);
    const p = await ajouterPhoto(s, lea, x.id);
    await ajouterPhoto(s, lea, x.id);
    const dossier = path.join(s.dossier, 'photos', x.id);
    assert.equal(await existe(dossier), true);
    assert.equal((await s.api('DELETE', `/api/sorties/${x.id}`, { jeton: lea })).statut, 200);
    assert.equal(await existe(dossier), false);
    assert.equal((await s.api('GET', `/api/photos/${x.id}/${p.id}`, { jeton: lea })).statut, 404);
  });

  it('identifiants de photo trafiqués : jamais d\'autre fichier que la photo', async () => {
    const x = await creerSortie(s, lea);
    const p = await ajouterPhoto(s, lea, x.id);
    const autre = await creerSortie(s, lea);
    const q = await ajouterPhoto(s, lea, autre.id);
    const chemins = [
      `/api/photos/${x.id}/..%2f..%2fbase.json`,
      `/api/photos/${x.id}/%2e%2e%2f%2e%2e%2fbase.json`,
      `/api/photos/..%2f..%2f/base.json`,
      `/api/photos/%2e%2e/base.json`,
      `/api/photos/../../base.json`,
      `/api/photos/${x.id}/../../base.json`,
      `/api/photos/${x.id}/${p.id}.jpg`,
      `/api/photos/${x.id}/${p.id}%00.jpg`,
      `/api/photos/${x.id}/${p.id}/`,
      `/api/photos/${x.id}/${p.id.toUpperCase()}`,
      `/api/photos/${x.id}/${q.id}`, // photo d'une autre sortie
      `/api/photos/${autre.id}/${p.id}`,
      `/api/photos/${x.id}/..`,
      `/api/photos/${x.id}/%2e%2e`,
      `/api/photos/${x.id}%2f${p.id}/x`,
      `/api/photos/${x.id}/..%5c..%5cbase.json`,
      `/api/photos//${p.id}`,
      `/api/photos/${x.id}/0123456789abcdef0123`,
    ];
    for (const chemin of chemins) {
      const r = await requeteBrute(s.url, { chemin, enTetes: { Authorization: `Bearer ${lea}` } });
      assert.equal(r.statut, 404, `${chemin} -> ${r.statut}`);
      assert.match(r.enTetes['content-type'], /application\/json/);
      assert.ok(!r.corps.toString().includes('utilisateurs'), chemin);
    }
    for (const pid of ['..%2f..%2fbase.json', '%2e%2e', `${p.id}.jpg`, 'abc']) {
      const r = await requeteBrute(s.url, { methode: 'DELETE', chemin: `/api/sorties/${x.id}/photos/${pid}`, enTetes: { Authorization: `Bearer ${lea}` } });
      assert.equal(r.statut, 404, pid);
    }
    assert.equal(await existe(path.join(s.dossier, 'base.json')), true);
    assert.equal((await s.api('GET', `/api/photos/${x.id}/${p.id}`, { jeton: lea })).statut, 200);
  });
});

describe('quota de photos', () => {
  it('QUOTA_PHOTOS_MO dépassé : 507 avec un message clair ; libérer de la place suffit', async () => {
    const s = await lancer({ quotaPhotosMo: 1 });
    const admin = await creerAdmin(s);
    const x = await creerSortie(s, admin);
    const y = await creerSortie(s, admin);
    const p1 = await ajouterPhoto(s, admin, x.id, { taille: 600 * 1024 });
    const plein = await s.api('POST', `/api/sorties/${y.id}/photos`, { jeton: admin, corps: image('image/jpeg', 600 * 1024), enTetes: { 'Content-Type': 'image/jpeg' } });
    assert.equal(plein.statut, 507);
    assert.equal(plein.corps.code, 'quota_photos');
    assert.match(plein.corps.erreur, /plein/);
    assert.equal(await existe(path.join(s.dossier, 'photos', y.id)) && (await readdir(path.join(s.dossier, 'photos', y.id))).length > 0, false, 'rien n\'est resté sur le disque');
    // Une petite photo passe encore (il reste de la place pour elle).
    await ajouterPhoto(s, admin, y.id, { taille: 100 * 1024 });
    const resume = await s.api('GET', '/api/admin/resume', { jeton: admin });
    assert.equal(resume.corps.photos, 2);
    assert.equal(resume.corps.photosMo, 0.7);
    assert.equal(resume.corps.quotaPhotosMo, 1);
    // Supprimer la grosse libère la place.
    await s.api('DELETE', `/api/sorties/${x.id}/photos/${p1.id}`, { jeton: admin });
    await ajouterPhoto(s, admin, y.id, { taille: 600 * 1024 });
    // Pile à la limite : accepté ; un octet de plus : refusé.
    await s.api('DELETE', `/api/sorties/${y.id}`, { jeton: admin });
    await ajouterPhoto(s, admin, x.id, { taille: MO });
    const unDePlus = await s.api('POST', `/api/sorties/${x.id}/photos`, { jeton: admin, corps: image('image/jpeg', 16), enTetes: { 'Content-Type': 'image/jpeg' } });
    assert.equal(unDePlus.statut, 507);
    await s.nettoyer();
  });
});

describe('photo de profil (avatar)', () => {
  let s, admin, lea, marc;
  before(async () => {
    s = await lancer();
    admin = await creerAdmin(s);
    lea = await inscrire(s, admin, 'lea', 'Léa');
    marc = await inscrire(s, admin, 'marc', 'Marc');
  });
  after(() => s.nettoyer());
  const envoyer = (jeton, type, taille = 200, contenu = image(type, taille)) =>
    s.api('PUT', '/api/moi/avatar', { jeton, corps: contenu, enTetes: { 'Content-Type': type } });

  it('au départ : pas d\'avatar', async () => {
    const moi = await s.api('GET', '/api/moi', { jeton: lea });
    assert.deepEqual([moi.corps.moi.avatar, moi.corps.moi.avatarV], [false, 0]);
    const r = await s.api('GET', '/api/avatars/lea', { jeton: marc });
    assert.equal(r.statut, 404);
    assert.equal(r.corps.code, 'introuvable');
  });

  it('envoi, lecture (en-tête ou ?jeton=), remplacement : avatarV change à chaque fois', async () => {
    const r = await envoyer(lea, 'image/png', 1234);
    assert.equal(r.statut, 200);
    assert.deepEqual([r.corps.moi.avatar, r.corps.moi.avatarV], [true, 1]);
    assert.equal(r.corps.moi.identifiant, 'lea');

    const g = await s.api('GET', '/api/avatars/LEA', { jeton: marc });
    assert.equal(g.statut, 200);
    assert.deepEqual(g.tampon, image('image/png', 1234));
    assert.equal(g.enTetes.get('content-type'), 'image/png');
    assert.equal(g.enTetes.get('content-disposition'), 'inline');
    assert.equal(g.enTetes.get('cache-control'), 'private, max-age=31536000, immutable');
    assert.equal(g.enTetes.get('x-content-type-options'), 'nosniff');
    assert.equal((await s.api('GET', `/api/avatars/lea?v=1&jeton=${marc}`)).statut, 200);
    assert.equal((await s.api('GET', '/api/avatars/lea')).statut, 401);
    assert.equal((await s.api('GET', '/api/avatars/lea?jeton=faux')).statut, 401);

    const r2 = await envoyer(lea, 'image/jpeg', 777);
    assert.deepEqual([r2.corps.moi.avatar, r2.corps.moi.avatarV], [true, 2]);
    const g2 = await s.api('GET', '/api/avatars/lea', { jeton: marc });
    assert.equal(g2.enTetes.get('content-type'), 'image/jpeg');
    assert.equal(g2.tampon.length, 777);
    const fichiers = await readdir(path.join(s.dossier, 'avatars'));
    assert.equal(fichiers.length, 1, 'l\'ancien fichier est supprimé');
    assert.match(fichiers[0], /^[0-9a-f]{20}\.jpg$/, 'nom de fichier choisi par le serveur');
    assert.equal((await envoyer(lea, 'image/webp')).corps.moi.avatarV, 3);
  });

  it('avatar et avatarV présents partout où un membre apparaît', async () => {
    const x = await creerSortie(s, lea);
    await s.api('POST', `/api/sorties/${x.id}/commentaires`, { jeton: lea, corps: { texte: 'Moi' } });
    await s.api('POST', `/api/sorties/${x.id}/cham`, { jeton: lea });
    const v = (await s.api('GET', '/api/moi', { jeton: lea })).corps.moi.avatarV;
    assert.ok(v >= 1);

    const membres = await s.api('GET', '/api/membres', { jeton: marc });
    for (const m of membres.corps.membres) {
      assert.deepEqual([m.avatar, m.avatarV], m.identifiant === 'lea' ? [true, v] : [false, 0], m.identifiant);
    }
    const profil = (await s.api('GET', '/api/membres/lea', { jeton: marc })).corps.membre;
    assert.deepEqual([profil.avatar, profil.avatarV], [true, v]);
    const cote = (await s.api('GET', '/api/admin/membres', { jeton: admin })).corps.membres.find((m) => m.identifiant === 'lea');
    assert.deepEqual([cote.avatar, cote.avatarV], [true, v]);
    const resume = (await s.api('GET', '/api/sorties', { jeton: marc })).corps.sorties[0];
    assert.deepEqual([resume.auteurAvatar, resume.auteurAvatarV], [true, v]);
    const detail = (await s.api('GET', `/api/sorties/${x.id}`, { jeton: marc })).corps.sortie;
    assert.deepEqual([detail.commentaires[0].auteurAvatar, detail.commentaires[0].auteurAvatarV], [true, v]);
    assert.deepEqual(detail.chamsDe, [{ identifiant: 'lea', nom: 'Léa', avatar: true, avatarV: v }]);
    const connexion = await s.api('POST', '/api/connexion', { corps: { identifiant: 'lea', motDePasse: 'neige-poudreuse-42' } });
    assert.deepEqual([connexion.corps.moi.avatar, connexion.corps.moi.avatarV], [true, v]);
  });

  it('fichiers refusés : faux type, contenu qui ne correspond pas, plus de 2 Mo', async () => {
    const avant = (await s.api('GET', '/api/moi', { jeton: marc })).corps.moi;
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    const cas = [
      ['image/svg+xml', svg, 415, 'type_image'],
      ['image/gif', Buffer.from('GIF89a........'), 415, 'type_image'],
      ['text/html', Buffer.from('<html>'), 415, 'type_image'],
      ['image/png', svg, 415, 'image_invalide'],
      ['image/jpeg', image('image/webp'), 415, 'image_invalide'],
      ['image/png', Buffer.alloc(0), 400, 'image_invalide'],
      ['image/jpeg', image('image/jpeg', 2 * MO + 1), 413, 'trop_gros'],
    ];
    for (const [type, contenu, statut, code] of cas) {
      const r = await envoyer(marc, type, 0, contenu);
      assert.equal(r.statut, statut, type);
      assert.equal(r.corps.code, code, type);
    }
    assert.deepEqual((await s.api('GET', '/api/moi', { jeton: marc })).corps.moi, avant);
    assert.equal((await s.api('PUT', '/api/moi/avatar', { corps: image('image/png'), enTetes: { 'Content-Type': 'image/png' } })).statut, 401);
    assert.equal((await envoyer(marc, 'image/jpeg', 2 * MO)).statut, 200, '2 Mo pile : accepté');
  });

  it('retrait de l\'avatar', async () => {
    const v = (await s.api('GET', '/api/moi', { jeton: lea })).corps.moi.avatarV;
    const r = await s.api('DELETE', '/api/moi/avatar', { jeton: lea });
    assert.equal(r.statut, 200);
    assert.deepEqual([r.corps.moi.avatar, r.corps.moi.avatarV], [false, v + 1]);
    assert.equal((await s.api('GET', '/api/avatars/lea', { jeton: marc })).statut, 404);
    assert.equal((await readdir(path.join(s.dossier, 'avatars'))).length, 1, 'il ne reste que celui de Marc');
    const r2 = await s.api('DELETE', '/api/moi/avatar', { jeton: lea });
    assert.deepEqual([r2.corps.moi.avatar, r2.corps.moi.avatarV], [false, v + 1], 'sans effet la deuxième fois');
    const r3 = await envoyer(lea, 'image/png');
    assert.equal(r3.corps.moi.avatarV, v + 2);
  });

  it('membre inconnu ou adresse trafiquée : 404 ; l\'avatar d\'un compte désactivé reste lisible', async () => {
    for (const cible of ['personne', '..%2f..%2fbase.json', '%2e%2e', 'lea.png', 'lea%2f..%2fmarc', 'x']) {
      const r = await requeteBrute(s.url, { chemin: `/api/avatars/${cible}`, enTetes: { Authorization: `Bearer ${lea}` } });
      assert.equal(r.statut, 404, cible);
      assert.match(r.enTetes['content-type'], /application\/json/);
    }
    await s.api('PUT', '/api/admin/membres/marc', { jeton: admin, corps: { actif: false } });
    assert.equal((await s.api('GET', '/api/avatars/marc', { jeton: lea })).statut, 200, 'ses sorties restent affichées avec sa photo');
    assert.equal((await s.api('GET', `/api/avatars/marc?jeton=${marc}`)).statut, 401, 'mais lui ne peut plus rien lire');
  });
});
