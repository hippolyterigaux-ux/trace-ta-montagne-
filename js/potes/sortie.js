// Page d'une sortie : photo ou carte en tête, chiffres, profil, photos,
// conditions et récit, chams, commentaires, et les actions (suivre la trace,
// la voir sur la carte, « à faire », signaler ; modifier et supprimer pour l'auteur).

import { appel, session, image, cheminPhoto } from './api.js';
import { bus, toast } from './contexte.js';
import { h, icone, vider, avatar, auteurDe, ACTIVITES, CONDITIONS, fmtKm, fmtM, fmtDuree, fmtJour, fmtMoment, confirmer, occupe, pluriel, ajouter } from './outils.js';
import { ouvrirPage, ouvrirFeuille, ouvrirVisionneuse } from './navigation.js';
import { depuisServeur, ligneDe, miniCarte, profilSvg } from './trace.js';
import { boutonCham, photo, resumeDe } from './fil.js';
import { suivreTrace, voirSurCarte } from './carte.js';
import { ouvrirProfil } from './profil.js';
import { ouvrirPublication } from './publier.js';

/** Les six chiffres de la page : seulement ceux qu'on peut calculer. */
function chiffres(s) {
  const cases = [];
  if (s.distance != null) cases.push(['Distance', fmtKm(s.distance)]);
  if (s.denivele != null) cases.push(['D+', fmtM(s.denivele)]);
  if (s.denivelePerdu != null) cases.push(['D−', fmtM(s.denivelePerdu)]);
  if (s.duree != null) cases.push(['Durée', fmtDuree(s.duree)]);
  if (s.duree > 0 && s.distance != null) cases.push(['Vitesse moyenne', `${(s.distance / 1000 / (s.duree / 3600)).toFixed(1).replace('.', ',')} km/h`]);
  if (s.duree > 0 && s.denivele != null) cases.push(['D+ par heure', `${fmtM(s.denivele / (s.duree / 3600))}/h`]);
  if (!cases.length) return null;
  return h('div', { class: 'p-chiffres six' }, cases.map(([nom, v]) => h('div', null, h('b', { text: v }), h('span', { text: nom }))));
}

async function agrandir(sortieId, p) {
  const url = await image(cheminPhoto(sortieId, p.id));
  if (url) ouvrirVisionneuse(url, p.legende);
  else toast("Cette photo n'a pas pu être chargée.");
}

function listeMembres(titre, membres) {
  const f = ouvrirFeuille(titre);
  if (!membres.length) ajouter(f.corps, h('p', { text: 'Personne pour le moment.' }));
  for (const m of membres) {
    ajouter(f.corps, h('button', { type: 'button', class: 'item p-ligne-membre', on: { click: async () => { await f.fermer(); ouvrirProfil(m.identifiant); } } },
      avatar(m), h('span', null, m.nom, h('small', { text: `@${m.identifiant}` }))));
  }
}

function signaler(s) {
  const f = ouvrirFeuille('Signaler le contenu');
  const motif = h('textarea', { class: 'p-zone', rows: 4, maxlength: 500, placeholder: 'Explique en quelques mots ce qui pose problème.' });
  const erreur = h('p', { class: 'p-erreur', role: 'alert', hidden: true });
  const envoyer = h('button', { type: 'button', class: 'primary', text: 'Envoyer le signalement' });
  envoyer.addEventListener('click', () => occupe(envoyer, async () => {
    erreur.hidden = true;
    try {
      await appel('POST', `/sorties/${s.id}/signalements`, { corps: { motif: motif.value.trim() } });
      await f.fermer();
      toast("Signalement envoyé. L'administrateur va regarder.");
    } catch (err) {
      erreur.textContent = err.message;
      erreur.hidden = false;
    }
  }));
  ajouter(f.corps,
    h('p', { text: "Le signalement est transmis à l'administrateur du groupe. L'auteur de la sortie n'en est pas informé." }),
    motif, erreur, envoyer,
  );
}

/** Ouvre la page d'une sortie. resume : ce qu'on en sait déjà (carte du fil), affiché en attendant. */
export function ouvrirSortie(id, resume = null) {
  let s = resume ? { ...resume } : null;
  let complet = false;
  let points = null; // trace complète, une fois reçue
  const page = ouvrirPage('Sortie', { classe: 'p-page-sortie', apresFermeture: () => arrets.forEach((f) => f()) });
  const arrets = [
    // Modifiée depuis le formulaire : on recharge tout (trace, photos…).
    bus.sur('sortie-modifiee', (sid) => sid === id && charger()),
  ];

  const publier = () => bus.emettre('sortie', resumeDe(s));

  function peindre(message = null) {
    const moi = session.moi;
    const corps = vider(page.corps);
    vider(page.actions);
    if (!s) {
      ajouter(corps, h('p', { class: 'p-attente', text: message || 'Chargement…' }));
      if (message) ajouter(corps, h('button', { type: 'button', class: 'secondary p-seul', text: 'Réessayer', on: { click: charger } }));
      return;
    }
    const auteur = auteurDe(s);
    const estAuteur = moi && s.auteur === moi.identifiant;
    const ligne = points ? ligneDe(points) : s.apercu;

    // --- En-tête : la première photo, ou la carte s'il n'y en a pas ---
    const premiere = s.photos?.[0];
    if (premiere) {
      const tete = photo(s.id, premiere, 'p-tete');
      tete.setAttribute('role', 'button');
      tete.setAttribute('aria-label', 'Agrandir la photo');
      tete.addEventListener('click', () => agrandir(s.id, premiere));
      ajouter(corps, tete);
    } else if (ligne) {
      ajouter(corps, miniCarte(ligne, s.bbox, 'p-tete'));
    }

    const bloc = h('div', { class: 'p-bloc' });
    ajouter(corps, bloc);
    ajouter(bloc,
      h('div', { class: 'p-puces' },
        h('span', { class: 'p-puce', text: ACTIVITES[s.activite] || 'Sortie' }),
        s.conditions ? h('span', { class: `p-puce cond-${s.conditions}`, text: `Conditions : ${CONDITIONS[s.conditions].toLowerCase()}` }) : null,
      ),
      h('h1', { text: s.titre }),
      s.itineraire ? h('p', { class: 'p-itineraire', text: s.itineraire }) : null,
      h('button', { type: 'button', class: 'p-auteur', on: { click: () => ouvrirProfil(s.auteur) } },
        avatar(auteur), h('span', null, h('b', { text: s.auteurNom }), h('small', { text: fmtJour(s.date) }))),
      message ? h('div', { class: 'p-bandeau p-horsligne' }, icone('horsLigne'), h('span', { text: message })) : null,
      chiffres(s),
    );

    // --- Carte (si la photo occupe l'en-tête) et profil ---
    if (premiere && ligne) ajouter(bloc, h('h2', { text: 'Carte' }), miniCarte(ligne, s.bbox, 'p-grande'));
    if (ligne) {
      const profil = points ? profilSvg(points) : null;
      if (profil) ajouter(bloc, h('h2', { text: `Profil${s.altMax != null ? ` · altitude max ${fmtM(s.altMax)}` : ''}` }), profil);
      const suivre = h('button', { type: 'button', class: 'primary', text: 'Suivre cette trace', disabled: !points });
      suivre.addEventListener('click', () => occupe(suivre, () => suivreTrace(s, points)));
      const voir = h('button', { type: 'button', class: 'secondary', text: 'Voir sur la carte', disabled: !points });
      voir.addEventListener('click', () => occupe(voir, () => voirSurCarte(s, points)));
      ajouter(bloc, h('div', { class: 'row p-actions-trace' }, voir, suivre));
    }

    // --- À faire ---
    const aFaire = h('button', { type: 'button', class: 'secondary p-large' });
    const peindreAFaire = () => {
      ajouter(vider(aFaire), icone('signet'), s.aFaire ? 'Dans ma liste « À faire » · retirer' : 'Mettre dans À faire');
      aFaire.classList.toggle('actif', !!s.aFaire);
      aFaire.setAttribute('aria-pressed', s.aFaire ? 'true' : 'false');
    };
    aFaire.addEventListener('click', () => occupe(aFaire, async () => {
      try {
        if (s.aFaire) await appel('DELETE', `/afaire/sortie:${s.id}`);
        else await appel('PUT', `/afaire/sortie:${s.id}`, { corps: { type: 'sortie', ref: s.id, nom: s.titre } });
        s.aFaire = !s.aFaire;
        peindreAFaire();
        publier();
        bus.emettre('afaire');
        toast(s.aFaire ? 'Ajoutée à ta liste « À faire ».' : 'Retirée de ta liste « À faire ».');
      } catch (err) {
        toast(err.message);
      }
    }));
    peindreAFaire();
    ajouter(bloc, aFaire);

    // --- Photos ---
    if (s.photos?.length > 1 || (s.photos?.length === 1 && s.photos[0].legende)) {
      ajouter(bloc, h('h2', { text: pluriel(s.nbPhotos ?? s.photos.length, 'photo', 'photos') }));
      ajouter(bloc, h('div', { class: 'p-galerie' }, s.photos.map((p) => {
        const vignette = photo(s.id, p);
        const b = h('button', { type: 'button', 'aria-label': p.legende ? `Agrandir la photo : ${p.legende}` : 'Agrandir la photo', on: { click: () => agrandir(s.id, p) } },
          vignette, p.legende ? h('small', { text: p.legende }) : null);
        return b;
      })));
    }

    // --- Récit ---
    if (s.note) ajouter(bloc, h('h2', { text: 'Récit' }), h('p', { class: 'p-note', text: s.note }));

    // --- Chams ---
    const chams = h('div', { class: 'p-chams' });
    const qui = h('button', { type: 'button', class: 'p-qui' });
    const peindreQui = () => {
      vider(qui);
      const de = s.chamsDe || [];
      qui.hidden = !s.chams;
      if (!s.chams) return;
      ajouter(qui, h('span', { class: 'p-pile' }, de.slice(0, 4).map((m) => avatar(m))));
      const noms = de.slice(0, 2).map((m) => m.nom).join(', ');
      ajouter(qui, h('span', { text: de.length ? (de.length > 2 ? `${noms} et ${de.length - 2} de plus` : noms) : pluriel(s.chams, 'cham', 'chams') }));
    };
    qui.addEventListener('click', () => listeMembres(pluriel(s.chams, 'cham', 'chams'), s.chamsDe || []));
    ajouter(chams, boutonCham(s, (r) => {
      // Mise à jour de la liste « qui a donné un cham » sans redemander au serveur.
      if (complet && moi) {
        s.chamsDe = (s.chamsDe || []).filter((m) => m.identifiant !== moi.identifiant);
        if (r.chamMoi) s.chamsDe.push({ identifiant: moi.identifiant, nom: moi.nom, avatar: moi.avatar, avatarV: moi.avatarV });
      }
      peindreQui();
    }), qui);
    peindreQui();
    ajouter(bloc, chams);

    // --- Commentaires ---
    const titreCom = h('h2');
    const liste = h('div', { class: 'p-commentaires' });
    const peindreCommentaires = () => {
      titreCom.textContent = s.nbCommentaires ? pluriel(s.nbCommentaires, 'commentaire', 'commentaires') : 'Commentaires';
      vider(liste);
      if (!complet) return;
      if (!s.commentaires.length) ajouter(liste, h('p', { class: 'p-discret', text: 'Aucun commentaire. Lance la discussion !' }));
      for (const c of s.commentaires) {
        const a = auteurDe(c);
        const peutSupprimer = moi && (c.auteur === moi.identifiant || moi.role === 'admin');
        const suppr = peutSupprimer ? h('button', { type: 'button', class: 'p-lien', text: 'Supprimer' }) : null;
        if (suppr) {
          confirmer(suppr, async () => {
            try {
              const r = await appel('DELETE', `/sorties/${s.id}/commentaires/${c.id}`);
              s.commentaires = s.commentaires.filter((x) => x.id !== c.id);
              s.nbCommentaires = r.nbCommentaires;
              peindreCommentaires();
              publier();
            } catch (err) {
              toast(err.message);
            }
          }, 'Confirmer ?');
        }
        ajouter(liste, h('div', { class: 'p-commentaire' },
          h('button', { type: 'button', class: 'p-auteur-mini', 'aria-label': `Profil de ${c.auteurNom}`, on: { click: () => ouvrirProfil(c.auteur) } }, avatar(a)),
          h('div', null,
            h('div', { class: 'p-commentaire-tete' }, h('b', { text: c.auteurNom }), h('small', { text: fmtMoment(c.cree) })),
            h('p', { text: c.texte }),
            suppr,
          ),
        ));
      }
    };
    const saisie = h('textarea', { class: 'p-zone', rows: 2, maxlength: 1000, placeholder: 'Ajouter un commentaire…', 'aria-label': 'Ton commentaire' });
    const envoyer = h('button', { type: 'submit', class: 'primary', text: 'Envoyer' });
    const form = h('form', { class: 'p-commenter' }, saisie, envoyer);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const texte = saisie.value.trim();
      if (!texte) return;
      occupe(envoyer, async () => {
        try {
          const r = await appel('POST', `/sorties/${s.id}/commentaires`, { corps: { texte } });
          if (complet) s.commentaires.push(r.commentaire);
          s.nbCommentaires = r.nbCommentaires;
          saisie.value = '';
          peindreCommentaires();
          publier();
        } catch (err) {
          // Le texte reste dans la zone de saisie : rien n'est perdu.
          toast(err.reseau ? `${err.message} Ton commentaire est gardé, renvoie-le plus tard.` : err.message, 6000);
        }
      });
    });
    peindreCommentaires();
    ajouter(bloc, titreCom, liste, form);

    // --- Auteur : modifier, supprimer. Les autres : signaler. ---
    if (estAuteur || moi?.role === 'admin') {
      // L'auteur a un vrai bouton ; l'administrateur qui passe sur la sortie d'un autre,
      // un simple lien : il ne doit pas l'avoir sous le pouce à chaque lecture.
      const supprimer = estAuteur
        ? h('button', { type: 'button', class: 'danger', text: 'Supprimer la sortie' })
        : h('button', { type: 'button', class: 'p-lien p-signaler', text: 'Supprimer cette sortie (administration)' });
      confirmer(supprimer, async () => {
        try {
          await appel('DELETE', `/sorties/${s.id}`);
          bus.emettre('sortie-supprimee', s.id);
          bus.emettre('afaire');
          await page.fermer();
          toast('Sortie supprimée.');
        } catch (err) {
          toast(err.message);
        }
      });
      ajouter(bloc, h('div', { class: 'row p-gestion' },
        estAuteur ? h('button', { type: 'button', class: 'secondary', text: 'Modifier', disabled: !complet, on: { click: () => ouvrirPublication({ sortie: s }) } }) : null,
        supprimer,
      ));
    }
    if (!estAuteur) {
      ajouter(bloc, h('button', { type: 'button', class: 'p-lien p-signaler', on: { click: () => signaler(s) } }, icone('drapeau'), 'Signaler le contenu'));
    }
  }

  async function charger() {
    if (!s) peindre();
    try {
      const r = await appel('GET', `/sorties/${id}`);
      if (!page.ouverte) return;
      s = r.sortie;
      complet = true;
      points = s.trace ? depuisServeur(s.trace) : null;
      delete s.trace;
      peindre();
      publier();
    } catch (err) {
      if (!page.ouverte) return;
      if (err.statut === 404) {
        bus.emettre('sortie-supprimee', id);
        s = null;
        ajouter(vider(page.corps), h('p', { class: 'p-attente', text: "Cette sortie n'existe plus." }));
        return;
      }
      if (!session.connecte) return;
      // Sans réseau : on garde à l'écran ce qu'on savait déjà.
      peindre(err.reseau ? `${err.message} Le détail de la sortie s'affichera avec du réseau.` : err.message);
    }
  }

  peindre();
  charger();
}
