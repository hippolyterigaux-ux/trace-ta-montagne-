// Sorties : création, validation de chaque champ, trace et aperçu, modification, suppression,
// liste paginée, commentaires et chams.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFile, access, stat } from 'node:fs/promises';
import { lancer, creerAdmin, inscrire, creerSortie, trace, JOUR } from './_aide.js';

const existe = (f) => access(f).then(() => true, () => false);

describe('sorties : création et lecture', () => {
  let s, admin, lea, marc;
  before(async () => {
    s = await lancer();
    admin = await creerAdmin(s);
    lea = await inscrire(s, admin, 'lea', 'Léa');
    marc = await inscrire(s, admin, 'marc', 'Marc');
  });
  after(() => s.nettoyer());

  it('sortie minimale : valeurs par défaut', async () => {
    const r = await s.api('POST', '/api/sorties', { jeton: lea, corps: { titre: '  Tour du\nlac  ', date: s.jour(-3) } });
    assert.equal(r.statut, 201);
    const x = r.corps.sortie;
    assert.match(x.id, /^[0-9a-f]{20}$/);
    assert.equal(x.cree, new Date(s.horloge.t).toISOString());
    assert.deepEqual(x, {
      id: x.id, auteur: 'lea', auteurNom: 'Léa', auteurAvatar: false, auteurAvatarV: 0,
      titre: 'Tour du lac', date: s.jour(-3), activite: 'ski_rando', itineraire: null,
      denivele: null, denivelePerdu: null, altMax: null, distance: null, duree: null, conditions: null, note: null,
      nbPoints: 0, bbox: null, apercu: null, cree: x.cree, modifie: x.cree,
      nbCommentaires: 0, photos: [], nbPhotos: 0, chams: 0, chamMoi: false, aFaire: false,
    });
    const d = await s.api('GET', `/api/sorties/${x.id}`, { jeton: marc });
    assert.equal(d.statut, 200);
    assert.deepEqual(d.corps.sortie, { ...x, chamsDe: [], commentaires: [], trace: null });
  });

  it('sortie complète avec trace : résumé avec bbox et aperçu, trace dans son propre fichier', async () => {
    const points = trace(500);
    const corps = {
      titre: 'Aiguille du Tour', date: s.jour(-1), activite: 'ski_alpinisme', itineraire: 'Voie normale par le refuge Albert 1er',
      denivele: 1850, denivelePerdu: 1840, altMax: 3540, distance: 17250.4, duree: 25200.6, conditions: 'good',
      note: 'Regel correct.\nCrevasses bien bouchées 🙂', trace: points,
    };
    const r = await s.api('POST', '/api/sorties', { jeton: lea, corps });
    assert.equal(r.statut, 201);
    const x = r.corps.sortie;
    assert.equal(x.activite, 'ski_alpinisme');
    assert.equal(x.itineraire, corps.itineraire);
    assert.equal(x.denivele, 1850);
    assert.equal(x.denivelePerdu, 1840);
    assert.equal(x.altMax, 3540);
    assert.equal(x.distance, 17250, 'distance arrondie au mètre');
    assert.equal(x.duree, 25201, 'durée arrondie à la seconde');
    assert.equal(x.conditions, 'good');
    assert.equal(x.note, corps.note);
    assert.equal(x.nbPoints, 500);
    assert.equal(x.trace, undefined, 'pas de trace complète dans un résumé');

    // bbox = [latMin, lonMin, latMax, lonMax]
    const lats = points.map((p) => p[0]);
    const lons = points.map((p) => p[1]);
    const r5 = (v) => Math.round(v * 1e5) / 1e5;
    assert.deepEqual(x.bbox, [r5(Math.min(...lats)), r5(Math.min(...lons)), r5(Math.max(...lats)), r5(Math.max(...lons))]);

    // Aperçu : au plus 120 points [lat, lon] à 5 décimales, mêmes extrémités, dans la bbox.
    assert.ok(x.apercu.length <= 120 && x.apercu.length >= 2, `aperçu de ${x.apercu.length} points`);
    for (const p of x.apercu) {
      assert.equal(p.length, 2);
      assert.equal(p[0], r5(p[0]));
      assert.equal(p[1], r5(p[1]));
      assert.ok(p[0] >= x.bbox[0] && p[0] <= x.bbox[2] && p[1] >= x.bbox[1] && p[1] <= x.bbox[3]);
    }
    assert.deepEqual(x.apercu[0], [r5(points[0][0]), r5(points[0][1])]);
    assert.deepEqual(x.apercu.at(-1), [r5(points.at(-1)[0]), r5(points.at(-1)[1])]);

    // Lecture complète : la trace revient telle qu'envoyée.
    const d = await s.api('GET', `/api/sorties/${x.id}`, { jeton: marc });
    assert.equal(d.corps.sortie.trace.length, 500);
    assert.deepEqual(d.corps.sortie.trace[0], [45.92, 6.87, 1200, 1_700_000_000]);
    for (let i = 0; i < 500; i += 37) {
      assert.ok(Math.abs(d.corps.sortie.trace[i][0] - points[i][0]) < 1e-6);
      assert.ok(Math.abs(d.corps.sortie.trace[i][1] - points[i][1]) < 1e-6);
      assert.equal(d.corps.sortie.trace[i][2], points[i][2]);
      assert.equal(d.corps.sortie.trace[i][3], points[i][3]);
    }

    // Sur disque : la trace est dans traces/<id>.json, pas dans base.json.
    const fichier = JSON.parse(await readFile(path.join(s.dossier, 'traces', `${x.id}.json`), 'utf8'));
    assert.equal(fichier.points.length, 500);
    const base = await s.lireBase();
    const enBase = base.sorties.find((y) => y.id === x.id);
    assert.equal(enBase.trace, undefined);
    assert.equal(enBase.points, undefined);
    assert.equal(enBase.apercu.length, x.apercu.length);
  });

  it('trace de 20 000 points acceptée (aperçu ≤ 120), 20 001 refusée, base.json reste petit', async () => {
    const r = await s.api('POST', '/api/sorties', { jeton: lea, corps: { titre: 'Longue', date: s.jour(), trace: trace(20000) } });
    assert.equal(r.statut, 201);
    assert.equal(r.corps.sortie.nbPoints, 20000);
    assert.equal(r.corps.sortie.apercu.length, 120);
    assert.ok((await stat(path.join(s.dossier, 'base.json'))).size < 50_000, 'base.json doit rester petit');
    assert.ok((await stat(path.join(s.dossier, 'traces', `${r.corps.sortie.id}.json`))).size > 400_000);
    const d = await s.api('GET', `/api/sorties/${r.corps.sortie.id}`, { jeton: lea });
    assert.equal(d.corps.sortie.trace.length, 20000);

    const trop = await s.api('POST', '/api/sorties', { jeton: lea, corps: { titre: 'Trop', date: s.jour(), trace: trace(20001) } });
    assert.equal(trop.statut, 400);
    assert.equal(trop.corps.code, 'trace_invalide');
    assert.match(trop.corps.erreur, /20000 points/);
  });

  it('points à 2 ou 3 valeurs acceptés ; altitude et temps manquants deviennent null', async () => {
    const x = await creerSortie(s, lea, { trace: [[45.9, 6.8], [45.91, 6.81, 1500], [45.92, 6.82, null, 1_700_000_000], [45.93, 6.83, 1600.26, 1_700_000_010.4]] });
    const d = await s.api('GET', `/api/sorties/${x.id}`, { jeton: lea });
    assert.deepEqual(d.corps.sortie.trace, [
      [45.9, 6.8, null, null], [45.91, 6.81, 1500, null], [45.92, 6.82, null, 1_700_000_000], [45.93, 6.83, 1600.3, 1_700_000_010],
    ]);
    // Un seul point : pas d'erreur.
    const y = await creerSortie(s, lea, { trace: [[45.9, 6.8, 1000, null]] });
    assert.deepEqual(y.apercu, [[45.9, 6.8]]);
    assert.deepEqual(y.bbox, [45.9, 6.8, 45.9, 6.8]);
    // Trace vide = pas de trace.
    const z = await creerSortie(s, lea, { trace: [] });
    assert.equal(z.nbPoints, 0);
    assert.equal(z.apercu, null);
  });

  it('chaque champ invalide est refusé (400) et rien n\'est créé', async () => {
    const avant = (await s.api('GET', '/api/sorties?limite=50', { jeton: lea })).corps.sorties.length;
    const bon = { titre: 'Test', date: s.jour() };
    const cas = [
      ['titre', { titre: undefined }], ['titre', { titre: '' }], ['titre', { titre: '   ' }], ['titre', { titre: null }],
      ['titre', { titre: 'x'.repeat(121) }], ['titre', { titre: 42 }], ['titre', { titre: 'a\u0007b' }],
      ['date', { date: undefined }], ['date', { date: null }], ['date', { date: '14/02/2026' }], ['date', { date: '2026-2-5' }],
      ['date', { date: '2025-02-30' }], ['date', { date: '2025-13-01' }], ['date', { date: '2025-00-10' }],
      ['date', { date: '1899-12-31' }], ['date', { date: s.jour(3) }], ['date', { date: 20260214 }],
      ['date', { date: '2026-02-14T10:00:00Z' }],
      ['activite', { activite: 'parapente' }], ['activite', { activite: 3 }], ['activite', { activite: '' }],
      ['itineraire', { itineraire: 'x'.repeat(161) }], ['itineraire', { itineraire: 12 }],
      ['denivele', { denivele: -1 }], ['denivele', { denivele: 9001 }], ['denivele', { denivele: 1200.5 }],
      ['denivele', { denivele: '1200' }], ['denivele', { denivele: true }],
      ['denivelePerdu', { denivelePerdu: -1 }], ['denivelePerdu', { denivelePerdu: 9001 }], ['denivelePerdu', { denivelePerdu: 0.5 }],
      ['altMax', { altMax: -501 }], ['altMax', { altMax: 9001 }], ['altMax', { altMax: 3000.5 }], ['altMax', { altMax: '3000' }],
      ['distance', { distance: -0.1 }], ['distance', { distance: 300001 }], ['distance', { distance: '12' }],
      ['duree', { duree: -1 }], ['duree', { duree: 172801 }], ['duree', { duree: [] }],
      ['conditions', { conditions: 'super' }], ['conditions', { conditions: 'Good' }], ['conditions', { conditions: 1 }],
      ['note', { note: 'x'.repeat(4001) }], ['note', { note: { a: 1 } }],
      ['trace', { trace: 'pas une liste' }], ['trace', { trace: { 0: [45, 6] } }],
      ['trace', { trace: [[45, 6], 'x'] }], ['trace', { trace: [[45]] }], ['trace', { trace: [[45, 6, 100, 1, 2]] }],
      ['trace', { trace: [[91, 6]] }], ['trace', { trace: [[-90.1, 6]] }], ['trace', { trace: [[45, 180.5]] }],
      ['trace', { trace: [[45, -181]] }], ['trace', { trace: [['45', 6]] }], ['trace', { trace: [[null, 6]] }],
      ['trace', { trace: [[45, 6, 9001]] }], ['trace', { trace: [[45, 6, -501]] }], ['trace', { trace: [[45, 6, '1200']] }],
      ['trace', { trace: [[45, 6, 1200, -5]] }], ['trace', { trace: [[45, 6, 1200, 1_700_000_000_000]] }],
      ['trace', { trace: [[45, 6, 1200, '2026']] }], ['trace', { trace: [[45, 6], [45, 6], [45, 1e400]] }],
    ];
    for (const [champ, modif] of cas) {
      const r = await s.api('POST', '/api/sorties', { jeton: lea, corps: { ...bon, ...modif } });
      assert.equal(r.statut, 400, `${champ} ${JSON.stringify(modif).slice(0, 80)}`);
      assert.equal(r.corps.champ, champ, JSON.stringify(modif).slice(0, 80));
      assert.ok(['champ_invalide', 'trace_invalide'].includes(r.corps.code));
    }
    const pointFaux = await s.api('POST', '/api/sorties', { jeton: lea, corps: { ...bon, trace: [[45, 6], [45, 6], [95, 6]] } });
    assert.match(pointFaux.corps.erreur, /Point n°3/);
    const apres = (await s.api('GET', '/api/sorties?limite=50', { jeton: lea })).corps.sorties.length;
    assert.equal(apres, avant);
  });

  it('valeurs limites acceptées', async () => {
    const x = await creerSortie(s, lea, {
      titre: 'x'.repeat(120), date: s.jour(1), itineraire: 'y'.repeat(160), denivele: 9000, denivelePerdu: 0, altMax: -500,
      distance: 300000, duree: 172800, conditions: 'awful', activite: 'cascade_glace', note: 'n'.repeat(4000),
      trace: [[-90, -180, -500, 0], [90, 180, 9000, 4_102_444_800]],
    });
    assert.equal(x.date, s.jour(1), 'demain est accepté (décalage horaire)');
    assert.equal(x.note.length, 4000);
    for (const conditions of ['excellent', 'good', 'average', 'poor', 'awful']) await creerSortie(s, lea, { conditions });
    for (const activite of ['ski_rando', 'raquettes', 'alpinisme', 'randonnee', 'ski_alpinisme', 'cascade_glace', 'escalade', 'trail', 'autre']) {
      assert.equal((await creerSortie(s, lea, { activite })).activite, activite);
    }
    assert.equal((await creerSortie(s, lea, { date: '2024-02-29' })).date, '2024-02-29');
  });

  it('champs inconnus ou réservés ignorés : on ne peut pas choisir l\'id, l\'auteur ou les compteurs', async () => {
    const x = await creerSortie(s, marc, {
      id: 'aaaaaaaaaaaaaaaaaaaa', auteur: 'lea', cree: '2000-01-01T00:00:00.000Z', chams: 99, nbPoints: 5, apercu: [[1, 2]],
      photos: [{ id: 'x' }], commentaires: [{ texte: 'faux' }], truc: 'machin',
    });
    assert.notEqual(x.id, 'aaaaaaaaaaaaaaaaaaaa');
    assert.equal(x.auteur, 'marc');
    assert.equal(x.chams, 0);
    assert.equal(x.nbPoints, 0);
    assert.equal(x.apercu, null);
    assert.equal(x.nbPhotos, 0);
    assert.equal(x.nbCommentaires, 0);
    assert.equal(x.truc, undefined);
  });

  it('sortie inconnue ou identifiant mal formé : 404', async () => {
    for (const id of ['0123456789abcdef0123', 'abc', '..', 'ZZZZZZZZZZZZZZZZZZZZ', '0123456789abcdef0123.json', '%2e%2e%2fbase']) {
      const r = await s.api('GET', `/api/sorties/${id}`, { jeton: lea });
      assert.equal(r.statut, 404, id);
      assert.equal(r.corps.code, 'introuvable');
    }
  });
});

describe('sorties : modification et suppression', () => {
  let s, admin, lea, marc;
  before(async () => {
    s = await lancer();
    admin = await creerAdmin(s);
    lea = await inscrire(s, admin, 'lea', 'Léa');
    marc = await inscrire(s, admin, 'marc', 'Marc');
  });
  after(() => s.nettoyer());

  it('modification partielle par l\'auteur', async () => {
    const x = await creerSortie(s, lea, { denivele: 1000, note: 'Belle neige', conditions: 'good', activite: 'raquettes', trace: trace(50) });
    s.horloge.t += 60_000;
    const r = await s.api('PUT', `/api/sorties/${x.id}`, { jeton: lea, corps: { titre: 'Nouveau titre', denivele: 1100 } });
    assert.equal(r.statut, 200);
    const y = r.corps.sortie;
    assert.equal(y.titre, 'Nouveau titre');
    assert.equal(y.denivele, 1100);
    assert.equal(y.note, 'Belle neige');
    assert.equal(y.conditions, 'good');
    assert.equal(y.activite, 'raquettes');
    assert.equal(y.nbPoints, 50);
    assert.deepEqual(y.apercu, x.apercu);
    assert.equal(y.cree, x.cree);
    assert.ok(y.modifie > x.modifie);
    assert.equal(y.trace, undefined);
    // null efface un champ facultatif.
    const r2 = await s.api('PUT', `/api/sorties/${x.id}`, { jeton: lea, corps: { note: null, conditions: null, denivele: null, activite: null } });
    assert.equal(r2.corps.sortie.note, null);
    assert.equal(r2.corps.sortie.conditions, null);
    assert.equal(r2.corps.sortie.denivele, null);
    assert.equal(r2.corps.sortie.activite, 'ski_rando', 'l\'activité revient à sa valeur par défaut');
    assert.equal(r2.corps.sortie.titre, 'Nouveau titre');
    const d = await s.api('GET', `/api/sorties/${x.id}`, { jeton: marc });
    assert.equal(d.corps.sortie.trace.length, 50, 'la trace n\'a pas bougé');
  });

  it('seul l\'auteur peut modifier (même un admin ne le peut pas)', async () => {
    const x = await creerSortie(s, lea);
    for (const jeton of [marc, admin]) {
      const r = await s.api('PUT', `/api/sorties/${x.id}`, { jeton, corps: { titre: 'Piraté' } });
      assert.equal(r.statut, 403);
      assert.equal(r.corps.code, 'pas_auteur');
    }
    const d = await s.api('GET', `/api/sorties/${x.id}`, { jeton: lea });
    assert.equal(d.corps.sortie.titre, 'Col de la Balme');
  });

  it('modification invalide : 400 et rien ne change', async () => {
    const x = await creerSortie(s, lea, { denivele: 500 });
    const cas = [
      ['titre', { titre: '' }], ['titre', { titre: null }], ['date', { date: null }], ['date', { date: s.jour(5) }],
      ['denivele', { titre: 'Changé', denivele: -5 }], ['trace', { titre: 'Changé', trace: [[200, 0]] }],
      ['activite', { activite: 'kayak' }], ['altMax', { altMax: 10000 }],
    ];
    for (const [champ, corps] of cas) {
      const r = await s.api('PUT', `/api/sorties/${x.id}`, { jeton: lea, corps });
      assert.equal(r.statut, 400, JSON.stringify(corps));
      assert.equal(r.corps.champ, champ);
    }
    const vide = await s.api('PUT', `/api/sorties/${x.id}`, { jeton: lea, corps: { inconnu: 1 } });
    assert.equal(vide.statut, 400);
    assert.equal(vide.corps.code, 'rien_a_modifier');
    const d = await s.api('GET', `/api/sorties/${x.id}`, { jeton: lea });
    assert.equal(d.corps.sortie.titre, 'Col de la Balme');
    assert.equal(d.corps.sortie.denivele, 500);
    assert.equal(d.corps.sortie.modifie, x.modifie);
    assert.equal((await s.api('PUT', '/api/sorties/0123456789abcdef0123', { jeton: lea, corps: { titre: 'x' } })).statut, 404);
  });

  it('remplacement puis retrait de la trace', async () => {
    const x = await creerSortie(s, lea, { trace: trace(300) });
    const fichier = path.join(s.dossier, 'traces', `${x.id}.json`);
    const nouvelle = trace(40, { lat: 46.5, lon: 7.5 });
    const r = await s.api('PUT', `/api/sorties/${x.id}`, { jeton: lea, corps: { trace: nouvelle } });
    assert.equal(r.statut, 200);
    assert.equal(r.corps.sortie.nbPoints, 40);
    assert.ok(r.corps.sortie.bbox[0] >= 46.5);
    assert.notDeepEqual(r.corps.sortie.apercu, x.apercu);
    const d = await s.api('GET', `/api/sorties/${x.id}`, { jeton: marc });
    assert.equal(d.corps.sortie.trace.length, 40);
    assert.equal(d.corps.sortie.trace[0][0], 46.5);

    for (const vide of [null, []]) {
      await s.api('PUT', `/api/sorties/${x.id}`, { jeton: lea, corps: { trace: nouvelle } });
      assert.equal(await existe(fichier), true);
      const r2 = await s.api('PUT', `/api/sorties/${x.id}`, { jeton: lea, corps: { trace: vide } });
      assert.equal(r2.corps.sortie.nbPoints, 0);
      assert.equal(r2.corps.sortie.bbox, null);
      assert.equal(r2.corps.sortie.apercu, null);
      assert.equal(await existe(fichier), false, 'le fichier de trace est supprimé');
      const d2 = await s.api('GET', `/api/sorties/${x.id}`, { jeton: marc });
      assert.equal(d2.corps.sortie.trace, null);
    }
  });

  it('suppression : auteur ou admin seulement ; la trace et les commentaires partent avec', async () => {
    const x = await creerSortie(s, lea, { trace: trace(20) });
    await s.api('POST', `/api/sorties/${x.id}/commentaires`, { jeton: marc, corps: { texte: 'Bravo' } });
    const fichier = path.join(s.dossier, 'traces', `${x.id}.json`);
    assert.equal(await existe(fichier), true);

    const refus = await s.api('DELETE', `/api/sorties/${x.id}`, { jeton: marc });
    assert.equal(refus.statut, 403);
    assert.equal(refus.corps.code, 'pas_auteur');
    assert.equal((await s.api('GET', `/api/sorties/${x.id}`, { jeton: marc })).statut, 200);

    const ok = await s.api('DELETE', `/api/sorties/${x.id}`, { jeton: lea });
    assert.equal(ok.statut, 200);
    assert.deepEqual(ok.corps, { ok: true });
    assert.equal((await s.api('GET', `/api/sorties/${x.id}`, { jeton: lea })).statut, 404);
    assert.equal(await existe(fichier), false);
    assert.ok(!(await readFile(path.join(s.dossier, 'base.json'), 'utf8')).includes('Bravo'));
    assert.equal((await s.api('DELETE', `/api/sorties/${x.id}`, { jeton: lea })).statut, 404);
    assert.equal((await s.api('POST', `/api/sorties/${x.id}/commentaires`, { jeton: marc, corps: { texte: 'x' } })).statut, 404);

    const y = await creerSortie(s, marc);
    assert.equal((await s.api('DELETE', `/api/sorties/${y.id}`, { jeton: admin })).statut, 200, 'un admin peut supprimer');
    assert.equal((await s.api('GET', `/api/sorties/${y.id}`, { jeton: marc })).statut, 404);
  });
});

describe('sorties : liste et pagination', () => {
  let s, admin, lea, marc;
  before(async () => {
    s = await lancer();
    admin = await creerAdmin(s);
    lea = await inscrire(s, admin, 'lea', 'Léa');
    marc = await inscrire(s, admin, 'marc', 'Marc');
  });
  after(() => s.nettoyer());

  // Parcourt toutes les pages ; `entreLesPages(numéro)` permet d'ajouter des sorties pendant le parcours.
  async function toutParcourir(requete, limite, entreLesPages = async () => {}) {
    const vues = [];
    let curseur = null;
    for (let page = 0; page < 100; page++) {
      const q = new URLSearchParams(requete);
      q.set('limite', String(limite));
      if (curseur) q.set('avant', curseur);
      const r = await s.api('GET', `/api/sorties?${q}`, { jeton: lea });
      assert.equal(r.statut, 200);
      assert.ok(r.corps.sorties.length <= limite);
      vues.push(...r.corps.sorties);
      curseur = r.corps.suivant;
      if (!curseur) return vues;
      assert.equal(r.corps.sorties.length, limite, 'une page suivie d\'une autre est pleine');
      await entreLesPages(page);
    }
    throw new Error('pagination sans fin');
  }

  it('liste vide', async () => {
    const r = await s.api('GET', '/api/sorties', { jeton: lea });
    assert.deepEqual(r.corps, { sorties: [], suivant: null });
  });

  it('les plus récentes d\'abord (date de sortie, puis date de création)', async () => {
    const a = await creerSortie(s, lea, { titre: 'A', date: s.jour(-10) });
    s.horloge.t += 1000;
    const b = await creerSortie(s, marc, { titre: 'B', date: s.jour(-2), activite: 'raquettes' });
    s.horloge.t += 1000;
    const c = await creerSortie(s, lea, { titre: 'C', date: s.jour(-2), trace: trace(30) });
    s.horloge.t += 1000;
    const d = await creerSortie(s, lea, { titre: 'D', date: s.jour(-30) });
    const r = await s.api('GET', '/api/sorties', { jeton: lea });
    assert.deepEqual(r.corps.sorties.map((x) => x.titre), ['C', 'B', 'A', 'D']);
    assert.equal(r.corps.suivant, null);
    for (const x of r.corps.sorties) {
      assert.equal(x.trace, undefined, 'jamais de trace complète dans la liste');
      assert.equal(typeof x.nbCommentaires, 'number');
      assert.ok('apercu' in x && 'bbox' in x && 'auteurNom' in x);
    }
    assert.equal(r.corps.sorties[0].apercu.length > 0, true);
    assert.equal(r.corps.sorties[1].auteurNom, 'Marc');
    assert.deepEqual([a.id, b.id, c.id, d.id].sort(), r.corps.sorties.map((x) => x.id).sort());
  });

  it('filtres auteur et activité', async () => {
    const parMarc = await s.api('GET', '/api/sorties?auteur=MARC', { jeton: lea });
    assert.deepEqual(parMarc.corps.sorties.map((x) => x.titre), ['B']);
    const personne = await s.api('GET', '/api/sorties?auteur=inconnu', { jeton: lea });
    assert.deepEqual(personne.corps.sorties, []);
    const raquettes = await s.api('GET', '/api/sorties?activite=raquettes', { jeton: lea });
    assert.deepEqual(raquettes.corps.sorties.map((x) => x.titre), ['B']);
    const ski = await s.api('GET', '/api/sorties?activite=ski_rando&auteur=lea', { jeton: lea });
    assert.deepEqual(ski.corps.sorties.map((x) => x.titre), ['C', 'A', 'D']);
    assert.deepEqual((await s.api('GET', '/api/sorties?activite=trail', { jeton: lea })).corps.sorties, []);
  });

  it('paramètres invalides : 400', async () => {
    const cas = {
      'limite=0': 'limite', 'limite=51': 'limite', 'limite=abc': 'limite', 'limite=-1': 'limite', 'limite=1.5': 'limite',
      'limite=': 'limite', 'limite=100': 'limite',
      'avant=nimporte': 'avant', 'avant=': 'avant', 'avant=%00': 'avant', [`avant=${Buffer.from('2026-01-01|x|y').toString('base64url')}`]: 'avant',
      'auteur=x': 'auteur', 'auteur=pas%20valide': 'auteur',
      'activite=kayak': 'activite', 'activite=': 'activite',
      'fil=amis': 'fil', 'fil=': 'fil',
    };
    for (const [q, champ] of Object.entries(cas)) {
      const r = await s.api('GET', `/api/sorties?${q}`, { jeton: lea });
      assert.equal(r.statut, 400, q);
      assert.equal(r.corps.champ, champ, q);
    }
    assert.equal((await s.api('GET', '/api/sorties?limite=1', { jeton: lea })).corps.sorties.length, 1);
    assert.equal((await s.api('GET', '/api/sorties?limite=50', { jeton: lea })).statut, 200);
  });

  it('limite par défaut 20 ; le curseur « suivant » enchaîne les pages sans trou ni doublon', async () => {
    for (let i = 0; i < 26; i++) {
      s.horloge.t += 10;
      await creerSortie(s, i % 2 ? lea : marc, { titre: `P${i}`, date: s.jour(-(i % 7)) });
    }
    const page1 = await s.api('GET', '/api/sorties', { jeton: lea });
    assert.equal(page1.corps.sorties.length, 20);
    assert.ok(page1.corps.suivant);
    const tout = await toutParcourir('', 50);
    assert.equal(tout.length, 30);
    for (const limite of [1, 7, 10, 29, 30]) {
      const pages = await toutParcourir('', limite);
      assert.deepEqual(pages.map((x) => x.id), tout.map((x) => x.id), `limite ${limite}`);
    }
    // L'ordre est bien décroissant.
    for (let i = 1; i < tout.length; i++) {
      const [p, q] = [tout[i - 1], tout[i]];
      assert.ok(p.date > q.date || (p.date === q.date && p.cree >= q.cree));
    }
    const filtre = await toutParcourir('auteur=marc', 4);
    assert.equal(filtre.length, 14);
    assert.ok(filtre.every((x) => x.auteur === 'marc'));
  });

  it('pagination stable pendant que des sorties sont ajoutées, modifiées ou supprimées', async () => {
    const avant = await toutParcourir('', 50);
    const ajoutees = [];
    const supprimees = [];
    const vues = await toutParcourir('', 4, async (page) => {
      // Entre deux pages : une sortie récente (avant le curseur), une très ancienne (après le curseur)…
      s.horloge.t += 10;
      ajoutees.push(await creerSortie(s, marc, { titre: `Récente ${page}`, date: s.jour(1) }));
      s.horloge.t += 10;
      // (chaque fois plus ancienne que tout le reste : elle se place donc toujours après le curseur)
      ajoutees.push(await creerSortie(s, marc, { titre: `Ancienne ${page}`, date: `${2001 - page}-01-01` }));
      // … et, une fois, la suppression d'une sortie déjà vue.
      if (page === 2) {
        supprimees.push(avant[0].id);
        assert.equal((await s.api('DELETE', `/api/sorties/${avant[0].id}`, { jeton: admin })).statut, 200);
      }
    });
    const ids = vues.map((x) => x.id);
    assert.equal(new Set(ids).size, ids.length, 'aucune sortie vue deux fois');
    // Toutes les sorties qui existaient au départ ont été vues, dans le même ordre.
    assert.deepEqual(ids.filter((id) => avant.some((x) => x.id === id)), avant.map((x) => x.id));
    // Les anciennes ajoutées en route apparaissent (elles sont après le curseur), une seule fois ;
    // les récentes, placées avant le curseur, n'apparaissent pas dans ce parcours.
    const anciennes = ajoutees.filter((x) => x.titre.startsWith('Ancienne'));
    for (const x of anciennes) assert.equal(ids.filter((id) => id === x.id).length, 1);
    for (const x of ajoutees.filter((y) => y.titre.startsWith('Récente'))) assert.ok(!ids.includes(x.id));
    // Un nouveau parcours complet voit tout, sauf la sortie supprimée.
    const apres = await toutParcourir('', 9);
    assert.equal(apres.length, avant.length + ajoutees.length - supprimees.length);
    assert.ok(!apres.some((x) => supprimees.includes(x.id)));
  });

  it('sorties créées au même instant le même jour : toutes listées une fois', async () => {
    const lot = await Promise.all(Array.from({ length: 12 }, (_, i) => creerSortie(s, lea, { titre: `Même instant ${i}`, date: '2010-06-01' })));
    assert.equal(new Set(lot.map((x) => x.cree)).size, 1, 'même date de création (horloge figée)');
    const pages = await toutParcourir('', 5);
    for (const x of lot) assert.equal(pages.filter((y) => y.id === x.id).length, 1);
  });
});

describe('commentaires', () => {
  let s, admin, lea, marc, zoe, sortie;
  before(async () => {
    s = await lancer();
    admin = await creerAdmin(s);
    lea = await inscrire(s, admin, 'lea', 'Léa');
    marc = await inscrire(s, admin, 'marc', 'Marc');
    zoe = await inscrire(s, admin, 'zoe', 'Zoé');
    sortie = await creerSortie(s, lea);
  });
  after(() => s.nettoyer());
  const url = () => `/api/sorties/${sortie.id}/commentaires`;

  it('ajout, lecture dans la sortie, compteur dans la liste', async () => {
    const r = await s.api('POST', url(), { jeton: marc, corps: { texte: '  Superbe sortie !\nOn y retourne ?  ' } });
    assert.equal(r.statut, 201);
    assert.match(r.corps.commentaire.id, /^[0-9a-f]{20}$/);
    assert.deepEqual(r.corps, {
      commentaire: {
        id: r.corps.commentaire.id, auteur: 'marc', auteurNom: 'Marc', auteurAvatar: false, auteurAvatarV: 0,
        texte: 'Superbe sortie !\nOn y retourne ?', cree: new Date(s.horloge.t).toISOString(),
      },
      nbCommentaires: 1,
    });
    s.horloge.t += 1000;
    await s.api('POST', url(), { jeton: lea, corps: { texte: 'Quand tu veux' } });
    const d = await s.api('GET', `/api/sorties/${sortie.id}`, { jeton: zoe });
    assert.deepEqual(d.corps.sortie.commentaires.map((c) => [c.auteur, c.texte]), [
      ['marc', 'Superbe sortie !\nOn y retourne ?'], ['lea', 'Quand tu veux'],
    ]);
    assert.equal(d.corps.sortie.nbCommentaires, 2);
    const liste = await s.api('GET', '/api/sorties', { jeton: zoe });
    assert.equal(liste.corps.sorties[0].nbCommentaires, 2);
    assert.equal(liste.corps.sorties[0].commentaires, undefined);
  });

  it('texte invalide : 400 ; sortie inconnue : 404', async () => {
    for (const texte of [undefined, null, '', '   \n ', 'x'.repeat(1001), 42, ['x']]) {
      const r = await s.api('POST', url(), { jeton: marc, corps: { texte } });
      assert.equal(r.statut, 400, JSON.stringify(texte)?.slice(0, 30));
      assert.equal(r.corps.champ, 'texte');
    }
    assert.equal((await s.api('POST', url(), { jeton: marc, corps: { texte: 'x'.repeat(1000) } })).statut, 201);
    assert.equal((await s.api('POST', url(), { jeton: marc, corps: { texte: '👍' } })).statut, 201);
    const r = await s.api('POST', '/api/sorties/0123456789abcdef0123/commentaires', { jeton: marc, corps: { texte: 'x' } });
    assert.equal(r.statut, 404);
    assert.equal((await s.api('POST', url(), { corps: { texte: 'x' } })).statut, 401);
  });

  it('suppression : auteur du commentaire ou admin seulement', async () => {
    const c1 = (await s.api('POST', url(), { jeton: marc, corps: { texte: 'À supprimer par Marc' } })).corps.commentaire;
    const c2 = (await s.api('POST', url(), { jeton: marc, corps: { texte: 'À supprimer par admin' } })).corps.commentaire;
    // Ni une autre membre, ni l'auteure de la sortie (qui n'est pas admin).
    for (const jeton of [zoe, lea]) {
      const r = await s.api('DELETE', `${url()}/${c1.id}`, { jeton });
      assert.equal(r.statut, 403);
      assert.equal(r.corps.code, 'pas_auteur');
    }
    const avant = (await s.api('GET', `/api/sorties/${sortie.id}`, { jeton: zoe })).corps.sortie.nbCommentaires;
    const r1 = await s.api('DELETE', `${url()}/${c1.id}`, { jeton: marc });
    assert.equal(r1.statut, 200);
    assert.deepEqual(r1.corps, { ok: true, nbCommentaires: avant - 1 });
    assert.equal((await s.api('DELETE', `${url()}/${c2.id}`, { jeton: admin })).statut, 200);
    const d = await s.api('GET', `/api/sorties/${sortie.id}`, { jeton: zoe });
    assert.ok(!d.corps.sortie.commentaires.some((c) => c.id === c1.id || c.id === c2.id));
    assert.equal(d.corps.sortie.nbCommentaires, avant - 2);
    // Déjà supprimé, inconnu, mal formé, mauvaise sortie.
    for (const cid of [c1.id, '0123456789abcdef0123', 'abc', '..']) {
      assert.equal((await s.api('DELETE', `${url()}/${cid}`, { jeton: marc })).statut, 404, cid);
    }
    const autre = await creerSortie(s, lea);
    const c3 = (await s.api('POST', url(), { jeton: marc, corps: { texte: 'x' } })).corps.commentaire;
    assert.equal((await s.api('DELETE', `/api/sorties/${autre.id}/commentaires/${c3.id}`, { jeton: marc })).statut, 404);
  });
});

describe('chams', () => {
  let s, admin, lea, marc, sortie;
  before(async () => {
    s = await lancer();
    admin = await creerAdmin(s);
    lea = await inscrire(s, admin, 'lea', 'Léa');
    marc = await inscrire(s, admin, 'marc', 'Marc');
    sortie = await creerSortie(s, lea);
  });
  after(() => s.nettoyer());

  it('donner, redonner (sans effet), retirer, re-retirer (sans effet)', async () => {
    const url = `/api/sorties/${sortie.id}/cham`;
    const r = await s.api('POST', url, { jeton: marc });
    assert.equal(r.statut, 200);
    assert.deepEqual(r.corps, { chams: 1, chamMoi: true });
    const ecritures = s.app.base.ecritures;
    assert.deepEqual((await s.api('POST', url, { jeton: marc })).corps, { chams: 1, chamMoi: true });
    assert.equal(s.app.base.ecritures, ecritures, 'redonner un cham n\'écrit rien');
    assert.deepEqual((await s.api('POST', url, { jeton: admin })).corps, { chams: 2, chamMoi: true });

    const vuParMarc = await s.api('GET', `/api/sorties/${sortie.id}`, { jeton: marc });
    assert.equal(vuParMarc.corps.sortie.chams, 2);
    assert.equal(vuParMarc.corps.sortie.chamMoi, true);
    assert.deepEqual(vuParMarc.corps.sortie.chamsDe, [
      { identifiant: 'marc', nom: 'Marc', avatar: false, avatarV: 0 },
      { identifiant: 'chef', nom: 'Le Chef', avatar: false, avatarV: 0 },
    ]);
    const vuParLea = await s.api('GET', '/api/sorties', { jeton: lea });
    assert.equal(vuParLea.corps.sorties[0].chams, 2);
    assert.equal(vuParLea.corps.sorties[0].chamMoi, false);
    assert.equal(vuParLea.corps.sorties[0].chamsDe, undefined, 'la liste des noms n\'est que dans le détail');

    assert.deepEqual((await s.api('DELETE', url, { jeton: marc })).corps, { chams: 1, chamMoi: false });
    assert.deepEqual((await s.api('DELETE', url, { jeton: marc })).corps, { chams: 1, chamMoi: false });
    assert.deepEqual((await s.api('DELETE', url, { jeton: lea })).corps, { chams: 1, chamMoi: false });
  });

  it('sortie inconnue : 404 ; sans connexion : 401', async () => {
    assert.equal((await s.api('POST', '/api/sorties/0123456789abcdef0123/cham', { jeton: marc })).statut, 404);
    assert.equal((await s.api('DELETE', '/api/sorties/0123456789abcdef0123/cham', { jeton: marc })).statut, 404);
    assert.equal((await s.api('POST', `/api/sorties/${sortie.id}/cham`)).statut, 401);
  });

  it('20 chams en même temps de la même personne : un seul compté', async () => {
    const x = await creerSortie(s, lea);
    await Promise.all(Array.from({ length: 20 }, () => s.api('POST', `/api/sorties/${x.id}/cham`, { jeton: marc })));
    const d = await s.api('GET', `/api/sorties/${x.id}`, { jeton: lea });
    assert.equal(d.corps.sortie.chams, 1);
    assert.equal(d.corps.sortie.chamsDe.length, 1);
  });

  it('le cham d\'un compte désactivé n\'est plus compté ni affiché', async () => {
    const x = await creerSortie(s, lea);
    await s.api('POST', `/api/sorties/${x.id}/cham`, { jeton: marc });
    await s.api('POST', `/api/sorties/${x.id}/cham`, { jeton: admin });
    await s.api('PUT', '/api/admin/membres/marc', { jeton: admin, corps: { actif: false } });
    const d = await s.api('GET', `/api/sorties/${x.id}`, { jeton: lea });
    assert.equal(d.corps.sortie.chams, 1);
    assert.deepEqual(d.corps.sortie.chamsDe.map((c) => c.identifiant), ['chef']);
    await s.api('PUT', '/api/admin/membres/marc', { jeton: admin, corps: { actif: true } });
    const d2 = await s.api('GET', `/api/sorties/${x.id}`, { jeton: lea });
    assert.equal(d2.corps.sortie.chams, 2);
  });
});
