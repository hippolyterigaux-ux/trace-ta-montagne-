// Onglet Accueil : ma position, puis le fil des sorties (« Abonnements » ou
// « Tous »). Le dernier fil reçu est gardé dans le téléphone : sans réseau, on
// le revoit, clairement marqué « Hors ligne ».

import { appel, session } from './api.js';
import { app, bus } from './contexte.js';
import { h, icone, vider, fmtM, fmtMoment, ajouter } from './outils.js';
import { creerFil } from './fil.js';
import { brancherBulletin } from './avalanche.js';
import { ouvrirPublication, lireBrouillon } from './publier.js';
import { ouvrirMembres } from './profil.js';

const LIMITE = 10;
const CLE_FIL = 'potes-fil';
const CLE_GROUPE = 'potes-groupe';
const FILS = [['abonnements', 'Abonnements'], ['tous', 'Tous']];

const cleReserve = (fil) => `${CLE_FIL}-${session.moi?.identifiant}-${fil}`;
function lireReserve(fil) {
  try {
    const r = JSON.parse(localStorage.getItem(cleReserve(fil)));
    return r && Array.isArray(r.sorties) ? r : null;
  } catch {
    return null;
  }
}
function garderReserve(fil, page) {
  try {
    localStorage.setItem(cleReserve(fil), JSON.stringify({ t: Date.now(), sorties: page.sorties, suivant: null }));
  } catch {}
}
/** À la déconnexion : le fil gardé ne doit pas rester dans le téléphone. */
export function oublierReserves() {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && k.startsWith(`${CLE_FIL}-`)) localStorage.removeItem(k);
    }
  } catch {}
}

function lire(cle) {
  try {
    return localStorage.getItem(cle);
  } catch {
    return null;
  }
}

export function rendreAccueil(racine) {
  let fil = lire('potes-fil-choisi') === 'abonnements' ? 'abonnements' : 'tous';
  let dernierChargement = 0;

  // --- Bandeau du haut ---
  // Le nom du groupe sert de titre (demandé au serveur par potes.js, puis gardé).
  const titre = h('h1', { text: lire(CLE_GROUPE) || 'Accueil' });
  const arretGroupe = bus.sur('groupe', (nom) => (titre.textContent = nom));

  // --- Ma position ---
  const position = h('div', { class: 'p-position' });
  function peindrePosition() {
    const p = app.state.pos;
    vider(position);
    if (!p) {
      if (!navigator.geolocation) return void (position.hidden = true);
      ajouter(position,
        icone('position'),
        h('div', { class: 'p-position-texte' }, h('b', { text: 'Ma position' }), h('small', { text: 'GPS pas encore activé' })),
        h('button', { type: 'button', class: 'secondary', text: 'Activer', on: { click: () => app.startGps() } }),
      );
      return;
    }
    const age = Math.round((Date.now() - p.t) / 1000);
    const quand = age < 10 ? "à l'instant" : age < 120 ? `il y a ${age} s` : `il y a ${Math.round(age / 60)} min`;
    ajouter(position,
      icone('position'),
      h('div', { class: 'p-position-texte' },
        h('b', { text: 'Ma position' }),
        h('span', { class: 'p-coords', text: `${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}` }),
        h('small', { text: `${p.acc != null ? `± ${Math.round(p.acc)} m · ` : ''}${quand}` }),
      ),
      p.alt != null ? h('div', { class: 'p-altitude' }, h('b', { text: fmtM(p.alt) }), h('span', { text: 'Altitude' })) : null,
    );
  }
  peindrePosition();
  const horloge = setInterval(() => {
    if (!racine.hidden && racine.isConnected) {
      peindrePosition();
      bulletin.rafraichir(); // se limite tout seul (au plus un appel réseau par minute)
    }
  }, 2000);

  // Bulletin d'estimation du risque d'avalanche du massif où l'on se trouve
  // (caché tant qu'aucun bulletin n'a pu être lu).
  const bra = h('div', { id: 'accueil-bra', hidden: true });
  const bulletin = brancherBulletin(bra);
  bulletin.rafraichir();

  // --- Brouillon en attente (publication interrompue faute de réseau) ---
  const brouillon = h('div', { class: 'p-bandeau', hidden: true });
  async function peindreBrouillon() {
    const b = await lireBrouillon();
    vider(brouillon);
    brouillon.hidden = !b;
    if (!b) return;
    ajouter(brouillon,
      h('span', { text: `Brouillon en attente : ${b.champs?.titre || 'sortie sans titre'}` }),
      h('button', { type: 'button', class: 'secondary', text: 'Reprendre', on: { click: () => ouvrirPublication() } }),
    );
  }
  peindreBrouillon();
  const arretBrouillon = bus.sur('brouillon', peindreBrouillon);

  // --- Fil ---
  const horsLigne = h('div', { class: 'p-bandeau p-horsligne', role: 'status', hidden: true });
  function montrerHorsLigne(t) {
    vider(horsLigne);
    horsLigne.hidden = false;
    ajouter(horsLigne,
      icone('horsLigne'),
      h('span', { text: t ? `Hors ligne, dernière mise à jour ${fmtMoment(new Date(t).toISOString())}` : 'Hors ligne' }),
      h('button', { type: 'button', class: 'secondary', text: 'Réessayer', on: { click: () => charger() } }),
    );
  }
  const erreur = h('div', { class: 'p-bandeau p-alerte', role: 'alert', hidden: true });

  const liste = creerFil({
    vide: '',
    charger: (avant) => appel('GET', `/sorties?fil=${fil}&limite=${LIMITE}${avant ? `&avant=${encodeURIComponent(avant)}` : ''}`),
    surPremierePage(page) {
      dernierChargement = Date.now();
      horsLigne.hidden = true;
      erreur.hidden = true;
      garderReserve(fil, page);
      peindreVide();
    },
    surErreur(err) {
      if (!session.connecte) return; // session terminée : l'écran de connexion arrive
      if (err.reseau) {
        // Pas de réseau : on montre le dernier fil gardé, sans tourner en rond.
        const r = lireReserve(fil);
        if (r && !liste.nombre) liste.afficher(r);
        montrerHorsLigne(r?.t);
        peindreVide(true);
      } else {
        vider(erreur);
        erreur.hidden = false;
        ajouter(erreur, h('span', { text: err.message }), h('button', { type: 'button', class: 'secondary', text: 'Réessayer', on: { click: () => charger() } }));
      }
    },
  });

  const vide = h('div', { class: 'p-vide', hidden: true });
  function peindreVide(sansReseau = false) {
    vider(vide);
    vide.hidden = liste.nombre > 0;
    if (liste.nombre > 0) return;
    if (sansReseau) {
      ajouter(vide, h('p', { text: "Pas de réseau, et aucun fil gardé dans le téléphone pour l'instant. La carte, elle, fonctionne." }));
    } else if (fil === 'abonnements') {
      ajouter(vide,
        h('p', { text: "Aucune sortie de tes abonnements pour l'instant. Suis des potes pour voir leurs sorties ici." }),
        h('button', { type: 'button', class: 'secondary', text: 'Voir les membres', on: { click: () => ouvrirMembres() } }),
      );
    } else {
      ajouter(vide,
        h('p', { text: "Aucune sortie publiée pour l'instant. À toi d'ouvrir la trace !" }),
        h('button', { type: 'button', class: 'primary', text: 'Publier une sortie', on: { click: () => ouvrirPublication() } }),
      );
    }
  }

  function charger() {
    vide.hidden = true;
    return liste.recharger();
  }

  const bascule = h('div', { class: 'p-bascule', role: 'tablist', 'aria-label': 'Fil affiché' });
  const boutonsFil = {};
  function choisir(nouveau, forcer = false) {
    if (nouveau === fil && !forcer) return;
    fil = nouveau;
    try {
      localStorage.setItem('potes-fil-choisi', fil);
    } catch {}
    for (const [id, b] of Object.entries(boutonsFil)) {
      b.classList.toggle('actif', id === fil);
      b.setAttribute('aria-selected', id === fil ? 'true' : 'false');
    }
    horsLigne.hidden = true;
    erreur.hidden = true;
    // D'abord ce qu'on a gardé (affichage immédiat), puis la version du serveur.
    const r = lireReserve(fil);
    liste.afficher(r || { sorties: [], suivant: null });
    charger();
  }
  for (const [id, nom] of FILS) {
    boutonsFil[id] = h('button', { type: 'button', role: 'tab', text: nom, on: { click: () => choisir(id) } });
    ajouter(bascule, boutonsFil[id]);
  }

  const defile = h('div', { class: 'p-defile' }, position, bra, brouillon, bascule, horsLigne, erreur, liste.el, vide);
  ajouter(racine,
    h('header', { class: 'p-barre' },
      titre,
      h('button', { type: 'button', class: 'p-rond', 'aria-label': 'Membres', on: { click: () => ouvrirMembres() } }, icone('membres')),
      h('button', { type: 'button', class: 'p-publier', on: { click: () => ouvrirPublication() } }, icone('plus'), 'Publier'),
    ),
    defile,
  );
  choisir(fil, true);

  // Le réseau revient : on rafraîchit tout seul un fil resté « hors ligne ».
  const retourReseau = () => {
    if (!horsLigne.hidden && racine.isConnected) charger();
  };
  window.addEventListener('online', retourReseau);
  const arretPublie = bus.sur('sortie-publiee', () => charger());

  return {
    revenir(deja) {
      peindrePosition();
      peindreBrouillon();
      if (deja) defile.scrollTo({ top: 0, behavior: 'smooth' });
      // Fil un peu ancien et lecteur en haut de page : on le rafraîchit sans rien demander.
      if (deja || (Date.now() - dernierChargement > 30000 && defile.scrollTop < 200)) charger();
    },
    quitter() {
      clearInterval(horloge);
      window.removeEventListener('online', retourReseau);
      arretBrouillon();
      arretGroupe();
      arretPublie();
      liste.detruire();
    },
  };
}
