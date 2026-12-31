// Comptes : premier administrateur, inscription sur invitation, connexion, sessions, limitation des essais.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';
import { stat, readFile, writeFile, access } from 'node:fs/promises';
import {
  lancer, creerAdmin, codeAdmin, inviter, inscrire, connecter, dossierTemporaire, MDP, JOUR,
} from './_aide.js';

const existe = (f) => access(f).then(() => true, () => false);

describe('premier administrateur', () => {
  it('code créé au démarrage, gardé au redémarrage, utilisable une seule fois', async () => {
    let s = await lancer();
    const fichier = path.join(s.dossier, 'code-admin.txt');
    const code = await codeAdmin(s);
    assert.match(code, /^[A-HJKMNP-Z2-9]{4}(-[A-HJKMNP-Z2-9]{4}){3}$/, 'code lisible, sans caractères ambigus');
    assert.equal((await stat(fichier)).mode & 0o777, 0o600);
    assert.ok(s.lignes.some((l) => l.includes(code)), 'le code est affiché au démarrage');
    assert.equal(s.app.codeAdmin, code);

    // Redémarrage avant utilisation : le même code reste valable.
    await s.arreter();
    s = await lancer({ dossierDonnees: s.dossier });
    assert.equal(await codeAdmin(s), code);
    assert.ok(s.lignes.some((l) => l.includes(code)));

    // Un mauvais code ne marche pas.
    const faux = await s.api('POST', '/api/inscription', {
      corps: { code: 'AAAA-BBBB-CCCC-DDDD', identifiant: 'pirate', nom: 'Pirate', motDePasse: MDP },
    });
    assert.equal(faux.statut, 403);
    assert.equal(faux.corps.code, 'code_invalide');

    // Le bon code, saisi en minuscules et sans tirets, crée un administrateur.
    const r = await s.api('POST', '/api/inscription', {
      corps: { code: code.toLowerCase().replaceAll('-', ' '), identifiant: 'Chef', nom: 'Le Chef', motDePasse: MDP },
    });
    assert.equal(r.statut, 201);
    assert.equal(r.corps.moi.role, 'admin');
    assert.equal(r.corps.moi.identifiant, 'chef');
    assert.equal(await existe(fichier), false, 'le fichier du code est supprimé');
    assert.equal(s.app.codeAdmin, null);

    // Le code ne marche plus.
    const encore = await s.api('POST', '/api/inscription', {
      corps: { code, identifiant: 'second', nom: 'Second', motDePasse: MDP },
    });
    assert.equal(encore.statut, 403);
    assert.equal(encore.corps.code, 'code_invalide');

    // Après redémarrage : pas de nouveau code, l'ancien reste inutilisable.
    await s.arreter();
    s = await lancer({ dossierDonnees: s.dossier });
    assert.equal(await existe(fichier), false);
    assert.equal(s.app.codeAdmin, null);
    const apres = await s.api('POST', '/api/inscription', {
      corps: { code, identifiant: 'second', nom: 'Second', motDePasse: MDP },
    });
    assert.equal(apres.statut, 403);
    const moi = await s.api('GET', '/api/moi', { jeton: r.corps.jeton });
    assert.equal(moi.corps.moi.role, 'admin');
    await s.nettoyer();
  });

  it('deux inscriptions en même temps avec le code : un seul administrateur', async () => {
    const s = await lancer();
    const code = await codeAdmin(s);
    const essais = await Promise.all(
      ['alpha', 'bravo', 'charlie'].map((identifiant) =>
        s.api('POST', '/api/inscription', { corps: { code, identifiant, nom: identifiant, motDePasse: MDP } }),
      ),
    );
    assert.deepEqual(essais.map((r) => r.statut).sort(), [201, 403, 403]);
    const base = await s.lireBase();
    assert.equal(base.utilisateurs.length, 1);
    assert.equal(base.utilisateurs[0].role, 'admin');
    await s.nettoyer();
  });

  it('fichier de code vide ou abîmé : un nouveau code est créé', async () => {
    const dossier = await dossierTemporaire();
    await writeFile(path.join(dossier, 'code-admin.txt'), 'ABCD-EF');
    const s = await lancer({ dossierDonnees: dossier });
    assert.match(await codeAdmin(s), /^[A-HJKMNP-Z2-9]{4}(-[A-HJKMNP-Z2-9]{4}){3}$/);
    await creerAdmin(s);
    await s.nettoyer();
  });

  it('un fichier de code traînant alors qu\'un admin existe est supprimé au démarrage', async () => {
    let s = await lancer();
    await creerAdmin(s);
    await s.arreter();
    const fichier = path.join(s.dossier, 'code-admin.txt');
    await writeFile(fichier, 'ABCD-EFGH-JKMN-PQRS\n');
    s = await lancer({ dossierDonnees: s.dossier });
    assert.equal(await existe(fichier), false);
    const r = await s.api('POST', '/api/inscription', {
      corps: { code: 'ABCD-EFGH-JKMN-PQRS', identifiant: 'pirate', nom: 'Pirate', motDePasse: MDP },
    });
    assert.equal(r.statut, 403);
    await s.nettoyer();
  });
});

describe('inscription sur invitation', () => {
  let s;
  let admin;
  before(async () => {
    s = await lancer({ essaisMax: 1000 });
    admin = await creerAdmin(s);
  });
  after(() => s.nettoyer());

  it('champs invalides : 400 avec le nom du champ', async () => {
    const code = await inviter(s, admin);
    const bon = { code, identifiant: 'lea', nom: 'Léa', motDePasse: MDP };
    const cas = [
      ['code', { code: undefined }],
      ['code', { code: '' }],
      ['code', { code: 42 }],
      ['identifiant', { identifiant: 'ab' }],
      ['identifiant', { identifiant: 'a'.repeat(21) }],
      ['identifiant', { identifiant: 'léa' }],
      ['identifiant', { identifiant: 'le a' }],
      ['identifiant', { identifiant: 'lea/..' }],
      ['identifiant', { identifiant: 'lea@x' }],
      ['identifiant', { identifiant: undefined }],
      ['identifiant', { identifiant: 123 }],
      ['nom', { nom: '' }],
      ['nom', { nom: '   ' }],
      ['nom', { nom: 'x'.repeat(41) }],
      ['nom', { nom: undefined }],
      ['nom', { nom: 'a\u0000b' }],
      ['nom', { nom: ['x'] }],
      ['motDePasse', { motDePasse: '1234567' }],
      ['motDePasse', { motDePasse: 'x'.repeat(201) }],
      ['motDePasse', { motDePasse: undefined }],
      ['motDePasse', { motDePasse: 12345678 }],
    ];
    for (const [champ, modif] of cas) {
      const r = await s.api('POST', '/api/inscription', { corps: { ...bon, ...modif } });
      assert.equal(r.statut, 400, JSON.stringify(modif));
      assert.equal(r.corps.code, 'champ_invalide');
      assert.equal(r.corps.champ, champ, JSON.stringify(modif));
    }
    // Rien n'a été créé et l'invitation n'a pas été consommée.
    const r = await s.api('POST', '/api/inscription', { corps: bon });
    assert.equal(r.statut, 201);
    assert.equal(r.corps.moi.role, 'membre');
    assert.deepEqual(Object.keys(r.corps).sort(), ['jeton', 'moi']);
    assert.match(r.corps.jeton, /^[A-Za-z0-9_-]{43}$/);
  });

  it('limites exactes acceptées : identifiant 3 et 20 caractères, mot de passe 8 et 200', async () => {
    for (const [identifiant, motDePasse] of [['a.b', '12345678'], ['a-b_c.d-e_f.g-h_i.j0', 'x'.repeat(200)]]) {
      const code = await inviter(s, admin);
      const r = await s.api('POST', '/api/inscription', { corps: { code, identifiant, nom: 'x'.repeat(40), motDePasse } });
      assert.equal(r.statut, 201, identifiant);
      const c = await s.api('POST', '/api/connexion', { corps: { identifiant, motDePasse } });
      assert.equal(c.statut, 200);
    }
  });

  it('identifiant mis en minuscules ; doublon refusé quelle que soit la casse', async () => {
    const r = await s.api('POST', '/api/inscription', {
      corps: { code: await inviter(s, admin), identifiant: '  Marc.D ', nom: 'Marc', motDePasse: MDP },
    });
    assert.equal(r.statut, 201);
    assert.equal(r.corps.moi.identifiant, 'marc.d');
    const code = await inviter(s, admin);
    const r2 = await s.api('POST', '/api/inscription', {
      corps: { code, identifiant: 'MARC.D', nom: 'Autre Marc', motDePasse: MDP },
    });
    assert.equal(r2.statut, 409);
    assert.equal(r2.corps.code, 'identifiant_pris');
    // L'invitation n'a pas été consommée par l'échec.
    const r3 = await s.api('POST', '/api/inscription', {
      corps: { code, identifiant: 'marc2', nom: 'Autre Marc', motDePasse: MDP },
    });
    assert.equal(r3.statut, 201);
  });

  it('sans code valable, on n\'apprend pas si un identifiant existe', async () => {
    const r = await s.api('POST', '/api/inscription', {
      corps: { code: 'ZZZZ-ZZZZ-ZZZZ', identifiant: 'chef', nom: 'x', motDePasse: MDP },
    });
    assert.equal(r.statut, 403);
    assert.equal(r.corps.code, 'code_invalide');
  });

  it('invitation à usage unique : la deuxième fois est refusée', async () => {
    const code = await inviter(s, admin);
    const a = await s.api('POST', '/api/inscription', { corps: { code, identifiant: 'un1', nom: 'Un', motDePasse: MDP } });
    assert.equal(a.statut, 201);
    const b = await s.api('POST', '/api/inscription', { corps: { code, identifiant: 'deux2', nom: 'Deux', motDePasse: MDP } });
    assert.equal(b.statut, 403);
    assert.equal(b.corps.code, 'code_epuise');
  });

  it('invitation à plusieurs utilisations, y compris en même temps', async () => {
    const code = await inviter(s, admin, { utilisations: 3 });
    const essais = await Promise.all(
      ['multi1', 'multi2', 'multi3', 'multi4', 'multi5'].map((identifiant) =>
        s.api('POST', '/api/inscription', { corps: { code, identifiant, nom: identifiant, motDePasse: MDP } }),
      ),
    );
    assert.deepEqual(essais.map((r) => r.statut).sort(), [201, 201, 201, 403, 403]);
    const liste = await s.api('GET', '/api/admin/invitations', { jeton: admin });
    const inv = liste.corps.invitations.find((i) => i.code === code);
    assert.equal(inv.utilisees, 3);
    assert.equal(inv.etat, 'epuisee');
    assert.equal(inv.utiliseePar.length, 3);
  });

  it('invitation expirée', async () => {
    const code = await inviter(s, admin, { joursValidite: 2 });
    s.horloge.t += 2 * JOUR + 1000;
    const r = await s.api('POST', '/api/inscription', { corps: { code, identifiant: 'tard', nom: 'Tard', motDePasse: MDP } });
    assert.equal(r.statut, 403);
    assert.equal(r.corps.code, 'code_expire');
    assert.match(r.corps.erreur, /expiré/);
  });

  it('invitation supprimée par un admin', async () => {
    const code = await inviter(s, admin);
    const d = await s.api('DELETE', `/api/admin/invitations/${code}`, { jeton: admin });
    assert.equal(d.statut, 200);
    const r = await s.api('POST', '/api/inscription', { corps: { code, identifiant: 'revoque', nom: 'x', motDePasse: MDP } });
    assert.equal(r.statut, 403);
    assert.equal(r.corps.code, 'code_invalide');
  });

  it('identifiants piégeux (« __proto__ », « constructor ») traités comme des identifiants ordinaires', async () => {
    for (const identifiant of ['__proto__', 'constructor', 'to-string', '...']) {
      const jeton = await inscrire(s, admin, identifiant, 'Piège');
      const moi = await s.api('GET', '/api/moi', { jeton });
      assert.equal(moi.corps.moi.identifiant, identifiant);
      assert.equal(moi.corps.moi.role, 'membre');
      const profil = await s.api('GET', `/api/membres/${encodeURIComponent(identifiant)}`, { jeton });
      assert.equal(profil.statut, 200, identifiant);
    }
    const membres = await s.api('GET', '/api/membres', { jeton: admin });
    assert.ok(membres.corps.membres.some((m) => m.identifiant === '__proto__'));
    assert.equal({}.role, undefined, 'aucune pollution de Object.prototype');
  });
});

describe('connexion et sessions', () => {
  let s;
  let admin;
  before(async () => {
    s = await lancer({ essaisMax: 1000 });
    admin = await creerAdmin(s);
    await inscrire(s, admin, 'lea', 'Léa');
  });
  after(() => s.nettoyer());

  it('mauvais mot de passe et identifiant inconnu : même réponse 401', async () => {
    const a = await s.api('POST', '/api/connexion', { corps: { identifiant: 'lea', motDePasse: 'pas-le-bon-mdp' } });
    const b = await s.api('POST', '/api/connexion', { corps: { identifiant: 'personne', motDePasse: 'pas-le-bon-mdp' } });
    const c = await s.api('POST', '/api/connexion', { corps: { identifiant: 'pas valide !', motDePasse: 'pas-le-bon-mdp' } });
    for (const r of [a, b, c]) {
      assert.equal(r.statut, 401);
      assert.deepEqual(r.corps, a.corps);
    }
    assert.equal(a.corps.code, 'identifiants_incorrects');
  });

  it('champs manquants : 400', async () => {
    for (const corps of [{}, { identifiant: 'lea' }, { motDePasse: MDP }, { identifiant: 5, motDePasse: MDP }, { identifiant: 'lea', motDePasse: ['x'] }]) {
      const r = await s.api('POST', '/api/connexion', { corps });
      assert.equal(r.statut, 400, JSON.stringify(corps));
    }
  });

  it('connexion réussie (casse de l\'identifiant indifférente), puis GET /api/moi', async () => {
    const r = await s.api('POST', '/api/connexion', { corps: { identifiant: ' LEA ', motDePasse: MDP } });
    assert.equal(r.statut, 200);
    assert.match(r.corps.jeton, /^[A-Za-z0-9_-]{43}$/);
    assert.deepEqual(Object.keys(r.corps.moi).sort(), ['avatar', 'avatarV', 'bio', 'courriel', 'cree', 'identifiant', 'lieu', 'nom', 'role']);
    const moi = await s.api('GET', '/api/moi', { jeton: r.corps.jeton });
    assert.equal(moi.statut, 200);
    assert.deepEqual(moi.corps.moi, r.corps.moi);
    assert.equal(moi.corps.moi.nom, 'Léa');
  });

  it('le jeton n\'est enregistré que sous forme d\'empreinte sha256', async () => {
    const jeton = await connecter(s, 'lea');
    const texte = await readFile(path.join(s.dossier, 'base.json'), 'utf8');
    assert.ok(!texte.includes(jeton), 'jeton en clair dans base.json');
    assert.ok(texte.includes(crypto.createHash('sha256').update(jeton).digest('hex')));
    assert.ok(!texte.includes(MDP), 'mot de passe en clair dans base.json');
    const u = JSON.parse(texte).utilisateurs.find((x) => x.identifiant === 'lea');
    assert.equal(Buffer.from(u.mdp.sel, 'base64').length, 16);
    assert.equal(Buffer.from(u.mdp.hache, 'base64').length, 64);
    const chef = JSON.parse(texte).utilisateurs.find((x) => x.identifiant === 'chef');
    assert.notEqual(u.mdp.sel, chef.mdp.sel, 'un sel différent par utilisateur');
    assert.notEqual(u.mdp.hache, chef.mdp.hache, 'même mot de passe, hachés différents');
  });

  it('sans jeton, jeton bidon, mauvais format : 401', async () => {
    const jeton = await connecter(s, 'lea');
    const cas = [
      {},
      { Authorization: 'Bearer' },
      { Authorization: 'Bearer ' + 'A'.repeat(43) },
      { Authorization: 'Bearer court' },
      { Authorization: `Basic ${jeton}` },
      { Authorization: jeton },
      { Authorization: `Bearer ${jeton}x` },
    ];
    for (const enTetes of cas) {
      const r = await s.api('GET', '/api/moi', { enTetes });
      assert.equal(r.statut, 401, JSON.stringify(enTetes));
      assert.equal(r.corps.code, 'non_connecte');
    }
    // Le jeton dans l'adresse n'est accepté que pour les images.
    const r = await s.api('GET', `/api/moi?jeton=${jeton}`);
    assert.equal(r.statut, 401);
    for (const chemin of ['/api/sorties', '/api/membres', '/api/afaire', '/api/admin/membres', '/api/admin/resume']) {
      assert.equal((await s.api('GET', chemin)).statut, 401, chemin);
    }
  });

  it('déconnexion : ce jeton ne marche plus, les autres sessions si', async () => {
    const a = await connecter(s, 'lea');
    const b = await connecter(s, 'lea');
    const d = await s.api('POST', '/api/deconnexion', { jeton: a });
    assert.equal(d.statut, 200);
    assert.deepEqual(d.corps, { ok: true });
    assert.equal((await s.api('GET', '/api/moi', { jeton: a })).statut, 401);
    assert.equal((await s.api('GET', '/api/moi', { jeton: b })).statut, 200);
    assert.equal((await s.api('POST', '/api/deconnexion', { jeton: a })).statut, 401);
  });

  it('session : 90 jours, prolongée quand on s\'en sert, une écriture par jour au plus', async () => {
    const jeton = await connecter(s, 'lea');
    const empreinte = crypto.createHash('sha256').update(jeton).digest('hex');
    const session = async () => (await s.lireBase()).sessions.find((x) => x.hache === empreinte);
    const t0 = s.horloge.t;
    assert.equal((await session()).expire, t0 + 90 * JOUR);

    // Dans la même journée : aucune écriture, même après beaucoup de requêtes.
    s.horloge.t = t0 + 23 * 3600_000;
    const ecrituresAvant = s.app.base.ecritures;
    for (let i = 0; i < 5; i++) assert.equal((await s.api('GET', '/api/moi', { jeton })).statut, 200);
    assert.equal(s.app.base.ecritures, ecrituresAvant);
    assert.equal((await session()).vu, t0);

    // Le lendemain : une seule écriture, la session est prolongée.
    s.horloge.t = t0 + 25 * 3600_000;
    await Promise.all([1, 2, 3, 4, 5].map(() => s.api('GET', '/api/moi', { jeton })));
    assert.equal(s.app.base.ecritures, ecrituresAvant + 1);
    assert.equal((await session()).vu, s.horloge.t);
    assert.equal((await session()).expire, s.horloge.t + 90 * JOUR);

    // Utilisée au jour 80, elle vit encore au jour 160…
    s.horloge.t = t0 + 80 * JOUR;
    assert.equal((await s.api('GET', '/api/moi', { jeton })).statut, 200);
    s.horloge.t = t0 + 160 * JOUR;
    assert.equal((await s.api('GET', '/api/moi', { jeton })).statut, 200);
    // … mais 91 jours sans s'en servir, c'est fini.
    s.horloge.t += 91 * JOUR;
    const r = await s.api('GET', '/api/moi', { jeton });
    assert.equal(r.statut, 401);
    assert.equal(r.corps.code, 'non_connecte');
    // Une nouvelle connexion fait le ménage des sessions expirées.
    await connecter(s, 'lea');
    assert.equal(await session(), undefined);
    admin = await connecter(s, 'chef'); // la session de l'admin a expiré elle aussi : on en rouvre une pour la suite
  });

  it('PUT /api/moi : nom, bio, lieu', async () => {
    const jeton = await connecter(s, 'lea');
    const r = await s.api('PUT', '/api/moi', { jeton, corps: { nom: '  Léa B. ', bio: 'Ski de rando\net fondue', lieu: 'Chamonix' } });
    assert.equal(r.statut, 200);
    assert.equal(r.corps.moi.nom, 'Léa B.');
    assert.equal(r.corps.moi.bio, 'Ski de rando\net fondue');
    assert.equal(r.corps.moi.lieu, 'Chamonix');
    // null ou chaîne vide efface.
    const r2 = await s.api('PUT', '/api/moi', { jeton, corps: { bio: null, lieu: '' } });
    assert.equal(r2.corps.moi.bio, null);
    assert.equal(r2.corps.moi.lieu, null);
    assert.equal(r2.corps.moi.nom, 'Léa B.');
    const cas = [
      ['nom', { nom: '' }], ['nom', { nom: 'x'.repeat(41) }], ['nom', { nom: null }], ['nom', { nom: 5 }],
      ['bio', { bio: 'x'.repeat(301) }], ['bio', { bio: 5 }],
      ['lieu', { lieu: 'x'.repeat(61) }], ['lieu', { lieu: {} }],
    ];
    for (const [champ, corps] of cas) {
      const e = await s.api('PUT', '/api/moi', { jeton, corps });
      assert.equal(e.statut, 400, JSON.stringify(corps));
      assert.equal(e.corps.champ, champ);
    }
    assert.equal((await s.api('PUT', '/api/moi', { jeton, corps: { bio: 'x'.repeat(300), lieu: 'y'.repeat(60) } })).statut, 200);
    const vide = await s.api('PUT', '/api/moi', { jeton, corps: {} });
    assert.equal(vide.statut, 400);
    assert.equal(vide.corps.code, 'rien_a_modifier');
  });

  it('changement de mot de passe : exige l\'actuel et déconnecte les autres appareils', async () => {
    const jeton = await inscrire(s, admin, 'paul', 'Paul');
    const autre = await connecter(s, 'paul');
    const nouveau = 'nouveau-mot-de-passe';

    const sans = await s.api('PUT', '/api/moi', { jeton, corps: { nouveauMotDePasse: nouveau } });
    assert.equal(sans.statut, 400);
    assert.equal(sans.corps.champ, 'motDePasseActuel');
    const faux = await s.api('PUT', '/api/moi', { jeton, corps: { motDePasseActuel: 'pas-le-bon', nouveauMotDePasse: nouveau } });
    assert.equal(faux.statut, 403);
    assert.equal(faux.corps.code, 'mot_de_passe_incorrect');
    const court = await s.api('PUT', '/api/moi', { jeton, corps: { motDePasseActuel: MDP, nouveauMotDePasse: 'court' } });
    assert.equal(court.statut, 400);
    assert.equal(court.corps.champ, 'nouveauMotDePasse');
    assert.equal((await s.api('GET', '/api/moi', { jeton: autre })).statut, 200, 'rien n\'a changé après les échecs');

    const ok = await s.api('PUT', '/api/moi', { jeton, corps: { motDePasseActuel: MDP, nouveauMotDePasse: nouveau, nom: 'Paulo' } });
    assert.equal(ok.statut, 200);
    assert.equal(ok.corps.moi.nom, 'Paulo');
    assert.equal((await s.api('GET', '/api/moi', { jeton })).statut, 200, 'la session courante reste valable');
    assert.equal((await s.api('GET', '/api/moi', { jeton: autre })).statut, 401, 'les autres sessions sont fermées');
    assert.equal((await s.api('POST', '/api/connexion', { corps: { identifiant: 'paul', motDePasse: MDP } })).statut, 401);
    assert.equal((await s.api('POST', '/api/connexion', { corps: { identifiant: 'paul', motDePasse: nouveau } })).statut, 200);
  });

  it('pas plus de 20 sessions par compte : les plus anciennes sont fermées', async () => {
    await inscrire(s, admin, 'multi', 'Multi');
    const premier = await connecter(s, 'multi');
    for (let i = 0; i < 20; i++) {
      s.horloge.t += 1000;
      await connecter(s, 'multi');
    }
    assert.equal((await s.api('GET', '/api/moi', { jeton: premier })).statut, 401);
    const base = await s.lireBase();
    assert.equal(base.sessions.filter((x) => x.identifiant === 'multi').length, 20);
  });
});

describe('réglage normal du calcul des mots de passe (scrypt N=32768)', () => {
  it('inscription puis connexion avec le coût par défaut', async () => {
    const s = await lancer({ coutScrypt: undefined });
    await creerAdmin(s);
    const u = (await s.lireBase()).utilisateurs[0];
    assert.deepEqual([u.mdp.N, u.mdp.r, u.mdp.p], [32768, 8, 1]);
    assert.equal((await s.api('POST', '/api/connexion', { corps: { identifiant: 'chef', motDePasse: MDP } })).statut, 200);
    assert.equal((await s.api('POST', '/api/connexion', { corps: { identifiant: 'chef', motDePasse: MDP + 'x' } })).statut, 401);
    await s.nettoyer();
  });
});

describe('limitation des essais', () => {
  const ip = (n) => ({ 'X-Forwarded-For': `203.0.113.${n}` });

  it('10 échecs depuis la même adresse : 429 avec le délai, puis de nouveau possible après 15 minutes', async () => {
    const s = await lancer();
    await creerAdmin(s);
    for (let i = 0; i < 10; i++) {
      const r = await s.api('POST', '/api/connexion', { corps: { identifiant: `inconnu${i}`, motDePasse: 'mauvais-mdp' } });
      assert.equal(r.statut, 401, `essai ${i + 1}`);
    }
    // Même le bon mot de passe est refusé pendant le blocage.
    const r = await s.api('POST', '/api/connexion', { corps: { identifiant: 'chef', motDePasse: MDP } });
    assert.equal(r.statut, 429);
    assert.equal(r.corps.code, 'trop_d_essais');
    assert.equal(r.corps.erreur, "Trop d'essais. Réessayez dans 15 minutes.");
    assert.equal(r.corps.reessayerDans, 900);
    assert.equal(r.enTetes.get('retry-after'), '900');

    s.horloge.t += 10 * 60_000;
    const r2 = await s.api('POST', '/api/connexion', { corps: { identifiant: 'chef', motDePasse: MDP } });
    assert.equal(r2.statut, 429);
    assert.equal(r2.corps.erreur, "Trop d'essais. Réessayez dans 5 minutes.");

    s.horloge.t += 5 * 60_000 + 1000;
    const r3 = await s.api('POST', '/api/connexion', { corps: { identifiant: 'chef', motDePasse: MDP } });
    assert.equal(r3.statut, 200);
    await s.nettoyer();
  });

  it('par identifiant : 10 échecs depuis des adresses différentes bloquent ce compte, pas les autres', async () => {
    const s = await lancer({ proxy: true });
    const admin = await creerAdmin(s);
    await inscrire(s, admin, 'lea');
    for (let i = 0; i < 10; i++) {
      const r = await s.api('POST', '/api/connexion', { corps: { identifiant: 'Lea', motDePasse: 'mauvais-mdp' }, enTetes: ip(i) });
      assert.equal(r.statut, 401);
    }
    const bloque = await s.api('POST', '/api/connexion', { corps: { identifiant: 'lea', motDePasse: MDP }, enTetes: ip(100) });
    assert.equal(bloque.statut, 429);
    const autre = await s.api('POST', '/api/connexion', { corps: { identifiant: 'chef', motDePasse: MDP }, enTetes: ip(100) });
    assert.equal(autre.statut, 200);
    await s.nettoyer();
  });

  it('par adresse : avec PROXY, on suit X-Forwarded-For (dernier élément) ; sans, on l\'ignore', async () => {
    const s = await lancer({ proxy: true });
    await creerAdmin(s);
    for (let i = 0; i < 10; i++) {
      // Le client peut mettre ce qu'il veut au début : seul le dernier élément (ajouté par le proxy) compte.
      const r = await s.api('POST', '/api/connexion', {
        corps: { identifiant: `inconnu${i}`, motDePasse: 'mauvais-mdp' },
        enTetes: { 'X-Forwarded-For': `10.9.8.${i}, 198.51.100.7` },
      });
      assert.equal(r.statut, 401);
    }
    const memeIp = await s.api('POST', '/api/connexion', { corps: { identifiant: 'chef', motDePasse: MDP }, enTetes: { 'X-Forwarded-For': '198.51.100.7' } });
    assert.equal(memeIp.statut, 429);
    const autreIp = await s.api('POST', '/api/connexion', { corps: { identifiant: 'chef', motDePasse: MDP }, enTetes: ip(9) });
    assert.equal(autreIp.statut, 200);
    await s.nettoyer();

    const direct = await lancer(); // sans PROXY : l'en-tête est ignoré, tout le monde a l'adresse de la connexion
    await creerAdmin(direct);
    for (let i = 0; i < 10; i++) {
      await direct.api('POST', '/api/connexion', { corps: { identifiant: `inconnu${i}`, motDePasse: 'mauvais-mdp' }, enTetes: ip(i) });
    }
    const r = await direct.api('POST', '/api/connexion', { corps: { identifiant: 'chef', motDePasse: MDP }, enTetes: ip(200) });
    assert.equal(r.statut, 429);
    await direct.nettoyer();
  });

  it('des essais lancés en même temps ne contournent pas la limite', async () => {
    const s = await lancer();
    await creerAdmin(s);
    const essais = await Promise.all(
      Array.from({ length: 30 }, () =>
        s.api('POST', '/api/connexion', { corps: { identifiant: 'chef', motDePasse: 'mauvais-mdp' } }),
      ),
    );
    const statuts = essais.map((r) => r.statut);
    assert.equal(statuts.filter((x) => x === 401).length, 10);
    assert.equal(statuts.filter((x) => x === 429).length, 20);
    await s.nettoyer();
  });

  it('une connexion réussie remet à zéro le compteur de l\'identifiant', async () => {
    const s = await lancer({ proxy: true });
    await creerAdmin(s);
    let n = 0;
    for (let tour = 0; tour < 3; tour++) {
      for (let i = 0; i < 9; i++) {
        const r = await s.api('POST', '/api/connexion', { corps: { identifiant: 'chef', motDePasse: 'mauvais-mdp' }, enTetes: ip(n++) });
        assert.equal(r.statut, 401);
      }
      const ok = await s.api('POST', '/api/connexion', { corps: { identifiant: 'chef', motDePasse: MDP }, enTetes: ip(n++) });
      assert.equal(ok.statut, 200, `tour ${tour}`);
    }
    await s.nettoyer();
  });

  it('inscription : 10 mauvais codes bloquent l\'adresse, même avec un bon code ensuite', async () => {
    const s = await lancer();
    const code = await codeAdmin(s);
    for (let i = 0; i < 10; i++) {
      const r = await s.api('POST', '/api/inscription', {
        corps: { code: `AAAA-BBBB-CC${String(i).padStart(2, '2')}`, identifiant: 'pirate', nom: 'x', motDePasse: MDP },
      });
      assert.equal(r.statut, 403, `essai ${i + 1}`);
    }
    const r = await s.api('POST', '/api/inscription', { corps: { code, identifiant: 'chef', nom: 'Chef', motDePasse: MDP } });
    assert.equal(r.statut, 429);
    assert.match(r.corps.erreur, /Réessayez dans 15 minutes/);
    s.horloge.t += 15 * 60_000 + 1000;
    const r2 = await s.api('POST', '/api/inscription', { corps: { code, identifiant: 'chef', nom: 'Chef', motDePasse: MDP } });
    assert.equal(r2.statut, 201);
    await s.nettoyer();
  });

  it('les erreurs de saisie (hors code) ne comptent pas comme des essais', async () => {
    const s = await lancer();
    const code = await codeAdmin(s);
    for (let i = 0; i < 15; i++) {
      const r = await s.api('POST', '/api/inscription', { corps: { code, identifiant: 'x', nom: 'x', motDePasse: MDP } });
      assert.equal(r.statut, 400);
    }
    const r = await s.api('POST', '/api/inscription', { corps: { code, identifiant: 'chef', nom: 'Chef', motDePasse: MDP } });
    assert.equal(r.statut, 201);
    await s.nettoyer();
  });

  it('changement de mot de passe : les mauvais « mot de passe actuel » sont limités aussi', async () => {
    const s = await lancer();
    const jeton = await creerAdmin(s);
    for (let i = 0; i < 10; i++) {
      const r = await s.api('PUT', '/api/moi', { jeton, corps: { motDePasseActuel: 'mauvais-mdp', nouveauMotDePasse: 'nouveau-mdp-1' } });
      assert.equal(r.statut, 403);
    }
    const r = await s.api('PUT', '/api/moi', { jeton, corps: { motDePasseActuel: MDP, nouveauMotDePasse: 'nouveau-mdp-1' } });
    assert.equal(r.statut, 429);
    await s.nettoyer();
  });
});

describe('compte désactivé', () => {
  it('ne peut plus se connecter, ses sessions s\'arrêtent ; réactivé, il peut se reconnecter', async () => {
    const s = await lancer();
    const admin = await creerAdmin(s);
    const lea = await inscrire(s, admin, 'lea', 'Léa');
    const lea2 = await connecter(s, 'lea');
    assert.equal((await s.api('GET', '/api/moi', { jeton: lea })).statut, 200);

    const d = await s.api('PUT', '/api/admin/membres/lea', { jeton: admin, corps: { actif: false } });
    assert.equal(d.statut, 200);
    assert.equal(d.corps.membre.actif, false);

    for (const jeton of [lea, lea2]) {
      for (const [methode, chemin] of [['GET', '/api/moi'], ['GET', '/api/sorties'], ['POST', '/api/deconnexion']]) {
        const r = await s.api(methode, chemin, { jeton });
        assert.equal(r.statut, 401, `${methode} ${chemin}`);
      }
    }
    const c = await s.api('POST', '/api/connexion', { corps: { identifiant: 'lea', motDePasse: MDP } });
    assert.equal(c.statut, 403);
    assert.equal(c.corps.code, 'compte_desactive');
    // Avec un mauvais mot de passe, on n'apprend pas que le compte est désactivé.
    const c2 = await s.api('POST', '/api/connexion', { corps: { identifiant: 'lea', motDePasse: 'mauvais-mdp' } });
    assert.equal(c2.statut, 401);
    // Absente de la liste des membres.
    const membres = await s.api('GET', '/api/membres', { jeton: admin });
    assert.ok(!membres.corps.membres.some((m) => m.identifiant === 'lea'));

    const a = await s.api('PUT', '/api/admin/membres/lea', { jeton: admin, corps: { actif: true } });
    assert.equal(a.corps.membre.actif, true);
    assert.equal((await s.api('GET', '/api/moi', { jeton: lea })).statut, 401, 'les anciennes sessions restent fermées');
    const jeton = await connecter(s, 'lea');
    assert.equal((await s.api('GET', '/api/moi', { jeton })).statut, 200);
    await s.nettoyer();
  });
});
