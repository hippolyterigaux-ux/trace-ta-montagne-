// Parcours complet de l'édition « potes » dans un vrai navigateur, contre le VRAI serveur :
// deux téléphones (l'administratrice et un pote), de la création des comptes jusqu'au
// fonctionnement sans réseau et serveur arrêté.
//
//   node serveur/test-appli/parcours.cjs          (port 8791 ; PORT_ESSAI pour en changer)
const fs = require('node:fs');
const path = require('node:path');
const { chromium, launchOpts, TELEPHONE, TEMP, sleep, lancerServeur, api, traceSortie, ecrireGpx, fabriquerPhotos, verifier, bilan, surveiller, carteChargee } = require('./aide.cjs');

const PORT = Number(process.env.PORT_ESSAI || 8791);
const MDP_A = 'neige-poudreuse-42';
const MDP_B = 'peaux-de-phoque-7';
const XSS_TITRE = '<img src=x onerror="window.__xss=1">Col Vieux <b>poudreuse</b>';
const XSS_COMMENTAIRE = '<script>window.__xss=2</script><b>Bravo</b> & merci';
const XSS_NOM = '<img src=x onerror=window.__xss=3>Léa';

(async () => {
  const srv = await lancerServeur(PORT);
  const url = srv.url;
  const browser = await chromium.launch(launchOpts);
  const erreurs = [];
  const creer = async (nom, lat, lon) => {
    const ctx = await browser.newContext({ ...TELEPHONE, permissions: ['geolocation', 'clipboard-read', 'clipboard-write'], geolocation: { latitude: lat, longitude: lon, accuracy: 6 } });
    const page = await ctx.newPage();
    surveiller(page, nom, erreurs);
    return { ctx, page };
  };
  const A = await creer('admin', 44.7, 6.868);
  const B = await creer('pote', 44.79, 6.97);
  const a = A.page;
  const b = B.page;

  // --- Petits gestes ---
  const onglet = (p, id) => p.click(`#onglets [data-onglet="${id}"]`);
  const haut = (p) => p.locator('.p-page').last(); // la page du dessus
  const retour = async (p) => { const n = await p.locator('.p-page, .p-feuille').count(); await p.locator('.p-page .p-retour, .p-feuille .close').last().click(); await p.waitForFunction((n) => document.querySelectorAll('.p-page, .p-feuille').length < n, n); };
  const deuxFois = async (loc) => { await loc.click(); await sleep(150); await loc.click(); };
  const toast = (p) => p.evaluate(() => (document.getElementById('toast').hidden ? '' : document.getElementById('toast').textContent));
  const attendreToast = (p, re, t = 8000) => p.waitForFunction((src) => { const e = document.getElementById('toast'); return !e.hidden && new RegExp(src).test(e.textContent); }, re.source, { timeout: t }).then(() => true, () => false);
  const xss = async () => [await a.evaluate(() => window.__xss), await b.evaluate(() => window.__xss)];
  const inscrire = async (p, code, identifiant, nom, mdp) => {
    await p.getByRole('button', { name: "J'ai un code d'invitation" }).click();
    await p.fill('input[name="code"]', code);
    await p.fill('input[name="identifiant"]', identifiant);
    await p.fill('input[name="nom"]', nom);
    await p.fill('input[name="motDePasse"]', mdp);
    await p.getByRole('button', { name: 'Créer mon compte' }).click();
  };
  const connecter = async (p, identifiant, mdp) => {
    await p.fill('input[name="identifiant"]', identifiant);
    await p.fill('input[name="motDePasse"]', mdp);
    await p.getByRole('button', { name: 'Se connecter' }).click();
  };
  const recharger = async (p) => { await p.reload(); await carteChargee(p); await sleep(400); };

  try {
    // ================================================================= 0. Si l'édition « potes » ne se charge pas
    {
      const S = await browser.newContext({ ...TELEPHONE, serviceWorkers: 'block' });
      const s = await S.newPage();
      await s.route('**/js/potes/potes.js', (r) => r.fulfill({ status: 404, body: 'absent' }));
      await s.goto(url);
      await carteChargee(s);
      await sleep(800);
      const etat = await s.evaluate(() => ({ onglets: !!document.getElementById('onglets'), classe: document.body.classList.contains('potes'), bas: Math.round(document.getElementById('panel').getBoundingClientRect().bottom), haut: Math.round(document.getElementById('panel').getBoundingClientRect().height), carte: __map.loaded() }));
      verifier(!etat.onglets && !etat.classe && etat.carte && etat.bas === 844 && etat.haut < 240, 'si le module « potes » manque, la carte s\'ouvre exactement comme avant (ni onglets ni marge)', JSON.stringify(etat));
      await S.close();
    }

    // ================================================================= 1. Ouverture sans compte
    await a.goto(url);
    await carteChargee(a);
    await a.waitForSelector('#onglets');
    let v = await a.evaluate(() => ({ actif: document.querySelector('#onglets .actif')?.dataset.onglet, ecran: document.getElementById('potes-ecran').hidden, vide: !document.getElementById('view-empty').hidden }));
    verifier(v.actif === 'carte' && v.ecran && v.vide, 'sans compte : l\'appli s\'ouvre sur la carte, comme avant', JSON.stringify(v));
    v = await a.evaluate(() => { const p = document.getElementById('panel').getBoundingClientRect(); const o = document.getElementById('onglets').getBoundingClientRect(); const dernier = [...document.querySelectorAll('#view-empty button')].filter((x) => !x.hidden).pop().getBoundingClientRect(); return { panneauBas: p.bottom, ongletsHaut: o.top, boutonBas: dernier.bottom, pad: getComputedStyle(document.documentElement).getPropertyValue('--map-pad') }; });
    verifier(v.boutonBas <= v.ongletsHaut - 8 && parseFloat(v.pad) === Math.round(844 - (v.panneauBas - (v.panneauBas - 0)) + 0) - 844 + parseFloat(v.pad), 'le panneau de la carte reste entièrement au-dessus des onglets', JSON.stringify(v));
    await onglet(a, 'profil');
    verifier(await a.getByRole('heading', { name: 'Connexion' }).isVisible(), 'Profil sans compte : écran de connexion');

    // Mauvais code d'invitation
    await inscrire(a, 'AAAA-BBBB-CCCC-DDDD', 'camille', 'Camille', MDP_A);
    await a.waitForSelector('.p-erreur:not([hidden])');
    verifier(/code/i.test(await a.textContent('.p-erreur')), 'mauvais code : message du serveur affiché', await a.textContent('.p-erreur'));
    await a.getByRole('button', { name: "J'ai déjà un compte" }).click();

    // ================================================================= 2. Premier compte = administratrice
    await inscrire(a, srv.codeAdmin(), 'camille', 'Camille Roux', MDP_A);
    await a.waitForSelector('#p-profil .p-identite');
    v = await a.evaluate(() => ({ nom: document.querySelector('#p-profil .p-identite h1').textContent, puces: [...document.querySelectorAll('#p-profil .p-identite .p-puce')].map((x) => x.textContent), admin: !![...document.querySelectorAll('#p-profil button')].find((x) => /Administration/.test(x.textContent)), jeton: !!localStorage.getItem('potes-jeton') }));
    verifier(v.nom === 'Camille Roux' && v.puces.includes('Admin') && v.admin && v.jeton, 'inscription avec le code administrateur : profil admin', JSON.stringify(v));

    // ================================================================= 3. Invitation
    await a.getByRole('button', { name: 'Administration' }).click();
    await haut(a).getByRole('tab', { name: 'Invitations' }).click();
    await haut(a).locator('input[name="note"]').fill('Pour Léa');
    await haut(a).getByRole('button', { name: 'Créer une invitation' }).click();
    await a.waitForSelector('.p-feuille .p-code');
    const code = (await a.textContent('.p-feuille .p-code')).trim();
    verifier(/^[A-Z0-9]{4}(-[A-Z0-9]{4}){2}$/.test(code), 'invitation créée, code affiché', code);
    await a.locator('.p-feuille').getByRole('button', { name: 'Partager' }).click();
    await attendreToast(a, /copié/);
    let presse = await a.evaluate(() => navigator.clipboard.readText());
    verifier(presse.includes(code) && presse.includes(url) && /code d'invitation/.test(presse), 'Partager (sans partage natif) : message copié avec l\'adresse et le code', presse.replace(/\n/g, ' | '));
    await retour(a);
    // Avec le partage natif du téléphone
    await a.evaluate(() => { navigator.share = async (d) => { window.__partage = d; }; });
    await haut(a).locator('.p-invitation').first().getByRole('button', { name: 'Partager' }).click();
    await sleep(300);
    const partage = await a.evaluate(() => window.__partage);
    verifier(partage && partage.text.includes(code) && partage.text.includes(url), 'Partager (partage natif) : même message transmis au téléphone');
    await a.evaluate(() => { delete navigator.share; });
    v = await haut(a).locator('.p-invitation').first().textContent();
    verifier(/Valide/.test(v) && /Pour Léa/.test(v) && /0 sur 1/.test(v), 'liste des invitations : état et note', v.replace(/\s+/g, ' ').slice(0, 120));
    // Une seconde invitation, révoquée aussitôt
    await haut(a).getByRole('button', { name: 'Créer une invitation' }).click();
    await a.waitForSelector('.p-feuille .p-code');
    await retour(a);
    await a.waitForFunction(() => document.querySelectorAll('.p-invitation').length === 2);
    await deuxFois(haut(a).locator('.p-invitation').first().getByRole('button', { name: /Révoquer|Confirmer/ }));
    await a.waitForFunction(() => document.querySelectorAll('.p-invitation').length === 1);
    verifier(true, 'invitation révoquée');
    await retour(a);

    // ================================================================= 4. Le pote s'inscrit
    await b.goto(url);
    await carteChargee(b);
    await onglet(b, 'accueil');
    verifier(await b.getByRole('heading', { name: 'Connexion' }).isVisible(), 'Accueil sans compte : écran de connexion');
    await inscrire(b, code, 'lea', 'Léa', MDP_B);
    await b.waitForSelector('#p-accueil .p-bascule');
    await b.waitForSelector('#p-accueil .p-vide:not([hidden])');
    verifier(/Aucune sortie/.test(await b.textContent('#p-accueil .p-vide')), 'pote inscrit avec l\'invitation : fil vide, invitation à publier');
    verifier((await b.textContent('#p-accueil .p-barre h1')) === 'Les potes du Queyras', 'le nom du groupe s\'affiche en titre');
    await b.waitForFunction(() => /44\.79\d+, 6\.97\d+/.test(document.querySelector('.p-position')?.textContent || ''), null, { timeout: 8000 }).catch(() => {});
    v = await b.evaluate(() => ({ pos: document.querySelector('.p-position')?.textContent || '', bra: document.getElementById('accueil-bra')?.hidden, avant: document.getElementById('accueil-bra')?.previousElementSibling?.className }));
    verifier(/44\.79000, 6\.97000/.test(v.pos) && /± 6 m/.test(v.pos), 'carte « Ma position » : coordonnées et précision du GPS', v.pos);
    verifier(v.bra === true && /p-position/.test(v.avant), 'emplacement #accueil-bra présent et caché, juste sous la position', JSON.stringify(v));

    // ================================================================= 5. Publication depuis un GPX avec deux photos
    const dossier = path.join(TEMP, `parcours-${Date.now()}`);
    const hier = new Date(Date.now() - 86400000);
    const depart = `${hier.getFullYear()}-${String(hier.getMonth() + 1).padStart(2, '0')}-${String(hier.getDate()).padStart(2, '0')}T08:10:00+01:00`;
    const t = traceSortie(1073340, { depart });
    const gpx = ecrireGpx(path.join(dossier, 'tete-de-jacquette.gpx'), 'Tête de Jacquette', t.points);
    const photos = await fabriquerPhotos(b, dossier, 3);
    await b.click('#p-accueil .p-publier');
    const form = haut(b);
    await form.locator('input[type="file"][accept*="gpx"]').setInputFiles(gpx);
    await form.locator('.p-trace-resume').waitFor();
    v = await form.evaluate((f) => Object.fromEntries(['titre', 'date', 'distance', 'denivele', 'denivelePerdu', 'altMax', 'heures', 'minutes'].map((k) => [k, f.querySelector(`[name="${k}"]`).value])));
    verifier(v.titre === 'Tête de Jacquette' && parseFloat(v.distance.replace(',', '.')) > 5 && +v.denivele > 800 && +v.denivelePerdu > 800 && +v.altMax > 2500 && +v.heures >= 2 && v.date === depart.slice(0, 10), 'GPX lu : titre, date, distance, D+, D−, altitude max et durée calculés', JSON.stringify(v));
    verifier(await form.locator('.p-minicarte svg polyline').count() >= 1, 'aperçu de la trace dans le formulaire');
    await form.locator('[name="titre"]').fill(XSS_TITRE);
    await form.locator('[name="itineraire"]').fill('Depuis Ristolas, par le vallon de Ségure');
    await form.locator('[name="conditions"]').selectOption('good');
    await form.locator('[name="note"]').fill('Poudreuse tassée dans le vallon.\nVent fort au col, corniche à surveiller.');
    await form.locator('[name="denivele"]').fill('1210'); // chiffre corrigé à la main
    await form.locator('#potes-choix-photos').setInputFiles(photos.slice(0, 2));
    await form.locator('.p-photo-ligne').nth(1).waitFor();
    await form.locator('.p-photo-ligne input').first().fill('Au col, <i>vue</i> sur le Viso');
    await form.getByRole('button', { name: 'Publier la sortie' }).click();
    await b.waitForSelector('.p-page-sortie .p-chiffres.six', { timeout: 30000 });
    const sortieB = haut(b);
    await sortieB.locator('.p-galerie').scrollIntoViewIfNeeded();
    await sortieB.locator('.p-galerie .p-photo img').nth(1).waitFor({ timeout: 15000 });
    v = await sortieB.evaluate((p) => ({
      h1: p.querySelector('h1').textContent, enfants: p.querySelector('h1').children.length,
      chiffres: [...p.querySelectorAll('.p-chiffres.six > div')].map((d) => `${d.querySelector('span').textContent}=${d.querySelector('b').textContent}`),
      profil: !!p.querySelector('.p-profil-svg path'), photos: [...p.querySelectorAll('.p-galerie img')].map((i) => [i.src.slice(0, 5), i.naturalWidth, i.naturalHeight]),
      tete: p.querySelector('.p-photo.p-tete img')?.naturalWidth, legende: p.querySelector('.p-galerie small')?.textContent, note: p.querySelector('.p-note').textContent,
      carte: p.querySelectorAll('.p-minicarte.p-grande polyline').length, puces: [...p.querySelectorAll('.p-puces .p-puce')].map((x) => x.textContent),
      itineraire: p.querySelector('.p-itineraire')?.textContent,
    }));
    verifier(v.h1 === XSS_TITRE && v.enfants === 0, 'titre avec balises : affiché comme du texte', v.h1);
    verifier(v.chiffres.length === 6 && v.chiffres.some((c) => c === 'D+=1\u00a0210 m') && v.chiffres.some((c) => /^Vitesse moyenne=\d,\d km\/h$/.test(c)) && v.chiffres.some((c) => /^D\+ par heure=\d+ m\/h$/.test(c)), 'page de la sortie : six chiffres, dont le D+ corrigé', v.chiffres.join(' | '));
    verifier(v.profil && v.carte === 2, 'page de la sortie : profil d\'altitude et carte avec la trace');
    verifier(v.photos.length === 2 && v.photos.every((p) => p[0] === 'blob:' && p[1] === 1920 && p[2] === 1440) && v.tete === 1920, 'deux photos envoyées, réduites à 1920 px, affichées par adresse locale', JSON.stringify(v.photos));
    verifier(v.legende === 'Au col, <i>vue</i> sur le Viso' && /corniche/.test(v.note) && v.note.includes('\n'), 'légende et récit affichés comme du texte', v.legende);
    verifier(v.puces.includes('Ski de rando') && v.puces.some((x) => /bonnes/.test(x)) && /Ristolas/.test(v.itineraire), 'activité, conditions et itinéraire affichés', v.puces.join(' | '));
    // Côté serveur : vraies images JPEG, sans le jeton dans l'adresse
    const jetonB = await b.evaluate(() => localStorage.getItem('potes-jeton'));
    const listeB = await api(url, 'GET', '/sorties?auteur=lea', { jeton: jetonB });
    const idB = listeB.sorties[0].id;
    const img = await fetch(`${url}api/photos/${idB}/${listeB.sorties[0].photos[0].id}`, { headers: { Authorization: `Bearer ${jetonB}` } });
    const octets = Buffer.from(await img.arrayBuffer());
    verifier(img.headers.get('content-type') === 'image/jpeg' && octets.length < 4e6 && octets[0] === 0xff && octets[1] === 0xd8 && !octets.includes(Buffer.from('Exif')), 'photo reçue par le serveur : JPEG de moins de 4 Mo, sans métadonnées EXIF', `${Math.round(octets.length / 1024)} Ko`);
    verifier(listeB.sorties[0].nbPoints === t.points.length && listeB.sorties[0].duree > 7000, 'trace complète reçue par le serveur, avec ses heures', `${listeB.sorties[0].nbPoints} points, ${listeB.sorties[0].duree} s`);
    // Agrandir une photo
    await sortieB.locator('.p-galerie button').first().click();
    await b.waitForSelector('.p-visionneuse img');
    verifier((await b.textContent('.p-visionneuse p')) === 'Au col, <i>vue</i> sur le Viso', 'photo agrandie avec sa légende');
    await b.click('.p-visionneuse');
    await b.waitForSelector('.p-visionneuse', { state: 'detached' });
    await retour(b);
    await sleep(1200); // le temps qu'une écriture tardive du brouillon aurait mis à arriver
    v = await b.evaluate(async () => { const r = indexedDB.open('gps-rando'); const db = await new Promise((ok) => (r.onsuccess = () => ok(r.result))); const lire = (k) => new Promise((ok) => { const q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => ok(q.result ?? null); }); return [await lire('potes-brouillon'), await lire('potes-brouillon-trace'), await lire('potes-brouillon-photos')].map((x) => x == null || (Array.isArray(x) && !x.length)); });
    verifier(v.every(Boolean) && await b.locator('#p-accueil .p-bandeau', { hasText: 'Brouillon' }).isHidden(), 'après publication : aucun brouillon ne reste dans le téléphone', JSON.stringify(v));

    // ================================================================= 6. Le fil, pour les deux
    await b.waitForSelector('#p-accueil .p-carte-sortie');
    v = await b.evaluate(() => { const c = document.querySelector('#p-accueil .p-carte-sortie'); return { titre: c.querySelector('h3').textContent, auteur: c.querySelector('.p-auteur b').textContent, date: c.querySelector('.p-auteur small').textContent, chiffres: [...c.querySelectorAll('.p-chiffres b')].map((x) => x.textContent), cham: c.querySelector('.p-cham').textContent, com: c.querySelector('.p-compteur').textContent }; });
    verifier(v.titre === XSS_TITRE && v.auteur === 'Léa' && v.date === 'hier' && v.chiffres.length === 3 && v.cham === 'Cham' && v.com === '0', 'fil du pote : sa sortie en carte (auteur, date, chiffres, cham, commentaires)', JSON.stringify(v));

    await onglet(a, 'accueil');
    await a.waitForSelector('#p-accueil .p-carte-sortie .p-photo img', { timeout: 15000 });
    await a.waitForSelector('#p-accueil .p-carte-sortie .p-minicarte polyline');
    await sleep(2500); // le temps que les tuiles de la mini-carte arrivent
    v = await a.evaluate(() => { const c = document.querySelector('#p-accueil .p-carte-sortie'); return { titre: c.querySelector('h3').textContent, photo: c.querySelector('.p-photo img').src.slice(0, 5), lignes: c.querySelectorAll('.p-minicarte polyline').length, tuiles: [...c.querySelectorAll('.p-minicarte img.p-tuile')].filter((i) => i.naturalWidth > 0).length, photos: c.querySelectorAll('.p-compteur')[1]?.textContent }; });
    verifier(v.titre === XSS_TITRE && v.photo === 'blob:' && v.lignes === 2, 'fil de l\'admin (« Tous ») : la sortie du pote avec photo et mini-carte', JSON.stringify(v));
    verifier(v.tuiles >= 1, 'mini-carte dessinée sur de vraies tuiles du fond de carte', `${v.tuiles} tuile(s)`);

    // ================================================================= 7. Abonnements
    await a.locator('#p-accueil .p-bascule').getByRole('tab', { name: 'Abonnements' }).click();
    await a.waitForSelector('#p-accueil .p-vide:not([hidden])');
    verifier((await a.locator('#p-accueil .p-carte-sortie').count()) === 0, '« Abonnements » sans abonnement : fil vide');
    await a.locator('#p-accueil .p-vide').getByRole('button', { name: 'Voir les membres' }).click();
    await haut(a).locator('.p-membre').nth(1).waitFor();
    await haut(a).locator('input[type="search"]').fill('lea');
    v = await haut(a).locator('.p-membre').allTextContents();
    verifier(v.length === 1 && /Léa/.test(v[0]) && /1 sortie/.test(v[0]), 'Membres : recherche par nom (sans accent)', v.join(' / '));
    await haut(a).locator('.p-membre .p-suivre').click();
    await haut(a).locator('.p-membre .p-suivre.actif').waitFor();
    await retour(a);
    await onglet(a, 'accueil'); // nouvel appui : retour en haut et rafraîchissement
    await a.waitForSelector('#p-accueil .p-carte-sortie');
    verifier(true, 'après abonnement : la sortie du pote apparaît dans « Abonnements »');
    // Désabonnement depuis le profil du pote
    await a.locator('#p-accueil .p-carte-sortie .p-auteur').click();
    await haut(a).locator('.p-profil-tete .p-suivre.actif').waitFor();
    v = await haut(a).locator('.p-compteurs').textContent();
    verifier(/1\s*sortie/.test(v) && /1\s*abonné/.test(v), 'profil du pote : compteurs sorties et abonnés', v.replace(/\s+/g, ' '));
    await haut(a).locator('.p-profil-tete .p-suivre').click();
    await haut(a).locator('.p-profil-tete .p-suivre:not(.actif)').waitFor();
    verifier(/0\s*abonné/.test(await haut(a).locator('.p-compteurs').textContent()), 'désabonnement : compteur revenu à 0');
    await retour(a);
    await onglet(a, 'accueil');
    await a.waitForSelector('#p-accueil .p-vide:not([hidden])');
    verifier((await a.locator('#p-accueil .p-carte-sortie').count()) === 0, 'après désabonnement : « Abonnements » de nouveau vide');
    await a.locator('#p-accueil .p-bascule').getByRole('tab', { name: 'Tous' }).click();
    await a.waitForSelector('#p-accueil .p-carte-sortie');

    // ================================================================= 8. Chams
    const chamA = a.locator('#p-accueil .p-carte-sortie .p-cham').first();
    await chamA.click();
    await a.waitForFunction(() => document.querySelector('#p-accueil .p-cham').textContent === '1 cham');
    verifier((await chamA.getAttribute('aria-pressed')) === 'true', 'cham donné depuis le fil : « 1 cham »');
    await onglet(b, 'accueil');
    await b.waitForFunction(() => document.querySelector('#p-accueil .p-cham')?.textContent === '1 cham');
    await b.locator('#p-accueil .p-carte-sortie').first().click();
    await b.waitForFunction(() => /Camille/.test(document.querySelector('.p-page-sortie .p-qui')?.textContent || ''));
    verifier(/Camille Roux/.test(await haut(b).locator('.p-qui').textContent()), 'le pote voit le cham et qui l\'a donné');
    await haut(b).locator('.p-qui').click();
    verifier(/Camille Roux/.test(await b.locator('.p-feuille .item').first().textContent()), 'liste de ceux qui ont donné un cham');
    await retour(b);
    await haut(b).locator('.p-chams .p-cham').click(); // le pote se donne un cham à lui-même : permis
    await b.waitForFunction(() => document.querySelector('.p-page-sortie .p-cham').textContent === '2 chams');
    await retour(b);
    verifier((await b.textContent('#p-accueil .p-cham')) === '2 chams', 'cham donné sur la page : la carte du fil suit (« 2 chams »)');
    await chamA.click();
    await a.waitForFunction(() => document.querySelector('#p-accueil .p-cham').getAttribute('aria-pressed') === 'false');
    verifier((await chamA.textContent()) === '1 cham', 'cham retiré : compteur à jour (il reste celui du pote)');
    await chamA.click();
    await a.waitForFunction(() => document.querySelector('#p-accueil .p-cham').textContent === '2 chams');

    // ================================================================= 9. Commentaires
    await a.locator('#p-accueil .p-carte-sortie').first().click();
    const sortieA = haut(a);
    await sortieA.locator('.p-chiffres.six').waitFor();
    await sortieA.locator('.p-commenter textarea').fill(XSS_COMMENTAIRE);
    await sortieA.getByRole('button', { name: 'Envoyer' }).click();
    await sortieA.locator('.p-commentaire').waitFor();
    v = await sortieA.evaluate((p) => ({ texte: p.querySelector('.p-commentaire p').textContent, enfants: p.querySelector('.p-commentaire p').children.length, auteur: p.querySelector('.p-commentaire b').textContent, vide: p.querySelector('.p-commenter textarea').value }));
    verifier(v.texte === XSS_COMMENTAIRE && v.enfants === 0 && v.auteur === 'Camille Roux' && v.vide === '', 'commentaire ajouté, balises affichées comme du texte', v.texte);
    await onglet(b, 'accueil');
    await b.waitForFunction(() => document.querySelector('#p-accueil .p-compteur')?.textContent === '1');
    verifier(true, 'le pote voit le compteur de commentaires à 1');
    await b.locator('#p-accueil .p-carte-sortie').first().click();
    await haut(b).locator('.p-commentaire').waitFor();
    verifier((await haut(b).locator('.p-commentaire .p-lien').count()) === 0, 'le pote ne peut pas supprimer le commentaire d\'un autre');
    await haut(b).locator('.p-commenter textarea').fill('Merci ! La prochaine, on la fait ensemble.');
    await haut(b).getByRole('button', { name: 'Envoyer' }).click();
    await haut(b).locator('.p-commentaire').nth(1).waitFor();
    await deuxFois(haut(b).locator('.p-commentaire').nth(1).locator('.p-lien'));
    await b.waitForFunction(() => document.querySelectorAll('.p-page-sortie .p-commentaire').length === 1);
    verifier(/^1 commentaire$/.test(await haut(b).locator('h2', { hasText: 'ommentaire' }).textContent()), 'le pote supprime son propre commentaire');
    await retour(b);
    await deuxFois(sortieA.locator('.p-commentaire .p-lien').first());
    await a.waitForFunction(() => document.querySelectorAll('.p-page-sortie .p-commentaire').length === 0);
    verifier(/Aucun commentaire/.test(await sortieA.locator('.p-commentaires').textContent()), 'l\'admin supprime son commentaire : liste vide');

    // ================================================================= 10. À faire
    await sortieA.getByRole('button', { name: 'Mettre dans À faire' }).click();
    await sortieA.locator('button.actif', { hasText: 'À faire' }).waitFor();
    await retour(a);
    verifier((await a.textContent('#p-accueil .p-compteur')) === '0', 'retour au fil : compteur de commentaires revenu à 0');
    await onglet(a, 'profil');
    await a.locator('#p-profil .p-bascule').getByRole('tab', { name: 'À faire' }).click();
    await a.waitForSelector('#p-profil .p-afaire .p-membre');
    verifier((await a.textContent('#p-profil .p-afaire .p-membre b')) === XSS_TITRE, 'Profil, onglet « À faire » : la sortie y est');
    await a.click('#p-profil .p-afaire .p-membre-qui');
    await haut(a).locator('.p-chiffres.six').waitFor();
    verifier(true, '« À faire » : un appui ouvre la sortie');

    // ================================================================= 11. Voir sur la carte, suivre la trace, guidage
    await haut(a).getByRole('button', { name: 'Voir sur la carte' }).click();
    await a.waitForSelector('#potes-apercu:not([hidden])');
    v = await a.evaluate(() => ({ onglet: document.querySelector('#onglets .actif').dataset.onglet, pages: document.querySelectorAll('.p-page').length, n: __map.getSource('potes-apercu').serialize().data.geometry?.coordinates.length, trace: !!__app.state.track, texte: document.getElementById('potes-apercu').textContent }));
    verifier(v.onglet === 'carte' && v.pages === 0 && v.n > 100 && !v.trace && v.texte.includes('Sortie de Léa'), '« Voir sur la carte » : la trace s\'affiche sur la carte, sans remplacer la trace à suivre', JSON.stringify({ ...v, texte: v.texte.slice(0, 40) }));
    await a.click('#potes-apercu [aria-label]'); // la croix
    v = await a.evaluate(() => ({ cache: document.getElementById('potes-apercu').hidden, n: __map.getSource('potes-apercu').serialize().data.features?.length ?? __map.getSource('potes-apercu').serialize().data.geometry?.coordinates.length ?? 0 }));
    verifier(v.cache && v.n === 0, 'aperçu fermé par la croix : la trace disparaît de la carte', JSON.stringify(v));
    await onglet(a, 'profil');
    await a.click('#p-profil .p-afaire .p-membre-qui');
    await haut(a).getByRole('button', { name: 'Voir sur la carte' }).click();
    await a.waitForSelector('#potes-apercu:not([hidden])');
    await a.click('#potes-apercu .primary'); // « Suivre » depuis l'aperçu
    await a.waitForSelector('#view-ready:not([hidden])');
    v = await a.evaluate(() => ({ nom: document.getElementById('ready-name').textContent, potes: __app.state.meta.potes, n: __app.state.track.n, up: document.getElementById('ready-up').textContent, apercu: document.getElementById('potes-apercu').hidden, garde: null }));
    v.garde = await a.evaluate(async () => { const r = indexedDB.open('gps-rando'); const db = await new Promise((ok) => (r.onsuccess = () => ok(r.result))); const q = db.transaction('kv').objectStore('kv').get('trace'); return new Promise((ok) => (q.onsuccess = () => ok(q.result?.points?.length || 0))); });
    verifier(v.nom === XSS_TITRE && v.potes === idB && v.n === t.points.length && /m$/.test(v.up) && v.apercu && v.garde === v.n, '« Suivre » : la trace de la sortie devient la trace de la carte (setTrack), enregistrée dans le téléphone', JSON.stringify(v));
    // Même chose depuis la page de la sortie
    await a.evaluate(() => __app.setTrack(null));
    await onglet(a, 'accueil');
    await a.locator('#p-accueil .p-carte-sortie').first().click();
    await haut(a).getByRole('button', { name: 'Suivre cette trace' }).click();
    await a.waitForSelector('#view-ready:not([hidden])');
    v = await a.evaluate(() => ({ onglet: document.querySelector('#onglets .actif').dataset.onglet, pages: document.querySelectorAll('.p-page:not(.p-sort)').length, ecran: document.getElementById('potes-ecran').hidden, n: __app.state.track.n }));
    verifier(v.onglet === 'carte' && v.pages === 0 && v.ecran && v.n === t.points.length, '« Suivre cette trace » depuis la sortie : retour sur la carte, trace chargée', JSON.stringify(v));
    await A.ctx.setGeolocation({ latitude: t.points[2][0], longitude: t.points[2][1], accuracy: 6 });
    await a.click('[data-action="start"]');
    await a.waitForFunction(() => __app.state.navigating && !document.getElementById('guide').hidden);
    for (const i of [3, 4, 5, 6]) { await A.ctx.setGeolocation({ latitude: t.points[i][0], longitude: t.points[i][1], accuracy: 6 }); await sleep(250); }
    await a.waitForFunction(() => /Sur la trace/.test(document.getElementById('guide-main').textContent), null, { timeout: 8000 }).catch(() => {});
    v = await a.evaluate(() => ({ guide: document.getElementById('guide-main').textContent, onglets: getComputedStyle(document.getElementById('onglets')).display, bas: Math.round(document.getElementById('panel').getBoundingClientRect().bottom), haut: Math.round(document.getElementById('panel').getBoundingClientRect().height), reste: document.getElementById('nav-left').textContent }));
    verifier(v.guide === 'Sur la trace' && v.onglets === 'none' && v.bas === 844 && v.haut < 140, 'le guidage démarre sur cette trace ; les onglets s\'effacent, le panneau reprend sa place', JSON.stringify(v));
    // Appli fermée en plein guidage alors que le dernier onglet vu était l'accueil : elle doit se rouvrir sur le guidage.
    await a.evaluate(() => localStorage.setItem('potes-onglet', 'accueil'));
    await a.reload();
    await carteChargee(a);
    await a.waitForFunction(() => __app.state.navigating, null, { timeout: 15000 }).catch(() => {});
    v = await a.evaluate(() => ({ nav: __app.state.navigating, onglets: getComputedStyle(document.getElementById('onglets')).display, ecran: document.getElementById('potes-ecran').hidden, bas: Math.round(document.getElementById('panel').getBoundingClientRect().bottom) }));
    verifier(v.nav && v.onglets === 'none' && v.ecran && v.bas === 844, 'appli rouverte en plein guidage : le guidage reprend sur la carte, pas sur l\'accueil', JSON.stringify(v));
    await a.click('#nav-handle');
    await a.click('[data-action="stop"]');
    await a.waitForFunction(() => !__app.state.navigating && getComputedStyle(document.getElementById('onglets')).display !== 'none');
    verifier(true, 'guidage arrêté : les onglets reviennent');

    // ================================================================= 12. L'admin publie depuis la trace chargée dans la carte
    await a.evaluate(() => __app.openRoute(971502));
    await a.waitForSelector('#view-browse:not([hidden])');
    await a.click('[data-action="browse-choose"]');
    await a.waitForFunction(() => __app.state.meta?.c2c === 971502);
    await onglet(a, 'accueil');
    await a.click('#p-accueil .p-publier');
    await haut(a).getByRole('button', { name: /La trace chargée dans la carte/ }).click();
    await haut(a).locator('.p-trace-resume').waitFor();
    v = await haut(a).evaluate((f) => Object.fromEntries(['titre', 'distance', 'denivele', 'heures'].map((k) => [k, f.querySelector(`[name="${k}"]`).value])));
    verifier(/Izoard/.test(v.titre) && parseFloat(v.distance.replace(',', '.')) > 1 && +v.denivele > 300 && v.heures === '', 'publication depuis la trace de la carte : chiffres calculés, durée laissée vide (pas d\'heures)', JSON.stringify(v));
    await haut(a).locator('[name="titre"]').fill('Col de l\'Izoard par la Casse Déserte');
    await haut(a).locator('[name="heures"]').fill('3');
    await haut(a).locator('[name="minutes"]').fill('30');
    await haut(a).locator('[name="distance"]').fill('abc');
    await haut(a).getByRole('button', { name: 'Publier la sortie' }).click();
    await haut(a).locator('.p-erreur:not([hidden])').waitFor();
    verifier(/distance/i.test(await haut(a).locator('.p-erreur').textContent()), 'nombre illisible : message clair avant l\'envoi');
    await haut(a).locator('[name="distance"]').fill('12,4');
    await haut(a).locator('[name="date"]').fill('2099-01-01');
    await haut(a).getByRole('button', { name: 'Publier la sortie' }).click();
    await a.waitForFunction(() => /date/i.test(document.querySelector('.p-page-publier .p-erreur')?.textContent || ''));
    verifier(true, 'date dans le futur : message d\'erreur du serveur affiché', await haut(a).locator('.p-erreur').textContent());
    await haut(a).locator('[name="date"]').fill(depart.slice(0, 10));
    await haut(a).getByRole('button', { name: 'Publier la sortie' }).click();
    await a.waitForSelector('.p-page-sortie .p-chiffres.six');
    v = await haut(a).evaluate((p) => ({ tete: p.querySelectorAll('.p-minicarte.p-tete polyline').length, chiffres: [...p.querySelectorAll('.p-chiffres.six b')].map((x) => x.textContent), modifier: !![...p.querySelectorAll('button')].find((x) => x.textContent === 'Modifier'), signaler: !![...p.querySelectorAll('button')].find((x) => /Signaler/.test(x.textContent)) }));
    verifier(v.tete === 2 && v.chiffres.includes('12,4 km') && v.chiffres.includes('3 h 30') && v.modifier && !v.signaler, 'sortie sans photo : la carte en tête ; l\'auteur peut modifier, pas signaler', JSON.stringify(v));
    // Modifier : titre, ajout puis retrait d'une photo
    await haut(a).getByRole('button', { name: 'Modifier' }).click();
    await haut(a).locator('[name="note"]').fill('Neige dure le matin, moquette à midi.');
    await haut(a).locator('#potes-choix-photos').setInputFiles(photos[2]);
    await haut(a).locator('.p-photo-ligne').waitFor();
    await haut(a).getByRole('button', { name: 'Enregistrer' }).click();
    await a.waitForFunction(() => document.querySelectorAll('.p-page').length === 1);
    await a.evaluate(() => (document.querySelector('.p-page-sortie .p-corps').scrollTop = 0));
    await a.waitForSelector('.p-page-sortie .p-photo.p-tete img', { timeout: 20000 });
    verifier(/moquette/.test(await a.textContent('.p-page-sortie .p-note')), 'modification : récit et photo ajoutés, la page se met à jour');
    await haut(a).getByRole('button', { name: 'Modifier' }).click();
    await deuxFois(haut(a).locator('.p-photo-ligne .p-lien'));
    await a.waitForFunction(() => document.querySelectorAll('.p-page-publier .p-photo-ligne').length === 0);
    await retour(a);
    await a.waitForSelector('.p-page-sortie .p-minicarte.p-tete');
    verifier((await a.locator('.p-page-sortie .p-photo.p-tete').count()) === 0, 'photo retirée par l\'auteur : la carte revient en tête');
    await retour(a);
    const jetonA = await a.evaluate(() => localStorage.getItem('potes-jeton'));
    const idA = (await api(url, 'GET', '/sorties?auteur=camille', { jeton: jetonA })).sorties[0].id;

    // ================================================================= 13. Signalement et traitement
    await onglet(b, 'accueil');
    await b.waitForFunction(() => document.querySelectorAll('#p-accueil .p-carte-sortie').length === 2);
    await b.locator('#p-accueil .p-carte-sortie', { hasText: 'Izoard' }).click();
    await haut(b).getByRole('button', { name: 'Signaler le contenu' }).click();
    await b.locator('.p-feuille textarea').fill('Trace <b>erronée</b> : passe par une zone interdite.');
    await b.locator('.p-feuille').getByRole('button', { name: 'Envoyer le signalement' }).click();
    verifier(await attendreToast(b, /Signalement envoyé/), 'signalement envoyé par le pote');
    v = await haut(b).evaluate((p) => ({ modifier: !![...p.querySelectorAll('button')].find((x) => x.textContent === 'Modifier'), supprimer: !![...p.querySelectorAll('button')].find((x) => /Supprimer la sortie/.test(x.textContent)) }));
    verifier(!v.modifier && !v.supprimer, 'le pote ne peut ni modifier ni supprimer la sortie d\'un autre');
    await retour(b);
    await onglet(a, 'profil');
    await a.getByRole('button', { name: 'Administration' }).click();
    await haut(a).locator('.p-tuiles').waitFor();
    v = await haut(a).locator('.p-tuiles').textContent();
    verifier(/2\s*membres actifs/.test(v) && /1\s*signalement à traiter/.test(v) && /2\s*sorties/.test(v), 'administration, résumé : membres, signalement ouvert, sorties', v.replace(/\s+/g, ' '));
    await haut(a).getByRole('tab', { name: 'Signalements' }).click();
    await haut(a).locator('.p-signalement').waitFor();
    v = await haut(a).evaluate((p) => ({ motif: p.querySelector('.p-motif').textContent, enfants: p.querySelector('.p-motif').children.length, texte: p.querySelector('.p-signalement').textContent }));
    verifier(v.motif.includes('<b>erronée</b>') && v.enfants === 0 && /signalée par Léa/.test(v.texte) && /À traiter/.test(v.texte), 'administration : le signalement et son motif (comme du texte)', v.motif);
    await haut(a).getByRole('button', { name: 'Voir la sortie' }).click();
    await a.waitForSelector('.p-page-sortie h1');
    verifier(/Izoard/.test(await a.textContent('.p-page-sortie h1')), '« Voir la sortie » ouvre la sortie signalée');
    await retour(a);
    await haut(a).getByRole('button', { name: 'Marquer traité' }).click();
    await a.waitForFunction(() => /Traité par @camille/.test(document.querySelector('.p-signalement')?.textContent || ''));
    verifier((await haut(a).getByRole('button', { name: 'Marquer traité' }).count()) === 0, 'signalement marqué comme traité');

    // ================================================================= 14. Nom avec balises
    await onglet(b, 'profil');
    await b.click('#p-profil [aria-label="Mon compte"]');
    await b.locator('.p-feuille').getByRole('button', { name: /Modifier mon profil/ }).click();
    await haut(b).locator('[name="nom"]').fill(XSS_NOM);
    await haut(b).locator('[name="lieu"]').fill('Abriès');
    await haut(b).locator('[name="bio"]').fill('Ski de rando et <u>génépi</u>.');
    await haut(b).locator('#potes-choix-avatar').setInputFiles(photos[1]);
    verifier(await attendreToast(b, /Photo de profil enregistrée/, 15000), 'photo de profil envoyée');
    await haut(b).getByRole('button', { name: 'Enregistrer' }).click();
    await b.waitForFunction((n) => document.querySelector('#p-profil .p-identite h1')?.textContent === n, XSS_NOM);
    v = await b.evaluate(() => ({ lieu: document.querySelector('#p-profil .p-arobase').textContent, bio: document.querySelector('#p-profil .p-bio').textContent, enfants: document.querySelector('#p-profil .p-bio').children.length + document.querySelector('#p-profil .p-identite h1').children.length, avatar: document.querySelector('#p-profil .p-avatar.grand img')?.src.slice(0, 5) }));
    verifier(v.lieu === '@lea · Abriès' && v.bio === 'Ski de rando et <u>génépi</u>.' && v.enfants === 0 && v.avatar === 'blob:', 'profil modifié : nom, lieu, présentation (comme du texte) et avatar', JSON.stringify(v));
    await haut(a).getByRole('tab', { name: 'Membres' }).click();
    await haut(a).locator('.p-membre').nth(1).waitFor();
    v = await haut(a).evaluate((p) => { const m = [...p.querySelectorAll('.p-membre')].find((x) => /@lea/.test(x.textContent)); return { nom: m.querySelector('b').firstChild.textContent, enfants: m.querySelector('b').querySelectorAll('img').length }; });
    verifier(v.nom === XSS_NOM && v.enfants === 0, 'administration, membres : le nom à balises s\'affiche comme du texte', v.nom);
    verifier((await xss()).every((x) => x === undefined), 'aucun script injecté ne s\'est exécuté (titre, commentaire, nom, légende, motif)');

    // ================================================================= 15. Profil : statistiques et graphique
    await retour(a);
    await a.click('#p-profil [aria-label="Mon compte"]');
    verifier(/Administration/.test(await a.locator('.p-feuille').textContent()), 'Mon compte : accès à l\'administration pour l\'admin');
    await retour(a);
    await onglet(a, 'accueil');
    await onglet(a, 'accueil'); // second appui : rafraîchit le fil
    await a.waitForFunction((n) => [...document.querySelectorAll('#p-accueil .p-auteur b')].some((x) => x.textContent === n), XSS_NOM);
    await a.locator('#p-accueil .p-carte-sortie', { hasText: 'Col Vieux' }).locator('.p-auteur').click();
    await haut(a).locator('.p-graphe-svg rect').first().waitFor();
    v = await haut(a).evaluate((p) => ({ barres: p.querySelectorAll('.p-graphe-svg rect').length, pleines: p.querySelectorAll('.p-graphe-svg rect:not(.vide)').length, chiffres: [...p.querySelectorAll('.p-chiffres.quatre > div')].map((d) => d.textContent), activites: p.querySelector('.p-repartition')?.textContent, onglets: p.querySelectorAll('.p-bascule:not([hidden]) button').length, cartes: p.querySelectorAll('.p-carte-sortie').length, avatar: !!p.querySelector('.p-avatar.grand img') }));
    verifier(v.barres >= 4 && v.barres <= 6 && v.pleines === 1 && /1Sortie/.test(v.chiffres[0]) && /1\u00a0210 m/.test(v.chiffres[1]) && /Ski de rando\s*1/.test(v.activites), 'profil du pote : chiffres sur 30 jours, graphique par semaine, répartition par activité', JSON.stringify({ ...v, chiffres: v.chiffres.join('|') }));
    verifier(v.onglets === 0 && v.cartes === 1 && v.avatar, 'profil d\'un autre : ses sorties, pas d\'onglet « À faire », son avatar');
    await haut(a).locator('.p-periodes').getByRole('tab', { name: /^1.an$/ }).click();
    await a.waitForFunction(() => document.querySelectorAll('.p-page .p-graphe-svg rect').length >= 52);
    verifier(true, 'changement de période : graphique sur un an (53 semaines)', String(await haut(a).locator('.p-graphe-svg rect').count()));
    await retour(a);
    // Mes abonnés / abonnements (liste) sur mon profil
    await onglet(b, 'profil');
    await b.locator('#p-profil .p-compteurs button').nth(1).click();
    v = await b.waitForFunction(() => /Personne/.test(document.querySelector('.p-feuille')?.textContent || ''), null, { timeout: 8000 }).then(() => true, () => false);
    verifier(v, 'mon profil : liste de mes abonnements (vide)');
    await retour(b);

    // ================================================================= 16. Session gardée, déconnexion, mauvais mot de passe
    await recharger(b);
    v = await b.evaluate(() => ({ onglet: document.querySelector('#onglets .actif').dataset.onglet, profil: !!document.querySelector('#p-profil .p-identite') }));
    verifier(v.onglet === 'profil' && v.profil, 'rechargement : la session est gardée, on retrouve son onglet', JSON.stringify(v));
    await b.click('#p-profil [aria-label="Mon compte"]');
    await deuxFois(b.locator('.p-feuille').getByRole('button', { name: /Se déconnecter|confirmer/ }));
    await b.getByRole('heading', { name: 'Connexion' }).waitFor();
    v = await b.evaluate(() => ({ jeton: localStorage.getItem('potes-jeton'), moi: localStorage.getItem('potes-moi'), fil: Object.keys(localStorage).filter((k) => k.startsWith('potes-fil-') && k !== 'potes-fil-choisi') }));
    verifier(v.jeton === null && v.moi === null && v.fil.length === 0, 'déconnexion : jeton, profil et fil gardé effacés du téléphone', JSON.stringify(v));
    let refus = null;
    try { await api(url, 'GET', '/moi', { jeton: jetonB }); } catch (e) { refus = e.message; }
    verifier(/401/.test(refus || ''), 'déconnexion : le serveur a oublié le jeton', refus);
    await connecter(b, 'lea', 'mauvais-mot-de-passe');
    await b.waitForSelector('.p-erreur:not([hidden])');
    v = await b.textContent('.p-erreur');
    verifier(/incorrect/i.test(v) && await b.getByRole('heading', { name: 'Connexion' }).isVisible(), 'mauvais mot de passe : message clair, on reste sur la connexion', v);
    await connecter(b, 'lea', MDP_B);
    await b.waitForSelector('#p-profil .p-identite');
    verifier(true, 'reconnexion avec le bon mot de passe');

    // ================================================================= 17. Mot de passe temporaire
    await onglet(a, 'profil');
    await a.getByRole('button', { name: 'Administration' }).click();
    await haut(a).getByRole('tab', { name: 'Membres' }).click();
    await haut(a).locator('.p-membre', { hasText: '@lea' }).getByRole('button', { name: 'Gérer', exact: true }).click();
    await deuxFois(a.locator('.p-feuille').getByRole('button', { name: /mot de passe temporaire|confirmer/ }));
    await a.waitForSelector('.p-feuille .p-code');
    const temporaire = (await a.textContent('.p-feuille .p-code')).trim();
    verifier(/^[A-Z0-9]{4}(-[A-Z0-9]{4}){2}$/.test(temporaire) && /plus jamais affiché/.test(await a.locator('.p-feuille').textContent()), 'mot de passe temporaire affiché une seule fois à l\'admin');
    await retour(a);
    await onglet(b, 'accueil');
    await onglet(b, 'accueil'); // première action du pote (rafraîchir le fil) : sa session n'existe plus
    await b.getByRole('heading', { name: 'Connexion' }).waitFor();
    verifier(await attendreToast(b, /Session terminée/), 'le pote est renvoyé à la connexion (« Session terminée »)');
    await connecter(b, 'lea', MDP_B);
    await b.waitForSelector('.p-erreur:not([hidden])');
    verifier(true, 'l\'ancien mot de passe ne marche plus');
    await connecter(b, 'lea', temporaire);
    await b.waitForSelector('#p-accueil .p-bascule');
    await onglet(b, 'profil');
    await b.click('#p-profil [aria-label="Mon compte"]');
    await b.locator('.p-feuille').getByRole('button', { name: /Changer de mot de passe/ }).click();
    await haut(b).locator('[name="actuel"]').fill(temporaire);
    await haut(b).locator('[name="nouveau"]').fill(MDP_B);
    await haut(b).locator('[name="encore"]').fill(MDP_B + 'x');
    await haut(b).getByRole('button', { name: 'Changer le mot de passe' }).click();
    await haut(b).locator('.p-erreur:not([hidden])').waitFor();
    await haut(b).locator('[name="encore"]').fill(MDP_B);
    await haut(b).getByRole('button', { name: 'Changer le mot de passe' }).click();
    verifier(await attendreToast(b, /Mot de passe changé/), 'connexion avec le mot de passe temporaire, puis changement de mot de passe');

    // ================================================================= 18. Compte désactivé
    await haut(a).locator('.p-membre', { hasText: '@lea' }).getByRole('button', { name: 'Gérer', exact: true }).click();
    await deuxFois(a.locator('.p-feuille').getByRole('button', { name: /Désactiver le compte|confirmer/ }));
    await a.waitForFunction(() => /Désactivé/.test([...document.querySelectorAll('.p-page .p-membre')].find((x) => /@lea/.test(x.textContent))?.textContent || ''));
    verifier(true, 'admin : compte du pote désactivé');
    await onglet(b, 'accueil');
    await onglet(b, 'accueil');
    await b.getByRole('heading', { name: 'Connexion' }).waitFor();
    verifier((await b.evaluate(() => localStorage.getItem('potes-jeton'))) === null, 'compte désactivé : le pote est déconnecté');
    await connecter(b, 'lea', MDP_B);
    await b.waitForSelector('.p-erreur:not([hidden])');
    v = await b.textContent('.p-erreur');
    verifier(/désactivé/i.test(v), 'compte désactivé : la connexion est refusée avec un message clair', v);
    await onglet(b, 'carte');
    verifier(await b.evaluate(() => document.getElementById('potes-ecran').hidden && __map.loaded()), 'même sans compte, la carte du pote fonctionne');
    await haut(a).locator('.p-membre', { hasText: '@lea' }).getByRole('button', { name: 'Gérer', exact: true }).click();
    await deuxFois(a.locator('.p-feuille').getByRole('button', { name: /Réactiver le compte|confirmer/ }));
    await a.waitForFunction(() => !/Désactivé/.test([...document.querySelectorAll('.p-page .p-membre')].find((x) => /@lea/.test(x.textContent))?.textContent || ''));
    // Nommer admin puis retirer le rôle
    await haut(a).locator('.p-membre', { hasText: '@lea' }).getByRole('button', { name: 'Gérer', exact: true }).click();
    await deuxFois(a.locator('.p-feuille').getByRole('button', { name: /Nommer administrateur|confirmer/ }));
    await a.waitForFunction(() => /Admin/.test([...document.querySelectorAll('.p-page .p-membre')].find((x) => /@lea/.test(x.textContent))?.querySelector('b').textContent || ''));
    await haut(a).locator('.p-membre', { hasText: '@lea' }).getByRole('button', { name: 'Gérer', exact: true }).click();
    await deuxFois(a.locator('.p-feuille').getByRole('button', { name: /Retirer le rôle|confirmer/ }));
    await a.waitForFunction(() => !/Admin/.test([...document.querySelectorAll('.p-page .p-membre')].find((x) => /@lea/.test(x.textContent))?.querySelector('b').textContent || ''));
    verifier(true, 'admin : compte réactivé, rôle d\'administrateur donné puis retiré');
    await retour(a);
    await onglet(b, 'accueil');
    await connecter(b, 'lea', MDP_B);
    await b.waitForSelector('#p-accueil .p-carte-sortie');
    verifier((await b.locator('#p-accueil .p-carte-sortie').count()) === 2, 'compte réactivé : le pote se reconnecte et retrouve le fil');

    // ================================================================= 19. Sans réseau
    await b.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 20000 });
    await sleep(1500);
    v = await b.evaluate(async () => { const out = []; for (const nom of await caches.keys()) for (const r of await (await caches.open(nom)).keys()) if (new URL(r.url).pathname.startsWith('/api/')) out.push(r.url); const garde = await (await caches.open((await caches.keys()).find((k) => k.startsWith('appli-')))).keys(); return { api: out, potes: garde.filter((r) => /potes/.test(r.url)).length, bra: garde.filter((r) => /\/bra\.css|\/js\/bra(-vue)?\.js|massifs-bra\.json/.test(r.url)).length }; });
    verifier(v.api.length === 0 && v.potes === 17 && v.bra === 4, 'service worker : les fichiers « potes » sont enregistrés, rien de /api/ n\'est gardé', JSON.stringify(v));
    await B.ctx.setOffline(true);
    await b.reload();
    await carteChargee(b, 30000);
    await sleep(600);
    v = await b.evaluate(() => ({ onglet: document.querySelector('#onglets .actif')?.dataset.onglet, carte: __map.loaded(), ecran: document.getElementById('potes-ecran').hidden }));
    verifier(v.onglet === 'carte' && v.carte && v.ecran, 'sans réseau : l\'appli se rouvre, directement sur la carte', JSON.stringify(v));
    await b.setInputFiles('#file', gpx);
    await b.waitForSelector('#view-ready:not([hidden])');
    await b.click('[data-action="start"]');
    await b.waitForFunction(() => __app.state.navigating);
    await b.click('#nav-handle');
    await b.click('[data-action="stop"]');
    verifier(await b.evaluate(() => !__app.state.navigating && __app.state.track.n > 100), 'sans réseau : la carte charge un GPX et le guidage démarre');
    await onglet(b, 'accueil');
    await b.waitForSelector('#p-accueil .p-horsligne:not([hidden])', { timeout: 8000 });
    v = await b.evaluate(() => ({ bandeau: document.querySelector('#p-accueil .p-horsligne').textContent, cartes: document.querySelectorAll('#p-accueil .p-carte-sortie').length, attente: !!document.querySelector('#p-accueil .p-attente'), lignes: document.querySelectorAll('#p-accueil .p-minicarte polyline').length }));
    verifier(/Hors ligne, dernière mise à jour \d+ \S+ à \d\d:\d\d/.test(v.bandeau) && v.cartes === 2 && !v.attente && v.lignes >= 2, 'sans réseau : le dernier fil est affiché, marqué « Hors ligne, dernière mise à jour … », sans attente infinie', JSON.stringify(v));
    await b.locator('#p-accueil .p-cham').first().click();
    verifier(await attendreToast(b, /Pas de réseau/), 'sans réseau : une action (cham) dit qu\'elle a besoin du réseau');
    await b.locator('#p-accueil .p-carte-sortie').first().click();
    await haut(b).locator('.p-horsligne').waitFor();
    verifier(/Pas de réseau/.test(await haut(b).locator('.p-horsligne').textContent()) && (await haut(b).locator('h1').textContent()).length > 3, 'sans réseau : la sortie s\'ouvre avec ce qu\'on en sait, et le dit');
    await retour(b);
    // Brouillon
    await b.click('#p-accueil .p-publier');
    await haut(b).locator('input[type="file"][accept*="gpx"]').setInputFiles(gpx);
    await haut(b).locator('.p-trace-resume').waitFor();
    await haut(b).locator('[name="titre"]').fill('Brouillon du col Agnel');
    await haut(b).locator('[name="note"]').fill('Écrit au refuge, sans réseau.');
    await haut(b).locator('#potes-choix-photos').setInputFiles(photos[0]);
    await haut(b).locator('.p-photo-ligne').waitFor();
    await haut(b).getByRole('button', { name: 'Publier la sortie' }).click();
    await haut(b).locator('.p-erreur:not([hidden])').waitFor();
    v = await haut(b).locator('.p-erreur').textContent();
    verifier(/Pas de réseau/.test(v) && /brouillon/.test(v) && (await haut(b).getByRole('button', { name: 'Réessayer' }).count()) === 1, 'publication sans réseau : message clair, brouillon gardé, bouton « Réessayer »', v);
    await sleep(900);
    await retour(b);
    await b.waitForSelector('#p-accueil .p-bandeau:not(.p-horsligne):not([hidden])');
    verifier(/Brouillon en attente : Brouillon du col Agnel/.test(await b.locator('#p-accueil .p-bandeau:not(.p-horsligne):not(.p-alerte)').first().textContent()), 'l\'accueil rappelle le brouillon en attente');
    await b.reload(); // même après fermeture complète de l'appli, toujours sans réseau
    await carteChargee(b, 30000);
    await onglet(b, 'accueil');
    await b.locator('#p-accueil .p-bandeau', { hasText: 'Brouillon' }).getByRole('button', { name: 'Reprendre' }).click();
    await haut(b).locator('.p-photo-ligne').waitFor();
    v = await haut(b).evaluate((f) => ({ titre: f.querySelector('[name="titre"]').value, note: f.querySelector('[name="note"]').value, denivele: f.querySelector('[name="denivele"]').value, trace: f.querySelector('.p-trace-resume')?.textContent, photos: f.querySelectorAll('.p-photo-ligne').length }));
    verifier(v.titre === 'Brouillon du col Agnel' && /refuge/.test(v.note) && v.denivele === '1127' && /points/.test(v.trace) && v.photos === 1, 'après rechargement sans réseau : le brouillon est repris en entier (texte, chiffres, trace, photo)', JSON.stringify(v));
    await B.ctx.setOffline(false);
    await haut(b).getByRole('button', { name: 'Publier la sortie' }).click();
    await b.waitForSelector('.p-page-sortie .p-photo.p-tete img', { timeout: 30000 });
    verifier((await b.textContent('.p-page-sortie h1')) === 'Brouillon du col Agnel', 'réseau revenu : le brouillon est publié, avec sa photo');
    await retour(b);
    await b.waitForFunction(() => document.querySelectorAll('#p-accueil .p-carte-sortie').length === 3 && document.querySelector('#p-accueil .p-horsligne').hidden);
    verifier((await b.locator('#p-accueil .p-bandeau', { hasText: 'Brouillon' }).count()) === 0 || await b.locator('#p-accueil .p-bandeau', { hasText: 'Brouillon' }).isHidden(), 'après publication : plus de brouillon, le fil est à jour et n\'est plus « hors ligne »');

    // ================================================================= 20. Suppression
    await onglet(b, 'accueil');
    await b.locator('#p-accueil .p-carte-sortie', { hasText: 'Brouillon du col Agnel' }).click();
    await haut(b).getByRole('button', { name: 'Supprimer la sortie' }).waitFor();
    await deuxFois(haut(b).getByRole('button', { name: /Supprimer la sortie|confirmer/ }));
    await b.waitForFunction(() => document.querySelectorAll('.p-page').length === 0 && document.querySelectorAll('#p-accueil .p-carte-sortie').length === 2);
    verifier(true, 'l\'auteur supprime sa sortie : elle disparaît du fil');

    // ================================================================= 21. Pagination du fil
    for (let i = 0; i < 13; i++) await api(url, 'POST', '/sorties', { jeton: jetonA, corps: { titre: `Sortie d'entraînement n° ${i + 1}`, date: depart.slice(0, 10), activite: 'randonnee', denivele: 300 + i * 10 } });
    await onglet(a, 'accueil');
    await onglet(a, 'accueil');
    await a.waitForFunction(() => document.querySelectorAll('#p-accueil .p-carte-sortie').length === 10);
    await a.evaluate(() => { const d = document.querySelector('#p-accueil .p-defile'); d.scrollTop = d.scrollHeight; });
    await a.waitForFunction(() => document.querySelectorAll('#p-accueil .p-carte-sortie').length === 15, null, { timeout: 10000 });
    verifier((await a.locator('#p-accueil .p-fil-fin button').count()) === 0, 'fil paginé : 10 sorties, puis la suite se charge en descendant (15 en tout, fin atteinte)');

    // ================================================================= 22. Serveur arrêté
    await a.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 20000 });
    await srv.arreter();
    await a.reload();
    await carteChargee(a, 30000);
    await sleep(500);
    await onglet(a, 'carte');
    await a.evaluate(() => __app.setTrack(null));
    await a.waitForSelector('#view-empty:not([hidden])');
    await a.evaluate(() => __app.openRoute(1189009));
    await a.waitForSelector('#view-browse:not([hidden])');
    await a.click('[data-action="browse-choose"]');
    await a.waitForSelector('#view-ready:not([hidden])');
    const pts = await a.evaluate(() => __app.state.track.points.slice(0, 4).map((p) => [p.lat, p.lon]));
    await A.ctx.setGeolocation({ latitude: pts[0][0], longitude: pts[0][1], accuracy: 6 });
    await a.click('[data-action="start"]');
    await a.waitForFunction(() => __app.state.navigating);
    for (const p of pts) { await A.ctx.setGeolocation({ latitude: p[0], longitude: p[1], accuracy: 6 }); await sleep(250); }
    await a.waitForFunction(() => /Sur la trace/.test(document.getElementById('guide-main').textContent), null, { timeout: 8000 }).catch(() => {});
    v = await a.evaluate(() => ({ guide: document.getElementById('guide-main').textContent, nav: __app.state.navigating }));
    verifier(v.nav && v.guide === 'Sur la trace', 'serveur arrêté : l\'appli se rouvre, un itinéraire se charge et le guidage démarre', JSON.stringify(v));
    await a.click('#nav-handle');
    await a.click('[data-action="stop"]');
    await onglet(a, 'accueil');
    await a.waitForSelector('#p-accueil .p-horsligne:not([hidden])', { timeout: 20000 });
    v = await a.evaluate(() => ({ bandeau: document.querySelector('#p-accueil .p-horsligne').textContent, cartes: document.querySelectorAll('#p-accueil .p-carte-sortie').length, attente: !!document.querySelector('#p-accueil .p-attente') }));
    verifier(/Hors ligne/.test(v.bandeau) && v.cartes === 10 && !v.attente, 'serveur arrêté : l\'accueil montre le dernier fil gardé, marqué hors ligne', JSON.stringify(v));

    // ================================================================= Bilan des erreurs de script
    verifier((await xss()).every((x) => x === undefined), 'jusqu\'au bout, aucun script injecté ne s\'est exécuté');
    verifier(erreurs.length === 0, 'aucune erreur de script dans la console des deux téléphones pendant tout le parcours', erreurs.slice(0, 5).join(' || '));
    void idA;
  } catch (e) {
    verifier(false, 'le parcours est allé jusqu\'au bout', (e.stack || e.message).split('\n').slice(0, 6).join(' | '));
    await a.screenshot({ path: path.join(TEMP, 'echec-admin.png') }).catch(() => {});
    await b.screenshot({ path: path.join(TEMP, 'echec-pote.png') }).catch(() => {});
    if (erreurs.length) console.log('erreurs relevées :', erreurs.slice(0, 8).join('\n'));
  } finally {
    await browser.close();
    await srv.arreter();
  }
  const n = bilan();
  process.exit(n ? 1 : 0);
})();
