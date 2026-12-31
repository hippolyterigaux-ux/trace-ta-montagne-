// Membres, profils, abonnements, fil d'actualité, statistiques et liste « à faire ».
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { lancer, creerAdmin, inscrire, connecter, creerSortie, JOUR } from './_aide.js';

describe('membres et abonnements', () => {
  let s, admin, lea, marc, zoe;
  before(async () => {
    s = await lancer();
    admin = await creerAdmin(s);
    lea = await inscrire(s, admin, 'lea', 'Léa');
    marc = await inscrire(s, admin, 'marc', 'Marc');
    zoe = await inscrire(s, admin, 'zoe', 'Zoé');
    await creerSortie(s, lea, { date: s.jour(-5), denivele: 1000, distance: 12000 });
    await creerSortie(s, lea, { date: s.jour(-2), denivele: 800, distance: 9000.4 });
    await creerSortie(s, marc, { date: s.jour(-9) });
  });
  after(() => s.nettoyer());

  const membre = async (jeton, identifiant) =>
    (await s.api('GET', '/api/membres', { jeton })).corps.membres.find((m) => m.identifiant === identifiant);

  it('liste des membres actifs, triée par nom, avec leurs sorties', async () => {
    const r = await s.api('GET', '/api/membres', { jeton: zoe });
    assert.equal(r.statut, 200);
    assert.deepEqual(r.corps.membres.map((m) => m.nom), ['Le Chef', 'Léa', 'Marc', 'Zoé']);
    assert.deepEqual(r.corps.membres[1], {
      identifiant: 'lea', nom: 'Léa', role: 'membre', avatar: false, avatarV: 0,
      sorties: 2, derniereSortie: s.jour(-2), suivi: false, meSuit: false, abonnes: 0, abonnements: 0,
    });
    assert.equal(r.corps.membres[0].role, 'admin');
    assert.equal(r.corps.membres[3].sorties, 0);
    assert.equal(r.corps.membres[3].derniereSortie, null);
  });

  it('s\'abonner (sans effet la deuxième fois), vu des deux côtés', async () => {
    const r = await s.api('POST', '/api/abonnements/lea', { jeton: zoe });
    assert.equal(r.statut, 200);
    assert.deepEqual(r.corps, { suivi: true, abonnes: 1 });
    const ecritures = s.app.base.ecritures;
    assert.deepEqual((await s.api('POST', '/api/abonnements/LEA', { jeton: zoe })).corps, { suivi: true, abonnes: 1 });
    assert.equal(s.app.base.ecritures, ecritures);
    assert.deepEqual((await s.api('POST', '/api/abonnements/lea', { jeton: marc })).corps, { suivi: true, abonnes: 2 });
    await s.api('POST', '/api/abonnements/zoe', { jeton: lea });

    // Vu par Zoé : elle suit Léa, et Léa la suit.
    const leaVueParZoe = await membre(zoe, 'lea');
    assert.deepEqual(
      [leaVueParZoe.suivi, leaVueParZoe.meSuit, leaVueParZoe.abonnes, leaVueParZoe.abonnements],
      [true, true, 2, 1],
    );
    // Vu par Léa : Marc la suit, elle ne le suit pas.
    const marcVuParLea = await membre(lea, 'marc');
    assert.deepEqual([marcVuParLea.suivi, marcVuParLea.meSuit, marcVuParLea.abonnes, marcVuParLea.abonnements], [false, true, 0, 1]);
    // Soi-même : jamais « suivi » ni « meSuit ».
    const zoeVueParZoe = await membre(zoe, 'zoe');
    assert.deepEqual([zoeVueParZoe.suivi, zoeVueParZoe.meSuit, zoeVueParZoe.abonnes, zoeVueParZoe.abonnements], [false, false, 1, 1]);
  });

  it('impossible de s\'abonner à soi-même, à un inconnu ou à un compte désactivé', async () => {
    const soi = await s.api('POST', '/api/abonnements/zoe', { jeton: zoe });
    assert.equal(soi.statut, 400);
    assert.equal(soi.corps.code, 'abonnement_soi_meme');
    for (const cible of ['personne', 'x', 'pas%20valide', '..%2f..', 'a'.repeat(50)]) {
      const r = await s.api('POST', `/api/abonnements/${cible}`, { jeton: zoe });
      assert.equal(r.statut, 404, cible);
      assert.equal(r.corps.code, 'introuvable');
    }
    await inscrire(s, admin, 'parti', 'Parti');
    await s.api('PUT', '/api/admin/membres/parti', { jeton: admin, corps: { actif: false } });
    assert.equal((await s.api('POST', '/api/abonnements/parti', { jeton: zoe })).statut, 404);
    assert.equal((await s.api('POST', '/api/abonnements/lea')).statut, 401);
  });

  it('se désabonner (sans effet la deuxième fois)', async () => {
    assert.deepEqual((await s.api('DELETE', '/api/abonnements/lea', { jeton: marc })).corps, { suivi: false, abonnes: 1 });
    assert.deepEqual((await s.api('DELETE', '/api/abonnements/lea', { jeton: marc })).corps, { suivi: false, abonnes: 1 });
    assert.equal((await membre(marc, 'lea')).suivi, false);
    assert.equal((await s.api('DELETE', '/api/abonnements/personne', { jeton: marc })).statut, 404);
    assert.equal((await s.api('DELETE', '/api/abonnements/marc', { jeton: marc })).statut, 400);
  });

  it('profil d\'un membre', async () => {
    await s.api('PUT', '/api/moi', { jeton: lea, corps: { bio: 'Accro à la peuf', lieu: 'Vallorcine' } });
    const r = await s.api('GET', '/api/membres/Lea', { jeton: zoe });
    assert.equal(r.statut, 200);
    assert.deepEqual(r.corps.membre, {
      identifiant: 'lea', nom: 'Léa', role: 'membre', avatar: false, avatarV: 0,
      bio: 'Accro à la peuf', lieu: 'Vallorcine',
      stats: { sorties: 2, denivele: 1800, distance: 21000, derniereSortie: s.jour(-2) },
      suivi: true, meSuit: true, abonnes: 1, abonnements: 1,
    });
    const vide = await s.api('GET', '/api/membres/zoe', { jeton: zoe });
    assert.deepEqual(vide.corps.membre.stats, { sorties: 0, denivele: 0, distance: 0, derniereSortie: null });
    assert.equal(vide.corps.membre.bio, null);
    for (const cible of ['personne', 'parti', 'x', '%00']) {
      assert.equal((await s.api('GET', `/api/membres/${cible}`, { jeton: zoe })).statut, 404, cible);
    }
  });

  it('désactiver un compte ne laisse aucun abonnement fantôme dans les réponses', async () => {
    // Zoé suit Léa et Marc ; Marc suit Zoé.
    await s.api('POST', '/api/abonnements/marc', { jeton: zoe });
    await s.api('POST', '/api/abonnements/zoe', { jeton: marc });
    let zoeVue = await membre(lea, 'zoe');
    assert.deepEqual([zoeVue.abonnes, zoeVue.abonnements], [2, 2]);

    await s.api('PUT', '/api/admin/membres/marc', { jeton: admin, corps: { actif: false } });
    const liste = await s.api('GET', '/api/membres', { jeton: zoe });
    assert.ok(!liste.corps.membres.some((m) => m.identifiant === 'marc'));
    zoeVue = await membre(lea, 'zoe');
    assert.deepEqual([zoeVue.abonnes, zoeVue.abonnements], [1, 1], 'Marc ne compte plus, dans aucun sens');
    const profil = await s.api('GET', '/api/membres/zoe', { jeton: lea });
    assert.deepEqual([profil.corps.membre.abonnes, profil.corps.membre.abonnements], [1, 1]);
    assert.equal((await s.api('GET', '/api/membres/marc', { jeton: zoe })).statut, 404);
    // Son fil « abonnements » ne contient plus les sorties de Marc.
    const fil = await s.api('GET', '/api/sorties?fil=abonnements', { jeton: zoe });
    assert.ok(!fil.corps.sorties.some((x) => x.auteur === 'marc'));
    // … mais ses sorties restent visibles dans le fil général, avec son nom.
    const tous = await s.api('GET', '/api/sorties', { jeton: zoe });
    assert.equal(tous.corps.sorties.find((x) => x.auteur === 'marc').auteurNom, 'Marc');
    // On peut encore se désabonner d'un compte désactivé.
    assert.equal((await s.api('DELETE', '/api/abonnements/marc', { jeton: zoe })).statut, 200);

    // Réactivé : l'abonnement de Marc vers Zoé réapparaît, celui de Zoé (retiré) non.
    await s.api('PUT', '/api/admin/membres/marc', { jeton: admin, corps: { actif: true } });
    zoeVue = await membre(lea, 'zoe');
    assert.deepEqual([zoeVue.abonnes, zoeVue.abonnements], [2, 1]);
  });
});

describe('fil d\'actualité', () => {
  let s, admin, lea, marc, zoe;
  before(async () => {
    s = await lancer();
    admin = await creerAdmin(s);
    lea = await inscrire(s, admin, 'lea', 'Léa');
    marc = await inscrire(s, admin, 'marc', 'Marc');
    zoe = await inscrire(s, admin, 'zoe', 'Zoé');
    let n = 0;
    for (const [jeton, nom] of [[admin, 'chef'], [lea, 'lea'], [marc, 'marc'], [zoe, 'zoe']]) {
      for (let i = 0; i < 3; i++) {
        s.horloge.t += 10;
        await creerSortie(s, jeton, { titre: `${nom} ${i}`, date: s.jour(-(n++ % 5)), activite: i === 0 ? 'raquettes' : 'ski_rando' });
      }
    }
    await s.api('POST', '/api/abonnements/lea', { jeton: zoe });
    await s.api('POST', '/api/abonnements/marc', { jeton: zoe });
    await s.api('POST', '/api/abonnements/zoe', { jeton: lea });
  });
  after(() => s.nettoyer());

  const auteurs = (r) => [...new Set(r.corps.sorties.map((x) => x.auteur))].sort();

  it('fil=tous (par défaut) : les sorties de tout le monde', async () => {
    const r = await s.api('GET', '/api/sorties', { jeton: zoe });
    assert.equal(r.corps.sorties.length, 12);
    assert.deepEqual(auteurs(r), ['chef', 'lea', 'marc', 'zoe']);
    const r2 = await s.api('GET', '/api/sorties?fil=tous', { jeton: zoe });
    assert.deepEqual(r2.corps.sorties.map((x) => x.id), r.corps.sorties.map((x) => x.id));
  });

  it('fil=abonnements : mes sorties et celles des gens que je suis, rien d\'autre', async () => {
    const z = await s.api('GET', '/api/sorties?fil=abonnements', { jeton: zoe });
    assert.equal(z.corps.sorties.length, 9);
    assert.deepEqual(auteurs(z), ['lea', 'marc', 'zoe']);
    const l = await s.api('GET', '/api/sorties?fil=abonnements', { jeton: lea });
    assert.deepEqual(auteurs(l), ['lea', 'zoe']);
    const m = await s.api('GET', '/api/sorties?fil=abonnements', { jeton: marc });
    assert.deepEqual(auteurs(m), ['marc'], 'sans abonnement : seulement mes sorties');
    // Être suivi ne suffit pas : Léa est suivie par Zoé, mais Marc ne voit pas Léa.
    assert.ok(!m.corps.sorties.some((x) => x.auteur === 'lea'));
  });

  it('fil=abonnements se combine avec auteur, activité et la pagination', async () => {
    const r = await s.api('GET', '/api/sorties?fil=abonnements&auteur=marc', { jeton: zoe });
    assert.equal(r.corps.sorties.length, 3);
    const nonSuivi = await s.api('GET', '/api/sorties?fil=abonnements&auteur=chef', { jeton: zoe });
    assert.deepEqual(nonSuivi.corps.sorties, []);
    const raq = await s.api('GET', '/api/sorties?fil=abonnements&activite=raquettes', { jeton: zoe });
    assert.equal(raq.corps.sorties.length, 3);
    assert.ok(raq.corps.sorties.every((x) => x.activite === 'raquettes'));

    const ids = [];
    let curseur = '';
    for (let i = 0; i < 10; i++) {
      const p = await s.api('GET', `/api/sorties?fil=abonnements&limite=4${curseur}`, { jeton: zoe });
      ids.push(...p.corps.sorties.map((x) => x.id));
      assert.ok(p.corps.sorties.every((x) => ['lea', 'marc', 'zoe'].includes(x.auteur)));
      if (!p.corps.suivant) break;
      curseur = `&avant=${p.corps.suivant}`;
    }
    assert.equal(ids.length, 9);
    assert.equal(new Set(ids).size, 9);
  });

  it('s\'abonner ou se désabonner change le fil tout de suite', async () => {
    await s.api('POST', '/api/abonnements/chef', { jeton: marc });
    let m = await s.api('GET', '/api/sorties?fil=abonnements', { jeton: marc });
    assert.deepEqual(auteurs(m), ['chef', 'marc']);
    await s.api('DELETE', '/api/abonnements/chef', { jeton: marc });
    m = await s.api('GET', '/api/sorties?fil=abonnements', { jeton: marc });
    assert.deepEqual(auteurs(m), ['marc']);
  });
});

describe('statistiques d\'un membre', () => {
  let s, admin, lea;
  // Horloge fixée un mercredi pour que les semaines soient prévisibles.
  const MERCREDI = Date.UTC(2026, 1, 11, 10, 0, 0); // 11 février 2026
  before(async () => {
    s = await lancer({ horloge: { t: MERCREDI } });
    admin = await creerAdmin(s);
    lea = await inscrire(s, admin, 'lea', 'Léa');
    const sorties = [
      ['2026-02-11', 'ski_rando', 1000, 10000, 3600],
      ['2026-02-09', 'ski_rando', 500, 5000, 1800], // lundi de la même semaine
      ['2026-02-08', 'raquettes', 300, null, null], // dimanche de la semaine d'avant
      ['2026-01-20', 'alpinisme', 1500, 8000, 20000],
      ['2026-01-13', 'ski_rando', null, 2000, 100], // 30 jours avant aujourd'hui (inclus) : 13 janvier
      ['2026-01-12', 'ski_rando', 700, 1000, 10], // 31 jours : hors de la fenêtre de 30
      ['2025-06-01', 'trail', 2000, 30000, 15000],
      ['2023-03-15', 'randonnee', 100, 100, 100],
    ];
    for (const [date, activite, denivele, distance, duree] of sorties) {
      await creerSortie(s, lea, { date, activite, denivele, distance, duree });
    }
    await creerSortie(s, admin, { date: '2026-02-10', denivele: 9000 }); // une sortie d'un autre : ne compte pas
  });
  after(() => s.nettoyer());

  it('30 jours : totaux, par activité, par semaine (lundi), semaines vides comprises', async () => {
    const r = await s.api('GET', '/api/membres/lea/stats?jours=30', { jeton: admin });
    assert.equal(r.statut, 200);
    assert.deepEqual(r.corps, {
      jours: 30,
      sorties: 5,
      denivele: 3300,
      distance: 25000,
      duree: 25500,
      parActivite: { ski_rando: 3, raquettes: 1, alpinisme: 1 },
      parSemaine: [
        { debut: '2026-01-12', sorties: 1, denivele: 0 },
        { debut: '2026-01-19', sorties: 1, denivele: 1500 },
        { debut: '2026-01-26', sorties: 0, denivele: 0 },
        { debut: '2026-02-02', sorties: 1, denivele: 300 },
        { debut: '2026-02-09', sorties: 2, denivele: 1500 },
      ],
    });
    const defaut = await s.api('GET', '/api/membres/lea/stats', { jeton: admin });
    assert.deepEqual(defaut.corps, r.corps, '30 jours par défaut');
  });

  it('90 et 365 jours, et 0 = depuis le début', async () => {
    const r90 = await s.api('GET', '/api/membres/lea/stats?jours=90', { jeton: lea });
    assert.equal(r90.corps.sorties, 6);
    assert.equal(r90.corps.denivele, 4000);
    assert.equal(r90.corps.parSemaine.length, 14);
    assert.equal(r90.corps.parSemaine[0].debut, '2025-11-10');
    const r365 = await s.api('GET', '/api/membres/lea/stats?jours=365', { jeton: lea });
    assert.equal(r365.corps.sorties, 7);
    assert.deepEqual(r365.corps.parActivite, { ski_rando: 4, raquettes: 1, alpinisme: 1, trail: 1 });
    assert.equal(r365.corps.parSemaine.at(-1).debut, '2026-02-09');
    assert.equal(r365.corps.parSemaine.length, 53);

    const tout = await s.api('GET', '/api/membres/lea/stats?jours=0', { jeton: lea });
    assert.equal(tout.corps.jours, 0);
    assert.equal(tout.corps.sorties, 8);
    assert.equal(tout.corps.denivele, 6100);
    assert.equal(tout.corps.distance, 56100);
    assert.equal(tout.corps.duree, 40610);
    assert.equal(tout.corps.parSemaine[0].debut, '2023-03-13', 'la semaine de la première sortie');
    assert.equal(tout.corps.parSemaine.at(-1).debut, '2026-02-09');
    const semaines = tout.corps.parSemaine;
    for (let i = 1; i < semaines.length; i++) {
      assert.equal(Date.parse(semaines[i].debut) - Date.parse(semaines[i - 1].debut), 7 * JOUR, 'semaines consécutives');
    }
    assert.ok(semaines.every((x) => new Date(x.debut).getUTCDay() === 1), 'chaque semaine commence un lundi');
    assert.equal(semaines.reduce((n, x) => n + x.sorties, 0), 8);
    assert.equal(semaines.reduce((n, x) => n + x.denivele, 0), 6100);
  });

  it('membre sans sortie : des zéros et la semaine en cours', async () => {
    const zoe = await inscrire(s, admin, 'zoe', 'Zoé');
    const r = await s.api('GET', '/api/membres/zoe/stats?jours=0', { jeton: zoe });
    assert.deepEqual(r.corps, {
      jours: 0, sorties: 0, denivele: 0, distance: 0, duree: 0, parActivite: {},
      parSemaine: [{ debut: '2026-02-09', sorties: 0, denivele: 0 }],
    });
  });

  it('paramètre invalide : 400 ; membre inconnu ou désactivé : 404', async () => {
    for (const jours of ['7', '31', 'abc', '', '-30', '30.0', '00']) {
      const r = await s.api('GET', `/api/membres/lea/stats?jours=${jours}`, { jeton: lea });
      assert.equal(r.statut, 400, jours);
      assert.equal(r.corps.champ, 'jours');
    }
    assert.equal((await s.api('GET', '/api/membres/personne/stats', { jeton: lea })).statut, 404);
    assert.equal((await s.api('GET', '/api/membres/lea/stats')).statut, 401);
    await inscrire(s, admin, 'parti');
    await s.api('PUT', '/api/admin/membres/parti', { jeton: admin, corps: { actif: false } });
    assert.equal((await s.api('GET', '/api/membres/parti/stats', { jeton: lea })).statut, 404);
  });
});

describe('liste « à faire »', () => {
  let s, admin, lea, marc, sortie;
  before(async () => {
    s = await lancer();
    admin = await creerAdmin(s);
    lea = await inscrire(s, admin, 'lea', 'Léa');
    marc = await inscrire(s, admin, 'marc', 'Marc');
    sortie = await creerSortie(s, marc, { titre: 'Mont Buet' });
  });
  after(() => s.nettoyer());

  it('ajouter, modifier (même clé), lister ; la liste est privée', async () => {
    assert.deepEqual((await s.api('GET', '/api/afaire', { jeton: lea })).corps, { aFaire: [] });
    const r = await s.api('PUT', '/api/afaire/c2c:53912', { jeton: lea, corps: { type: 'c2c', ref: '53912', nom: '  Mont Blanc par les Grands Mulets ' } });
    assert.equal(r.statut, 201);
    assert.deepEqual(r.corps, {
      aFaire: { cle: 'c2c:53912', type: 'c2c', ref: '53912', nom: 'Mont Blanc par les Grands Mulets', cree: new Date(s.horloge.t).toISOString() },
    });
    s.horloge.t += 5000;
    const r2 = await s.api('PUT', '/api/afaire/c2c:53912', { jeton: lea, corps: { type: 'c2c', ref: '53912', nom: 'Mont Blanc' } });
    assert.equal(r2.statut, 200, 'même clé : mise à jour, pas de doublon');
    assert.equal(r2.corps.aFaire.nom, 'Mont Blanc');
    assert.equal(r2.corps.aFaire.cree, r.corps.aFaire.cree);
    await s.api('PUT', '/api/afaire/ign:45-9_6-8', { jeton: lea, corps: { type: 'ign', ref: '45.9,6.8', nom: 'Lac Blanc' } });
    const liste = await s.api('GET', '/api/afaire', { jeton: lea });
    assert.deepEqual(liste.corps.aFaire.map((e) => [e.cle, e.type, e.nom]), [
      ['c2c:53912', 'c2c', 'Mont Blanc'], ['ign:45-9_6-8', 'ign', 'Lac Blanc'],
    ]);
    assert.deepEqual((await s.api('GET', '/api/afaire', { jeton: marc })).corps, { aFaire: [] }, 'Marc ne voit pas la liste de Léa');
    assert.equal((await s.api('GET', '/api/afaire')).statut, 401);
  });

  it('clé, type, référence ou nom invalides : 400', async () => {
    const bon = { type: 'c2c', ref: '1', nom: 'x' };
    for (const cle of ['MAJUSCULE', 'avec%20espace', 'a'.repeat(81), 'é', 'a.b', 'a%2Fb', '%00']) {
      const r = await s.api('PUT', `/api/afaire/${cle}`, { jeton: lea, corps: bon });
      assert.equal(r.statut, 400, cle);
      assert.equal(r.corps.champ, 'cle');
      assert.equal((await s.api('DELETE', `/api/afaire/${cle}`, { jeton: lea })).statut, 400, cle);
    }
    assert.equal((await s.api('PUT', `/api/afaire/${'a'.repeat(80)}`, { jeton: marc, corps: bon })).statut, 201);
    const cas = [
      ['type', { type: 'autre' }], ['type', { type: undefined }], ['type', { type: 3 }],
      ['ref', { ref: '' }], ['ref', { ref: undefined }], ['ref', { ref: 'r'.repeat(81) }], ['ref', { ref: 5 }],
      ['nom', { nom: '' }], ['nom', { nom: undefined }], ['nom', { nom: 'n'.repeat(161) }], ['nom', { nom: null }],
    ];
    for (const [champ, modif] of cas) {
      const r = await s.api('PUT', '/api/afaire/test', { jeton: lea, corps: { ...bon, ...modif } });
      assert.equal(r.statut, 400, JSON.stringify(modif));
      assert.equal(r.corps.champ, champ);
    }
    assert.equal((await s.api('PUT', '/api/afaire/limites', { jeton: lea, corps: { type: 'ign', ref: 'r'.repeat(80), nom: 'n'.repeat(160) } })).statut, 201);
  });

  it('type « sortie » : la sortie doit exister ; « aFaire » apparaît dans les résumés, pour moi seulement', async () => {
    for (const ref of ['0123456789abcdef0123', 'pas-un-id']) {
      const r = await s.api('PUT', '/api/afaire/sortie:x', { jeton: lea, corps: { type: 'sortie', ref, nom: 'Fantôme' } });
      assert.equal(r.statut, 404, ref);
    }
    const r = await s.api('PUT', `/api/afaire/sortie:${sortie.id}`, { jeton: lea, corps: { type: 'sortie', ref: sortie.id, nom: 'Mont Buet' } });
    assert.equal(r.statut, 201);
    const pourLea = await s.api('GET', '/api/sorties', { jeton: lea });
    assert.equal(pourLea.corps.sorties.find((x) => x.id === sortie.id).aFaire, true);
    assert.equal((await s.api('GET', `/api/sorties/${sortie.id}`, { jeton: lea })).corps.sortie.aFaire, true);
    const pourMarc = await s.api('GET', '/api/sorties', { jeton: marc });
    assert.equal(pourMarc.corps.sorties.find((x) => x.id === sortie.id).aFaire, false);
    // Une entrée c2c dont la référence ressemble à l'id d'une sortie ne compte pas.
    const autre = await creerSortie(s, marc);
    await s.api('PUT', '/api/afaire/faux', { jeton: lea, corps: { type: 'c2c', ref: autre.id, nom: 'x' } });
    assert.equal((await s.api('GET', `/api/sorties/${autre.id}`, { jeton: lea })).corps.sortie.aFaire, false);
  });

  it('retirer (sans effet la deuxième fois)', async () => {
    await s.api('PUT', '/api/afaire/a-retirer', { jeton: lea, corps: { type: 'ign', ref: 'x', nom: 'x' } });
    assert.deepEqual((await s.api('DELETE', '/api/afaire/a-retirer', { jeton: lea })).corps, { ok: true });
    assert.deepEqual((await s.api('DELETE', '/api/afaire/a-retirer', { jeton: lea })).corps, { ok: true });
    assert.ok(!(await s.api('GET', '/api/afaire', { jeton: lea })).corps.aFaire.some((e) => e.cle === 'a-retirer'));
    // Retirer une clé de Léa avec le compte de Marc ne touche pas la liste de Léa.
    await s.api('DELETE', '/api/afaire/c2c:53912', { jeton: marc });
    assert.ok((await s.api('GET', '/api/afaire', { jeton: lea })).corps.aFaire.some((e) => e.cle === 'c2c:53912'));
  });

  it('supprimer une sortie la retire des listes « à faire »', async () => {
    const x = await creerSortie(s, marc, { titre: 'Éphémère' });
    await s.api('PUT', `/api/afaire/sortie:${x.id}`, { jeton: lea, corps: { type: 'sortie', ref: x.id, nom: 'Éphémère' } });
    await s.api('DELETE', `/api/sorties/${x.id}`, { jeton: marc });
    const liste = await s.api('GET', '/api/afaire', { jeton: lea });
    assert.ok(!liste.corps.aFaire.some((e) => e.ref === x.id));
    assert.ok(liste.corps.aFaire.some((e) => e.ref === sortie.id), 'les autres entrées restent');
  });

  it('300 entrées au maximum', async () => {
    const zoe = await inscrire(s, admin, 'zoe', 'Zoé');
    // Créées en parallèle par paquets : aucune perdue, aucune en double.
    for (let lot = 0; lot < 6; lot++) {
      const reponses = await Promise.all(
        Array.from({ length: 50 }, (_, i) =>
          s.api('PUT', `/api/afaire/e${lot * 50 + i}`, { jeton: zoe, corps: { type: 'ign', ref: String(i), nom: `Entrée ${i}` } }),
        ),
      );
      assert.ok(reponses.every((r) => r.statut === 201));
    }
    const plein = await s.api('PUT', '/api/afaire/de-trop', { jeton: zoe, corps: { type: 'ign', ref: 'x', nom: 'x' } });
    assert.equal(plein.statut, 409);
    assert.equal(plein.corps.code, 'liste_pleine');
    // Modifier une entrée existante reste possible quand la liste est pleine.
    assert.equal((await s.api('PUT', '/api/afaire/e0', { jeton: zoe, corps: { type: 'ign', ref: 'x', nom: 'Modifiée' } })).statut, 200);
    assert.equal((await s.api('GET', '/api/afaire', { jeton: zoe })).corps.aFaire.length, 300);
    // Après un retrait, on peut de nouveau ajouter.
    await s.api('DELETE', '/api/afaire/e1', { jeton: zoe });
    assert.equal((await s.api('PUT', '/api/afaire/de-trop', { jeton: zoe, corps: { type: 'ign', ref: 'x', nom: 'x' } })).statut, 201);
  });
});
