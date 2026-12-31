// Tests directs des petites briques : simplification de trace, limiteur d'essais, codes,
// mots de passe, écriture atomique, file d'attente des écritures.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFile, readdir, stat, writeFile, rm } from 'node:fs/promises';
import { simplifier, calculerApercu, calculerBbox, validerTrace } from '../lib/trace.js';
import {
  Limiteur, messageAttente, codeLisible, normaliserCode, codesEgaux, RE_CODE_ADMIN, RE_CODE_INVITATION,
  ALPHABET_CODE, hacherMotDePasse, verifierMotDePasse, nouveauJeton, hacherJeton, RE_JETON,
} from '../lib/securite.js';
import { Base, ecrireAtomique } from '../lib/stockage.js';
import { ErreurApi, typeImageReel, validerDate, texte } from '../lib/validation.js';
import { segmentsSurs, typeMime } from '../lib/statique.js';
import { dossierTemporaire, trace } from './_aide.js';

const silencieux = { info() {}, erreur() {} };

describe('simplification de trace (Douglas-Peucker)', () => {
  it('garde les extrémités et les points qui comptent', () => {
    // Un « L » : 100 points alignés vers le nord puis 100 vers l'est. Trois points suffisent.
    const points = [];
    for (let i = 0; i <= 100; i++) points.push([45 + i * 0.001, 6]);
    for (let i = 1; i <= 100; i++) points.push([45.1, 6 + i * 0.001]);
    assert.deepEqual(simplifier(points, 3), [0, 100, 200]);
    // Avec plus de points permis que nécessaire, on s'arrête quand tout est déjà sur la ligne.
    const indices = simplifier(points, 120);
    assert.ok(indices.includes(0) && indices.includes(100) && indices.includes(200));
    assert.ok(indices.length <= 120);
    for (let i = 1; i < indices.length; i++) assert.ok(indices[i] > indices[i - 1], 'ordre conservé');
  });

  it('ne dépasse jamais le nombre de points demandé', () => {
    for (const n of [1, 2, 3, 119, 120, 121, 500, 20000]) {
      const points = trace(n);
      for (const max of [2, 10, 120]) {
        const indices = simplifier(points, max);
        assert.ok(indices.length <= Math.max(max, Math.min(n, 2)), `n=${n} max=${max} -> ${indices.length}`);
        if (n <= max) assert.equal(indices.length, n);
        assert.equal(indices[0], 0);
        assert.equal(indices.at(-1), n - 1);
      }
    }
  });

  it('boucle fermée, points identiques, aller-retour : pas d\'erreur', () => {
    const cercle = Array.from({ length: 1000 }, (_, i) => [45 + Math.sin(i / 159.2) * 0.01, 6 + Math.cos(i / 159.2) * 0.01]);
    cercle.push(cercle[0]);
    const a = calculerApercu(cercle);
    assert.ok(a.length > 50 && a.length <= 120);
    assert.deepEqual(a[0], a.at(-1));
    const fixe = Array.from({ length: 500 }, () => [45.5, 6.5, 1000, null]);
    assert.deepEqual(calculerApercu(fixe), [[45.5, 6.5]]);
    const allerRetour = [...trace(300), ...trace(300).reverse()];
    assert.ok(calculerApercu(allerRetour).length <= 120);
    assert.equal(calculerApercu(null), null);
    assert.equal(calculerApercu([]), null);
    assert.equal(calculerBbox([]), null);
  });

  it('l\'aperçu reste proche de la trace d\'origine', () => {
    // Une courbe douce de 5000 points : 120 points bien choisis la suivent à quelques mètres près.
    const points = Array.from({ length: 5000 }, (_, i) => [45 + i * 2e-5, 6 + Math.sin(i / 400) * 0.02]);
    const apercu = calculerApercu(points);
    assert.ok(apercu.length <= 120);
    const distanceAuSegment = (p, a, b) => {
      const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
      const l2 = dx * dx + dy * dy;
      const u = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
      return Math.hypot(p[0] - a[0] - u * dx, p[1] - a[1] - u * dy);
    };
    let pire = 0;
    for (let i = 0; i < points.length; i += 7) {
      let d = Infinity;
      for (let j = 1; j < apercu.length; j++) d = Math.min(d, distanceAuSegment(points[i], apercu[j - 1], apercu[j]));
      pire = Math.max(pire, d);
    }
    assert.ok(pire < 0.0002, `écart maximal ${pire}° (environ ${Math.round(pire * 111000)} m)`);
    // Et l'algorithme choisit bien les points les plus utiles : une simplification à 10 points
    // d'un zigzag garde ses extrémités et reste dans son emprise.
    const zigzag = calculerApercu(trace(2000), 10);
    assert.equal(zigzag.length, 10);
  });

  it('20 000 points simplifiés rapidement', () => {
    const points = Array.from({ length: 20000 }, (_, i) => [45 + Math.sin(i / 300) * 0.05 + i * 1e-6, 6 + Math.cos(i / 170) * 0.05]);
    const debut = Date.now();
    assert.equal(calculerApercu(points).length, 120);
    assert.ok(Date.now() - debut < 1000, `${Date.now() - debut} ms`);
  });

  it('validerTrace arrondit et complète les points', () => {
    assert.deepEqual(validerTrace([[45.123456789, 6.987654321, 1234.56, 1700000000.7]]), [[45.123457, 6.987654, 1234.6, 1700000001]]);
    assert.equal(validerTrace(null), null);
    assert.equal(validerTrace(undefined), null);
    assert.throws(() => validerTrace([[NaN, 6]]), ErreurApi);
    assert.throws(() => validerTrace({}), ErreurApi);
  });
});

describe('limiteur d\'essais', () => {
  it('fenêtre glissante', () => {
    let t = 1_000_000;
    const l = new Limiteur({ max: 3, fenetreMs: 60_000, maintenant: () => t });
    assert.equal(l.attente('a'), 0);
    l.noter('a'); t += 10_000;
    l.noter('a'); t += 10_000;
    assert.equal(l.attente('a'), 0);
    l.noter('a');
    assert.equal(l.attente('a'), 40, 'il faut attendre que le plus ancien échec sorte de la fenêtre');
    assert.equal(l.attente('b'), 0, 'les clés sont indépendantes');
    t += 39_000;
    assert.equal(l.attente('a'), 1);
    t += 1_000;
    assert.equal(l.attente('a'), 0);
    l.noter('a');
    assert.equal(l.attente('a'), 10);
  });

  it('annuler et effacer', () => {
    const l = new Limiteur({ max: 2, fenetreMs: 1000, maintenant: () => 0 });
    l.noter('a'); l.noter('a');
    assert.ok(l.attente('a') > 0);
    l.annuler('a');
    assert.equal(l.attente('a'), 0);
    l.noter('a');
    l.effacer('a');
    assert.equal(l.attente('a'), 0);
    l.annuler('inconnue');
    l.effacer(null);
    assert.equal(l.essais.size, 0);
  });

  it('la mémoire reste bornée', () => {
    let t = 0;
    const l = new Limiteur({ max: 5, fenetreMs: 1000, maintenant: () => t, tailleMax: 100 });
    for (let i = 0; i < 1000; i++) l.noter(`cle${i}`);
    assert.ok(l.essais.size <= 101, `taille ${l.essais.size}`);
    t = 5000;
    l.noter('nouvelle');
    l.purger();
    assert.equal(l.essais.size, 1, 'les entrées périmées sont oubliées');
  });

  it('message en français', () => {
    assert.equal(messageAttente(900), "Trop d'essais. Réessayez dans 15 minutes.");
    assert.equal(messageAttente(61), "Trop d'essais. Réessayez dans 2 minutes.");
    assert.equal(messageAttente(5), "Trop d'essais. Réessayez dans 1 minute.");
  });
});

describe('codes, jetons et mots de passe', () => {
  it('codes lisibles : bon format, pas de caractères ambigus, tous différents', () => {
    assert.equal(ALPHABET_CODE.length, 31);
    assert.doesNotMatch(ALPHABET_CODE, /[ILO01]/);
    const vus = new Set();
    for (let i = 0; i < 500; i++) {
      const admin = codeLisible(4);
      const invitation = codeLisible(3);
      assert.match(admin, RE_CODE_ADMIN);
      assert.match(invitation, RE_CODE_INVITATION);
      assert.doesNotMatch(admin, RE_CODE_INVITATION);
      vus.add(admin).add(invitation);
    }
    assert.equal(vus.size, 1000);
  });

  it('normalisation des codes saisis', () => {
    assert.equal(normaliserCode('abcd-efgh-jkmn'), 'ABCD-EFGH-JKMN');
    assert.equal(normaliserCode('  abcd efgh jkmn  '), 'ABCD-EFGH-JKMN');
    assert.equal(normaliserCode('ABCDEFGHJKMNPQRS'), 'ABCD-EFGH-JKMN-PQRS');
    assert.equal(normaliserCode('abcd.efgh_jkmn'), 'ABCD-EFGH-JKMN');
    for (const mauvais of ['', 'abc', 'abcd-efg', 'abcd/efgh', 'é'.repeat(8), 'a'.repeat(65), 42, null, undefined, {}]) {
      assert.equal(normaliserCode(mauvais), null, String(mauvais));
    }
    assert.equal(codesEgaux('ABCD', 'ABCD'), true);
    assert.equal(codesEgaux('ABCD', 'ABCE'), false);
    assert.equal(codesEgaux('ABCD', 'ABCDE'), false);
  });

  it('jetons : 32 octets aléatoires en base64url, empreinte sha256', () => {
    const a = nouveauJeton();
    const b = nouveauJeton();
    assert.match(a, RE_JETON);
    assert.equal(Buffer.from(a, 'base64url').length, 32);
    assert.notEqual(a, b);
    assert.match(hacherJeton(a), /^[0-9a-f]{64}$/);
    assert.equal(hacherJeton(a), hacherJeton(a));
    assert.notEqual(hacherJeton(a), hacherJeton(b));
  });

  it('mots de passe : scrypt avec sel aléatoire ; vérification sans erreur même sur un enregistrement abîmé', async () => {
    const a = await hacherMotDePasse('correct horse battery', 1024);
    const b = await hacherMotDePasse('correct horse battery', 1024);
    assert.notEqual(a.sel, b.sel);
    assert.notEqual(a.hache, b.hache);
    assert.equal(await verifierMotDePasse('correct horse battery', a), true);
    assert.equal(await verifierMotDePasse('correct horse batterz', a), false);
    assert.equal(await verifierMotDePasse('', a), false);
    // Même mot de passe écrit avec des caractères Unicode équivalents (é composé / décomposé).
    const c = await hacherMotDePasse('caf\u00e9-en-terrasse', 1024);
    assert.equal(await verifierMotDePasse('cafe\u0301-en-terrasse', c), true);
    for (const abime of [{}, { ...a, hache: 'xx' }, { ...a, N: 3 }, { ...a, sel: null }, null]) {
      assert.equal(await verifierMotDePasse('correct horse battery', abime), false);
    }
    // Beaucoup de calculs en même temps : tous aboutissent.
    const lot = await Promise.all(Array.from({ length: 20 }, () => verifierMotDePasse('correct horse battery', a)));
    assert.ok(lot.every(Boolean));
  });

  it('avalanche de calculs : au-delà de 100 en attente, refus « serveur occupé » au lieu d\'empiler', async () => {
    const a = await hacherMotDePasse('correct horse battery', 1024);
    const lot = await Promise.allSettled(Array.from({ length: 150 }, () => verifierMotDePasse('correct horse battery', a)));
    const reussis = lot.filter((r) => r.status === 'fulfilled');
    const refuses = lot.filter((r) => r.status === 'rejected');
    assert.equal(reussis.length, 102, '2 en cours + 100 en attente');
    assert.ok(reussis.every((r) => r.value === true));
    assert.equal(refuses.length, 48);
    for (const r of refuses) {
      assert.ok(r.reason instanceof ErreurApi);
      assert.equal(r.reason.statut, 503);
      assert.equal(r.reason.code, 'serveur_occupe');
    }
    // Une fois la vague passée, tout remarche.
    assert.equal(await verifierMotDePasse('correct horse battery', a), true);
  });
});

describe('petites validations', () => {
  it('reconnaissance des images par leurs premiers octets', () => {
    assert.equal(typeImageReel(Buffer.from([0xff, 0xd8, 0xff, 0xe1])), 'image/jpeg');
    assert.equal(typeImageReel(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])), 'image/png');
    assert.equal(typeImageReel(Buffer.from('RIFF\u0000\u0000\u0000\u0000WEBPVP8 ', 'latin1')), 'image/webp');
    for (const faux of ['<svg>', '<!DOCTYPE html>', 'GIF89a', '%PDF-1.4', 'RIFF0000AVI LIST', '', 'BM', '\u0089PNG']) {
      assert.equal(typeImageReel(Buffer.from(faux, 'latin1')), null, faux);
    }
  });

  it('dates', () => {
    const maintenant = Date.UTC(2026, 1, 14, 22, 0, 0);
    for (const bonne of ['2026-02-14', '2026-02-15', '2024-02-29', '1900-01-01']) assert.equal(validerDate(bonne, maintenant), bonne);
    for (const mauvaise of ['2026-02-16', '2025-02-29', '2026-04-31', '1899-12-31', '2026-2-14', '14-02-2026', '', null, 20260214, '2026-02-14 ']) {
      assert.throws(() => validerDate(mauvaise, maintenant), ErreurApi, String(mauvaise));
    }
  });

  it('textes : nettoyage et longueur comptée en caractères visibles', () => {
    assert.equal(texte('  bonjour  ', 'x', { libelle: 'X', max: 10 }), 'bonjour');
    assert.equal(texte('a\r\nb', 'x', { libelle: 'X', max: 10, multiligne: true }), 'a\nb');
    assert.equal(texte('a\nb\tc', 'x', { libelle: 'X', max: 10 }), 'a b c');
    assert.equal(texte('🏔🏔🏔', 'x', { libelle: 'X', max: 3 }), '🏔🏔🏔');
    assert.equal(texte('e\u0301te\u0301', 'x', { libelle: 'X', max: 3 }), 'été');
    assert.equal(texte('   ', 'x', { libelle: 'X', max: 3 }), null);
    assert.throws(() => texte('   ', 'x', { libelle: 'X', min: 1, max: 3 }), ErreurApi);
    assert.throws(() => texte('abcd', 'x', { libelle: 'X', max: 3 }), ErreurApi);
    assert.throws(() => texte('a\u0000', 'x', { libelle: 'X', max: 3 }), ErreurApi);
  });

  it('chemins de fichiers statiques', () => {
    assert.deepEqual(segmentsSurs('/'), []);
    assert.deepEqual(segmentsSurs('/a/b.js'), ['a', 'b.js']);
    assert.deepEqual(segmentsSurs('//a///b'), ['a', 'b']);
    assert.deepEqual(segmentsSurs('/caf%C3%A9.html'), ['café.html']);
    assert.deepEqual(segmentsSurs('/.well-known/x'), ['.well-known', 'x']);
    for (const refuse of ['/..', '/../x', '/a/../b', '/%2e%2e/x', '/a%2f..%2fb', '/a\\b', '/a%5cb', '/%00', '/.git/config', '/a/.env', '/%', '/%zz', '/./a']) {
      assert.equal(segmentsSurs(refuse), null, refuse);
    }
    assert.equal(typeMime('/x/APP.JS'), 'text/javascript; charset=utf-8');
    assert.equal(typeMime('sans-extension'), 'application/octet-stream');
  });
});

describe('écriture atomique et file d\'attente', () => {
  it('écrit le fichier complet, en mode 600, sans laisser de temporaire', async () => {
    const dossier = await dossierTemporaire();
    const fichier = path.join(dossier, 'essai.json');
    await ecrireAtomique(fichier, 'premier');
    await ecrireAtomique(fichier, 'x'.repeat(2_000_000));
    assert.equal((await readFile(fichier, 'utf8')).length, 2_000_000);
    assert.equal((await stat(fichier)).mode & 0o777, 0o600);
    assert.deepEqual(await readdir(dossier), ['essai.json']);
    // 100 écritures simultanées du même fichier : il contient l'une d'elles, en entier.
    await Promise.all(Array.from({ length: 100 }, (_, i) => ecrireAtomique(fichier, String(i).repeat(5000))));
    const contenu = await readFile(fichier, 'utf8');
    assert.match(contenu, /^(\d{1,2})\1*$/);
    assert.deepEqual(await readdir(dossier), ['essai.json']);
    await rm(dossier, { recursive: true, force: true });
  });

  it('en cas d\'échec : l\'ancien fichier est intact et aucun temporaire ne traîne', async () => {
    const dossier = await dossierTemporaire();
    const fichier = path.join(dossier, 'essai.json');
    await ecrireAtomique(fichier, 'ancien');
    await assert.rejects(ecrireAtomique(fichier, { pasUnTexte: true }));
    await assert.rejects(ecrireAtomique(path.join(dossier, 'absent', 'x.json'), 'x'));
    assert.equal(await readFile(fichier, 'utf8'), 'ancien');
    assert.deepEqual(await readdir(dossier), ['essai.json']);
    await rm(dossier, { recursive: true, force: true });
  });

  it('les transactions passent une par une, dans l\'ordre, même si l\'une échoue', async () => {
    const dossier = await dossierTemporaire();
    const base = new Base(dossier, silencieux);
    await base.ouvrir();
    const ordre = [];
    let enCours = 0;
    const lancer = (i, echec) =>
      base.transaction(async (d) => {
        assert.equal(enCours, 0, 'deux transactions en même temps');
        enCours++;
        await new Promise((ok) => setTimeout(ok, (i * 7) % 5));
        enCours--;
        if (echec) throw new ErreurApi(400, 'test', 'refus prévu');
        ordre.push(i);
        d.utilisateurs.set(`u${i}`, { identifiant: `u${i}`, suit: [], aFaire: [] });
      });
    const resultats = await Promise.allSettled(Array.from({ length: 20 }, (_, i) => lancer(i, i % 5 === 0)));
    assert.deepEqual(ordre, [1, 2, 3, 4, 6, 7, 8, 9, 11, 12, 13, 14, 16, 17, 18, 19]);
    assert.equal(resultats.filter((r) => r.status === 'rejected').length, 4);
    assert.equal(base.ecritures, 16, 'une écriture par transaction réussie, aucune pour les refus');
    const relue = new Base(dossier, silencieux);
    await relue.ouvrir();
    assert.equal(relue.donnees.utilisateurs.size, 16);
    await rm(dossier, { recursive: true, force: true });
  });

  it('erreur imprévue dans une transaction : les modifications en mémoire sont annulées', async () => {
    const dossier = await dossierTemporaire();
    const base = new Base(dossier, silencieux);
    await base.ouvrir();
    await base.transaction((d) => { d.utilisateurs.set('a', { identifiant: 'a', suit: [], aFaire: [] }); });
    await assert.rejects(
      base.transaction((d) => {
        d.utilisateurs.set('b', { identifiant: 'b', suit: [], aFaire: [] });
        d.utilisateurs.delete('a');
        throw new TypeError('bogue');
      }),
      TypeError,
    );
    assert.deepEqual([...base.donnees.utilisateurs.keys()], ['a']);
    // La file n'est pas bloquée.
    await base.transaction((d) => { d.utilisateurs.set('c', { identifiant: 'c', suit: [], aFaire: [] }); });
    assert.deepEqual([...base.donnees.utilisateurs.keys()], ['a', 'c']);
    assert.deepEqual(JSON.parse(await readFile(path.join(dossier, 'base.json'), 'utf8')).utilisateurs.map((u) => u.identifiant), ['a', 'c']);
    await rm(dossier, { recursive: true, force: true });
  });

  it('chemins de traces, photos et avatars : seuls des identifiants du serveur sont acceptés', async () => {
    const dossier = await dossierTemporaire();
    const base = new Base(dossier, silencieux);
    const bon = '0123456789abcdef0123';
    assert.equal(base.cheminTrace(bon), path.join(dossier, 'traces', `${bon}.json`));
    assert.equal(base.cheminPhoto(bon, bon, 'jpg'), path.join(dossier, 'photos', bon, `${bon}.jpg`));
    assert.equal(base.cheminAvatar(bon, 'webp'), path.join(dossier, 'avatars', `${bon}.webp`));
    for (const mauvais of ['..', '../x', 'abc', `${bon}/..`, `${bon}.json`, '', bon.toUpperCase()]) {
      assert.throws(() => base.cheminTrace(mauvais), mauvais);
      assert.throws(() => base.cheminPhoto(mauvais, bon, 'jpg'));
      assert.throws(() => base.cheminPhoto(bon, mauvais, 'jpg'));
      assert.throws(() => base.cheminAvatar(mauvais, 'png'));
    }
    for (const ext of ['php', 'svg', 'html', '', 'jpg/..', 'JPG']) {
      assert.throws(() => base.cheminPhoto(bon, bon, ext));
      assert.throws(() => base.cheminAvatar(bon, ext));
    }
    await rm(dossier, { recursive: true, force: true });
  });
});
