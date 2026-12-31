// Connexion et inscription sur invitation. Affiché dans les onglets Accueil
// et Profil tant qu'on n'est pas connecté ; la carte, elle, marche sans compte.

import { appel, session } from './api.js';
import { h, occupe, ajouter } from './outils.js';

function champ(libelle, attrs) {
  const input = h('input', { class: 'text', ...attrs });
  return { input, el: h('label', { class: 'field' }, libelle, input) };
}

export function rendreConnexion(racine) {
  let mode = 'connexion'; // ou 'inscription'
  const titre = h('h1');
  const intro = h('p', { class: 'p-intro' });
  const erreur = h('p', { class: 'p-erreur', role: 'alert', hidden: true });

  const code = champ("Code d'invitation", { name: 'code', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', placeholder: 'XXXX-XXXX-XXXX' });
  const identifiant = champ('Identifiant', { name: 'identifiant', autocomplete: 'username', autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false', maxlength: 20 });
  const nom = champ('Nom affiché', { name: 'nom', autocomplete: 'name', maxlength: 40, placeholder: 'Ton prénom, par exemple' });
  const motDePasse = champ('Mot de passe', { name: 'motDePasse', type: 'password', autocomplete: 'current-password', maxlength: 200 });
  const aide = h('p', { class: 'note', text: 'Identifiant : 3 à 20 lettres minuscules, chiffres, point, tiret. Mot de passe : 8 caractères au moins.' });
  const envoyer = h('button', { class: 'primary', type: 'submit' });
  const bascule = h('button', { class: 'secondary', type: 'button', on: { click: () => changer(mode === 'connexion' ? 'inscription' : 'connexion') } });

  const form = h('form', { class: 'p-form', novalidate: true }, code.el, identifiant.el, nom.el, motDePasse.el, aide, erreur, envoyer, bascule);

  function changer(m) {
    mode = m;
    const inscription = mode === 'inscription';
    titre.textContent = inscription ? 'Créer mon compte' : 'Connexion';
    intro.textContent = inscription
      ? "Saisis le code d'invitation qu'un pote t'a envoyé, puis choisis ton identifiant."
      : 'Retrouve les sorties de tes potes. La carte et le guidage fonctionnent aussi sans compte.';
    code.el.hidden = nom.el.hidden = aide.hidden = !inscription;
    motDePasse.input.autocomplete = inscription ? 'new-password' : 'current-password';
    envoyer.textContent = inscription ? 'Créer mon compte' : 'Se connecter';
    bascule.textContent = inscription ? "J'ai déjà un compte" : "J'ai un code d'invitation";
    erreur.hidden = true;
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    erreur.hidden = true;
    occupe(envoyer, async () => {
      try {
        const corps = { identifiant: identifiant.input.value.trim(), motDePasse: motDePasse.input.value };
        if (mode === 'inscription') {
          corps.code = code.input.value.trim();
          corps.nom = nom.input.value.trim();
        }
        const rep = await appel('POST', mode === 'inscription' ? '/inscription' : '/connexion', { corps });
        motDePasse.input.value = '';
        session.ouvrir(rep); // l'onglet se redessine tout seul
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
