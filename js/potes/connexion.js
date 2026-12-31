// Connexion, création de compte et mot de passe oublié. Affiché dans les onglets
// Accueil et Profil tant qu'on n'est pas connecté ; la carte, elle, marche sans compte.
//
// Le serveur dit comment on s'inscrit (GET /api/etat, champ « inscription ») :
//  - « invitation » : il faut le code donné par un pote ;
//  - « courriel » : ouvert à tous. On donne son adresse, on y reçoit un code à
//    6 chiffres, on le saisit avec son identifiant. La même adresse sert à se
//    connecter et à retrouver un mot de passe oublié.

import { appel, session } from './api.js';
import { h, occupe, ajouter } from './outils.js';

const CLE_MODE = 'potes-inscription';

function champ(libelle, attrs) {
  const input = h('input', { class: 'text', ...attrs });
  const texte = h('span', { text: libelle });
  return { input, texte, el: h('label', { class: 'field' }, texte, input) };
}

// Ce que montre chaque écran. `champs` : dans l'ordre du formulaire.
const ECRANS = {
  connexion: {
    titre: 'Connexion',
    intro: () => 'Retrouve les sorties de tes potes. La carte et le guidage fonctionnent aussi sans compte.',
    champs: ['identifiant', 'motDePasse'], envoyer: 'Se connecter',
  },
  // Sur invitation.
  inscription: {
    titre: 'Créer mon compte',
    intro: () => "Saisis le code d'invitation qu'un pote t'a envoyé, puis choisis ton identifiant.",
    champs: ['code', 'identifiant', 'nom', 'motDePasse', 'aide'], envoyer: 'Créer mon compte', retour: "J'ai déjà un compte",
  },
  // Par courriel, en deux temps : l'adresse, puis le code reçu et le compte.
  adresse: {
    titre: 'Créer mon compte',
    intro: () => 'Indique ton adresse de courriel : tu vas y recevoir un code à 6 chiffres.',
    champs: ['courriel'], envoyer: 'Recevoir le code', retour: "J'ai déjà un compte",
  },
  compte: {
    titre: 'Créer mon compte',
    intro: (a) => `Code envoyé à ${a} (regarde aussi dans les indésirables). Saisis-le ici, puis choisis ton identifiant.`,
    champs: ['codeCourriel', 'identifiant', 'nom', 'motDePasse', 'code', 'aide'], envoyer: 'Créer mon compte',
    retour: "J'ai déjà un compte", autre: ['Recevoir un nouveau code', 'adresse'],
  },
  oubli: {
    titre: 'Mot de passe oublié',
    intro: () => "Indique l'adresse de courriel de ton compte : tu vas y recevoir un code à 6 chiffres.",
    champs: ['courriel'], envoyer: 'Recevoir le code', retour: 'Retour à la connexion',
  },
  nouveau: {
    titre: 'Nouveau mot de passe',
    intro: (a) => `Si un compte existe pour ${a}, un code vient d'y être envoyé (regarde aussi dans les indésirables). Saisis-le et choisis ton nouveau mot de passe.`,
    champs: ['codeCourriel', 'motDePasse'], envoyer: 'Changer mon mot de passe',
    retour: 'Retour à la connexion', autre: ['Recevoir un nouveau code', 'oubli'],
  },
};

export function rendreConnexion(racine) {
  let ecran = 'connexion';
  let parCourriel = false;
  let premierCompte = false; // aucun administrateur encore : on propose le code administrateur
  let adresse = ''; // adresse à laquelle le dernier code a été envoyé
  try {
    parCourriel = localStorage.getItem(CLE_MODE) === 'courriel';
  } catch {}

  const titre = h('h1');
  const intro = h('p', { class: 'p-intro' });
  const erreur = h('p', { class: 'p-erreur', role: 'alert', hidden: true });

  const c = {
    courriel: champ('Adresse de courriel', { name: 'courriel', type: 'email', inputmode: 'email', autocomplete: 'email', autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false', maxlength: 254, placeholder: 'prenom@exemple.fr' }),
    codeCourriel: champ('Code reçu par courriel', { name: 'codeCourriel', inputmode: 'numeric', autocomplete: 'one-time-code', spellcheck: 'false', maxlength: 9, placeholder: '123 456' }),
    code: champ("Code d'invitation", { name: 'code', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', placeholder: 'XXXX-XXXX-XXXX' }),
    identifiant: champ('Identifiant', { name: 'identifiant', autocomplete: 'username', autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false' }),
    nom: champ('Nom affiché', { name: 'nom', autocomplete: 'name', maxlength: 40, placeholder: 'Ton prénom, par exemple' }),
    motDePasse: champ('Mot de passe', { name: 'motDePasse', type: 'password', autocomplete: 'current-password', maxlength: 200 }),
    aide: { el: h('p', { class: 'note', text: 'Identifiant : 3 à 20 lettres minuscules, chiffres, point, tiret. Mot de passe : 8 caractères au moins.' }) },
  };
  const envoyer = h('button', { class: 'primary', type: 'submit' });
  // Le deuxième bouton passe de la connexion à la création de compte, et inversement.
  const bascule = h('button', {
    class: 'secondary', type: 'button',
    on: { click: () => changer(ecran === 'connexion' ? (parCourriel ? 'adresse' : 'inscription') : 'connexion') },
  });
  const autre = h('button', { class: 'secondary', type: 'button', hidden: true });
  autre.addEventListener('click', () => changer(autre.dataset.vers));

  const form = h('form', { class: 'p-form', novalidate: true },
    c.courriel.el, c.codeCourriel.el, c.code.el, c.identifiant.el, c.nom.el, c.motDePasse.el, c.aide.el, erreur, envoyer, bascule, autre);

  function changer(e) {
    ecran = e;
    const d = ECRANS[e];
    titre.textContent = d.titre;
    intro.textContent = d.intro(adresse);
    for (const [nom, ch] of Object.entries(c)) ch.el.hidden = !d.champs.includes(nom);
    // Par courriel, le code (administrateur) ne se demande qu'au tout premier compte.
    if (e === 'compte') c.code.el.hidden = !premierCompte;
    c.code.texte.textContent = e === 'compte' ? 'Code administrateur (pour le tout premier compte)' : "Code d'invitation";
    c.code.input.placeholder = e === 'compte' ? 'XXXX-XXXX-XXXX-XXXX' : 'XXXX-XXXX-XXXX';
    c.identifiant.texte.textContent = e === 'connexion' && parCourriel ? 'Identifiant ou adresse de courriel' : 'Identifiant';
    c.identifiant.input.maxLength = e === 'connexion' && parCourriel ? 254 : 20;
    c.motDePasse.texte.textContent = e === 'nouveau' ? 'Nouveau mot de passe' : 'Mot de passe';
    c.motDePasse.input.autocomplete = e === 'connexion' ? 'current-password' : 'new-password';
    envoyer.textContent = d.envoyer;
    bascule.textContent = d.retour || (parCourriel ? 'Créer un compte' : "J'ai un code d'invitation");
    const [libelle, vers] = d.autre || (e === 'connexion' && parCourriel ? ['Mot de passe oublié ?', 'oubli'] : []);
    autre.hidden = !libelle;
    autre.textContent = libelle || '';
    autre.dataset.vers = vers || '';
    if (e === 'compte' || e === 'nouveau') c.codeCourriel.input.value = '';
    erreur.hidden = true;
  }

  // Le serveur dit comment on s'inscrit ; sans réseau, on garde ce qu'on savait.
  appel('GET', '/etat').then((etat) => {
    premierCompte = etat.premierCompte === true;
    const courriel = etat.inscription === 'courriel';
    try {
      localStorage.setItem(CLE_MODE, courriel ? 'courriel' : 'invitation');
    } catch {}
    if (courriel === parCourriel && !premierCompte) return;
    parCourriel = courriel;
    // Un écran qui n'existe pas dans ce mode ramène à la connexion.
    const valables = courriel ? ['connexion', 'adresse', 'compte', 'oubli', 'nouveau'] : ['connexion', 'inscription'];
    changer(valables.includes(ecran) ? ecran : 'connexion');
  }).catch(() => {});

  async function soumettre() {
    const identifiant = c.identifiant.input.value.trim();
    const motDePasse = c.motDePasse.input.value;
    if (ecran === 'adresse' || ecran === 'oubli') {
      const courriel = c.courriel.input.value.trim();
      // L'envoi du courriel peut prendre quelques secondes.
      await appel('POST', '/courriel/code', { corps: { courriel, usage: ecran === 'oubli' ? 'mot_de_passe' : 'inscription' }, delai: 30000 });
      adresse = courriel;
      changer(ecran === 'oubli' ? 'nouveau' : 'compte');
      c.codeCourriel.input.focus();
      return;
    }
    let rep;
    if (ecran === 'connexion') rep = await appel('POST', '/connexion', { corps: { identifiant, motDePasse } });
    else if (ecran === 'nouveau') {
      rep = await appel('POST', '/mot-de-passe/reinitialiser', { corps: { courriel: adresse, codeCourriel: c.codeCourriel.input.value.trim(), motDePasse } });
    } else {
      const corps = { identifiant, nom: c.nom.input.value.trim(), motDePasse };
      const code = c.code.input.value.trim();
      if (ecran === 'inscription' || code) corps.code = code;
      if (ecran === 'compte') Object.assign(corps, { courriel: adresse, codeCourriel: c.codeCourriel.input.value.trim() });
      rep = await appel('POST', '/inscription', { corps });
    }
    c.motDePasse.input.value = '';
    session.ouvrir(rep); // l'onglet se redessine tout seul
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    erreur.hidden = true;
    occupe(envoyer, async () => {
      try {
        await soumettre();
      } catch (err) {
        erreur.textContent = err.reseau ? `${err.message} La connexion demande du réseau.` : err.message;
        erreur.hidden = false;
      }
    });
  });

  ajouter(racine, h('div', { class: 'p-defile p-connexion' }, h('img', { src: 'icons/icon-192.png', alt: '', width: 72, height: 72 }), titre, intro, form));
  changer('connexion');
  return {};
}
