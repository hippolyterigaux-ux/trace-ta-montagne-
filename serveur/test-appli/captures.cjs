// Captures d'écran de l'édition « potes » avec un contenu réaliste (un groupe du Queyras) :
// le serveur est rempli par son API, puis chaque écran est photographié sur un téléphone
// de 390 × 844 (deux pixels par point), un petit écran de 360 × 640 et un écran à encoche.
// Au passage, on vérifie que rien ne dépasse de l'écran en largeur.
//
//   node serveur/test-appli/captures.cjs          (port 8792 ; images dans serveur/test-appli/captures/)
const fs = require('node:fs');
const path = require('node:path');
const { chromium, launchOpts, TELEPHONE, TEMP, sleep, lancerServeur, api, traceSortie, chiffresTrace, ecrireGpx, fabriquerPhotos, verifier, bilan, surveiller, carteChargee, debordements, cibles } = require('./aide.cjs');

const PORT = Number(process.env.PORT_ESSAI || 8792);
// CAPTURES=dossier et MODE=dark permettent de refaire la série en mode sombre ailleurs.
const SORTIE = process.env.CAPTURES || path.join(__dirname, 'captures');
const MDP = 'neige-poudreuse-42';
const jour = (n) => { const d = new Date(Date.now() - n * 86400000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

(async () => {
  fs.mkdirSync(SORTIE, { recursive: true });
  for (const f of fs.readdirSync(SORTIE)) if (f.endsWith('.png')) fs.unlinkSync(path.join(SORTIE, f));
  const srv = await lancerServeur(PORT);
  const url = srv.url;
  const browser = await chromium.launch(launchOpts);
  const erreurs = [];
  // Position simulée au-dessus de Saint-Véran, avec une altitude (le navigateur d'essai n'en donne pas).
  const gps = () => {
    const faux = (ok) => { const envoyer = () => ok({ coords: { latitude: 44.6912, longitude: 6.8731, accuracy: 5, altitude: 2284, altitudeAccuracy: 4, heading: null, speed: 0 }, timestamp: Date.now() }); envoyer(); return setInterval(envoyer, 3000); };
    navigator.geolocation.watchPosition = faux;
    navigator.geolocation.clearWatch = (id) => clearInterval(id);
  };
  const telephone = async (nom, options = {}) => {
    const ctx = await browser.newContext({ ...TELEPHONE, colorScheme: process.env.MODE === 'dark' ? 'dark' : 'light', deviceScaleFactor: 2, permissions: ['geolocation'], geolocation: { latitude: 44.6912, longitude: 6.8731, accuracy: 5 }, ...options });
    await ctx.addInitScript(gps);
    const page = await ctx.newPage();
    surveiller(page, nom, erreurs);
    return { ctx, page };
  };

  try {
    // ------------------------------------------------------------ Le groupe
    const prep = await telephone('préparation');
    await prep.page.goto(url);
    const dossier = path.join(TEMP, `captures-${Date.now()}`);
    const photos = (await fabriquerPhotos(prep.page, dossier, 9, 1920, 1440)).map((f) => fs.readFileSync(f));
    const portraits = (await fabriquerPhotos(prep.page, path.join(dossier, 'avatars'), 3, 512, 512)).map((f) => fs.readFileSync(f));
    await prep.ctx.close();

    const jetons = {};
    const inscrire = async (code, identifiant, nom, profil) => {
      const r = await api(url, 'POST', '/inscription', { corps: { code, identifiant, nom, motDePasse: MDP } });
      jetons[identifiant] = r.jeton;
      if (profil) await api(url, 'PUT', '/moi', { jeton: r.jeton, corps: profil });
    };
    await inscrire(srv.codeAdmin(), 'camille', 'Camille Roux', { lieu: 'Guillestre', bio: 'Ski de rando dès qu\'il neige, vélo le reste du temps. Toujours partante pour un lever de soleil au sommet.' });
    const inviter = async (corps) => (await api(url, 'POST', '/admin/invitations', { jeton: jetons.camille, corps })).code;
    await inscrire(await inviter({ note: 'Pour Léa' }), 'lea', 'Léa Faure', { lieu: 'Abriès', bio: 'Monitrice de ski, amoureuse du Queyras.' });
    const codeGroupe = await inviter({ note: 'Les copains du club', utilisations: 5, joursValidite: 30 });
    await inscrire(codeGroupe, 'baptiste', 'Baptiste Meyer', { lieu: 'Briançon' });
    await inscrire(codeGroupe, 'manon', 'Manon Albrand', { lieu: 'Saint-Véran', bio: 'Raquettes, photo et génépi.' });
    await inscrire(codeGroupe, 'hugo.g', 'Hugo Garcin', { lieu: 'Ceillac' });
    await inviter({ note: 'Pour Zoé, la cousine de Manon', joursValidite: 7 });
    await api(url, 'PUT', '/moi/avatar', { jeton: jetons.lea, image: portraits[0] });
    await api(url, 'PUT', '/moi/avatar', { jeton: jetons.manon, image: portraits[1] });

    const publier = async (qui, corps, itineraire, images = [], heure = '08:10') => {
      if (itineraire) {
        const t = traceSortie(itineraire, { depart: `${corps.date}T${heure}:00+01:00` });
        Object.assign(corps, chiffresTrace(t.points), { trace: t.points });
      }
      const s = (await api(url, 'POST', '/sorties', { jeton: jetons[qui], corps })).sortie;
      for (const [i, legende] of images) await api(url, 'POST', `/sorties/${s.id}/photos${legende ? `?legende=${encodeURIComponent(legende)}` : ''}`, { jeton: jetons[qui], image: photos[i] });
      return s.id;
    };
    // Les plus anciennes d'abord : statistiques de Camille sur trois mois.
    const anciennes = [[82, 'Crête de Vars en raquettes', 'raquettes', 640, 9200, 12600], [71, 'Pic de Château Renard', 'ski_rando', 1010, 11800, 16200], [64, 'Col Agnel, premières neiges', 'ski_rando', 780, 10400, 13500],
      [55, 'Pain de Sucre, arête sud-ouest', 'alpinisme', 620, 6100, 15300], [47, 'Lac Sainte-Anne depuis Ceillac', 'randonnee', 760, 13200, 17100], [40, 'Col de Chamoussière', 'ski_rando', 930, 12100, 15900],
      [33, 'Pic de Caramantran', 'ski_rando', 1080, 13900, 18600], [26, 'Tour du Bric Bouchet', 'ski_rando', 1420, 17800, 24300], [19, 'Sommet Bucher au coucher du soleil', 'raquettes', 590, 8700, 10800]];
    for (const [n, titre, activite, denivele, distance, duree] of anciennes) await publier('camille', { titre, date: jour(n), activite, denivele, denivelePerdu: denivele, distance, duree, conditions: 'good' });
    await publier('camille', { titre: 'Petit Rochebrune par les Fonts de Cervières', date: jour(12), activite: 'ski_rando', conditions: 'average', itineraire: 'Depuis les Fonts de Cervières', note: 'Neige soufflée sur le haut, on a déchaussé pour les trente derniers mètres.' }, 1656635, [[6, 'L\'arête finale']]);
    await publier('camille', { titre: 'Tête de Girardin, la boucle par Ceillac', date: jour(6), activite: 'ski_rando', conditions: 'good', itineraire: 'Boucle sud-ouest puis sud-est depuis Ceillac', note: 'Belle boucle, regel correct. Vallon du Cristillan bien tracé.' }, 415513, [[4, 'Le lac Sainte-Anne sous la neige'], [5, '']]);
    const idManon = await publier('manon', { titre: 'Pointe des Sagnes Longues', date: jour(4), activite: 'ski_rando', conditions: 'excellent', itineraire: 'Versant sud, par la chapelle de Clausis', note: 'Journée parfaite : grand beau, pas un souffle de vent et vingt centimètres de fraîche sur fond dur.\nAttention à la corniche sous le sommet, côté est.' }, 1070880, [[2, 'Sous le sommet'], [3, 'La chapelle de Clausis']], '07:40');
    const idHugo = await publier('hugo.g', { titre: 'Col Vieux en raquettes', date: jour(3), activite: 'raquettes', conditions: 'average', itineraire: 'Depuis le Roux d\'Abriès' }, 1189009, [], '09:30');
    const idBaptiste = await publier('baptiste', { titre: 'Col de l\'Izoard par la Casse Déserte', date: jour(2), activite: 'ski_rando', conditions: 'good', itineraire: 'Versant sud depuis Brunissard', note: 'Route fermée et damée jusqu\'au refuge Napoléon, ensuite c\'est tout bon.' }, 971502, [[7, 'La Casse Déserte']], '08:45');
    const idLea = await publier('lea', { titre: 'Tête de Jacquette, la combe sud-ouest', date: jour(1), activite: 'ski_rando', conditions: 'good', itineraire: 'Depuis Ristolas, par le vallon de Ségure', note: 'Poudreuse tassée dans le vallon, moquette sur le bas vers midi.\nVent fort au col : la corniche se recharge, à surveiller ces prochains jours.\nCouteaux utiles sous la crête.' }, 1073340, [[0, 'Au sommet, le Viso en face'], [1, 'La combe de descente'], [8, 'Retour à Ristolas']]);
    const idCamille = await publier('camille', { titre: 'Pic de Ségure depuis le refuge Agnel', date: jour(0), activite: 'ski_alpinisme', conditions: 'good', itineraire: 'Traversée sud-ouest', denivele: 1100, denivelePerdu: 1100, distance: 12800, duree: 19800, altMax: 2990, note: 'Sortie du jour, la trace arrive ce soir !' });

    const suivre = (qui, cible) => api(url, 'POST', `/abonnements/${cible}`, { jeton: jetons[qui] });
    for (const [q, c] of [['camille', 'lea'], ['camille', 'manon'], ['camille', 'baptiste'], ['lea', 'camille'], ['lea', 'manon'], ['manon', 'camille'], ['manon', 'lea'], ['baptiste', 'camille'], ['hugo.g', 'camille'], ['hugo.g', 'lea'], ['baptiste', 'lea']]) await suivre(q, c);
    const cham = (qui, id) => api(url, 'POST', `/sorties/${id}/cham`, { jeton: jetons[qui] });
    for (const q of ['camille', 'manon', 'baptiste', 'hugo.g']) await cham(q, idLea);
    for (const q of ['lea', 'camille']) await cham(q, idManon);
    for (const q of ['lea', 'manon', 'hugo.g']) await cham(q, idCamille);
    await cham('lea', idBaptiste);
    const commenter = (qui, id, texte) => api(url, 'POST', `/sorties/${id}/commentaires`, { jeton: jetons[qui], corps: { texte } });
    await commenter('manon', idLea, 'Magnifique ! La combe avait l\'air en super conditions.');
    await commenter('baptiste', idLea, 'Vous êtes partis à quelle heure ? On pensait y aller samedi.');
    await commenter('lea', idLea, 'Départ 8 h du parking de Ristolas, au sommet vers midi. Prenez les couteaux !');
    await commenter('camille', idManon, 'Quelle lumière sur la deuxième photo…');
    await commenter('lea', idCamille, 'Trop bien, vivement la trace !');
    await api(url, 'PUT', `/afaire/sortie:${idManon}`, { jeton: jetons.camille, corps: { type: 'sortie', ref: idManon, nom: 'Pointe des Sagnes Longues' } });
    await api(url, 'PUT', `/afaire/sortie:${idBaptiste}`, { jeton: jetons.camille, corps: { type: 'sortie', ref: idBaptiste, nom: 'Col de l\'Izoard par la Casse Déserte' } });
    await api(url, 'POST', `/sorties/${idHugo}/signalements`, { jeton: jetons.baptiste, corps: { motif: 'La trace traverse la zone de quiétude des tétras-lyres au-dessus du Roux : à corriger ou à préciser.' } });

    // ------------------------------------------------------------ Captures
    let numero = 0;
    const petites = new Set(); // zones tactiles trop petites ou sans nom, tous écrans confondus
    const prendre = async (page, nom, { attente = 500, controle = true } = {}) => {
      await sleep(attente);
      const fichier = `${String(++numero).padStart(2, '0')}-${nom}.png`;
      await page.screenshot({ path: path.join(SORTIE, fichier) });
      if (controle) {
        const d = await debordements(page);
        verifier(d.length === 0, `${fichier} : rien ne dépasse en largeur`, d.join(' ; '));
      } else console.log(`      ${fichier}`);
      for (const c of await cibles(page)) petites.add(c);
    };
    const onglet = (p, id) => p.click(`#onglets [data-onglet="${id}"]`);
    const haut = (p) => p.locator('.p-page').last();
    const retour = async (p) => { const n = await p.locator('.p-page, .p-feuille').count(); await p.locator('.p-page .p-retour, .p-feuille .close').last().click(); await p.waitForFunction((n) => document.querySelectorAll('.p-page, .p-feuille').length < n, n); };
    const defiler = (p, sel, y) => p.evaluate(([sel, y]) => { const e = [...document.querySelectorAll(sel)].pop(); e.scrollTop = y; }, [sel, y]);
    const jusqua = (p, sel) => p.evaluate((sel) => { const e = [...document.querySelectorAll(sel)].pop(); e.scrollIntoView({ block: 'start' }); const c = e.closest('.p-corps, .p-defile'); c.scrollTop -= 12; }, sel);
    const connecter = async (p, identifiant) => {
      await p.fill('input[name="identifiant"]', identifiant);
      await p.fill('input[name="motDePasse"]', MDP);
      await p.getByRole('button', { name: 'Se connecter' }).click();
    };

    // --- Sans compte ---
    const C = await telephone('camille');
    const c = C.page;
    await c.goto(url);
    await carteChargee(c);
    await c.waitForSelector('#onglets');
    await c.waitForFunction(() => __map.areTilesLoaded(), null, { timeout: 30000 }).catch(() => {});
    await prendre(c, 'carte-et-onglets', { attente: 1500 });
    await onglet(c, 'accueil');
    await prendre(c, 'connexion');
    await c.getByRole('button', { name: "J'ai un code d'invitation" }).click();
    await c.fill('input[name="code"]', 'K7QD-M2XP-9HTA');
    await c.fill('input[name="identifiant"]', 'zoe.albrand');
    await c.fill('input[name="nom"]', 'Zoé');
    await prendre(c, 'inscription');
    await c.getByRole('button', { name: "J'ai déjà un compte" }).click();
    await connecter(c, 'camille');

    // --- Accueil ---
    await c.waitForSelector('#p-accueil .p-carte-sortie');
    await c.locator('#p-accueil .p-bascule').getByRole('tab', { name: 'Abonnements' }).click();
    await c.waitForSelector('#p-accueil .p-carte-sortie .p-photo img');
    await prendre(c, 'accueil-abonnements', { attente: 3500 });
    await jusqua(c, '#p-accueil .p-carte-sortie:nth-child(2)');
    await prendre(c, 'accueil-fil', { attente: 3500 });
    await c.locator('#p-accueil .p-bascule').getByRole('tab', { name: 'Tous' }).click();
    await c.waitForFunction(() => document.querySelectorAll('#p-accueil .p-carte-sortie').length >= 6);
    await jusqua(c, '#p-accueil .p-carte-sortie:nth-child(4)');
    await prendre(c, 'accueil-tous', { attente: 3500 });

    // --- Une sortie ---
    await defiler(c, '#p-accueil .p-defile', 0);
    await c.locator('#p-accueil .p-carte-sortie', { hasText: 'Jacquette' }).click();
    await haut(c).locator('.p-chiffres.six').waitFor();
    await haut(c).locator('.p-photo.p-tete img').waitFor();
    await prendre(c, 'sortie', { attente: 800 });
    await jusqua(c, '.p-page-sortie .p-minicarte.p-grande');
    await prendre(c, 'sortie-carte-profil', { attente: 3500 });
    await jusqua(c, '.p-page-sortie .p-galerie');
    await haut(c).locator('.p-galerie img').nth(2).waitFor();
    await prendre(c, 'sortie-photos-recit', { attente: 800 });
    await jusqua(c, '.p-page-sortie .p-chams');
    await prendre(c, 'sortie-chams-commentaires');
    await haut(c).locator('.p-qui').click();
    await prendre(c, 'sortie-qui-a-donne-un-cham');
    await retour(c);
    await haut(c).locator('.p-galerie button').first().click();
    await c.waitForSelector('.p-visionneuse img');
    await prendre(c, 'photo-en-grand', { controle: false });
    await c.click('.p-visionneuse');
    await haut(c).getByRole('button', { name: 'Signaler le contenu' }).click();
    await c.locator('.p-feuille textarea').fill('Photo hors sujet.');
    await prendre(c, 'signaler');
    await retour(c);

    // --- Carte : aperçu, trace à suivre, guidage ---
    await jusqua(c, '.p-page-sortie .p-actions-trace');
    await haut(c).getByRole('button', { name: 'Voir sur la carte' }).click();
    await c.waitForSelector('#potes-apercu:not([hidden])');
    await c.waitForFunction(() => __map.areTilesLoaded(), null, { timeout: 30000 }).catch(() => {});
    await prendre(c, 'carte-apercu-d-une-sortie', { attente: 2500 });
    await c.click('#potes-apercu .primary');
    await c.waitForSelector('#view-ready:not([hidden])');
    await c.waitForFunction(() => __map.areTilesLoaded(), null, { timeout: 30000 }).catch(() => {});
    await prendre(c, 'carte-trace-a-suivre', { attente: 2500 });
    await c.click('[data-action="start"]');
    await c.waitForFunction(() => __app.state.navigating);
    await c.waitForFunction(() => __map.areTilesLoaded(), null, { timeout: 30000 }).catch(() => {});
    await prendre(c, 'carte-guidage-sans-onglets', { attente: 3000 });
    await c.click('#nav-handle');
    await c.click('[data-action="stop"]');
    await c.evaluate(() => __app.setTrack(null));

    // --- Publier ---
    await onglet(c, 'accueil');
    await c.click('#p-accueil .p-publier');
    await prendre(c, 'publier-choix-de-la-trace');
    const gpx = ecrireGpx(path.join(dossier, 'segure.gpx'), 'Pic de Ségure', traceSortie(857351, { depart: `${jour(0)}T07:50:00+01:00` }).points);
    await haut(c).locator('input[type="file"][accept*="gpx"]').setInputFiles(gpx);
    await haut(c).locator('.p-trace-resume').waitFor();
    await haut(c).locator('[name="titre"]').fill('Pic de Ségure depuis le refuge Agnel');
    await haut(c).locator('[name="itineraire"]').fill('Traversée sud-ouest');
    await haut(c).locator('[name="conditions"]').selectOption('good');
    await prendre(c, 'publier-trace-et-champs', { attente: 3000 });
    await jusqua(c, '.p-page-publier h3:nth-of-type(3)');
    await prendre(c, 'publier-chiffres');
    await haut(c).locator('[name="note"]').fill('Regel excellent, neige transformée vers 11 h dans la face sud.');
    await haut(c).locator('#potes-choix-photos').setInputFiles([path.join(dossier, 'photo-4.jpg'), path.join(dossier, 'photo-6.jpg')]);
    await haut(c).locator('.p-photo-ligne').nth(1).waitFor();
    await haut(c).locator('.p-photo-ligne input').first().fill('Le refuge au petit matin');
    await defiler(c, '.p-page-publier .p-corps', 99999);
    await prendre(c, 'publier-photos');
    await retour(c);

    // --- Profil ---
    await onglet(c, 'profil');
    await c.waitForSelector('#p-profil .p-graphe-svg rect');
    await c.locator('#p-profil .p-periodes').getByRole('tab', { name: /^90.jours$/ }).click();
    await c.waitForFunction(() => document.querySelectorAll('#p-profil .p-graphe-svg rect').length >= 12);
    await prendre(c, 'profil', { attente: 800 });
    await jusqua(c, '#p-profil .p-stats-zone');
    await prendre(c, 'profil-statistiques');
    await c.locator('#p-profil .p-periodes').getByRole('tab', { name: /^Depuis le.début$/ }).click();
    await sleep(600);
    await jusqua(c, '#p-profil .p-bascule');
    await prendre(c, 'profil-sorties', { attente: 3000 });
    await c.locator('#p-profil .p-bascule').getByRole('tab', { name: 'À faire' }).click();
    await c.waitForSelector('#p-profil .p-afaire .p-membre');
    await prendre(c, 'profil-a-faire');
    await defiler(c, '#p-profil .p-defile', 0);
    await c.locator('#p-profil .p-compteurs button').first().click();
    await c.waitForSelector('.p-feuille .p-membre');
    await prendre(c, 'profil-mes-abonnes');
    await retour(c);
    await c.click('#p-profil [aria-label="Mon compte"]');
    await prendre(c, 'mon-compte');
    await c.locator('.p-feuille').getByRole('button', { name: /Modifier mon profil/ }).click();
    await prendre(c, 'modifier-mon-profil');
    await retour(c);
    await c.click('#p-profil [aria-label="Mon compte"]');
    await c.locator('.p-feuille').getByRole('button', { name: /Changer de mot de passe/ }).click();
    await prendre(c, 'changer-de-mot-de-passe');
    await retour(c);

    // --- Membres, profil d'un autre ---
    await c.getByRole('button', { name: 'Membres', exact: true }).click();
    await haut(c).locator('.p-membre').nth(3).waitFor();
    await prendre(c, 'membres', { attente: 800 });
    await haut(c).locator('.p-membre-qui', { hasText: 'Léa Faure' }).click();
    await haut(c).locator('.p-graphe-svg rect').first().waitFor();
    await prendre(c, 'profil-d-un-membre', { attente: 1200 });
    await retour(c);
    await retour(c);

    // --- Administration ---
    await c.getByRole('button', { name: 'Administration' }).click();
    await haut(c).locator('.p-tuiles').waitFor();
    await prendre(c, 'admin-resume');
    await haut(c).getByRole('tab', { name: 'Invitations' }).click();
    await haut(c).locator('.p-invitation').first().waitFor();
    await prendre(c, 'admin-invitations');
    await haut(c).locator('input[name="note"]').fill('Pour Théo');
    await haut(c).getByRole('button', { name: 'Créer une invitation' }).click();
    await c.waitForSelector('.p-feuille .p-code');
    await prendre(c, 'admin-invitation-creee');
    await retour(c);
    await haut(c).getByRole('tab', { name: 'Membres' }).click();
    await haut(c).locator('.p-membre').nth(3).waitFor();
    await prendre(c, 'admin-membres', { attente: 800 });
    await haut(c).locator('.p-membre', { hasText: '@hugo.g' }).getByRole('button', { name: 'Gérer', exact: true }).click();
    await prendre(c, 'admin-gerer-un-membre');
    await retour(c);
    await haut(c).getByRole('tab', { name: 'Signalements' }).click();
    await haut(c).locator('.p-signalement').waitFor();
    await prendre(c, 'admin-signalements');
    await retour(c);

    // --- Hors ligne ---
    await onglet(c, 'accueil');
    await C.ctx.setOffline(true);
    await onglet(c, 'accueil');
    await c.waitForSelector('#p-accueil .p-horsligne:not([hidden])');
    await defiler(c, '#p-accueil .p-defile', 0);
    await prendre(c, 'accueil-hors-ligne', { attente: 800 });
    await C.ctx.setOffline(false);
    await C.ctx.close();

    // --- Petit écran (360 × 640) ---
    const P = await telephone('petit écran', { viewport: { width: 360, height: 640 } });
    const p = P.page;
    await p.goto(url);
    await carteChargee(p);
    await p.waitForFunction(() => __map.areTilesLoaded(), null, { timeout: 30000 }).catch(() => {});
    await prendre(p, 'petit-ecran-carte', { attente: 1500 });
    await onglet(p, 'accueil');
    await prendre(p, 'petit-ecran-connexion');
    await connecter(p, 'lea');
    await p.waitForSelector('#p-accueil .p-carte-sortie');
    await prendre(p, 'petit-ecran-accueil', { attente: 3500 });
    await p.locator('#p-accueil .p-carte-sortie', { hasText: 'Jacquette' }).click();
    await haut(p).locator('.p-chiffres.six').waitFor();
    await prendre(p, 'petit-ecran-sortie', { attente: 1500 });
    await jusqua(p, '.p-page-sortie .p-actions-trace');
    await prendre(p, 'petit-ecran-sortie-actions');
    await jusqua(p, '.p-page-sortie .p-chams');
    await prendre(p, 'petit-ecran-sortie-commentaires');
    await haut(p).getByRole('button', { name: 'Modifier' }).click();
    await prendre(p, 'petit-ecran-modifier-la-sortie');
    await jusqua(p, '.p-page-publier h3:nth-of-type(3)');
    await prendre(p, 'petit-ecran-modifier-chiffres');
    await retour(p);
    await retour(p);
    await onglet(p, 'profil');
    await p.waitForSelector('#p-profil .p-graphe-svg rect');
    await prendre(p, 'petit-ecran-profil', { attente: 800 });
    await jusqua(p, '#p-profil .p-stats-zone');
    await prendre(p, 'petit-ecran-profil-statistiques');
    await p.getByRole('button', { name: 'Membres', exact: true }).click();
    await haut(p).locator('.p-membre').nth(3).waitFor();
    await prendre(p, 'petit-ecran-membres', { attente: 600 });
    await retour(p);
    await P.ctx.close();

    // --- Écran à encoche : marges de sécurité simulées (haut 47, bas 34), comme sur un iPhone installé ---
    const E = await telephone('encoche');
    const e = E.page;
    await E.ctx.addInitScript(() => {
      window.addEventListener('DOMContentLoaded', () => {
        const st = document.createElement('style');
        st.textContent = ':root{--sat:47px !important;--sab:34px !important}.faux-encoche{position:fixed;z-index:99;left:50%;transform:translateX(-50%);background:#000;pointer-events:none}';
        document.head.append(st);
        const haut = Object.assign(document.createElement('div'), { className: 'faux-encoche' });
        haut.style.cssText = 'top:11px;width:126px;height:34px;border-radius:20px';
        const bas = Object.assign(document.createElement('div'), { className: 'faux-encoche' });
        bas.style.cssText = 'bottom:8px;width:134px;height:5px;border-radius:3px;background:#fff;opacity:.9';
        document.body.append(haut, bas);
      });
    });
    await e.goto(url);
    await carteChargee(e);
    await e.waitForSelector('#onglets');
    await e.waitForFunction(() => __map.areTilesLoaded(), null, { timeout: 30000 }).catch(() => {});
    let v = await e.evaluate(() => { const o = document.getElementById('onglets').getBoundingClientRect(); const b = document.querySelector('#onglets button').getBoundingClientRect(); const dernier = [...document.querySelectorAll('#view-empty button')].filter((x) => !x.hidden).pop().getBoundingClientRect(); return { onglets: [o.top, o.bottom], bouton: [b.top, b.bottom], panneau: dernier.bottom }; });
    verifier(v.onglets[1] === 844 && v.bouton[1] <= 844 - 33 && v.panneau <= v.onglets[0] - 8, 'encoche : les onglets restent au-dessus de la barre d\'accueil du téléphone, le panneau au-dessus des onglets', JSON.stringify(v));
    await prendre(e, 'encoche-carte', { attente: 1500 });
    await onglet(e, 'accueil');
    await connecter(e, 'manon');
    await e.waitForSelector('#p-accueil .p-carte-sortie .p-photo img');
    v = await e.evaluate(() => document.querySelector('#p-accueil .p-barre h1').getBoundingClientRect().top);
    verifier(v >= 47, 'encoche : le titre de l\'accueil passe sous l\'encoche', v);
    await prendre(e, 'encoche-accueil', { attente: 3500 });
    await e.locator('#p-accueil .p-carte-sortie', { hasText: 'Sagnes' }).click();
    await haut(e).locator('.p-chiffres.six').waitFor();
    v = await e.evaluate(() => document.querySelector('.p-page .p-retour').getBoundingClientRect().top);
    verifier(v >= 47, 'encoche : le bouton retour d\'une page passe sous l\'encoche', v);
    await prendre(e, 'encoche-sortie', { attente: 1500 });
    await defiler(e, '.p-page-sortie .p-corps', 99999);
    await prendre(e, 'encoche-sortie-bas-de-page', { attente: 800 });
    await retour(e);
    await E.ctx.setGeolocation({ latitude: 44.6912, longitude: 6.8731, accuracy: 5 });
    await e.evaluate(() => __app.openRoute(1070880));
    await onglet(e, 'carte');
    await e.click('[data-action="browse-choose"]');
    await e.waitForSelector('#view-ready:not([hidden])');
    await e.waitForFunction(() => __map.areTilesLoaded(), null, { timeout: 30000 }).catch(() => {});
    await prendre(e, 'encoche-carte-trace', { attente: 2500 });
    await E.ctx.close();

    verifier(petites.size === 0, 'tout ce qui se touche fait au moins 44 points et porte un nom', [...petites].join(' ; '));
    verifier(erreurs.length === 0, 'aucune erreur de script pendant les captures', erreurs.slice(0, 4).join(' || '));
  } catch (err) {
    verifier(false, 'les captures sont allées jusqu\'au bout', (err.stack || err.message).split('\n').slice(0, 6).join(' | '));
  } finally {
    await browser.close();
    await srv.arreter();
  }
  process.exit(bilan() ? 1 : 0);
})();
