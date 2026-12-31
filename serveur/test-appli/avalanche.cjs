// Bulletin d'avalanche sur l'accueil : bon massif d'après le GPS, bulletin valable,
// bulletin périmé signalé, rien d'affiché tant qu'aucun bulletin n'existe, relecture
// sans réseau, fichier mal formé refusé. Les bulletins sont servis par le test à la
// place de la branche « donnees-bra ».
//
//   node serveur/test-appli/avalanche.cjs        (port 8793 ; PORT_ESSAI pour en changer)
const { chromium, launchOpts, TELEPHONE, sleep, lancerServeur, verifier, bilan, surveiller, carteChargee } = require('./aide.cjs');

const PORT = Number(process.env.PORT_ESSAI || 8793);
const local = (ms) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Paris', dateStyle: 'short', timeStyle: 'medium' }).format(new Date(ms)).replace(' ', 'T');
function bulletin(id, nom, { emis = Date.now() - 3 * 3600e3, valide = Date.now() + 20 * 3600e3, max = 3 } = {}) {
  return {
    massif: { id, nom }, emis: local(emis), valide: local(valide), diffuse: local(emis), amende: false,
    risque: { max, altitude: 2000, bas: { niveau: 2, evolution: null, zone: '<2000' }, haut: { niveau: max, evolution: null, zone: '>2000' }, commentaire: 'Au-dessus de 2000m indice de risque marqué.' },
    pentes: ['N', 'NE', 'NW'], pentesCommentaire: '', resume: 'Résumé', naturel: 'Départs <b>spontanés</b> rares.', accidentel: 'Plaques <img src=x onerror="window.__xss=9"> friables.', avis: '',
    demain: { max: 4, date: local(Date.now() + 86400e3), titre: 'Indice de risque fort', commentaire: 'Risque en hausse.' },
    stabilite: { titre: 'PLAQUES FRIABLES EN VERSANT NORD', texte: 'Texte du prévisionniste.\n\nDeuxième paragraphe.', situations: [1] },
    qualite: 'Poudreuse en versant nord.', enneigement: { limiteNord: 1500, limiteSud: 2100, niveaux: [{ alti: 2000, nord: 60, sud: 20 }] },
    neigeFraiche: { altitude: 1800, jours: [{ date: local(Date.now()).slice(0, 10) + 'T00:00:00', min: 5, max: 10 }] }, meteo: { commentaire: 'Vent de nord-ouest.', echeances: [] }, source: 'Météo-France',
  };
}

(async () => {
  const srv = await lancerServeur(PORT);
  const browser = await chromium.launch(launchOpts);
  const erreurs = [];
  let reponse = () => ({ status: 404, body: 'Not Found' });
  const demandes = [];
  const ctx = await browser.newContext({ ...TELEPHONE, permissions: ['geolocation'], geolocation: { latitude: 44.7, longitude: 6.868, accuracy: 6 } }); // Saint-Véran
  await ctx.route('https://raw.githubusercontent.com/**', (route) => {
    const id = Number(route.request().url().match(/\/(\d+)\.json/)?.[1]);
    demandes.push(id);
    const r = reponse(id);
    return route.fulfill({ status: r.status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: typeof r.body === 'string' ? r.body : JSON.stringify(r.body) });
  });
  const p = await ctx.newPage();
  surveiller(p, 'tel', erreurs);
  const etat = () => p.evaluate(() => { const e = document.getElementById('accueil-bra'); return e ? { cache: e.hidden, texte: e.textContent, perime: !!e.querySelector('.bra-carte.perime'), niveaux: [...e.querySelectorAll('.bra-niv')].map((n) => n.textContent).join('') } : null; });
  const attendre = (f, t = 9000) => p.waitForFunction(f, null, { timeout: t }).then(() => true, () => false);
  try {
    await p.goto(srv.url); await carteChargee(p);
    await p.click('#onglets [data-onglet="accueil"]');
    await p.getByRole('button', { name: "J'ai un code d'invitation" }).click();
    await p.fill('input[name="code"]', srv.codeAdmin()); await p.fill('input[name="identifiant"]', 'camille'); await p.fill('input[name="nom"]', 'Camille'); await p.fill('input[name="motDePasse"]', 'neige-poudreuse-42');
    await p.getByRole('button', { name: 'Créer mon compte' }).click();
    await attendre(() => !!document.getElementById('accueil-bra'));
    await p.evaluate(() => window.__app && document.querySelector('.p-position button')?.click()); // active le GPS
    await sleep(2500);

    // 1. Aucun bulletin publié : rien ne s'affiche
    let e = await etat();
    verifier(e && e.cache && e.texte === '', "aucun bulletin publié : rien d'affiché sur l'accueil", JSON.stringify(e));
    verifier(demandes.includes(17) && demandes.every((d) => d === 17), 'le bulletin demandé est celui du Queyras (massif 17), trouvé par le GPS', JSON.stringify(demandes));

    // 2. Fichier mal formé : refusé
    reponse = () => ({ status: 200, body: { massif: { id: 17, nom: 'Queyras' }, risque: { max: 9 } } });
    await p.evaluate(() => (window.__t0 = Date.now())); await sleep(100);
    await ctx.clock?.install?.().catch(() => {});
    await p.reload(); await carteChargee(p); await p.click('#onglets [data-onglet="accueil"]'); await sleep(3500);
    e = await etat();
    verifier(e && e.cache, 'fichier mal formé : rien d affiché', JSON.stringify(e));

    // 3. Bulletin valable
    reponse = (id) => ({ status: 200, body: bulletin(id, 'Queyras') });
    await p.reload(); await carteChargee(p); await p.click('#onglets [data-onglet="accueil"]');
    await attendre(() => { const el = document.getElementById('accueil-bra'); return el && !el.hidden; });
    e = await etat();
    verifier(e && !e.cache && /Queyras/.test(e.texte) && e.niveaux === '32' && /Valable jusqu/.test(e.texte) && /Source : Météo-France/.test(e.texte) && !e.perime, 'bulletin valable affiché : massif, indices par altitude, validité, source', JSON.stringify(e).slice(0, 260));
    verifier(/Au-dessus de 2000 m/.test(e.texte) && /En dessous de 2000 m/.test(e.texte) && /PLAQUES FRIABLES/.test(e.texte), 'indices du haut et du bas et titre du prévisionniste', '');
    await p.screenshot({ path: `${__dirname}/captures/54-accueil-bulletin-avalanche.png` });
    await p.click('#accueil-bra .bra-carte');
    await attendre(() => !!document.querySelector('.p-bra .bra-detail'));
    const d = await p.evaluate(() => { const c = document.querySelector('.p-bra .bra-detail'); return { texte: c.textContent, rose: c.querySelectorAll('.bra-rose path.on').length, img: c.querySelectorAll('img, b b').length, xss: window.__xss, large: document.documentElement.scrollWidth > innerWidth }; });
    verifier(/Pentes les plus dangereuses/.test(d.texte) && d.rose === 3 && /Tendance pour/.test(d.texte) && /Texte du prévisionniste/.test(d.texte) && /Neige fraîche à 1800 m/.test(d.texte) && /Source : Météo-France/.test(d.texte), 'bulletin complet : pentes, stabilité, tendance, neige, source', `rose ${d.rose}`);
    verifier(d.img === 0 && d.xss === undefined && /<img src=x/.test(d.texte), 'le texte du bulletin est affiché tel quel, jamais interprété', JSON.stringify({ img: d.img, xss: d.xss }));
    verifier(!d.large, 'page du bulletin sans débordement');
    await p.screenshot({ path: `${__dirname}/captures/55-bulletin-avalanche-complet.png` });
    await p.locator('.p-page .p-retour').last().click(); await sleep(400);

    // 4. Sans réseau : le bulletin gardé reste là
    const avant = demandes.length;
    await ctx.setOffline(true);
    await p.reload().catch(() => {}); await carteChargee(p).catch(() => {}); await p.click('#onglets [data-onglet="accueil"]').catch(() => {});
    const horsLigne = await attendre(() => { const el = document.getElementById('accueil-bra'); return el && !el.hidden; }, 15000);
    e = await etat();
    verifier(horsLigne && e && /Queyras/.test(e.texte) && !e.perime, 'sans réseau : le dernier bulletin lu est affiché, avec ses dates', JSON.stringify(e).slice(0, 160));
    await ctx.setOffline(false);

    // 5. Bulletin périmé (le nouveau n'a pas pu être lu) : signalé en rouge
    await p.evaluate(() => { const g = JSON.parse(localStorage.getItem('potes-bra')); const recule = (s) => { const t = new Date(s + 'Z').getTime() - 48 * 3600e3; return new Date(t).toISOString().slice(0, 19); }; g.bra.emis = recule(g.bra.emis); g.bra.valide = recule(g.bra.valide); g.lu = Date.now() - 48 * 3600e3; localStorage.setItem('potes-bra', JSON.stringify(g)); });
    reponse = () => ({ status: 503, body: 'indisponible' });
    await p.reload(); await carteChargee(p); await p.click('#onglets [data-onglet="accueil"]');
    await attendre(() => { const el = document.getElementById('accueil-bra'); return el && !el.hidden; });
    e = await etat();
    verifier(e && e.perime && /Bulletin périmé/.test(e.texte) && !/Valable jusqu/.test(e.texte), 'bulletin périmé : bandeau « périmé », jamais présenté comme valable', JSON.stringify(e).slice(0, 200));
    await p.screenshot({ path: `${__dirname}/captures/56-accueil-bulletin-perime.png` });
    verifier(demandes.length > avant, 'un bulletin périmé est redemandé dès que le réseau est là', `${demandes.length - avant} demande(s)`);

    // 6. Hors des massifs à bulletin : rien
    await ctx.setGeolocation({ latitude: 48.85, longitude: 2.35, accuracy: 10 });
    await p.evaluate(() => localStorage.removeItem('vue'));
    await p.reload(); await carteChargee(p); await p.click('#onglets [data-onglet="accueil"]'); await sleep(4500);
    e = await etat();
    verifier(e && e.cache, 'à Paris : pas de bulletin', JSON.stringify(e).slice(0, 120));
    verifier(erreurs.length === 0, 'aucune erreur de script', erreurs.slice(0, 3).join(' | '));
  } catch (err) {
    verifier(false, 'le test est allé au bout', err.message.split('\n')[0]);
    await p.screenshot({ path: `${__dirname}/captures/zz-avalanche-erreur.png` }).catch(() => {});
  }
  await browser.close();
  await srv.arreter();
  process.exit(bilan() ? 1 : 0);
})();
