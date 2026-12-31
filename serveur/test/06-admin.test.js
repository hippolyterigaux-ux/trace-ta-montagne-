// Administration : invitations, gestion des membres, protections du dernier administrateur,
// mot de passe temporaire, signalements et tableau de bord.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { lancer, creerAdmin, inviter, inscrire, connecter, creerSortie, ajouterPhoto, MDP, JOUR } from './_aide.js';

describe('administration : réservée aux admins', () => {
  let s, admin, lea;
  before(async () => {
    s = await lancer();
    admin = await creerAdmin(s);
    lea = await inscrire(s, admin, 'lea', 'Léa');
  });
  after(() => s.nettoyer());

  it('toutes les routes admin : 401 sans connexion, 403 pour un simple membre', async () => {
    const routes = [
      ['GET', '/api/admin/resume'],
      ['GET', '/api/admin/invitations'],
      ['POST', '/api/admin/invitations', {}],
      ['DELETE', '/api/admin/invitations/AAAA-BBBB-CCCC'],
      ['GET', '/api/admin/membres'],
      ['PUT', '/api/admin/membres/chef', { actif: false }],
      ['PUT', '/api/admin/membres/lea', { role: 'admin' }],
      ['POST', '/api/admin/membres/chef/mot-de-passe', {}],
      ['GET', '/api/admin/signalements'],
      ['PUT', '/api/admin/signalements/0123456789abcdef0123', { traite: true }],
    ];
    for (const [methode, chemin, corps] of routes) {
      const sans = await s.api(methode, chemin, { corps });
      assert.equal(sans.statut, 401, `${methode} ${chemin}`);
      const membre = await s.api(methode, chemin, { jeton: lea, corps });
      assert.equal(membre.statut, 403, `${methode} ${chemin}`);
      assert.equal(membre.corps.code, 'reserve_admin');
    }
    // Rien n'a bougé.
    const moi = await s.api('GET', '/api/moi', { jeton: lea });
    assert.equal(moi.corps.moi.role, 'membre');
    assert.equal((await s.api('POST', '/api/connexion', { corps: { identifiant: 'chef', motDePasse: MDP } })).statut, 200);
  });
});

describe('invitations', () => {
  let s, admin;
  before(async () => {
    s = await lancer();
    admin = await creerAdmin(s);
  });
  after(() => s.nettoyer());

  it('création par défaut : usage unique, valable 14 jours', async () => {
    const r = await s.api('POST', '/api/admin/invitations', { jeton: admin });
    assert.equal(r.statut, 201);
    assert.match(r.corps.code, /^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/);
    assert.deepEqual(r.corps, {
      code: r.corps.code, note: null, utilisations: 1, utilisees: 0, utiliseePar: [], creePar: 'chef',
      cree: new Date(s.horloge.t).toISOString(), expire: new Date(s.horloge.t + 14 * JOUR).toISOString(), etat: 'valide',
    });
  });

  it('options : note, nombre d\'utilisations, durée de validité', async () => {
    const r = await s.api('POST', '/api/admin/invitations', { jeton: admin, corps: { note: ' Pour Zoé ', utilisations: 50, joursValidite: 90 } });
    assert.equal(r.statut, 201);
    assert.equal(r.corps.note, 'Pour Zoé');
    assert.equal(r.corps.utilisations, 50);
    assert.equal(r.corps.expire, new Date(s.horloge.t + 90 * JOUR).toISOString());
    const min = await s.api('POST', '/api/admin/invitations', { jeton: admin, corps: { utilisations: 1, joursValidite: 1, note: null } });
    assert.equal(min.statut, 201);
    const cas = [
      ['utilisations', { utilisations: 0 }], ['utilisations', { utilisations: 51 }], ['utilisations', { utilisations: 1.5 }],
      ['utilisations', { utilisations: '3' }], ['utilisations', { utilisations: -1 }],
      ['joursValidite', { joursValidite: 0 }], ['joursValidite', { joursValidite: 91 }], ['joursValidite', { joursValidite: 'x' }],
      ['note', { note: 'x'.repeat(81) }], ['note', { note: 5 }],
    ];
    for (const [champ, corps] of cas) {
      const e = await s.api('POST', '/api/admin/invitations', { jeton: admin, corps });
      assert.equal(e.statut, 400, JSON.stringify(corps));
      assert.equal(e.corps.champ, champ);
    }
  });

  it('liste : les plus récentes d\'abord, avec leur état', async () => {
    const t = await lancer();
    const a = await creerAdmin(t);
    const c1 = await inviter(t, a, { note: 'utilisée' });
    t.horloge.t += 1000;
    const c2 = await inviter(t, a, { note: 'expirée', joursValidite: 1 });
    t.horloge.t += 1000;
    const c3 = await inviter(t, a, { note: 'valide' });
    await t.api('POST', '/api/inscription', { corps: { code: c1, identifiant: 'lea', nom: 'Léa', motDePasse: MDP } });
    t.horloge.t += JOUR + 5000;
    const r = await t.api('GET', '/api/admin/invitations', { jeton: a });
    assert.equal(r.statut, 200);
    assert.deepEqual(r.corps.invitations.map((i) => [i.code, i.note, i.etat]), [
      [c3, 'valide', 'valide'], [c2, 'expirée', 'expiree'], [c1, 'utilisée', 'epuisee'],
    ]);
    assert.deepEqual(r.corps.invitations[2].utiliseePar, ['lea']);
    assert.equal(r.corps.invitations[2].utilisees, 1);
    assert.equal((await t.api('GET', '/api/admin/resume', { jeton: a })).corps.invitationsValides, 1);
    await t.nettoyer();
  });

  it('suppression (code en minuscules accepté) ; inconnue : 404', async () => {
    const code = await inviter(s, admin);
    const r = await s.api('DELETE', `/api/admin/invitations/${code.toLowerCase()}`, { jeton: admin });
    assert.equal(r.statut, 200);
    assert.deepEqual(r.corps, { ok: true });
    const liste = await s.api('GET', '/api/admin/invitations', { jeton: admin });
    assert.ok(!liste.corps.invitations.some((i) => i.code === code));
    for (const c of [code, 'AAAA-BBBB-CCCC', 'x', '..%2f..', '%00']) {
      const e = await s.api('DELETE', `/api/admin/invitations/${c}`, { jeton: admin });
      assert.equal(e.statut, 404, c);
    }
  });

  it('200 invitations enregistrées au maximum', async () => {
    const t = await lancer();
    const a = await creerAdmin(t);
    for (let lot = 0; lot < 4; lot++) {
      const r = await Promise.all(Array.from({ length: 50 }, () => t.api('POST', '/api/admin/invitations', { jeton: a })));
      assert.ok(r.every((x) => x.statut === 201));
      assert.equal(new Set(r.map((x) => x.corps.code)).size, 50, 'codes tous différents');
    }
    const trop = await t.api('POST', '/api/admin/invitations', { jeton: a });
    assert.equal(trop.statut, 409);
    assert.equal(trop.corps.code, 'trop_d_invitations');
    // Les invitations expirées depuis plus de 30 jours sont oubliées : la place revient.
    t.horloge.t += 45 * JOUR;
    const a2 = await connecter(t, 'chef');
    assert.equal((await t.api('POST', '/api/admin/invitations', { jeton: a2 })).statut, 201);
    assert.equal((await t.api('GET', '/api/admin/invitations', { jeton: a2 })).corps.invitations.length, 1);
    await t.nettoyer();
  });
});

describe('gestion des membres', () => {
  let s, admin, lea, marc;
  before(async () => {
    s = await lancer();
    admin = await creerAdmin(s);
    lea = await inscrire(s, admin, 'lea', 'Léa');
    marc = await inscrire(s, admin, 'marc', 'Marc');
    await creerSortie(s, lea);
  });
  after(() => s.nettoyer());
  const modifier = (jeton, identifiant, corps) => s.api('PUT', `/api/admin/membres/${identifiant}`, { jeton, corps });

  it('liste de tous les comptes, désactivés compris', async () => {
    const t0 = s.horloge.t;
    await modifier(admin, 'marc', { actif: false });
    const r = await s.api('GET', '/api/admin/membres', { jeton: admin });
    assert.equal(r.statut, 200);
    assert.deepEqual(r.corps.membres.map((m) => [m.identifiant, m.role, m.actif, m.sorties]), [
      ['chef', 'admin', true, 0], ['lea', 'membre', true, 1], ['marc', 'membre', false, 0],
    ]);
    assert.deepEqual(r.corps.membres[1], {
      identifiant: 'lea', nom: 'Léa', role: 'membre', avatar: false, avatarV: 0, actif: true,
      cree: new Date(t0).toISOString(), derniereActivite: new Date(t0).toISOString(), sorties: 1,
      courriel: null,
    });
    await modifier(admin, 'marc', { actif: true });
    marc = await connecter(s, 'marc');
    // La dernière activité suit l'utilisation (à la journée près).
    s.horloge.t += 3 * JOUR;
    await s.api('GET', '/api/moi', { jeton: lea });
    const r2 = await s.api('GET', '/api/admin/membres', { jeton: admin });
    assert.equal(r2.corps.membres[1].derniereActivite, new Date(s.horloge.t).toISOString());
    assert.equal(r2.corps.membres[1].cree, new Date(t0).toISOString());
  });

  it('demande invalide : 400 ; membre inconnu : 404', async () => {
    const cas = [
      ['actif', { actif: 'non' }], ['actif', { actif: 0 }], ['actif', { actif: null }],
      ['role', { role: 'chef' }], ['role', { role: 'Admin' }], ['role', { role: null }], ['role', { role: 1 }],
    ];
    for (const [champ, corps] of cas) {
      const r = await modifier(admin, 'lea', corps);
      assert.equal(r.statut, 400, JSON.stringify(corps));
      assert.equal(r.corps.champ, champ);
    }
    const vide = await modifier(admin, 'lea', {});
    assert.equal(vide.statut, 400);
    assert.equal(vide.corps.code, 'rien_a_modifier');
    for (const cible of ['personne', 'x', '..%2f..', 'pas%20valide']) {
      assert.equal((await modifier(admin, cible, { actif: false })).statut, 404, cible);
    }
  });

  it('nommer admin puis retirer le rôle : l\'accès suit tout de suite, sans reconnexion', async () => {
    assert.equal((await s.api('GET', '/api/admin/membres', { jeton: lea })).statut, 403);
    const r = await modifier(admin, 'LEA', { role: 'admin' });
    assert.equal(r.statut, 200);
    assert.equal(r.corps.membre.role, 'admin');
    assert.equal((await s.api('GET', '/api/admin/membres', { jeton: lea })).statut, 200);
    assert.equal((await s.api('GET', '/api/moi', { jeton: lea })).corps.moi.role, 'admin');
    const r2 = await modifier(admin, 'lea', { role: 'membre' });
    assert.equal(r2.corps.membre.role, 'membre');
    assert.equal((await s.api('GET', '/api/admin/membres', { jeton: lea })).statut, 403);
    assert.equal((await s.api('GET', '/api/moi', { jeton: lea })).statut, 200, 'sa session reste valable');
  });

  it('seul admin : impossible de se désactiver ou de se retirer le rôle (409 dernier_admin)', async () => {
    for (const corps of [{ actif: false }, { role: 'membre' }, { actif: false, role: 'membre' }]) {
      const r = await modifier(admin, 'chef', corps);
      assert.equal(r.statut, 409, JSON.stringify(corps));
      assert.equal(r.corps.code, 'dernier_admin');
    }
    const moi = await s.api('GET', '/api/moi', { jeton: admin });
    assert.equal(moi.corps.moi.role, 'admin');
    // Une modification qui ne retire rien est acceptée.
    assert.equal((await modifier(admin, 'chef', { actif: true, role: 'admin' })).statut, 200);
  });

  it('deux admins : on ne peut toujours pas se retirer soi-même (403 soi_meme), mais l\'autre le peut', async () => {
    await modifier(admin, 'lea', { role: 'admin' });
    for (const corps of [{ actif: false }, { role: 'membre' }]) {
      const r = await modifier(admin, 'chef', corps);
      assert.equal(r.statut, 403, JSON.stringify(corps));
      assert.equal(r.corps.code, 'soi_meme');
      const r2 = await modifier(lea, 'lea', corps);
      assert.equal(r2.statut, 403);
      assert.equal(r2.corps.code, 'soi_meme');
    }
    // Léa (admin) retire le rôle au chef : permis, il reste une admin.
    const r = await modifier(lea, 'chef', { role: 'membre' });
    assert.equal(r.statut, 200);
    assert.equal((await s.api('GET', '/api/admin/membres', { jeton: admin })).statut, 403);
    // Léa est maintenant la dernière : elle ne peut pas partir.
    assert.equal((await modifier(lea, 'lea', { role: 'membre' })).corps.code, 'dernier_admin');
    // Retour à l'état de départ.
    assert.equal((await modifier(lea, 'chef', { role: 'admin' })).statut, 200);
    assert.equal((await modifier(admin, 'lea', { role: 'membre' })).statut, 200);
  });

  it('un admin désactivé ne compte plus : le dernier admin ACTIF est protégé', async () => {
    await modifier(admin, 'lea', { role: 'admin' });
    assert.equal((await modifier(admin, 'lea', { actif: false })).statut, 200);
    // Léa a toujours le rôle admin mais elle est désactivée : le chef est le dernier admin actif.
    const r = await modifier(admin, 'chef', { role: 'membre' });
    assert.equal(r.statut, 409);
    assert.equal(r.corps.code, 'dernier_admin');
    assert.equal((await s.api('GET', '/api/admin/membres', { jeton: lea })).statut, 401, 'la session de Léa est fermée');
    await modifier(admin, 'lea', { actif: true, role: 'membre' });
    lea = await connecter(s, 'lea');
  });

  it('deux admins qui se retirent l\'un l\'autre en même temps : il en reste toujours un', async () => {
    for (let tour = 0; tour < 8; tour++) {
      await modifier(admin, 'lea', { role: 'admin' });
      const action = tour % 2 ? { role: 'membre' } : { actif: false };
      const [a, b] = await Promise.all([modifier(admin, 'lea', action), modifier(lea, 'chef', action)]);
      const statuts = [a.statut, b.statut].sort();
      assert.ok(statuts[0] === 200 && [401, 403].includes(statuts[1]), `tour ${tour} : ${statuts}`);
      const base = await s.lireBase();
      const actifs = base.utilisateurs.filter((u) => u.role === 'admin' && u.actif);
      assert.equal(actifs.length, 1, `tour ${tour}`);
      // Remise en état par l'admin restant.
      const gagnant = actifs[0].identifiant;
      const perdant = gagnant === 'chef' ? 'lea' : 'chef';
      const jetonGagnant = gagnant === 'chef' ? admin : lea;
      assert.equal((await modifier(jetonGagnant, perdant, { actif: true, role: 'admin' })).statut, 200);
      if (tour % 2 === 0) { // le perdant a été désactivé : ses sessions sont fermées, il se reconnecte
        if (perdant === 'chef') admin = await connecter(s, 'chef');
        else lea = await connecter(s, 'lea');
      }
      assert.equal((await modifier(admin, 'lea', { role: 'membre' })).statut, 200);
    }
  });
});

describe('mot de passe temporaire', () => {
  let s, admin, lea;
  before(async () => {
    s = await lancer();
    admin = await creerAdmin(s);
    lea = await inscrire(s, admin, 'lea', 'Léa');
  });
  after(() => s.nettoyer());

  it('l\'admin obtient un mot de passe temporaire ; les sessions du membre sont fermées', async () => {
    const autre = await connecter(s, 'lea');
    const r = await s.api('POST', '/api/admin/membres/Lea/mot-de-passe', { jeton: admin });
    assert.equal(r.statut, 200);
    assert.deepEqual(Object.keys(r.corps).sort(), ['identifiant', 'motDePasseTemporaire']);
    assert.equal(r.corps.identifiant, 'lea');
    const temporaire = r.corps.motDePasseTemporaire;
    assert.match(temporaire, /^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/);

    for (const jeton of [lea, autre]) assert.equal((await s.api('GET', '/api/moi', { jeton })).statut, 401);
    assert.equal((await s.api('POST', '/api/connexion', { corps: { identifiant: 'lea', motDePasse: MDP } })).statut, 401);
    const c = await s.api('POST', '/api/connexion', { corps: { identifiant: 'lea', motDePasse: temporaire } });
    assert.equal(c.statut, 200);
    assert.ok(!(await readFile(path.join(s.dossier, 'base.json'), 'utf8')).includes(temporaire), 'jamais enregistré en clair');
    // Le membre choisit ensuite son propre mot de passe.
    const ch = await s.api('PUT', '/api/moi', { jeton: c.corps.jeton, corps: { motDePasseActuel: temporaire, nouveauMotDePasse: 'mon-nouveau-mdp' } });
    assert.equal(ch.statut, 200);
    assert.equal((await s.api('GET', '/api/moi', { jeton: admin })).statut, 200, 'la session de l\'admin n\'est pas touchée');
    lea = c.corps.jeton;
  });

  it('deux demandes donnent deux mots de passe différents ; seul le dernier marche', async () => {
    const a = (await s.api('POST', '/api/admin/membres/lea/mot-de-passe', { jeton: admin })).corps.motDePasseTemporaire;
    const b = (await s.api('POST', '/api/admin/membres/lea/mot-de-passe', { jeton: admin })).corps.motDePasseTemporaire;
    assert.notEqual(a, b);
    assert.equal((await s.api('POST', '/api/connexion', { corps: { identifiant: 'lea', motDePasse: a } })).statut, 401);
    assert.equal((await s.api('POST', '/api/connexion', { corps: { identifiant: 'lea', motDePasse: b } })).statut, 200);
  });

  it('membre inconnu : 404', async () => {
    for (const cible of ['personne', 'x', '..%2f..']) {
      assert.equal((await s.api('POST', `/api/admin/membres/${cible}/mot-de-passe`, { jeton: admin })).statut, 404, cible);
    }
  });
});

describe('signalements', () => {
  let s, admin, lea, marc, zoe, sortie;
  before(async () => {
    s = await lancer();
    admin = await creerAdmin(s);
    lea = await inscrire(s, admin, 'lea', 'Léa');
    marc = await inscrire(s, admin, 'marc', 'Marc');
    zoe = await inscrire(s, admin, 'zoe', 'Zoé');
    sortie = await creerSortie(s, lea, { titre: 'Couloir douteux' });
  });
  after(() => s.nettoyer());
  const signaler = (jeton, id, motif) => s.api('POST', `/api/sorties/${id}/signalements`, { jeton, corps: { motif } });

  it('un membre signale une sortie ; le refaire ne crée pas de doublon', async () => {
    const r = await signaler(marc, sortie.id, '  Itinéraire dangereux présenté comme facile ');
    assert.equal(r.statut, 201);
    assert.match(r.corps.signalement.id, /^[0-9a-f]{20}$/);
    assert.deepEqual(r.corps, {
      ok: true,
      signalement: { id: r.corps.signalement.id, motif: 'Itinéraire dangereux présenté comme facile', cree: new Date(s.horloge.t).toISOString() },
    });
    const ecritures = s.app.base.ecritures;
    const r2 = await signaler(marc, sortie.id, 'Autre motif');
    assert.equal(r2.statut, 200);
    assert.deepEqual(r2.corps, r.corps, 'le premier signalement est renvoyé tel quel');
    assert.equal(s.app.base.ecritures, ecritures);
    // Une autre personne peut signaler la même sortie.
    s.horloge.t += 1000;
    assert.equal((await signaler(zoe, sortie.id, 'Pareil')).statut, 201);
    assert.equal((await s.api('GET', '/api/admin/signalements', { jeton: admin })).corps.signalements.length, 2);
  });

  it('motif invalide : 400 ; sortie inconnue : 404 ; sans connexion : 401', async () => {
    for (const motif of [undefined, null, '', '  ', 'x'.repeat(501), 5, ['x']]) {
      const r = await signaler(lea, sortie.id, motif);
      assert.equal(r.statut, 400);
      assert.equal(r.corps.champ, 'motif');
    }
    assert.equal((await signaler(lea, sortie.id, 'x'.repeat(500))).statut, 201);
    assert.equal((await signaler(lea, '0123456789abcdef0123', 'x')).statut, 404);
    assert.equal((await signaler(lea, 'abc', 'x')).statut, 404);
    assert.equal((await signaler(undefined, sortie.id, 'x')).statut, 401);
  });

  it('liste admin : ouverts d\'abord (récents en tête), avec titre, auteur, auteur du signalement, motif, date', async () => {
    const r = await s.api('GET', '/api/admin/signalements', { jeton: admin });
    assert.equal(r.statut, 200);
    assert.deepEqual(r.corps.signalements.map((x) => x.par).sort(), ['lea', 'marc', 'zoe']);
    const deMarc = r.corps.signalements.find((x) => x.par === 'marc');
    assert.deepEqual(deMarc, {
      id: deMarc.id, sortie: sortie.id, sortieExiste: true, titre: 'Couloir douteux', auteur: 'lea', auteurNom: 'Léa',
      par: 'marc', parNom: 'Marc', motif: 'Itinéraire dangereux présenté comme facile', cree: deMarc.cree,
      traite: false, traiteLe: null, traitePar: null,
    });
    // Le titre suit la sortie si elle est renommée.
    await s.api('PUT', `/api/sorties/${sortie.id}`, { jeton: lea, corps: { titre: 'Couloir renommé' } });
    const r2 = await s.api('GET', '/api/admin/signalements', { jeton: admin });
    assert.ok(r2.corps.signalements.every((x) => x.titre === 'Couloir renommé'));
  });

  it('marquer comme traité (sans effet la deuxième fois) ; les traités passent à la fin', async () => {
    const liste = (await s.api('GET', '/api/admin/signalements', { jeton: admin })).corps.signalements;
    const cible = liste.find((x) => x.par === 'zoe');
    s.horloge.t += 60_000;
    const r = await s.api('PUT', `/api/admin/signalements/${cible.id}`, { jeton: admin, corps: { traite: true } });
    assert.equal(r.statut, 200);
    assert.deepEqual(r.corps.signalement, { ...cible, traite: true, traiteLe: new Date(s.horloge.t).toISOString(), traitePar: 'chef' });
    s.horloge.t += 60_000;
    const r2 = await s.api('PUT', `/api/admin/signalements/${cible.id}`, { jeton: admin, corps: { traite: true } });
    assert.deepEqual(r2.corps, r.corps, 'date de traitement inchangée');

    const apres = (await s.api('GET', '/api/admin/signalements', { jeton: admin })).corps.signalements;
    assert.deepEqual(apres.map((x) => x.traite), [false, false, true]);
    assert.equal(apres[2].id, cible.id);
    assert.ok(apres[0].cree >= apres[1].cree);
    assert.equal((await s.api('GET', '/api/admin/resume', { jeton: admin })).corps.signalementsOuverts, 2);

    // Une fois son signalement traité, Zoé peut en ouvrir un nouveau.
    const encore = await signaler(zoe, sortie.id, 'Toujours pas corrigé');
    assert.equal(encore.statut, 201);
    assert.notEqual(encore.corps.signalement.id, cible.id);
  });

  it('demande invalide ou signalement inconnu', async () => {
    const id = (await s.api('GET', '/api/admin/signalements', { jeton: admin })).corps.signalements[0].id;
    for (const corps of [{}, { traite: false }, { traite: 'oui' }, { traite: 1 }, { traite: null }]) {
      const r = await s.api('PUT', `/api/admin/signalements/${id}`, { jeton: admin, corps });
      assert.equal(r.statut, 400, JSON.stringify(corps));
      assert.equal(r.corps.champ, 'traite');
    }
    for (const sid of ['0123456789abcdef0123', 'abc', '..%2f..']) {
      assert.equal((await s.api('PUT', `/api/admin/signalements/${sid}`, { jeton: admin, corps: { traite: true } })).statut, 404, sid);
    }
  });

  it('supprimer la sortie ferme ses signalements (ils restent lisibles)', async () => {
    const autre = await creerSortie(s, marc, { titre: 'Sans rapport' });
    await signaler(lea, autre.id, 'À garder ouvert');
    assert.equal((await s.api('DELETE', `/api/sorties/${sortie.id}`, { jeton: admin })).statut, 200);
    const r = await s.api('GET', '/api/admin/signalements', { jeton: admin });
    const fermes = r.corps.signalements.filter((x) => x.sortie === sortie.id);
    assert.equal(fermes.length, 4);
    for (const x of fermes) {
      assert.equal(x.traite, true);
      assert.equal(x.sortieExiste, false);
      assert.equal(x.titre, 'Couloir renommé', 'le dernier titre connu de la sortie');
      assert.ok(x.traiteLe);
    }
    const ouverts = r.corps.signalements.filter((x) => !x.traite);
    assert.deepEqual(ouverts.map((x) => x.motif), ['À garder ouvert']);
    assert.equal(r.corps.signalements[0].motif, 'À garder ouvert', 'les ouverts restent en tête');
    assert.equal((await s.api('GET', '/api/admin/resume', { jeton: admin })).corps.signalementsOuverts, 1);
  });
});

describe('tableau de bord admin', () => {
  it('GET /api/admin/resume : les compteurs', async () => {
    const s = await lancer({ quotaPhotosMo: 500 });
    const admin = await creerAdmin(s);
    assert.deepEqual((await s.api('GET', '/api/admin/resume', { jeton: admin })).corps, {
      membresActifs: 1, invitationsValides: 0, signalementsOuverts: 0, sorties: 0, photos: 0, photosMo: 0, quotaPhotosMo: 500,
    });
    const lea = await inscrire(s, admin, 'lea', 'Léa');
    await inscrire(s, admin, 'marc', 'Marc');
    await s.api('PUT', '/api/admin/membres/marc', { jeton: admin, corps: { actif: false } });
    await inviter(s, admin);
    await inviter(s, admin, { utilisations: 3 });
    const x = await creerSortie(s, lea);
    await creerSortie(s, admin);
    await ajouterPhoto(s, lea, x.id, { taille: 1024 * 1024 });
    await ajouterPhoto(s, lea, x.id, { taille: 512 * 1024 + 60 * 1024 });
    await s.api('POST', `/api/sorties/${x.id}/signalements`, { jeton: admin, corps: { motif: 'Test' } });
    assert.deepEqual((await s.api('GET', '/api/admin/resume', { jeton: admin })).corps, {
      membresActifs: 2, invitationsValides: 2, signalementsOuverts: 1, sorties: 2, photos: 2, photosMo: 1.6, quotaPhotosMo: 500,
    });
    await s.nettoyer();
  });
});
