// Inscription ouverte avec vérification de l'adresse par courriel, connexion par adresse,
// mot de passe oublié, et envoi SMTP (contre un faux serveur de courriel local).
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import tls from 'node:tls';
import { spawn, execFileSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { lancer, codeAdmin, connecter, dossierTemporaire, MDP } from './_aide.js';
import {
  composerMessage, creerExpediteur, validerReglagesSmtp, validerCourriel, normaliserCodeCourriel, CodesCourriel,
} from '../lib/courriel.js';

const SERVEUR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'serveur.js');

// Serveur en mode « courriel » ; les messages « envoyés » sont rangés dans ctx.boite.
async function lancerCourriel(options = {}) {
  const boite = [];
  const etat = { panne: false };
  const ctx = await lancer({
    inscription: 'courriel',
    envoyerCourriel: async (m) => {
      if (etat.panne) throw new Error('relais en panne');
      boite.push(m);
    },
    ...options,
  });
  ctx.boite = boite;
  ctx.etat = etat;
  // Demande un code et le lit dans le courriel reçu.
  ctx.code = async (courriel, usage = 'inscription') => {
    const avant = boite.length;
    const r = await ctx.api('POST', '/api/courriel/code', { corps: { courriel, usage } });
    assert.equal(r.statut, 200, JSON.stringify(r.corps));
    await new Promise((ok) => setImmediate(ok)); // l'envoi « mot de passe oublié » part en arrière-plan
    if (boite.length === avant) return null;
    return /\b(\d{3}) (\d{3})\b/.exec(boite[boite.length - 1].texte)?.slice(1).join('') ?? null;
  };
  ctx.inscrire = async (courriel, identifiant, extra = {}) => {
    const codeCourriel = await ctx.code(courriel);
    const r = await ctx.api('POST', '/api/inscription', {
      corps: { courriel, codeCourriel, identifiant, nom: identifiant, motDePasse: MDP, ...extra },
    });
    assert.equal(r.statut, 201, JSON.stringify(r.corps));
    return r.corps;
  };
  return ctx;
}

describe('mode courriel : état et réglages', () => {
  it("l'état annonce le mode et s'il manque encore un administrateur", async () => {
    const s = await lancerCourriel({ nom: 'Les chamois' });
    let r = await s.api('GET', '/api/etat');
    assert.deepEqual(r.corps, { ok: true, nom: 'Les chamois', version: '1.0.0', inscription: 'courriel', premierCompte: true });
    await s.inscrire('chef@exemple.fr', 'chef', { code: await codeAdmin(s) });
    r = await s.api('GET', '/api/etat');
    assert.equal(r.corps.premierCompte, false);
    await s.nettoyer();
  });

  it('sans moyen d\'envoyer des courriels, le serveur refuse de démarrer', async () => {
    await assert.rejects(lancer({ inscription: 'courriel' }), /SMTP_HOTE/);
    await assert.rejects(lancer({ inscription: 'ouverte' }), /Mode d'inscription inconnu/);
  });

  it('en mode invitation, les adresses de courriel ne servent pas', async () => {
    const s = await lancer();
    for (const [chemin, corps] of [
      ['/api/courriel/code', { courriel: 'lea@exemple.fr' }],
      ['/api/mot-de-passe/reinitialiser', { courriel: 'lea@exemple.fr', codeCourriel: '123456', motDePasse: MDP }],
    ]) {
      const r = await s.api('POST', chemin, { corps });
      assert.equal(r.statut, 403);
      assert.equal(r.corps.code, 'courriel_inactif');
    }
    const r = await s.api('POST', '/api/inscription', {
      corps: { courriel: 'lea@exemple.fr', codeCourriel: '123456', identifiant: 'lea', nom: 'Léa', motDePasse: MDP },
    });
    assert.equal(r.statut, 400);
    assert.equal(r.corps.champ, 'code');
    await s.nettoyer();
  });
});

describe('inscription par courriel', () => {
  let s;
  before(async () => {
    s = await lancerCourriel({ nom: 'Les chamois' });
  });
  after(() => s.nettoyer());

  it('le premier compte, avec le code administrateur, est administrateur et a une adresse', async () => {
    const r = await s.inscrire('Chef@Exemple.FR', 'chef', { code: await codeAdmin(s) });
    assert.equal(r.moi.role, 'admin');
    assert.equal(r.moi.courriel, 'chef@exemple.fr');
    assert.equal(s.app.codeAdmin, null);
  });

  it("n'importe qui s'inscrit avec une adresse vérifiée, sans invitation", async () => {
    const r0 = await s.api('POST', '/api/courriel/code', { corps: { courriel: ' Lea@Exemple.fr ' } });
    assert.deepEqual(r0.corps, { ok: true, valideMinutes: 15 });
    const message = s.boite.at(-1);
    assert.equal(message.a, 'lea@exemple.fr');
    assert.match(message.sujet, /^\d{6} : votre code pour Les chamois$/);
    const codeCourriel = /(\d{3}) (\d{3})/.exec(message.texte).slice(1).join(' ');
    const r = await s.api('POST', '/api/inscription', {
      corps: { courriel: 'lea@exemple.fr', codeCourriel, identifiant: 'lea', nom: 'Léa', motDePasse: MDP },
    });
    assert.equal(r.statut, 201, JSON.stringify(r.corps));
    assert.equal(r.corps.moi.role, 'membre');
    assert.equal(r.corps.moi.courriel, 'lea@exemple.fr');
    const base = await s.lireBase();
    assert.equal(base.utilisateurs.find((u) => u.identifiant === 'lea').courriel, 'lea@exemple.fr');
    // Le code a servi : il ne permet pas un second compte.
    const encore = await s.api('POST', '/api/inscription', {
      corps: { courriel: 'lea@exemple.fr', codeCourriel, identifiant: 'lea2', nom: 'Léa', motDePasse: MDP },
    });
    assert.equal(encore.statut, 403);
    assert.equal(encore.corps.code, 'code_courriel_invalide');
  });

  it("l'adresse n'est visible que de soi et des administrateurs", async () => {
    const lea = await connecter(s, 'lea');
    const chef = await connecter(s, 'chef');
    for (const chemin of ['/api/membres', '/api/membres/chef', '/api/sorties']) {
      const r = await s.api('GET', chemin, { jeton: lea });
      assert.equal(r.statut, 200);
      assert.doesNotMatch(r.tampon.toString('utf8'), /courriel|exemple\.fr/, chemin);
    }
    const r = await s.api('GET', '/api/admin/membres', { jeton: chef });
    assert.deepEqual(r.corps.membres.map((m) => [m.identifiant, m.courriel]), [
      ['chef', 'chef@exemple.fr'], ['lea', 'lea@exemple.fr'],
    ]);
  });

  it('champs manquants ou incorrects : 400 avec le champ en cause', async () => {
    const bon = { courriel: 'marc@exemple.fr', codeCourriel: '123456', identifiant: 'marc', nom: 'Marc', motDePasse: MDP };
    const cas = [
      ['courriel', { courriel: undefined }], ['courriel', { courriel: '' }], ['courriel', { courriel: 'marc' }],
      ['courriel', { courriel: 'marc@exemple' }], ['courriel', { courriel: 'a b@exemple.fr' }],
      ['courriel', { courriel: 'marc@exemple.fr\r\nBcc: x@y.fr' }], ['courriel', { courriel: '<marc@exemple.fr>' }],
      ['courriel', { courriel: `${'a'.repeat(65)}@exemple.fr` }], ['courriel', { courriel: 42 }],
      ['codeCourriel', { codeCourriel: undefined }], ['codeCourriel', { codeCourriel: '' }], ['codeCourriel', { codeCourriel: 123456 }],
      ['identifiant', { identifiant: 'x' }], ['nom', { nom: '' }], ['motDePasse', { motDePasse: 'court' }],
    ];
    for (const [champ, modif] of cas) {
      const r = await s.api('POST', '/api/inscription', { corps: { ...bon, ...modif } });
      assert.equal(r.statut, 400, `${champ} ${JSON.stringify(modif)}`);
      assert.equal(r.corps.champ, champ, JSON.stringify(modif));
    }
    for (const corps of [{}, { courriel: 'pas-une-adresse' }, { courriel: 'marc@exemple.fr', usage: 'autre' }]) {
      const r = await s.api('POST', '/api/courriel/code', { corps });
      assert.equal(r.statut, 400, JSON.stringify(corps));
    }
  });

  it('mauvais code, code d\'une autre adresse, code expiré : refus', async () => {
    const code = await s.code('marc@exemple.fr');
    const corps = { courriel: 'marc@exemple.fr', identifiant: 'marc', nom: 'Marc', motDePasse: MDP };
    const faux = code === '000000' ? '000001' : '000000';
    for (const [codeCourriel, courriel] of [[faux, 'marc@exemple.fr'], ['abc', 'marc@exemple.fr'], [code, 'autre@exemple.fr']]) {
      const r = await s.api('POST', '/api/inscription', { corps: { ...corps, courriel, codeCourriel } });
      assert.equal(r.statut, 403, codeCourriel);
      assert.equal(r.corps.code, 'code_courriel_invalide');
    }
    s.horloge.t += 15 * 60_000;
    const r = await s.api('POST', '/api/inscription', { corps: { ...corps, codeCourriel: code } });
    assert.equal(r.statut, 403);
    assert.equal((await s.lireBase()).utilisateurs.some((u) => u.identifiant === 'marc'), false);
    s.horloge.t += 60 * 60_000; // la limitation des essais est levée pour la suite
  });

  it('identifiant déjà pris : le même code permet de réessayer avec un autre', async () => {
    const codeCourriel = await s.code('marc@exemple.fr');
    const corps = { courriel: 'marc@exemple.fr', codeCourriel, nom: 'Marc', motDePasse: MDP };
    const pris = await s.api('POST', '/api/inscription', { corps: { ...corps, identifiant: 'lea' } });
    assert.equal(pris.statut, 409);
    assert.equal(pris.corps.code, 'identifiant_pris');
    const r = await s.api('POST', '/api/inscription', { corps: { ...corps, identifiant: 'marc' } });
    assert.equal(r.statut, 201);
  });

  it('adresse déjà inscrite : même réponse, mais le courriel explique et ne contient aucun code', async () => {
    const avant = s.boite.length;
    const r = await s.api('POST', '/api/courriel/code', { corps: { courriel: 'LEA@exemple.fr' } });
    assert.deepEqual(r.corps, { ok: true, valideMinutes: 15 });
    assert.equal(s.boite.length, avant + 1);
    assert.match(s.boite.at(-1).sujet, /déjà un compte/);
    assert.match(s.boite.at(-1).texte, /« lea »/);
    assert.doesNotMatch(s.boite.at(-1).texte, /\d{3} \d{3}/);
    const essai = await s.api('POST', '/api/inscription', {
      corps: { courriel: 'lea@exemple.fr', codeCourriel: '123456', identifiant: 'lea3', nom: 'Léa', motDePasse: MDP },
    });
    assert.equal(essai.statut, 403);
    s.horloge.t += 60 * 60_000;
  });

  it('deux inscriptions en même temps avec la même adresse : un seul compte', async () => {
    const codeCourriel = await s.code('zoe@exemple.fr');
    const essais = await Promise.all(
      ['zoe', 'zoe2', 'zoe3'].map((identifiant) =>
        s.api('POST', '/api/inscription', { corps: { courriel: 'zoe@exemple.fr', codeCourriel, identifiant, nom: 'Zoé', motDePasse: MDP } }),
      ),
    );
    assert.deepEqual(essais.map((r) => r.statut).sort(), [201, 409, 409]);
    assert.ok(essais.filter((r) => r.statut === 409).every((r) => r.corps.code === 'courriel_pris'));
    assert.equal((await s.lireBase()).utilisateurs.filter((u) => u.courriel === 'zoe@exemple.fr').length, 1);
    s.horloge.t += 60 * 60_000;
  });

  it('un code faux saisi avec un code administrateur ou une invitation valable ne crée rien', async () => {
    const chef = await connecter(s, 'chef');
    const inv = (await s.api('POST', '/api/admin/invitations', { jeton: chef, corps: {} })).corps.code;
    const codeCourriel = await s.code('paul@exemple.fr');
    const corps = { courriel: 'paul@exemple.fr', identifiant: 'paul', nom: 'Paul', motDePasse: MDP };
    const faux = await s.api('POST', '/api/inscription', { corps: { ...corps, codeCourriel, code: 'AAAA-BBBB-CCCC' } });
    assert.equal(faux.statut, 403);
    assert.equal(faux.corps.code, 'code_invalide');
    const r = await s.api('POST', '/api/inscription', { corps: { ...corps, codeCourriel, code: inv } });
    assert.equal(r.statut, 201);
    const liste = await s.api('GET', '/api/admin/invitations', { jeton: chef });
    assert.deepEqual(liste.corps.invitations[0].utiliseePar, ['paul']);
    s.horloge.t += 60 * 60_000;
  });
});

describe('codes par courriel : limites', () => {
  it('cinq erreurs sur un code le rendent inutilisable', async () => {
    const s = await lancerCourriel({ essaisMax: 100 });
    const code = await s.code('lea@exemple.fr');
    const corps = { courriel: 'lea@exemple.fr', identifiant: 'lea', nom: 'Léa', motDePasse: MDP };
    const faux = code === '000000' ? '000001' : '000000';
    for (let i = 0; i < 5; i++) {
      assert.equal((await s.api('POST', '/api/inscription', { corps: { ...corps, codeCourriel: faux } })).statut, 403);
    }
    const r = await s.api('POST', '/api/inscription', { corps: { ...corps, codeCourriel: code } });
    assert.equal(r.statut, 403, 'le bon code ne marche plus après cinq erreurs');
    assert.equal((await s.api('POST', '/api/inscription', { corps: { ...corps, codeCourriel: await s.code('lea@exemple.fr') } })).statut, 201);
    await s.nettoyer();
  });

  it('un nouveau code remplace le précédent', async () => {
    const s = await lancerCourriel();
    const premier = await s.code('lea@exemple.fr');
    let second = await s.code('lea@exemple.fr');
    while (second === premier) second = await s.code('lea@exemple.fr');
    const corps = { courriel: 'lea@exemple.fr', identifiant: 'lea', nom: 'Léa', motDePasse: MDP };
    assert.equal((await s.api('POST', '/api/inscription', { corps: { ...corps, codeCourriel: premier } })).statut, 403);
    assert.equal((await s.api('POST', '/api/inscription', { corps: { ...corps, codeCourriel: second } })).statut, 201);
    await s.nettoyer();
  });

  it('demandes de code limitées par adresse et par appareil, puis de nouveau permises', async () => {
    const s = await lancerCourriel({ demandesCodeMax: 3 });
    for (let i = 0; i < 3; i++) {
      assert.equal((await s.api('POST', '/api/courriel/code', { corps: { courriel: `p${i}@exemple.fr` } })).statut, 200);
    }
    const r = await s.api('POST', '/api/courriel/code', { corps: { courriel: 'autre@exemple.fr' } });
    assert.equal(r.statut, 429);
    assert.equal(r.corps.code, 'trop_d_essais');
    assert.equal(r.enTetes.get('retry-after'), '900');
    assert.equal(s.boite.length, 3, 'aucun courriel de plus');
    s.horloge.t += 15 * 60_000;
    assert.equal((await s.api('POST', '/api/courriel/code', { corps: { courriel: 'autre@exemple.fr' } })).statut, 200);
    await s.nettoyer();
  });

  it('plafond quotidien de courriels', async () => {
    const s = await lancerCourriel({ courrielsParJour: 2, demandesCodeMax: 100 });
    for (const a of ['a@exemple.fr', 'b@exemple.fr']) await s.code(a);
    const r = await s.api('POST', '/api/courriel/code', { corps: { courriel: 'c@exemple.fr' } });
    assert.equal(r.statut, 503);
    assert.equal(r.corps.code, 'courriel_indisponible');
    s.horloge.t += 24 * 3_600_000;
    assert.ok(await s.code('c@exemple.fr'));
    await s.nettoyer();
  });

  it("relais de courriel en panne : erreur claire, rien dans le journal qui ressemble à un code", async () => {
    const s = await lancerCourriel();
    s.etat.panne = true;
    const r = await s.api('POST', '/api/courriel/code', { corps: { courriel: 'lea@exemple.fr' } });
    assert.equal(r.statut, 503);
    assert.equal(r.corps.code, 'courriel_indisponible');
    assert.ok(s.lignes.some((l) => l.includes("Envoi du courriel d'inscription impossible")));
    s.etat.panne = false;
    assert.ok(await s.code('lea@exemple.fr'));
    assert.ok(!s.lignes.some((l) => /\b\d{6}\b|\d{3} \d{3}/.test(l)), 'aucun code dans le journal');
    await s.nettoyer();
  });
});

describe('connexion par adresse et mot de passe oublié', () => {
  let s;
  before(async () => {
    s = await lancerCourriel();
    await s.inscrire('chef@exemple.fr', 'chef', { code: await codeAdmin(s) });
    await s.inscrire('lea@exemple.fr', 'lea');
    s.horloge.t += 60 * 60_000;
  });
  after(() => s.nettoyer());

  it("on se connecte avec son adresse comme avec son identifiant", async () => {
    for (const identifiant of ['lea', 'lea@exemple.fr', ' LEA@Exemple.fr ']) {
      const r = await s.api('POST', '/api/connexion', { corps: { identifiant, motDePasse: MDP } });
      assert.equal(r.statut, 200, identifiant);
      assert.equal(r.corps.moi.identifiant, 'lea');
    }
    for (const identifiant of ['inconnu@exemple.fr', 'lea@exemple', 'lea@']) {
      const r = await s.api('POST', '/api/connexion', { corps: { identifiant, motDePasse: MDP } });
      assert.equal(r.statut, 401, identifiant);
      assert.equal(r.corps.code, 'identifiants_incorrects');
    }
    s.horloge.t += 60 * 60_000;
  });

  it("identifiant et adresse partagent la même limite d'essais", async () => {
    const t = await lancerCourriel({ essaisMax: 4 });
    await t.inscrire('lea@exemple.fr', 'lea');
    const essai = (identifiant) => t.api('POST', '/api/connexion', { corps: { identifiant, motDePasse: 'mauvais-mot-de-passe' } });
    for (const id of ['lea', 'lea@exemple.fr', 'lea', 'lea@exemple.fr']) assert.equal((await essai(id)).statut, 401);
    assert.equal((await essai('lea')).statut, 429);
    assert.equal((await essai('lea@exemple.fr')).statut, 429);
    await t.nettoyer();
  });

  it('mot de passe oublié : le code reçu permet d\'en choisir un nouveau et déconnecte partout', async () => {
    const ancien = await connecter(s, 'lea');
    const code = await s.code('lea@exemple.fr', 'mot_de_passe');
    assert.match(s.boite.at(-1).sujet, /changer de mot de passe/);
    // Un code d'inscription ne sert pas ici, et inversement.
    const croise = await s.api('POST', '/api/inscription', {
      corps: { courriel: 'lea@exemple.fr', codeCourriel: code, identifiant: 'lea9', nom: 'Léa', motDePasse: MDP },
    });
    assert.equal(croise.statut, 403);
    const court = await s.api('POST', '/api/mot-de-passe/reinitialiser', {
      corps: { courriel: 'lea@exemple.fr', codeCourriel: code, motDePasse: 'court' },
    });
    assert.equal(court.statut, 400);
    assert.equal(court.corps.champ, 'motDePasse');
    const r = await s.api('POST', '/api/mot-de-passe/reinitialiser', {
      corps: { courriel: 'lea@exemple.fr', codeCourriel: `${code.slice(0, 3)} ${code.slice(3)}`, motDePasse: 'nouveau-mot-de-passe' },
    });
    assert.equal(r.statut, 200, JSON.stringify(r.corps));
    assert.equal(r.corps.moi.identifiant, 'lea');
    assert.equal((await s.api('GET', '/api/moi', { jeton: r.corps.jeton })).statut, 200);
    assert.equal((await s.api('GET', '/api/moi', { jeton: ancien })).statut, 401, "l'ancienne session est fermée");
    assert.equal((await s.api('POST', '/api/connexion', { corps: { identifiant: 'lea', motDePasse: MDP } })).statut, 401);
    await connecter(s, 'lea', 'nouveau-mot-de-passe');
    // Le code ne sert qu'une fois.
    const encore = await s.api('POST', '/api/mot-de-passe/reinitialiser', {
      corps: { courriel: 'lea@exemple.fr', codeCourriel: code, motDePasse: 'encore-un-autre-mdp' },
    });
    assert.equal(encore.statut, 403);
    assert.equal(encore.corps.code, 'code_courriel_invalide');
    s.horloge.t += 60 * 60_000;
  });

  it("adresse sans compte ou compte désactivé : même réponse, aucun courriel", async () => {
    const chef = await connecter(s, 'chef');
    await s.inscrire('marc@exemple.fr', 'marc');
    await s.api('PUT', '/api/admin/membres/marc', { jeton: chef, corps: { actif: false } });
    s.horloge.t += 60 * 60_000;
    const avant = s.boite.length;
    for (const courriel of ['personne@exemple.fr', 'marc@exemple.fr']) {
      const r = await s.api('POST', '/api/courriel/code', { corps: { courriel, usage: 'mot_de_passe' } });
      assert.deepEqual(r.corps, { ok: true, valideMinutes: 15 });
      const essai = await s.api('POST', '/api/mot-de-passe/reinitialiser', {
        corps: { courriel, codeCourriel: '123456', motDePasse: 'nouveau-mot-de-passe' },
      });
      assert.equal(essai.statut, 403);
      assert.equal(essai.corps.code, 'code_courriel_invalide');
    }
    await new Promise((ok) => setImmediate(ok));
    assert.equal(s.boite.length, avant);
  });

  it('les codes ne survivent pas dans base.json', async () => {
    await s.code('nouveau@exemple.fr');
    assert.doesNotMatch(JSON.stringify(await s.lireBase()), /nouveau@exemple\.fr/);
  });
});

// ---------- Unitaires ----------

describe('adresses et codes', () => {
  it('validerCourriel', () => {
    for (const [v, attendu] of [
      ['Lea@Exemple.FR', 'lea@exemple.fr'], ['  prenom.nom+ski@sous.domaine.org ', 'prenom.nom+ski@sous.domaine.org'],
      ['a_b-c%d@x-y.io', 'a_b-c%d@x-y.io'],
    ]) assert.equal(validerCourriel(v), attendu);
    for (const v of [
      '', ' ', 'a', 'a@', '@b.fr', 'a@b', 'a@b.', 'a@.fr', 'a..b@c.fr', '.a@c.fr', 'a.@c.fr', 'a@b..fr', 'a@-b.fr', 'a@b-.fr',
      'a b@c.fr', 'a@b c.fr', 'a@b.fr\nBcc: x@y.fr', '"a"@b.fr', 'a<b@c.fr', 'a>b@c.fr', 'é@c.fr', 'a@é.fr', 'a@b.fr,c@d.fr',
      `${'a'.repeat(250)}@b.fr`, null, undefined, 12, {}, ['a@b.fr'],
    ]) assert.throws(() => validerCourriel(v), (e) => e.code === 'champ_invalide' && e.extra.champ === 'courriel', String(v));
  });

  it('normaliserCodeCourriel', () => {
    assert.equal(normaliserCodeCourriel('123456'), '123456');
    assert.equal(normaliserCodeCourriel(' 123 456 '), '123456');
    assert.equal(normaliserCodeCourriel('123-456'), '123456');
    for (const v of ['12345', '1234567', 'abcdef', '', null, 123456, '１２３４５６', '1'.repeat(40)]) assert.equal(normaliserCodeCourriel(v), null);
  });

  it('CodesCourriel : mémoire bornée', () => {
    const horloge = { t: 0 };
    const codes = new CodesCourriel({ tailleMax: 10, maintenant: () => horloge.t });
    const dernier = {};
    for (let i = 0; i < 50; i++) dernier[i] = codes.creer('inscription', `p${i}@exemple.fr`);
    assert.ok(codes.codes.size <= 10);
    assert.equal(codes.verifier('inscription', 'p49@exemple.fr', dernier[49]), true);
    assert.equal(codes.verifier('inscription', 'p0@exemple.fr', dernier[0]), false);
    assert.equal(codes.verifier('mot_de_passe', 'p49@exemple.fr', dernier[49]), false);
  });
});

describe('composition du message', () => {
  it('en-têtes encodés, corps en base64, aucune ligne trop longue', () => {
    const m = composerMessage({
      de: 'potes@exemple.fr', nomDe: 'Les potes du Queyras — hiver', a: 'lea@exemple.fr',
      sujet: '123456 : votre code pour Les potes du Queyras, édition très très longue à souhait',
      texte: 'Bonjour,\n\nVoici votre code : 123 456\n.\nÀ bientôt.',
      date: new Date(Date.UTC(2026, 11, 31, 17, 0, 0)),
    });
    const [tete, corps] = m.split('\r\n\r\n');
    assert.ok(m.split('\r\n').every((l) => l.length <= 78), 'lignes de 78 caractères au plus');
    assert.doesNotMatch(m, /[^\x00-\x7f]/, 'uniquement de l\'ASCII sur le fil');
    assert.doesNotMatch(m.replace(/\r\n/g, ''), /[\r\n]/, 'aucun retour de ligne isolé');
    assert.match(tete, /^To: <lea@exemple\.fr>$/m);
    assert.match(tete, /^Date: Thu, 31 Dec 2026 17:00:00 \+0000$/m);
    assert.match(tete, /^Message-ID: <[0-9a-f]{32}@exemple\.fr>$/m);
    assert.match(tete, /^Content-Transfer-Encoding: base64$/m);
    const decoder = (s) => s.replace(/\r\n /g, '').replace(/=\?UTF-8\?B\?([^?]+)\?=/g, (_, b) => Buffer.from(b, 'base64').toString('utf8'));
    assert.match(decoder(tete), /^From: Les potes du Queyras — hiver <potes@exemple\.fr>$/m);
    assert.match(decoder(tete), /^Subject: 123456 : votre code pour Les potes du Queyras, édition très très longue à souhait$/m);
    assert.equal(Buffer.from(corps, 'base64').toString('utf8'), 'Bonjour,\r\n\r\nVoici votre code : 123 456\r\n.\r\nÀ bientôt.');
  });

  it('un nom ou un sujet ne peut pas ajouter d\'en-tête', () => {
    const m = composerMessage({
      de: 'potes@exemple.fr', nomDe: 'Potes"\r\nBcc: pirate@exemple.fr', a: 'lea@exemple.fr',
      sujet: 'Bonjour\r\nBcc: pirate@exemple.fr', texte: 'x',
    });
    assert.doesNotMatch(m, /^Bcc:/m);
  });
});

// ---------- Envoi SMTP contre un faux serveur ----------

// Faux serveur SMTP en clair : note le dialogue, accepte tout sauf ce que `refus` demande de refuser.
// `chiffrement` : { mode: 'tls' | 'starttls', cle, cert } pour parler chiffré comme un vrai relais.
function fauxSmtp({ refus = {}, muet = false, auth = 'PLAIN LOGIN', chiffrement = null } = {}) {
  const recu = { commandes: [], messages: [], chiffre: [] };
  const fabrique = chiffrement?.mode === 'tls'
    ? (f) => tls.createServer({ key: chiffrement.cle, cert: chiffrement.cert }, f)
    : (f) => net.createServer(f);
  const serveur = fabrique(function accueillir(prise, dejaChiffre = false) {
    let tampon = '';
    let enDonnees = false;
    let attendLogin = 0;
    if (!muet && !dejaChiffre) prise.write('220 faux.exemple ESMTP\r\n');
    prise.on('error', () => {});
    const surDonnees = (m) => {
      tampon += m.toString('utf8');
      for (;;) {
        if (enDonnees) {
          const fin = tampon.indexOf('\r\n.\r\n');
          if (fin < 0) return;
          recu.messages.push(tampon.slice(0, fin));
          tampon = tampon.slice(fin + 5);
          enDonnees = false;
          prise.write(refus.message ? '554 5.7.1 Message refuse\r\n' : '250 2.0.0 OK\r\n');
          continue;
        }
        const i = tampon.indexOf('\r\n');
        if (i < 0) return;
        const ligne = tampon.slice(0, i);
        tampon = tampon.slice(i + 2);
        if (attendLogin) {
          recu.commandes.push(`(login ${Buffer.from(ligne, 'base64').toString('utf8')})`);
          attendLogin--;
          prise.write(attendLogin ? '334 UGFzc3dvcmQ6\r\n' : refus.auth ? '535 5.7.8 Identifiants refuses\r\n' : '235 2.7.0 OK\r\n');
          continue;
        }
        recu.commandes.push(ligne);
        recu.chiffre.push(prise.encrypted === true);
        const mot = ligne.split(' ')[0].toUpperCase();
        const proposeStarttls = chiffrement?.mode === 'starttls' && !dejaChiffre;
        if (mot === 'EHLO') {
          prise.write(
            `250-faux.exemple\r\n250-SIZE 1000000\r\n${proposeStarttls ? '250-STARTTLS\r\n' : ''}` +
              `${auth && !proposeStarttls ? `250-AUTH ${auth}\r\n` : ''}250 8BITMIME\r\n`,
          );
        } else if (mot === 'STARTTLS' && proposeStarttls) {
          prise.off('data', surDonnees);
          prise.write('220 Allez-y\r\n');
          const chiffree = new tls.TLSSocket(prise, {
            isServer: true, secureContext: tls.createSecureContext({ key: chiffrement.cle, cert: chiffrement.cert }),
          });
          accueillir(chiffree, true);
          return;
        } else if (ligne === 'AUTH LOGIN') {
          attendLogin = 2;
          prise.write('334 VXNlcm5hbWU6\r\n');
        } else if (mot === 'AUTH') prise.write(refus.auth ? '535 5.7.8 Identifiants refuses\r\n' : '235 2.7.0 OK\r\n');
        else if (mot === 'MAIL') prise.write('250 OK\r\n');
        else if (mot === 'RCPT') prise.write(refus.destinataire ? '550-5.1.1 Boite\r\n550 5.1.1 inconnue\r\n' : '250 OK\r\n');
        else if (mot === 'DATA') {
          enDonnees = true;
          prise.write('354 Envoyez\r\n');
        } else if (mot === 'QUIT') prise.end('221 Au revoir\r\n');
        else prise.write('502 Inconnu\r\n');
      }
    };
    prise.on('data', surDonnees);
  });
  return new Promise((resolve) => {
    serveur.listen(0, '127.0.0.1', () => {
      resolve({ recu, port: serveur.address().port, fermer: () => new Promise((ok) => serveur.close(ok)) });
    });
  });
}

const reglagesLocaux = (port, extra = {}) =>
  validerReglagesSmtp({
    hote: '127.0.0.1', port, securite: 'aucune', utilisateur: 'potes@exemple.fr', motDePasse: 'secret de relais',
    nomDe: 'Les potes', ...extra,
  }).reglages;

describe('envoi SMTP', () => {
  it('dialogue complet : identification, enveloppe, message', async () => {
    const f = await fauxSmtp();
    await creerExpediteur(reglagesLocaux(f.port))({ a: 'lea@exemple.fr', sujet: 'Essai', texte: 'Bonjour Léa' });
    await new Promise((ok) => setTimeout(ok, 50));
    assert.match(f.recu.commandes[0], /^EHLO \S+$/);
    assert.equal(f.recu.commandes[1], `AUTH PLAIN ${Buffer.from('\0potes@exemple.fr\0secret de relais').toString('base64')}`);
    assert.deepEqual(f.recu.commandes.slice(2), ['MAIL FROM:<potes@exemple.fr>', 'RCPT TO:<lea@exemple.fr>', 'DATA', 'QUIT']);
    assert.equal(f.recu.messages.length, 1);
    const [tete, corps] = f.recu.messages[0].split('\r\n\r\n');
    assert.match(tete, /^From: "Les potes" <potes@exemple\.fr>$/m);
    assert.match(tete, /^Subject: Essai$/m);
    assert.equal(Buffer.from(corps, 'base64').toString('utf8'), 'Bonjour Léa');
    await f.fermer();
  });

  it('identification LOGIN quand le serveur ne propose que celle-là ; sans identifiants, pas d\'AUTH', async () => {
    const f = await fauxSmtp({ auth: 'LOGIN' });
    await creerExpediteur(reglagesLocaux(f.port))({ a: 'lea@exemple.fr', sujet: 'Essai', texte: 'x' });
    assert.deepEqual(f.recu.commandes.slice(1, 4), ['AUTH LOGIN', '(login potes@exemple.fr)', '(login secret de relais)']);
    await f.fermer();
    const g = await fauxSmtp({ auth: '' });
    const sans = validerReglagesSmtp({ hote: 'localhost', port: g.port, securite: 'aucune', de: 'potes@exemple.fr' }).reglages;
    await creerExpediteur({ ...sans, hote: '127.0.0.1' })({ a: 'lea@exemple.fr', sujet: 'Essai', texte: 'x' });
    assert.ok(!g.recu.commandes.some((c) => c.startsWith('AUTH')));
    assert.equal(g.recu.messages.length, 1);
    await g.fermer();
  });

  it('refus du serveur : erreur qui dit l\'étape, jamais le mot de passe', async () => {
    for (const [refus, etape] of [[{ auth: true }, 'identification'], [{ destinataire: true }, 'destinataire'], [{ message: true }, 'message']]) {
      const f = await fauxSmtp({ refus });
      await assert.rejects(
        creerExpediteur(reglagesLocaux(f.port))({ a: 'lea@exemple.fr', sujet: 'Essai', texte: 'x' }),
        (e) => {
          assert.match(e.message, new RegExp(`« ${etape} »`));
          assert.doesNotMatch(e.message, /secret de relais|c2VjcmV0/);
          return true;
        },
      );
      await f.fermer();
    }
  });

  it('serveur injoignable ou muet : erreur, sans attendre indéfiniment', async () => {
    const f = await fauxSmtp();
    const port = f.port;
    await f.fermer();
    await assert.rejects(creerExpediteur(reglagesLocaux(port))({ a: 'lea@exemple.fr', sujet: 'x', texte: 'x' }), /connexion impossible/);
    const muet = await fauxSmtp({ muet: true });
    const debut = Date.now();
    await assert.rejects(
      creerExpediteur(reglagesLocaux(muet.port), { delaiMs: 200 })({ a: 'lea@exemple.fr', sujet: 'x', texte: 'x' }),
      /délai dépassé/,
    );
    assert.ok(Date.now() - debut < 2000);
    await muet.fermer();
  });

  it('chiffrement exigé : pas de mot de passe envoyé à un serveur sans STARTTLS', async () => {
    const f = await fauxSmtp();
    const r = validerReglagesSmtp({ hote: '127.0.0.1', port: f.port, securite: 'starttls', utilisateur: 'potes@exemple.fr', motDePasse: 'secret de relais' });
    await assert.rejects(creerExpediteur(r.reglages)({ a: 'lea@exemple.fr', sujet: 'x', texte: 'x' }), /STARTTLS/);
    assert.ok(!f.recu.commandes.some((c) => c.startsWith('AUTH')));
    await f.fermer();
  });

  // Certificat de test fabriqué sur place (valable pour « localhost ») ; sans openssl, ces tests sont sautés.
  let certificat = null;
  try {
    const dossier = execFileSync('mktemp', ['-d']).toString().trim();
    execFileSync('openssl', [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=localhost',
      '-addext', 'subjectAltName=DNS:localhost', '-keyout', `${dossier}/cle.pem`, '-out', `${dossier}/cert.pem`,
    ], { stdio: 'ignore' });
    certificat = { cle: readFileSync(`${dossier}/cle.pem`), cert: readFileSync(`${dossier}/cert.pem`) };
    rmSync(dossier, { recursive: true, force: true });
  } catch {}

  for (const mode of ['tls', 'starttls']) {
    it(`connexion chiffrée (${mode}) : tout le dialogue utile passe chiffré, certificat vérifié`, { skip: !certificat }, async () => {
      const f = await fauxSmtp({ chiffrement: { mode, ...certificat } });
      const r = validerReglagesSmtp({
        hote: 'localhost', port: f.port, securite: mode, utilisateur: 'potes@exemple.fr', motDePasse: 'secret de relais',
      });
      // Certificat inconnu : refus, et le mot de passe n'est jamais parti.
      await assert.rejects(creerExpediteur(r.reglages)({ a: 'lea@exemple.fr', sujet: 'x', texte: 'x' }), /connexion impossible/);
      assert.ok(!f.recu.commandes.some((c) => c.startsWith('AUTH')));
      f.recu.commandes.length = 0;
      f.recu.chiffre.length = 0;
      // Certificat reconnu : le message part.
      await creerExpediteur(r.reglages, { optionsTls: { ca: certificat.cert } })({ a: 'lea@exemple.fr', sujet: 'Essai', texte: 'Bonjour' });
      await new Promise((ok) => setTimeout(ok, 50));
      assert.equal(f.recu.messages.length, 1);
      const iAuth = f.recu.commandes.findIndex((c) => c.startsWith('AUTH PLAIN'));
      assert.ok(iAuth >= 0);
      assert.ok(f.recu.chiffre.slice(iAuth).every(Boolean), 'identification et message uniquement sur la connexion chiffrée');
      if (mode === 'starttls') assert.deepEqual(f.recu.commandes.slice(0, 3).map((c) => c.split(' ')[0]), ['EHLO', 'STARTTLS', 'EHLO']);
      await f.fermer();
    });
  }

  it('réglages : valeurs par défaut et erreurs', () => {
    const gmail = validerReglagesSmtp({ hote: 'smtp.gmail.com', utilisateur: 'Moi@gmail.com', motDePasse: 'abcd efgh ijkl mnop' });
    assert.deepEqual([gmail.reglages.port, gmail.reglages.securite, gmail.reglages.de], [465, 'tls', 'moi@gmail.com']);
    assert.equal(validerReglagesSmtp({ hote: 'smtp.exemple.fr', port: '587', de: 'potes@exemple.fr' }).reglages.securite, 'starttls');
    for (const r of [
      {}, { hote: 'smtp.exemple.fr' }, { hote: 'smtp.exemple.fr', port: 'abc', de: 'a@b.fr' },
      { hote: 'smtp.exemple.fr', securite: 'aucune', de: 'a@b.fr' }, { hote: 'smtp.exemple.fr', utilisateur: 'a@b.fr' },
      { hote: 'smtp.exemple.fr', securite: 'ssl', de: 'a@b.fr' },
    ]) assert.ok(validerReglagesSmtp(r).erreurs?.length, JSON.stringify(r));
  });
});

// ---------- Ligne de commande ----------

function executer(args, env) {
  return new Promise((resolve) => {
    const proc = spawn(process.execPath, [SERVEUR, ...args], { env: { PATH: process.env.PATH, ...env } });
    let sortie = '';
    proc.stdout.on('data', (m) => (sortie += m));
    proc.stderr.on('data', (m) => (sortie += m));
    proc.on('close', (code) => resolve({ code, sortie }));
  });
}

describe('ligne de commande', () => {
  it('INSCRIPTION=courriel sans réglages d\'envoi : démarrage refusé avec une phrase claire', async () => {
    const dossier = await dossierTemporaire();
    const r = await executer([], { PORT: '0', DATA_DIR: dossier, INSCRIPTION: 'courriel' });
    assert.equal(r.code, 1);
    assert.match(r.sortie, /Démarrage impossible : SMTP_HOTE est obligatoire/);
    const r2 = await executer([], { PORT: '0', DATA_DIR: dossier, INSCRIPTION: 'libre' });
    assert.match(r2.sortie, /INSCRIPTION invalide/);
  });

  it('--essai-courriel envoie un message avec les réglages SMTP, sans démarrer le serveur', async () => {
    const f = await fauxSmtp();
    const env = {
      SMTP_HOTE: '127.0.0.1', SMTP_PORT: String(f.port), SMTP_SECURITE: 'aucune', SMTP_UTILISATEUR: 'potes@exemple.fr',
      SMTP_MOT_DE_PASSE: 'secret de relais', NOM: 'Les chamois',
    };
    const r = await executer(['--essai-courriel', 'lea@exemple.fr'], env);
    assert.equal(r.code, 0, r.sortie);
    assert.match(r.sortie, /Courriel d'essai envoyé à lea@exemple\.fr/);
    assert.equal(f.recu.messages.length, 1);
    const mauvais = await executer(['--essai-courriel', 'pas-une-adresse'], env);
    assert.equal(mauvais.code, 1);
    await f.fermer();
    const injoignable = await executer(['--essai-courriel', 'lea@exemple.fr'], env);
    assert.equal(injoignable.code, 1);
    assert.match(injoignable.sortie, /Envoi impossible : connexion impossible/);
    assert.doesNotMatch(injoignable.sortie, /secret de relais/);
  });
});
