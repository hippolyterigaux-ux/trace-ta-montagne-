// Inscription ouverte à tous avec une adresse de courriel, dans un vrai navigateur, contre le VRAI
// serveur réglé en INSCRIPTION=courriel. Les courriels partent vers un faux relais local, où
// l'essai lit les codes comme une personne les lirait dans sa boîte.
//
//   node serveur/test-appli/courriel.cjs          (port 8793 ; PORT_ESSAI pour en changer)
const net = require('node:net');
const path = require('node:path');
const { chromium, launchOpts, TELEPHONE, TEMP, sleep, lancerServeur, verifier, bilan, surveiller, debordements } = require('./aide.cjs');

const PORT = Number(process.env.PORT_ESSAI || 8793);
const MDP = 'neige-poudreuse-42';
const CAPTURES = process.env.CAPTURES_COURRIEL || null; // dossier où ranger des captures d'écran

// Faux relais de courriel : garde les messages reçus, décodés.
function fauxRelais() {
  const boite = [];
  const serveur = net.createServer((prise) => {
    let tampon = '';
    let enDonnees = false;
    let destinataire = null;
    prise.write('220 relais.essai ESMTP\r\n');
    prise.on('error', () => {});
    prise.on('data', (m) => {
      tampon += m.toString('utf8');
      for (;;) {
        if (enDonnees) {
          const fin = tampon.indexOf('\r\n.\r\n');
          if (fin < 0) return;
          const [tete, corps] = tampon.slice(0, fin).split('\r\n\r\n');
          const sujet = /^Subject: ([\s\S]*?)\r\n(?! )/m.exec(`${tete}\r\n`)[1].replace(/\r\n /g, '')
            .replace(/=\?UTF-8\?B\?([^?]+)\?=/g, (_, b) => Buffer.from(b, 'base64').toString('utf8'));
          boite.push({ a: destinataire, sujet, texte: Buffer.from(corps, 'base64').toString('utf8') });
          tampon = tampon.slice(fin + 5);
          enDonnees = false;
          prise.write('250 OK\r\n');
          continue;
        }
        const i = tampon.indexOf('\r\n');
        if (i < 0) return;
        const ligne = tampon.slice(0, i);
        tampon = tampon.slice(i + 2);
        const mot = ligne.split(' ')[0].toUpperCase();
        if (mot === 'EHLO') prise.write('250-relais.essai\r\n250 AUTH PLAIN\r\n');
        else if (mot === 'AUTH') prise.write('235 OK\r\n');
        else if (mot === 'RCPT') {
          destinataire = /<(.*)>/.exec(ligne)[1];
          prise.write('250 OK\r\n');
        } else if (mot === 'DATA') {
          enDonnees = true;
          prise.write('354 Envoyez\r\n');
        } else if (mot === 'QUIT') prise.end('221 Au revoir\r\n');
        else prise.write('250 OK\r\n');
      }
    });
  });
  return new Promise((ok) => serveur.listen(0, '127.0.0.1', () => ok({ boite, port: serveur.address().port, fermer: () => serveur.close() })));
}

(async () => {
  const relais = await fauxRelais();
  const srv = await lancerServeur(PORT, {
    env: {
      INSCRIPTION: 'courriel', SMTP_HOTE: '127.0.0.1', SMTP_PORT: String(relais.port), SMTP_SECURITE: 'aucune',
      SMTP_UTILISATEUR: 'potes@exemple.fr', SMTP_MOT_DE_PASSE: 'mot-de-passe-du-relais',
    },
  });
  const browser = await chromium.launch(launchOpts);
  const erreurs = [];
  const telephone = async (nom) => {
    const ctx = await browser.newContext({ ...TELEPHONE });
    const page = await ctx.newPage();
    surveiller(page, nom, erreurs);
    await page.goto(srv.url);
    await page.waitForSelector('#onglets');
    return page;
  };
  let n = 0;
  const capture = async (p, nom) => {
    if (CAPTURES) await p.screenshot({ path: path.join(CAPTURES, `${String(++n).padStart(2, '0')}-${nom}.png`) });
  };
  const onglet = (p, id) => p.click(`#onglets [data-onglet="${id}"]`);
  const bouton = (p, nom) => p.locator('.p-connexion').getByRole('button', { name: nom, exact: true });
  const titre = (p) => p.locator('.p-connexion h1').textContent();
  const erreur = (p) => p.locator('.p-connexion .p-erreur').evaluate((e) => (e.hidden ? '' : e.textContent));
  const visibles = (p) => p.locator('.p-connexion form').evaluate((f) => [...f.querySelectorAll('label.field')].filter((l) => !l.hidden).map((l) => l.querySelector('input').name));
  // Attend le prochain courriel et renvoie son code à 6 chiffres (ou null s'il n'en contient pas).
  const prochainCourriel = async (avant) => {
    for (let i = 0; i < 100 && relais.boite.length <= avant; i++) await sleep(50);
    const m = relais.boite[avant];
    return m ? { ...m, code: /(\d{3}) (\d{3})/.exec(m.texte)?.slice(1).join('') ?? null } : null;
  };
  const deconnecter = async (p) => {
    await onglet(p, 'profil');
    await p.getByRole('button', { name: 'Mon compte' }).click();
    const quitter = p.getByRole('button', { name: 'Se déconnecter' });
    await quitter.click();
    await sleep(150);
    await p.locator('.p-feuille .danger').last().click();
    await p.waitForSelector('.p-connexion h1');
  };

  try {
    // ---------- Premier compte : l'administratrice ----------
    const a = await telephone('admin');
    await onglet(a, 'profil');
    await a.waitForSelector('.p-connexion h1');
    await bouton(a, 'Créer un compte').waitFor();
    verifier((await titre(a)) === 'Connexion', 'sans compte : écran de connexion');
    verifier(await bouton(a, 'Mot de passe oublié ?').isVisible(), 'mode courriel : « Créer un compte » et « Mot de passe oublié ? » proposés');
    verifier((await a.locator('.p-connexion label.field:not([hidden]) span').first().textContent()) === 'Identifiant ou adresse de courriel', 'la connexion accepte identifiant ou adresse');
    await capture(a, 'connexion');

    await bouton(a, 'Créer un compte').click();
    verifier(JSON.stringify(await visibles(a)) === '["courriel"]', "création de compte : d'abord l'adresse seule", JSON.stringify(await visibles(a)));
    await capture(a, 'adresse');
    await a.fill('input[name="courriel"]', 'pas une adresse');
    await bouton(a, 'Recevoir le code').click();
    await a.waitForFunction(() => !document.querySelector('.p-connexion .p-erreur').hidden);
    verifier(/adresse/.test(await erreur(a)), 'adresse incorrecte : message du serveur affiché', await erreur(a));

    let avant = relais.boite.length;
    await a.fill('input[name="courriel"]', 'Camille@Exemple.fr');
    await bouton(a, 'Recevoir le code').click();
    await a.waitForSelector('input[name="codeCourriel"]:visible');
    let recu = await prochainCourriel(avant);
    verifier(recu && recu.a === 'camille@exemple.fr' && /^\d{6} : votre code pour Les potes du Queyras$/.test(recu.sujet), 'le code arrive par courriel, à la bonne adresse', recu && `${recu.a} | ${recu.sujet}`);
    verifier(JSON.stringify(await visibles(a)) === '["codeCourriel","code","identifiant","nom","motDePasse"]', 'premier compte : code reçu, code administrateur, identifiant, nom, mot de passe', JSON.stringify(await visibles(a)));
    verifier((await a.locator('.p-connexion .p-intro').textContent()).includes('Camille@Exemple.fr'), "l'écran rappelle l'adresse où le code est parti");
    await capture(a, 'compte-premier');

    await a.fill('input[name="codeCourriel"]', recu.code === '000000' ? '000001' : '000000');
    await a.fill('input[name="code"]', srv.codeAdmin());
    await a.fill('input[name="identifiant"]', 'camille');
    await a.fill('input[name="nom"]', 'Camille Roux');
    await a.fill('input[name="motDePasse"]', MDP);
    await bouton(a, 'Créer mon compte').click();
    await a.waitForFunction(() => !document.querySelector('.p-connexion .p-erreur').hidden);
    verifier(/code de vérification/.test(await erreur(a)), 'mauvais code reçu par courriel : refus expliqué', await erreur(a));
    await a.fill('input[name="codeCourriel"]', `${recu.code.slice(0, 3)} ${recu.code.slice(3)}`);
    await bouton(a, 'Créer mon compte').click();
    await a.waitForSelector('.p-profil-nom, .p-arobase');
    let moi = await a.evaluate(() => JSON.parse(localStorage.getItem('potes-moi')));
    verifier(moi.role === 'admin' && moi.courriel === 'camille@exemple.fr', 'premier compte créé : administratrice, adresse enregistrée', JSON.stringify(moi));
    await a.getByRole('button', { name: 'Mon compte' }).click();
    verifier((await a.locator('.p-feuille').last().textContent()).includes('camille@exemple.fr'), '« Mon compte » rappelle l\'adresse');
    await capture(a, 'mon-compte');
    await a.locator('.p-feuille .close').last().click();

    // ---------- Un inconnu s'inscrit seul, sans invitation ----------
    const b = await telephone('nouveau');
    await onglet(b, 'accueil');
    await bouton(b, 'Créer un compte').click();
    avant = relais.boite.length;
    await b.fill('input[name="courriel"]', 'lea@exemple.fr');
    await bouton(b, 'Recevoir le code').click();
    await b.waitForSelector('input[name="codeCourriel"]:visible');
    recu = await prochainCourriel(avant);
    verifier(JSON.stringify(await visibles(b)) === '["codeCourriel","identifiant","nom","motDePasse"]', 'comptes suivants : plus de code administrateur demandé', JSON.stringify(await visibles(b)));
    await capture(b, 'compte');
    await b.fill('input[name="codeCourriel"]', recu.code);
    await b.fill('input[name="identifiant"]', 'camille');
    await b.fill('input[name="nom"]', 'Léa');
    await b.fill('input[name="motDePasse"]', MDP);
    await bouton(b, 'Créer mon compte').click();
    await b.waitForFunction(() => !document.querySelector('.p-connexion .p-erreur').hidden);
    verifier(/déjà pris/.test(await erreur(b)), 'identifiant déjà pris : message clair, on reste sur l\'écran', await erreur(b));
    await b.fill('input[name="identifiant"]', 'lea');
    await bouton(b, 'Créer mon compte').click();
    await b.waitForFunction(() => !document.querySelector('.p-connexion'));
    moi = await b.evaluate(() => JSON.parse(localStorage.getItem('potes-moi')));
    verifier(moi.role === 'membre' && moi.identifiant === 'lea', 'inscription ouverte : compte créé avec le même code après correction', JSON.stringify(moi));

    // L'administratrice voit l'adresse du nouveau membre ; les autres membres, non.
    await onglet(a, 'profil');
    await a.getByRole('button', { name: 'Mon compte' }).click();
    await a.locator('.p-feuille').last().getByRole('button', { name: /Administration/ }).click();
    await a.getByRole('button', { name: /membres? actifs?/ }).click();
    await a.getByRole('button', { name: 'Gérer Léa' }).click();
    verifier((await a.locator('.p-feuille').last().textContent()).includes('lea@exemple.fr'), "administration : l'adresse du membre est visible");
    const vuParLea = await b.evaluate(async () => {
      const jeton = localStorage.getItem('potes-jeton');
      const r = await fetch('/api/membres', { headers: { Authorization: `Bearer ${jeton}` } });
      return r.text();
    });
    verifier(!/exemple\.fr|courriel/.test(vuParLea), 'la liste des membres ne montre aucune adresse aux autres membres');

    // ---------- Mot de passe oublié, puis connexion avec l'adresse ----------
    await deconnecter(b);
    await bouton(b, 'Mot de passe oublié ?').click();
    verifier((await titre(b)) === 'Mot de passe oublié' && JSON.stringify(await visibles(b)) === '["courriel"]', 'mot de passe oublié : on demande l\'adresse');
    avant = relais.boite.length;
    await b.fill('input[name="courriel"]', 'lea@exemple.fr');
    await bouton(b, 'Recevoir le code').click();
    await b.waitForSelector('input[name="codeCourriel"]:visible');
    recu = await prochainCourriel(avant);
    verifier(recu && /changer de mot de passe/.test(recu.sujet), 'un code « mot de passe » arrive par courriel', recu?.sujet);
    verifier(JSON.stringify(await visibles(b)) === '["codeCourriel","motDePasse"]' && (await titre(b)) === 'Nouveau mot de passe', 'écran « Nouveau mot de passe » : code et mot de passe');
    await capture(b, 'nouveau-mot-de-passe');
    await b.fill('input[name="codeCourriel"]', recu.code);
    await b.fill('input[name="motDePasse"]', 'peaux-de-phoque-7');
    await bouton(b, 'Changer mon mot de passe').click();
    await b.waitForFunction(() => !document.querySelector('.p-connexion'));
    verifier(true, 'nouveau mot de passe choisi : connecté directement');

    await deconnecter(b);
    await b.fill('input[name="identifiant"]', 'lea@exemple.fr');
    await b.fill('input[name="motDePasse"]', MDP);
    await bouton(b, 'Se connecter').click();
    await b.waitForFunction(() => !document.querySelector('.p-connexion .p-erreur').hidden);
    verifier(/incorrect/.test(await erreur(b)), "l'ancien mot de passe ne marche plus", await erreur(b));
    await b.fill('input[name="motDePasse"]', 'peaux-de-phoque-7');
    await bouton(b, 'Se connecter').click();
    await b.waitForFunction(() => !document.querySelector('.p-connexion'));
    verifier(true, "connexion avec l'adresse de courriel et le nouveau mot de passe");

    // ---------- Adresse déjà inscrite ----------
    const c = await telephone('doublon');
    await onglet(c, 'profil');
    await bouton(c, 'Créer un compte').click();
    avant = relais.boite.length;
    await c.fill('input[name="courriel"]', 'lea@exemple.fr');
    await bouton(c, 'Recevoir le code').click();
    await c.waitForSelector('input[name="codeCourriel"]:visible');
    recu = await prochainCourriel(avant);
    verifier(recu && recu.code === null && /déjà un compte/.test(recu.sujet) && recu.texte.includes('« lea »'), "adresse déjà inscrite : l'écran ne dit rien, le courriel rappelle l'identifiant", recu?.sujet);
    await bouton(c, 'Recevoir un nouveau code').click();
    verifier((await c.inputValue('input[name="courriel"]')) === 'lea@exemple.fr' && JSON.stringify(await visibles(c)) === '["courriel"]', '« Recevoir un nouveau code » ramène à l\'adresse, déjà remplie');
    await bouton(c, "J'ai déjà un compte").click();
    verifier((await titre(c)) === 'Connexion', '« J\'ai déjà un compte » ramène à la connexion');

    for (const [nom, p] of [['admin', a], ['nouveau', b], ['doublon', c]]) {
      const d = await debordements(p);
      verifier(!d || d.length === 0, `aucun débordement horizontal (${nom})`, JSON.stringify(d));
    }
    verifier(!/\b\d{6}\b/.test(srv.journal.replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/g, '')), 'aucun code de vérification dans le journal du serveur');
    verifier(erreurs.length === 0, 'aucune erreur de script dans la console des trois téléphones', erreurs.join(' | '));
  } catch (e) {
    verifier(false, `l'essai est allé jusqu'au bout`, e.stack || String(e));
  } finally {
    await browser.close();
    await srv.arreter();
    relais.fermer();
  }
  process.exit(bilan() ? 0 : 1);
})();
