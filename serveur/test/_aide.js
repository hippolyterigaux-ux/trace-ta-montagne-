// Outils communs aux tests : démarre le VRAI serveur sur un port libre, avec un dossier de données
// temporaire et une horloge que les tests peuvent avancer.
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import { creerServeur } from '../serveur.js';

export const JOUR = 86_400_000;
export const MDP = 'neige-poudreuse-42';

export function dossierTemporaire(prefixe = 'potes-test-') {
  return mkdtemp(path.join(os.tmpdir(), prefixe));
}

// options : celles de creerServeur, plus `horloge` ({ t }) et `dossierDonnees` pour réutiliser un dossier.
export async function lancer(options = {}) {
  const dossier = options.dossierDonnees ?? (await dossierTemporaire());
  const horloge = options.horloge ?? { t: Date.now() };
  const lignes = options.lignes ?? [];
  const journal = {
    info: (m) => lignes.push(String(m)),
    erreur: (m, e) => lignes.push(`ERREUR ${m} ${e?.message ?? e ?? ''}`),
  };
  const { horloge: _h, lignes: _l, ...reste } = options;
  const app = await creerServeur({
    port: 0,
    coutScrypt: 1024, // calcul des mots de passe allégé pour que les tests restent rapides
    journal,
    maintenant: () => horloge.t,
    ...reste,
    dossierDonnees: dossier,
  });
  await app.demarrer();
  const ctx = {
    app,
    url: app.url,
    dossier,
    horloge,
    lignes,
    api: (methode, chemin, opts) => appel(app.url, methode, chemin, opts),
    arreter: () => app.arreter(),
    async nettoyer() {
      await app.arreter();
      await rm(dossier, { recursive: true, force: true });
    },
    lireBase: async () => JSON.parse(await readFile(path.join(dossier, 'base.json'), 'utf8')),
    jour: (decalage = 0) => new Date(horloge.t + decalage * JOUR).toISOString().slice(0, 10),
  };
  return ctx;
}

// Appel HTTP avec fetch. `corps` objet -> JSON ; Buffer/chaîne -> envoyé tel quel.
// Vérifie au passage, sur TOUTES les réponses, les règles communes (en-têtes de sécurité,
// forme des erreurs, aucun secret dans la réponse).
export async function appel(url, methode, chemin, { jeton, corps, enTetes = {} } = {}) {
  const h = { ...enTetes };
  let body;
  if (corps !== undefined) {
    if (Buffer.isBuffer(corps) || typeof corps === 'string') body = corps;
    else {
      body = JSON.stringify(corps);
      if (!Object.keys(h).some((k) => k.toLowerCase() === 'content-type')) h['Content-Type'] = 'application/json';
    }
  }
  if (jeton) h.Authorization = `Bearer ${jeton}`;
  const rep = await fetch(url + chemin, { method: methode, headers: h, body, redirect: 'manual' });
  const tampon = Buffer.from(await rep.arrayBuffer());
  const type = rep.headers.get('content-type') || '';
  let json = null;
  if (type.startsWith('application/json')) json = JSON.parse(tampon.toString('utf8'));

  assert.equal(rep.headers.get('x-content-type-options'), 'nosniff', `${methode} ${chemin} : nosniff manquant`);
  assert.equal(rep.headers.get('referrer-policy'), 'no-referrer', `${methode} ${chemin} : Referrer-Policy manquant`);
  if (chemin.startsWith('/api')) {
    if (!type.startsWith('image/')) {
      assert.equal(rep.headers.get('cache-control'), 'no-store', `${methode} ${chemin} : no-store manquant`);
    }
    if (rep.status >= 400) {
      assert.ok(json, `${methode} ${chemin} : une erreur doit être en JSON`);
      assert.equal(typeof json.erreur, 'string');
      assert.ok(json.erreur.length > 5, 'message d\'erreur vide');
      assert.match(json.code, /^[a-z_]+$/);
      assert.doesNotMatch(tampon.toString('utf8'), /\bat .+:\d+:\d+|Error:|node:internal/, 'trace technique dans une erreur');
    }
    if (json) {
      // Jamais de mot de passe haché, de sel ni d'empreinte de jeton dans une réponse.
      assert.doesNotMatch(tampon.toString('utf8'), /"(mdp|hache|sel|motDePasse|traceRev|ext|taille)"\s*:/, `${methode} ${chemin} : donnée interne dans la réponse`);
    }
  }
  return { statut: rep.status, corps: json, tampon, enTetes: rep.headers };
}

// Requête HTTP « à la main » : le chemin est envoyé tel quel (fetch, lui, nettoie les « /../ »).
export function requeteBrute(url, { methode = 'GET', chemin, enTetes = {}, corps } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = http.request(
      { host: u.hostname, port: u.port, method: methode, path: chemin, headers: enTetes, agent: false },
      (res) => {
        const morceaux = [];
        res.on('data', (m) => morceaux.push(m));
        res.on('end', () => resolve({ statut: res.statusCode, enTetes: res.headers, corps: Buffer.concat(morceaux) }));
      },
    );
    req.on('error', reject);
    req.end(corps);
  });
}

export async function codeAdmin(ctx) {
  return (await readFile(path.join(ctx.dossier, 'code-admin.txt'), 'utf8')).trim();
}

export async function creerAdmin(ctx, identifiant = 'chef', nom = 'Le Chef') {
  const r = await ctx.api('POST', '/api/inscription', {
    corps: { code: await codeAdmin(ctx), identifiant, nom, motDePasse: MDP },
  });
  assert.equal(r.statut, 201, JSON.stringify(r.corps));
  return r.corps.jeton;
}

export async function inviter(ctx, jetonAdmin, corps = {}) {
  const r = await ctx.api('POST', '/api/admin/invitations', { jeton: jetonAdmin, corps });
  assert.equal(r.statut, 201, JSON.stringify(r.corps));
  return r.corps.code;
}

export async function inscrire(ctx, jetonAdmin, identifiant, nom = identifiant) {
  const code = await inviter(ctx, jetonAdmin);
  const r = await ctx.api('POST', '/api/inscription', { corps: { code, identifiant, nom, motDePasse: MDP } });
  assert.equal(r.statut, 201, JSON.stringify(r.corps));
  return r.corps.jeton;
}

export async function connecter(ctx, identifiant, motDePasse = MDP) {
  const r = await ctx.api('POST', '/api/connexion', { corps: { identifiant, motDePasse } });
  assert.equal(r.statut, 200, JSON.stringify(r.corps));
  return r.corps.jeton;
}

export async function creerSortie(ctx, jeton, extra = {}) {
  const r = await ctx.api('POST', '/api/sorties', {
    jeton,
    corps: { titre: 'Col de la Balme', date: ctx.jour(0), ...extra },
  });
  assert.equal(r.statut, 201, JSON.stringify(r.corps));
  return r.corps.sortie;
}

// Trace en zigzag de n points autour de Chamonix, avec altitude et temps.
export function trace(n, { lat = 45.92, lon = 6.87 } = {}) {
  const points = [];
  for (let i = 0; i < n; i++) {
    points.push([
      lat + i * 0.0001,
      lon + (i % 20 < 10 ? i % 20 : 20 - (i % 20)) * 0.0002,
      1200 + (i % 500),
      1_700_000_000 + i * 5,
    ]);
  }
  return points;
}

// Plus petites « images » acceptables : les bons premiers octets, puis du remplissage.
export function image(type, taille = 64) {
  const entetes = {
    'image/jpeg': [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46],
    'image/png': [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    'image/webp': [0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50],
  };
  const t = Buffer.alloc(taille, 0x2a);
  Buffer.from(entetes[type]).copy(t);
  return t;
}

export async function ajouterPhoto(ctx, jeton, idSortie, { type = 'image/jpeg', taille = 64, requete = '' } = {}) {
  const r = await ctx.api('POST', `/api/sorties/${idSortie}/photos${requete}`, {
    jeton, corps: image(type, taille), enTetes: { 'Content-Type': type },
  });
  assert.equal(r.statut, 201, JSON.stringify(r.corps));
  return r.corps.photo;
}
