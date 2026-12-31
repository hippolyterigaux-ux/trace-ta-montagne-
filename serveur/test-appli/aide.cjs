// Outils communs aux essais de l'application « potes » dans un vrai navigateur :
// lancement du VRAI serveur (node serveur/serveur.js) sur un dossier de données
// neuf, fabrication de traces GPX et de photos, petites vérifications.
//
// Fichiers en .cjs : le dossier serveur/ est en modules ES, et Playwright
// (installé hors du dépôt) se charge avec require().
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const RACINE = path.resolve(__dirname, '..', '..'); // dossier de l'application
const TEMP = process.env.POTES_TEMP || '/tmp/claude-0/s/022827852111/scratchpad/potes-client';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Le navigateur passe par le proxy de la machine pour les tuiles de carte, jamais pour localhost.
const launchOpts = process.env.HTTPS_PROXY ? { proxy: { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' } } : {};
const TELEPHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, locale: 'fr-FR', timezoneId: 'Europe/Paris' };

/** Lance le serveur sur `port` avec un dossier de données neuf. */
// `env` : réglages en plus (INSCRIPTION, SMTP_…).
async function lancerServeur(port, { nom = 'Les potes du Queyras', dossier = null, env = {} } = {}) {
  dossier ||= fs.mkdtempSync(path.join(fs.mkdirSync(TEMP, { recursive: true }) || TEMP, 'donnees-'));
  let journal = '';
  let proc = null;
  async function demarrer() {
    journal = '';
    proc = spawn(process.execPath, [path.join(RACINE, 'serveur', 'serveur.js')], {
      env: { ...process.env, PORT: String(port), DATA_DIR: dossier, APP_DIR: RACINE, NOM: nom, HOST: '127.0.0.1', ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    proc.stdout.on('data', (d) => (journal += d));
    proc.stderr.on('data', (d) => (journal += d));
    for (let i = 0; i < 100; i++) {
      if (/en marche/.test(journal)) return;
      if (proc.exitCode != null) break;
      await sleep(100);
    }
    throw new Error(`Le serveur n'a pas démarré :\n${journal}`);
  }
  async function arreter() {
    if (!proc || proc.exitCode != null) return;
    const fini = new Promise((ok) => proc.once('exit', ok));
    proc.kill('SIGTERM');
    await fini;
  }
  await demarrer();
  return {
    url: `http://localhost:${port}/`,
    dossier,
    demarrer,
    arreter,
    get journal() {
      return journal;
    },
    codeAdmin: () => fs.readFileSync(path.join(dossier, 'code-admin.txt'), 'utf8').trim().split(/\s+/).pop(),
  };
}

/** Appel direct de l'API (pour préparer des données sans passer par l'écran). */
async function api(url, methode, chemin, { jeton, corps, image } = {}) {
  const h = {};
  if (jeton) h.Authorization = `Bearer ${jeton}`;
  let body;
  if (image) {
    body = image;
    h['Content-Type'] = 'image/jpeg';
  } else if (corps !== undefined) {
    body = JSON.stringify(corps);
    h['Content-Type'] = 'application/json';
  }
  const rep = await fetch(new URL(`api${chemin}`, url), { method: methode, headers: h, body });
  const json = await rep.json().catch(() => null);
  if (!rep.ok) throw new Error(`${methode} ${chemin} -> ${rep.status} ${json?.erreur || ''}`);
  return json;
}

// --- Traces : itinéraires réels du Queyras (donnees/queyras.json, © Camptocamp CC BY-SA) ---

function decoder(str) {
  const out = [];
  let i = 0;
  let lat = 0;
  let lon = 0;
  const suivant = () => {
    let r = 0;
    let s = 0;
    let b;
    do {
      b = str.charCodeAt(i++) - 63;
      r |= (b & 0x1f) << s;
      s += 5;
    } while (b >= 0x20);
    return r & 1 ? ~(r >> 1) : r >> 1;
  };
  while (i < str.length) {
    lat += suivant();
    lon += suivant();
    out.push([lat / 1e5, lon / 1e5]);
  }
  return out;
}

let massif = null;
/**
 * Points [lat, lon, altitude, temps (s)] d'une sortie plausible sur l'itinéraire `id` :
 * montée à ~380 m/h puis, si allerRetour, descente par le même chemin, plus rapide.
 */
function traceSortie(id, { depart = '2026-12-28T08:10:00+01:00', allerRetour = true } = {}) {
  massif ||= JSON.parse(fs.readFileSync(path.join(RACINE, 'donnees', 'queyras.json'), 'utf8'));
  const r = massif.routes.find((x) => x.id === id);
  if (!r || !r.z) throw new Error(`Itinéraire ${id} introuvable ou sans altitudes`);
  const montee = decoder(r.p).map(([lat, lon], i) => [lat, lon, r.z[i]]);
  // Toujours de bas en haut : une sortie commence par la montée.
  if (montee[0][2] > montee[montee.length - 1][2] + 100) montee.reverse();
  // Un itinéraire qui revient à son départ est déjà une boucle : pas d'aller-retour.
  const [d0, dn] = [montee[0], montee[montee.length - 1]];
  if (Math.hypot((dn[0] - d0[0]) * 111195, (dn[1] - d0[1]) * 78000) < 400) allerRetour = false;
  const pts = allerRetour ? [...montee, ...montee.slice(0, -1).reverse()] : montee;
  let t = Date.parse(depart) / 1000;
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    if (i > 0) {
      const [la, lo, al] = pts[i - 1];
      const [lb, lob, alb] = pts[i];
      const d = Math.hypot((lb - la) * 111195, (lob - lo) * 111195 * Math.cos((la * Math.PI) / 180));
      const dz = alb - al;
      // Temps du tronçon : le plus lent du plat (4 km/h en montée, 12 en descente) et du vertical.
      const enMontee = !allerRetour || i < montee.length;
      t += Math.max(d / (enMontee ? 1.1 : 3.5), Math.abs(dz) / ((enMontee ? 380 : 1600) / 3600));
      if (allerRetour && i === montee.length) t += 25 * 60; // pause au sommet
    }
    out.push([pts[i][0], pts[i][1], pts[i][2], Math.round(t)]);
  }
  return { nom: r.n, points: out };
}

function ecrireGpx(fichier, nom, points) {
  const esc = (s) => s.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]);
  const corps = points.map(([lat, lon, ele, t]) => `<trkpt lat="${lat}" lon="${lon}"><ele>${ele}</ele>${t ? `<time>${new Date(t * 1000).toISOString()}</time>` : ''}</trkpt>`).join('\n');
  fs.mkdirSync(path.dirname(fichier), { recursive: true });
  fs.writeFileSync(fichier, `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="montre" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>${esc(nom)}</name><trkseg>\n${corps}\n</trkseg></trk></gpx>\n`);
  return fichier;
}

/** Chiffres d'une trace [lat, lon, alt, t] : même règle de dénivelé que l'appli (variations de moins de 5 m ignorées). */
function chiffresTrace(points) {
  let distance = 0;
  let denivele = 0;
  let denivelePerdu = 0;
  let ref = points[0][2];
  let altMax = points[0][2];
  for (let i = 1; i < points.length; i++) {
    const [la, lo] = points[i - 1];
    const [lb, lob, alt] = points[i];
    distance += Math.hypot((lb - la) * 111195, (lob - lo) * 111195 * Math.cos((la * Math.PI) / 180));
    altMax = Math.max(altMax, alt);
    const d = alt - ref;
    if (d >= 5) { denivele += d; ref = alt; } else if (d <= -5) { denivelePerdu -= d; ref = alt; }
  }
  return { distance: Math.round(distance), denivele: Math.round(denivele), denivelePerdu: Math.round(denivelePerdu), altMax: Math.round(altMax), duree: points[points.length - 1][3] - points[0][3] };
}

// --- Photos : paysages de montagne dessinés dans un canvas (aucune image extérieure) ---

/** Écrit dans `dossier` des JPEG `l`×`h` (dégradé de ciel, crêtes, soleil) ; retourne leurs chemins. */
async function fabriquerPhotos(page, dossier, n = 4, l = 2400, h = 1800) {
  fs.mkdirSync(dossier, { recursive: true });
  const fichiers = [];
  for (let k = 0; k < n; k++) {
    const donnees = await page.evaluate(([k, l, h]) => {
      const c = document.createElement('canvas');
      c.width = l;
      c.height = h;
      const g = c.getContext('2d');
      const ciels = [['#0b3d91', '#9fd0ff'], ['#27407a', '#ffd9a8'], ['#1d5fa8', '#e8f3ff'], ['#3a2c6e', '#ffb38a'], ['#0e4a7a', '#cfe9ff']];
      const ciel = g.createLinearGradient(0, 0, 0, h);
      ciel.addColorStop(0, ciels[k % ciels.length][0]);
      ciel.addColorStop(0.75, ciels[k % ciels.length][1]);
      g.fillStyle = ciel;
      g.fillRect(0, 0, l, h);
      g.fillStyle = 'rgba(255,244,214,.95)';
      g.beginPath();
      g.arc(l * (0.2 + 0.15 * k), h * 0.22, h * 0.06, 0, 7);
      g.fill();
      // Trois plans de crêtes, du plus lointain au plus proche.
      let graine = 7 + k * 13;
      const alea = () => ((graine = (graine * 16807) % 2147483647) / 2147483647);
      const plans = [['#b9c8e6', 0.48, 0.16], ['#e9eef7', 0.6, 0.22], ['#ffffff', 0.76, 0.14]];
      for (const [couleur, base, ampl] of plans) {
        g.beginPath();
        g.moveTo(0, h);
        let y = h * base;
        for (let x = 0; x <= l; x += l / 14) {
          y = h * (base - ampl * alea());
          g.lineTo(x, y);
          g.lineTo(x + l / 28, y + h * ampl * 0.5 * alea());
        }
        g.lineTo(l, h);
        g.closePath();
        const neige = g.createLinearGradient(0, h * (base - ampl), 0, h);
        neige.addColorStop(0, couleur);
        neige.addColorStop(1, '#dfe7f5');
        g.fillStyle = neige;
        g.fill();
      }
      // Trace de ski au premier plan.
      g.strokeStyle = 'rgba(120,140,190,.8)';
      g.lineWidth = h / 180;
      g.beginPath();
      g.moveTo(l * 0.1, h);
      g.bezierCurveTo(l * 0.4, h * 0.9, l * 0.3, h * 0.82, l * (0.55 + 0.05 * k), h * 0.74);
      g.stroke();
      return c.toDataURL('image/jpeg', 0.9).split(',')[1];
    }, [k, l, h]);
    const f = path.join(dossier, `photo-${k + 1}.jpg`);
    fs.writeFileSync(f, Buffer.from(donnees, 'base64'));
    fichiers.push(f);
  }
  return fichiers;
}

// --- Vérifications ---

let echecs = 0;
const resultats = [];
function verifier(ok, nom, detail = '') {
  if (!ok) echecs++;
  resultats.push([!!ok, nom]);
  console.log((ok ? 'OK    ' : 'ÉCHEC ') + nom + (detail !== '' && detail != null ? '  → ' + detail : ''));
}
const bilan = () => {
  console.log(`${resultats.length} vérifications, ${echecs} échec(s)`);
  return echecs;
};

/** Relève les erreurs de script d'une page (pas les réponses 4xx attendues ni les coupures de réseau voulues). */
function surveiller(page, nom, erreurs) {
  page.on('pageerror', (e) => erreurs.push(`${nom} PAGEERROR ${e.message}`));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (t.includes('GL Driver')) return; // bruit du navigateur sans carte graphique
    if (/Failed to load resource/.test(t)) return; // réponse 4xx du serveur ou réseau coupé : attendu dans ces essais
    // Carte existante, réseau coupé : une tuile ni enregistrée ni joignable (js/maps.js), signalée par la carte elle-même.
    if (/Failed to fetch/.test(t) && /js\/maps\.js/.test(t)) return;
    erreurs.push(`${nom} console ${t.slice(0, 300)}`);
  });
}

const carteChargee = (page, t = 40000) => page.waitForFunction(() => window.__map && window.__map.loaded() && window.__app, null, { timeout: t });

/** Éléments qui dépassent de l'écran en largeur (dans la page ou l'écran affiché au premier plan). */
function debordements(page) {
  return page.evaluate(() => {
    const l = window.innerWidth;
    const racines = [...document.querySelectorAll('.p-page, .p-feuille')];
    const racine = racines.length ? racines[racines.length - 1] : document.getElementById('potes-ecran').hidden ? document.body : document.getElementById('potes-ecran');
    const out = [];
    for (const e of racine.querySelectorAll('*')) {
      if (e.closest('.p-minicarte, .p-periodes, svg, .maplibregl-map')) continue;
      const r = e.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      if (r.right > l + 1 || r.left < -1) out.push(`${e.tagName.toLowerCase()}.${e.className} [${Math.round(r.left)}..${Math.round(r.right)}] « ${(e.textContent || '').slice(0, 30)} »`);
    }
    return out.slice(0, 8);
  });
}

/**
 * Règles d'interface du téléphone : tout ce qui se touche fait au moins 44 points
 * dans les deux sens et porte un nom lisible par VoiceOver. Retourne les écarts
 * parmi les éléments réellement visibles au premier plan.
 */
function cibles(page) {
  return page.evaluate(() => {
    const out = [];
    for (const e of document.querySelectorAll('button, a[href], input, select, textarea, [role="button"]')) {
      if (e.closest('[hidden]') || e.closest('.maplibregl-ctrl') || e.type === 'file') continue;
      if (e.matches('input[type=checkbox], input[type=radio]') && e.closest('label')) continue; // la ligne entière se touche
      const r = e.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue;
      const dessus = document.elementFromPoint(x, y);
      if (!dessus || !(e === dessus || e.contains(dessus) || dessus.contains(e))) continue; // sous autre chose
      const nom = (e.getAttribute('aria-label') || e.textContent || e.getAttribute('placeholder') || e.closest('label')?.textContent || e.title || '').trim();
      const qui = `${e.tagName.toLowerCase()}.${e.className || e.id} « ${nom.slice(0, 24)} »`;
      // Zone qui répond au doigt : l'élément, ou un pseudo-élément qui l'agrandit.
      let l = r.width;
      let h = r.height;
      for (const ps of ['::before', '::after']) {
        const cs = getComputedStyle(e, ps);
        if (cs.content === 'none' || cs.position !== 'absolute') continue;
        l = Math.max(l, parseFloat(cs.width) || 0);
        h = Math.max(h, parseFloat(cs.height) || 0);
      }
      if (l < 43.5 || h < 43.5) out.push(`${qui} : ${Math.round(l)}×${Math.round(h)}`);
      if (!nom) out.push(`${qui} : sans nom`);
    }
    return [...new Set(out)];
  });
}

module.exports = { chromium, launchOpts, TELEPHONE, RACINE, TEMP, sleep, lancerServeur, api, traceSortie, chiffresTrace, ecrireGpx, fabriquerPhotos, verifier, bilan, surveiller, carteChargee, debordements, cibles };
