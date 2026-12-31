// Profils : le mien (onglet Profil) et ceux des autres membres, la liste des
// membres, les abonnements, et la gestion de mon compte.

import { appel, session, oublierImage, cheminAvatar } from './api.js';
import { app, bus, toast } from './contexte.js';
import { h, icone, vider, avatar, ACTIVITES, fmtKm, fmtM, fmtDuree, fmtJour, confirmer, occupe, pluriel, ajouter } from './outils.js';
import { ouvrirPage, ouvrirFeuille } from './navigation.js';
import { creerFil } from './fil.js';
import { ouvrirSortie } from './sortie.js';
import { ouvrirPublication, reduirePhoto } from './publier.js';
import { ouvrirAdmin } from './admin.js';

// Espaces insécables : seul le libellé le plus long peut passer sur deux lignes.
const PERIODES = [[30, '30\u00a0jours'], [90, '90\u00a0jours'], [365, '1\u00a0an'], [0, 'Depuis le\u00a0début']];

/** Bouton S'abonner / Abonné. m porte `suivi` ; surChange({suivi, abonnes}) après la réponse. */
export function boutonSuivre(m, surChange) {
  const b = h('button', { type: 'button', class: 'p-suivre' });
  const peindre = () => {
    b.textContent = m.suivi ? 'Abonné ✓' : "S'abonner";
    b.classList.toggle('actif', !!m.suivi);
    b.setAttribute('aria-pressed', m.suivi ? 'true' : 'false');
  };
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    occupe(b, async () => {
      try {
        const r = await appel(m.suivi ? 'DELETE' : 'POST', `/abonnements/${encodeURIComponent(m.identifiant)}`);
        Object.assign(m, r);
        peindre();
        surChange?.(r);
        bus.emettre('abonnement', m);
      } catch (err) {
        toast(err.message);
      }
    });
  });
  peindre();
  return b;
}

function ligneMembre(m, { suivre = true, apres } = {}) {
  const moi = session.moi?.identifiant === m.identifiant;
  const detail = [`@${m.identifiant}`, m.sorties != null ? pluriel(m.sorties, 'sortie', 'sorties') : null, m.meSuit ? 'te suit' : null].filter(Boolean).join(' · ');
  return h('div', { class: 'p-membre' },
    h('button', { type: 'button', class: 'p-membre-qui', on: { click: async () => { await apres?.(); ouvrirProfil(m.identifiant); } } },
      avatar(m), h('span', null, h('b', { text: m.nom }), h('small', { text: detail }))),
    suivre && !moi ? boutonSuivre(m) : null,
  );
}

const sansAccent = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Écran « Membres » : recherche par nom, boutons d'abonnement. */
export function ouvrirMembres() {
  const page = ouvrirPage('Membres');
  const recherche = h('input', { class: 'text', type: 'search', placeholder: 'Chercher un pote par son nom…', autocomplete: 'off', autocorrect: 'off', spellcheck: 'false', 'aria-label': 'Chercher un membre' });
  const liste = h('div', { class: 'p-liste-membres' });
  ajouter(page.corps, h('div', { class: 'p-bloc' }, recherche, liste));
  let membres = null;
  function peindre() {
    vider(liste);
    if (!membres) return;
    const q = sansAccent(recherche.value.trim());
    const trouves = membres.filter((m) => !q || sansAccent(m.nom).includes(q) || m.identifiant.includes(q));
    if (!trouves.length) ajouter(liste, h('p', { class: 'p-vide', text: 'Aucun membre avec ce nom.' }));
    for (const m of trouves) ajouter(liste, ligneMembre(m));
  }
  recherche.addEventListener('input', peindre);
  (async function charger() {
    ajouter(vider(liste), h('p', { class: 'p-attente', text: 'Chargement…' }));
    try {
      membres = (await appel('GET', '/membres')).membres;
      peindre();
    } catch (err) {
      ajouter(vider(liste), h('p', { class: 'p-attente', text: err.message }), h('button', { type: 'button', class: 'secondary p-seul', text: 'Réessayer', on: { click: charger } }));
    }
  })();
}

// Mes abonnés / mes abonnements : le serveur les donne dans la liste des membres
// (meSuit, suivi). Il ne donne pas ceux des autres membres.
async function listerMesLiens(titre, filtre) {
  const f = ouvrirFeuille(titre, { haute: true });
  ajouter(f.corps, h('p', { class: 'p-attente', text: 'Chargement…' }));
  try {
    const { membres } = await appel('GET', '/membres');
    vider(f.corps);
    const gardes = membres.filter(filtre);
    if (!gardes.length) ajouter(f.corps, h('p', { text: 'Personne pour le moment.' }));
    for (const m of gardes) ajouter(f.corps, ligneMembre(m, { apres: () => f.fermer() }));
  } catch (err) {
    ajouter(vider(f.corps), h('p', { text: err.message }));
  }
}

// ------------------------------------------------------------ Statistiques

/** Barres par semaine (D+ ; nombre de sorties si aucun D+ n'est renseigné). */
function graphiqueSemaines(parSemaine) {
  const NS = 'http://www.w3.org/2000/svg';
  const parDenivele = parSemaine.some((s) => s.denivele > 0);
  const valeur = (s) => (parDenivele ? s.denivele : s.sorties);
  const max = Math.max(1, ...parSemaine.map(valeur));
  const L = 600;
  const H = 120;
  const n = parSemaine.length;
  const pas = L / n;
  const largeur = Math.max(1, pas - Math.min(6, pas * 0.25));
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${L} ${H}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('class', 'p-graphe-svg');
  svg.setAttribute('role', 'img');
  const actives = parSemaine.filter((s) => s.sorties > 0).length;
  svg.setAttribute('aria-label', `${parDenivele ? 'Dénivelé' : 'Sorties'} par semaine sur ${n} semaines : ${actives} semaine${actives > 1 ? 's' : ''} avec sortie, maximum ${parDenivele ? fmtM(max) : max}`);
  parSemaine.forEach((s, i) => {
    const v = valeur(s);
    const r = document.createElementNS(NS, 'rect');
    // Une semaine sans sortie garde un petit trait : on voit que le temps passe.
    const ht = v > 0 ? Math.max(4, (v / max) * (H - 4)) : 2;
    r.setAttribute('x', (i * pas + (pas - largeur) / 2).toFixed(1));
    r.setAttribute('y', (H - ht).toFixed(1));
    r.setAttribute('width', largeur.toFixed(1));
    r.setAttribute('height', ht.toFixed(1));
    if (v === 0) r.setAttribute('class', 'vide');
    ajouter(svg, r);
  });
  return h('div', { class: 'p-graphe' },
    h('div', { class: 'p-graphe-titre' }, h('span', { text: parDenivele ? 'D+ par semaine' : 'Sorties par semaine' }), h('span', { text: `max ${parDenivele ? fmtM(max) : max}` })),
    svg,
    h('div', { class: 'p-graphe-axe' }, h('span', { text: n > 1 ? `sem. du ${fmtJour(parSemaine[0].debut)}` : '' }), h('span', { text: 'cette semaine' })),
  );
}

function repartition(parActivite) {
  const lignes = Object.entries(parActivite).sort((a, b) => b[1] - a[1]);
  if (!lignes.length) return null;
  const max = lignes[0][1];
  return h('div', { class: 'p-repartition' }, lignes.map(([act, nb]) => {
    const barre = h('i');
    barre.style.width = `${Math.max(6, (nb / max) * 100)}%`;
    return h('div', null, h('span', { text: ACTIVITES[act] || act }), h('div', { class: 'p-barre-fond' }, barre), h('b', { text: String(nb) }));
  }));
}

// ------------------------------------------------------------------ Profil

/** Dessine le profil d'un membre dans `racine`. Retourne { recharger(), detruire() }. */
function construireProfil(racine, identifiant) {
  const perso = () => session.moi?.identifiant === identifiant;
  let jours = 30;
  let onglet = 'sorties';
  let membre = perso() ? { ...session.moi } : null;

  const tete = h('div', { class: 'p-profil-tete' });
  const zoneStats = h('div', { class: 'p-stats-zone' });
  const corpsOnglet = h('div');
  const barreOnglets = h('div', { class: 'p-bascule', role: 'tablist' });
  let fil = null;

  function peindreTete(message = null) {
    vider(tete);
    if (!membre) {
      ajouter(tete, h('p', { class: 'p-attente', text: message || 'Chargement…' }));
      return;
    }
    const m = membre;
    const compteur = (n, nom, action) => {
      const contenu = [h('b', { text: n != null ? String(n) : '–' }), h('span', { text: nom })];
      return action ? h('button', { type: 'button', on: { click: action } }, contenu) : h('div', null, contenu);
    };
    ajouter(tete,
      h('div', { class: 'p-identite' },
        avatar(m, 'grand'),
        h('div', null,
          h('h1', { text: m.nom }),
          h('p', { class: 'p-arobase', text: `@${m.identifiant}${m.lieu ? ` · ${m.lieu}` : ''}` }),
          m.meSuit ? h('span', { class: 'p-puce', text: 'Te suit' }) : null,
          m.role === 'admin' ? h('span', { class: 'p-puce', text: 'Admin' }) : null,
        ),
      ),
      m.bio ? h('p', { class: 'p-bio', text: m.bio }) : null,
      h('div', { class: 'p-compteurs' },
        compteur(m.stats?.sorties, m.stats?.sorties > 1 ? 'sorties' : 'sortie'),
        // La liste n'existe que pour mon propre profil (voir listerMesLiens).
        compteur(m.abonnes, m.abonnes > 1 ? 'abonnés' : 'abonné', perso() ? () => listerMesLiens('Mes abonnés', (x) => x.meSuit) : null),
        compteur(m.abonnements, m.abonnements > 1 ? 'abonnements' : 'abonnement', perso() ? () => listerMesLiens('Mes abonnements', (x) => x.suivi) : null),
      ),
      message ? h('div', { class: 'p-bandeau p-horsligne' }, icone('horsLigne'), h('span', { text: message })) : null,
    );
    if (perso()) {
      ajouter(tete, h('div', { class: 'row' },
        h('button', { type: 'button', class: 'secondary', text: 'Membres', on: { click: () => ouvrirMembres() } }),
        h('button', { type: 'button', class: 'primary', text: 'Publier', on: { click: () => ouvrirPublication() } }),
      ));
      if (m.role === 'admin') ajouter(tete, h('button', { type: 'button', class: 'secondary p-large', on: { click: () => ouvrirAdmin() } }, icone('bouclier'), 'Administration'));
    } else if ('suivi' in m) {
      ajouter(tete, boutonSuivre(m, (r) => {
        m.abonnes = r.abonnes;
        peindreTete();
      }));
    }
  }

  async function chargerStats() {
    const choix = h('div', { class: 'p-periodes', role: 'tablist', 'aria-label': 'Période' }, PERIODES.map(([j, nom]) => {
      const b = h('button', { type: 'button', role: 'tab', text: nom, class: j === jours ? 'actif' : '', 'aria-selected': j === jours ? 'true' : 'false' });
      b.addEventListener('click', () => {
        jours = j;
        chargerStats();
      });
      return b;
    }));
    const corps = h('div', { class: 'p-stats-corps' }, h('p', { class: 'p-attente', text: 'Chargement…' }));
    ajouter(vider(zoneStats), h('h2', { text: 'Statistiques' }), choix, corps);
    const demande = jours;
    try {
      const st = await appel('GET', `/membres/${encodeURIComponent(identifiant)}/stats?jours=${jours}`);
      if (demande !== jours) return;
      ajouter(vider(corps),
        h('div', { class: 'p-chiffres quatre' },
          h('div', null, h('b', { text: String(st.sorties) }), h('span', { text: st.sorties > 1 ? 'Sorties' : 'Sortie' })),
          h('div', null, h('b', { text: fmtM(st.denivele) }), h('span', { text: 'D+' })),
          h('div', null, h('b', { text: fmtKm(st.distance) }), h('span', { text: 'Distance' })),
          h('div', null, h('b', { text: fmtDuree(st.duree) }), h('span', { text: 'Durée' })),
        ),
        graphiqueSemaines(st.parSemaine),
        repartition(st.parActivite),
      );
    } catch (err) {
      if (demande !== jours) return;
      ajouter(vider(corps), h('p', { class: 'p-attente', text: err.reseau ? `${err.message} Les statistiques demandent du réseau.` : err.message }));
    }
  }

  function peindreOnglets() {
    vider(barreOnglets);
    const noms = [['sorties', 'Sorties']];
    if (perso()) noms.push(['afaire', 'À faire']);
    barreOnglets.hidden = noms.length < 2;
    for (const [id, nom] of noms) {
      ajouter(barreOnglets, h('button', { type: 'button', role: 'tab', text: nom, class: id === onglet ? 'actif' : '', 'aria-selected': id === onglet ? 'true' : 'false', on: { click: () => { onglet = id; peindreOnglets(); } } }));
    }
    fil?.detruire();
    fil = null;
    vider(corpsOnglet);
    if (onglet === 'afaire') return void peindreAFaire();
    if (!perso()) ajouter(corpsOnglet, h('h2', { text: 'Sorties' }));
    fil = creerFil({
      vide: perso() ? "Tu n'as pas encore publié de sortie." : 'Aucune sortie publiée.',
      charger: (avant) => appel('GET', `/sorties?auteur=${encodeURIComponent(identifiant)}&limite=10${avant ? `&avant=${encodeURIComponent(avant)}` : ''}`),
      surErreur: (err) => ajouter(corpsOnglet, h('p', { class: 'p-attente', text: err.reseau ? `${err.message} Les sorties s'afficheront avec du réseau.` : err.message })),
    });
    ajouter(corpsOnglet, fil.el);
    fil.recharger();
  }

  async function peindreAFaire() {
    const zone = h('div', { class: 'p-afaire' }, h('p', { class: 'p-attente', text: 'Chargement…' }));
    ajouter(corpsOnglet, zone);
    try {
      const { aFaire } = await appel('GET', '/afaire');
      if (!zone.isConnected) return;
      vider(zone);
      if (!aFaire.length) ajouter(zone, h('p', { class: 'p-vide', text: 'Ta liste est vide. Sur la page d\'une sortie qui te fait envie, touche « Mettre dans À faire ».' }));
      // Les plus récentes d'abord.
      for (const e of [...aFaire].reverse()) {
        const retirer = h('button', { type: 'button', class: 'p-lien', text: 'Retirer', 'aria-label': `Retirer ${e.nom} de la liste` });
        retirer.addEventListener('click', () => occupe(retirer, async () => {
          try {
            await appel('DELETE', `/afaire/${encodeURIComponent(e.cle)}`);
            bus.emettre('afaire');
          } catch (err) {
            toast(err.message);
          }
        }));
        const genre = { sortie: 'Sortie d\'un pote', c2c: 'Itinéraire Camptocamp', ign: 'Trace hivernale IGN' }[e.type] || '';
        const ouvrir = () => {
          if (e.type === 'sortie') return ouvrirSortie(e.ref);
          // Itinéraire de la carte : on l'ouvre là-bas.
          app.allerOnglet('carte');
          if (e.type === 'c2c') app.openRoute?.(Number(e.ref));
          else app.openHiver?.(e.ref);
        };
        ajouter(zone, h('div', { class: 'p-membre' },
          h('button', { type: 'button', class: 'p-membre-qui', on: { click: ouvrir } }, icone('signet'), h('span', null, h('b', { text: e.nom }), h('small', { text: `${genre} · ajoutée ${fmtJour(e.cree.slice(0, 10))}` }))),
          retirer,
        ));
      }
    } catch (err) {
      if (zone.isConnected) ajouter(vider(zone), h('p', { class: 'p-attente', text: err.reseau ? `${err.message} Ta liste s'affichera avec du réseau.` : err.message }));
    }
  }

  async function recharger() {
    peindreTete();
    try {
      membre = (await appel('GET', `/membres/${encodeURIComponent(identifiant)}`)).membre;
      peindreTete();
    } catch (err) {
      if (!session.connecte) return;
      peindreTete(err.statut === 404 ? "Ce membre n'existe plus." : err.reseau ? `${err.message} Profil affiché tel qu'il était.` : err.message);
      if (err.statut === 404) return;
    }
    chargerStats();
    peindreOnglets();
  }

  ajouter(racine, tete, zoneStats, barreOnglets, corpsOnglet);
  const arrets = [
    bus.sur('afaire', () => onglet === 'afaire' && peindreOnglets()),
    bus.sur('sortie-publiee', () => perso() && recharger()),
    bus.sur('sortie-supprimee', () => perso() && recharger()),
    bus.sur('moi', (moi) => {
      if (!perso() || !membre) return;
      Object.assign(membre, moi);
      peindreTete();
    }),
    bus.sur('abonnement', () => perso() && recharger()),
  ];
  recharger();
  return {
    recharger,
    detruire() {
      fil?.detruire();
      arrets.forEach((f) => f());
    },
  };
}

/** Onglet Profil : mon profil, avec l'accès aux réglages du compte. */
export function rendreMonProfil(racine) {
  const defile = h('div', { class: 'p-defile' });
  ajouter(racine,
    h('header', { class: 'p-barre' },
      h('h1', { text: 'Profil' }),
      h('button', { type: 'button', class: 'p-rond', 'aria-label': 'Mon compte', on: { click: () => ouvrirCompte() } }, icone('reglages')),
    ),
    defile,
  );
  const bloc = h('div', { class: 'p-bloc' });
  ajouter(defile, bloc);
  const profil = construireProfil(bloc, session.moi.identifiant);
  let vu = Date.now();
  return {
    revenir(deja) {
      if (deja) defile.scrollTo({ top: 0, behavior: 'smooth' });
      if (deja || Date.now() - vu > 60000) {
        vu = Date.now();
        profil.recharger();
      }
    },
    quitter: () => profil.detruire(),
  };
}

/** Page du profil d'un membre. */
export function ouvrirProfil(identifiant) {
  let profil = null;
  const page = ouvrirPage('Profil', { apresFermeture: () => profil?.detruire() });
  const bloc = h('div', { class: 'p-bloc' });
  ajouter(page.corps, bloc);
  profil = construireProfil(bloc, identifiant);
}

// --------------------------------------------------------------- Mon compte

function ouvrirCompte() {
  const f = ouvrirFeuille('Mon compte');
  const item = (titre, aide, action) => h('button', { type: 'button', class: 'item', on: { click: async () => { await f.fermer(); action(); } } }, titre, h('small', { text: aide }));
  const quitter = h('button', { type: 'button', class: 'danger p-large', text: 'Se déconnecter' });
  confirmer(quitter, async () => {
    await f.fermer();
    await session.fermer();
  });
  ajouter(f.corps,
    item('Modifier mon profil', 'Nom, lieu, présentation, photo de profil', ouvrirEdition),
    item('Changer de mot de passe', 'Déconnecte mes autres appareils', ouvrirMotDePasse),
    session.moi?.role === 'admin' ? item('Administration', 'Invitations, membres, signalements', ouvrirAdmin) : null,
    h('p', { class: 'note', text: `Connecté en tant que @${session.moi?.identifiant}${session.moi?.courriel ? ` (${session.moi.courriel})` : ''}.` }),
    quitter,
  );
}

function ouvrirEdition() {
  const page = ouvrirPage('Modifier mon profil');
  const moi = session.moi;
  const nom = h('input', { class: 'text', type: 'text', name: 'nom', maxlength: 40, value: moi.nom, autocomplete: 'name' });
  const lieu = h('input', { class: 'text', type: 'text', name: 'lieu', maxlength: 60, value: moi.lieu || '', placeholder: 'Ex. : Guillestre' });
  const bio = h('textarea', { class: 'p-zone', name: 'bio', rows: 4, maxlength: 300, placeholder: 'Quelques mots sur toi et tes montagnes.' });
  bio.value = moi.bio || '';
  const erreur = h('p', { class: 'p-erreur', role: 'alert', hidden: true });
  const enregistrer = h('button', { type: 'submit', class: 'primary p-large', text: 'Enregistrer' });

  // Photo de profil : envoyée tout de suite, réduite à un carré de 512 pixels.
  const zoneAvatar = h('div', { class: 'p-avatar-choix' });
  const choix = h('input', { type: 'file', hidden: true, accept: 'image/*', id: 'potes-choix-avatar' });
  function peindreAvatar() {
    const m = session.moi;
    ajouter(vider(zoneAvatar),
      avatar(m, 'grand'),
      h('div', null,
        h('button', { type: 'button', class: 'secondary', text: m.avatar ? 'Changer la photo' : 'Choisir une photo', on: { click: () => choix.click() } }),
        m.avatar ? h('button', { type: 'button', class: 'p-lien', text: 'Retirer la photo', on: { click: retirer } }) : null,
      ),
    );
  }
  async function retirer() {
    try {
      oublierImage(cheminAvatar(session.moi));
      session.majMoi((await appel('DELETE', '/moi/avatar')).moi);
      peindreAvatar();
    } catch (err) {
      toast(err.message);
    }
  }
  choix.addEventListener('change', async () => {
    const fichier = choix.files[0];
    choix.value = '';
    if (!fichier) return;
    try {
      const blob = await reduirePhoto(fichier, 512, true);
      session.majMoi((await appel('PUT', '/moi/avatar', { image: blob, delai: 60000 })).moi);
      peindreAvatar();
      toast('Photo de profil enregistrée.');
    } catch (err) {
      toast(err.message, 6000);
    }
  });
  peindreAvatar();

  const form = h('form', { class: 'p-form', novalidate: true },
    zoneAvatar, choix,
    h('label', { class: 'field' }, 'Nom affiché', nom),
    h('label', { class: 'field' }, 'Lieu', lieu),
    h('label', { class: 'field' }, 'Présentation', bio),
    erreur, enregistrer,
  );
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    erreur.hidden = true;
    occupe(enregistrer, async () => {
      try {
        const r = await appel('PUT', '/moi', { corps: { nom: nom.value.trim(), lieu: lieu.value.trim() || null, bio: bio.value.trim() || null } });
        session.majMoi(r.moi);
        await page.fermer();
        toast('Profil enregistré.');
      } catch (err) {
        erreur.textContent = err.message;
        erreur.hidden = false;
      }
    });
  });
  ajouter(page.corps, form);
}

function ouvrirMotDePasse() {
  const page = ouvrirPage('Changer de mot de passe');
  const mdp = (auto, nom) => h('input', { class: 'text', type: 'password', autocomplete: auto, maxlength: 200, name: nom });
  const actuel = mdp('current-password', 'actuel');
  const nouveau = mdp('new-password', 'nouveau');
  const encore = mdp('new-password', 'encore');
  const erreur = h('p', { class: 'p-erreur', role: 'alert', hidden: true });
  const enregistrer = h('button', { type: 'submit', class: 'primary p-large', text: 'Changer le mot de passe' });
  const form = h('form', { class: 'p-form', novalidate: true },
    h('label', { class: 'field' }, 'Mot de passe actuel', actuel, h('small', { text: "Ou le mot de passe temporaire donné par l'administrateur." })),
    h('label', { class: 'field' }, 'Nouveau mot de passe', nouveau, h('small', { text: '8 caractères au moins.' })),
    h('label', { class: 'field' }, 'Encore une fois', encore),
    erreur, enregistrer,
  );
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    erreur.hidden = true;
    if (nouveau.value !== encore.value) {
      erreur.textContent = 'Les deux saisies du nouveau mot de passe sont différentes.';
      erreur.hidden = false;
      return;
    }
    occupe(enregistrer, async () => {
      try {
        await appel('PUT', '/moi', { corps: { motDePasseActuel: actuel.value, nouveauMotDePasse: nouveau.value } });
        await page.fermer();
        toast('Mot de passe changé. Tes autres appareils sont déconnectés.', 6000);
      } catch (err) {
        erreur.textContent = err.message;
        erreur.hidden = false;
      }
    });
  });
  ajouter(page.corps, form);
}
