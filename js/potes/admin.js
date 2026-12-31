// Administration (réservée aux comptes « admin ») : résumé, invitations,
// membres, signalements.

import { appel, session } from './api.js';
import { toast } from './contexte.js';
import { h, vider, avatar, fmtMoment, confirmer, occupe, pluriel, ajouter } from './outils.js';
import { ouvrirPage, ouvrirFeuille } from './navigation.js';
import { ouvrirSortie } from './sortie.js';

const SECTIONS = [['resume', 'Résumé'], ['invitations', 'Invitations'], ['membres', 'Membres'], ['signalements', 'Signalements']];
const ETATS = { valide: 'Valide', epuisee: 'Utilisée', expiree: 'Expirée' };

const adresseAppli = () => location.origin + location.pathname;

/** Partage par le téléphone quand il le propose, sinon copie dans le presse-papiers. */
async function partager(texte, titre) {
  try {
    if (navigator.share) {
      await navigator.share({ title: titre, text: texte });
      return;
    }
  } catch (e) {
    if (e.name === 'AbortError') return; // l'utilisateur a refermé le partage
  }
  try {
    await navigator.clipboard.writeText(texte);
    toast('Message copié : colle-le dans un SMS ou une messagerie.', 5000);
  } catch {
    // Ni partage ni presse-papiers : on affiche le texte, à recopier.
    const f = ouvrirFeuille(titre);
    ajouter(f.corps, h('p', { class: 'p-copiable', text: texte }));
  }
}

function messageInvitation(inv) {
  const groupe = (() => {
    try {
      return localStorage.getItem('potes-groupe') || 'notre groupe';
    } catch {
      return 'notre groupe';
    }
  })();
  return `Rejoins « ${groupe} » pour partager nos sorties en montagne !\n`
    + `1. Ouvre ${adresseAppli()}\n`
    + '2. Touche « Profil », puis « J\'ai un code d\'invitation »\n'
    + `3. Saisis ce code : ${inv.code}\n`
    + `Il est valable jusqu'au ${new Date(inv.expire).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}${inv.utilisations > 1 ? `, pour ${inv.utilisations} personnes` : ''}.`;
}

export function ouvrirAdmin() {
  if (session.moi?.role !== 'admin') return;
  const page = ouvrirPage('Administration', { classe: 'p-page-admin' });
  let section = 'resume';
  const barre = h('div', { class: 'p-periodes', role: 'tablist', 'aria-label': 'Rubrique' });
  const corps = h('div');
  ajouter(page.corps, h('div', { class: 'p-bloc' }, barre, corps));

  function choisir(s) {
    section = s;
    vider(barre);
    for (const [id, nom] of SECTIONS) {
      ajouter(barre, h('button', { type: 'button', role: 'tab', text: nom, class: id === section ? 'actif' : '', 'aria-selected': id === section ? 'true' : 'false', on: { click: () => choisir(id) } }));
    }
    ({ resume, invitations, membres, signalements })[section]();
  }

  // Charge puis dessine ; en cas d'échec, le message et un bouton pour réessayer.
  async function avec(chemin, dessiner) {
    const voulue = section;
    ajouter(vider(corps), h('p', { class: 'p-attente', text: 'Chargement…' }));
    try {
      const r = await appel('GET', chemin);
      if (voulue !== section || !page.ouverte) return;
      vider(corps);
      dessiner(r);
    } catch (err) {
      if (voulue !== section || !page.ouverte) return;
      ajouter(vider(corps), h('p', { class: 'p-attente', text: err.message }), h('button', { type: 'button', class: 'secondary p-seul', text: 'Réessayer', on: { click: () => choisir(section) } }));
    }
  }

  function resume() {
    avec('/admin/resume', (r) => {
      const tuile = (n, nom, vers) => h(vers ? 'button' : 'div', vers ? { type: 'button', on: { click: () => choisir(vers) } } : null, h('b', { text: String(n) }), h('span', { text: nom }));
      ajouter(corps,
        h('div', { class: 'p-tuiles' },
          tuile(r.membresActifs, r.membresActifs > 1 ? 'membres actifs' : 'membre actif', 'membres'),
          tuile(r.invitationsValides, r.invitationsValides > 1 ? 'invitations valides' : 'invitation valide', 'invitations'),
          tuile(r.signalementsOuverts, r.signalementsOuverts > 1 ? 'signalements à traiter' : 'signalement à traiter', 'signalements'),
          tuile(r.sorties, r.sorties > 1 ? 'sorties' : 'sortie'),
          tuile(r.photos, r.photos > 1 ? 'photos' : 'photo'),
          tuile(`${String(r.photosMo).replace(".", ",")} Mo`, `de photos sur ${r.quotaPhotosMo} Mo`),
        ),
        h('p', { class: 'note', text: 'Garde toujours au moins deux administrateurs : si le seul administrateur perd son mot de passe, il faut intervenir sur le serveur.' }),
      );
    });
  }

  function invitations() {
    avec('/admin/invitations', (r) => {
      const note = h('input', { class: 'text', type: 'text', name: 'note', maxlength: 80, placeholder: 'Pour qui ? (facultatif)' });
      const utilisations = h('select', null, [1, 2, 5, 10, 20, 50].map((n) => h('option', { value: n, text: n === 1 ? '1 personne' : `${n} personnes` })));
      const validite = h('select', null, [7, 14, 30, 90].map((n) => h('option', { value: n, text: `${n} jours` })));
      validite.value = '14';
      const erreur = h('p', { class: 'p-erreur', role: 'alert', hidden: true });
      const creer = h('button', { type: 'submit', class: 'primary p-large', text: 'Créer une invitation' });
      const form = h('form', { class: 'p-form p-encadre', novalidate: true },
        h('label', { class: 'field' }, 'Note', note),
        h('div', { class: 'p-deux' }, h('label', { class: 'field' }, 'Valable pour', utilisations), h('label', { class: 'field' }, 'Pendant', validite)),
        erreur, creer,
      );
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        erreur.hidden = true;
        occupe(creer, async () => {
          try {
            const corpsInv = { utilisations: Number(utilisations.value), joursValidite: Number(validite.value) };
            if (note.value.trim()) corpsInv.note = note.value.trim();
            const inv = await appel('POST', '/admin/invitations', { corps: corpsInv });
            invitations();
            // Le code est tout de suite prêt à être envoyé.
            const f = ouvrirFeuille('Invitation créée');
            ajouter(f.corps,
              h('p', { class: 'coords p-code', text: inv.code }),
              h('p', { text: 'Envoie ce code à ton pote, avec le mode d\'emploi pour s\'inscrire.' }),
              h('button', { type: 'button', class: 'primary', text: 'Partager', on: { click: () => partager(messageInvitation(inv), 'Invitation') } }),
            );
          } catch (err) {
            erreur.textContent = err.message;
            erreur.hidden = false;
          }
        });
      });
      ajouter(corps, form, h('h2', { text: pluriel(r.invitations.length, 'invitation', 'invitations') }));
      if (!r.invitations.length) ajouter(corps, h('p', { class: 'p-vide', text: 'Aucune invitation pour le moment.' }));
      for (const inv of r.invitations) {
        const revoquer = h('button', { type: 'button', class: 'p-lien', text: 'Révoquer' });
        confirmer(revoquer, async () => {
          try {
            await appel('DELETE', `/admin/invitations/${encodeURIComponent(inv.code)}`);
            invitations();
          } catch (err) {
            toast(err.message);
          }
        }, 'Confirmer ?');
        const detail = [
          `${inv.utilisees} sur ${inv.utilisations} utilisée${inv.utilisations > 1 ? 's' : ''}`,
          inv.utiliseePar.length ? `par ${inv.utiliseePar.map((u) => `@${u}`).join(', ')}` : null,
          `${inv.etat === 'expiree' ? 'expirée le' : 'expire le'} ${new Date(inv.expire).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}`,
        ].filter(Boolean).join(' · ');
        ajouter(corps, h('div', { class: `p-invitation etat-${inv.etat}` },
          h('div', null,
            h('b', { class: 'p-code-ligne', text: inv.code }),
            h('span', { class: `p-puce etat-${inv.etat}`, text: ETATS[inv.etat] || inv.etat }),
          ),
          inv.note ? h('p', { text: inv.note }) : null,
          h('small', { text: detail }),
          h('div', { class: 'p-invitation-actions' },
            inv.etat === 'valide' ? h('button', { type: 'button', class: 'secondary', text: 'Partager', on: { click: () => partager(messageInvitation(inv), 'Invitation') } }) : null,
            revoquer,
          ),
        ));
      }
    });
  }

  function gerer(m) {
    const f = ouvrirFeuille(m.nom);
    const moi = session.moi.identifiant === m.identifiant;
    const erreur = h('p', { class: 'p-erreur', role: 'alert', hidden: true });
    const agir = (texte, classe, corpsModif, fait) => {
      const b = h('button', { type: 'button', class: `${classe} p-large`, text: texte });
      confirmer(b, async () => {
        erreur.hidden = true;
        try {
          await appel('PUT', `/admin/membres/${encodeURIComponent(m.identifiant)}`, { corps: corpsModif });
          await f.fermer();
          toast(fait);
          membres();
        } catch (err) {
          erreur.textContent = err.message;
          erreur.hidden = false;
        }
      });
      return b;
    };
    const temporaire = h('button', { type: 'button', class: 'secondary p-large', text: 'Donner un mot de passe temporaire' });
    confirmer(temporaire, async () => {
      erreur.hidden = true;
      try {
        const r = await appel('POST', `/admin/membres/${encodeURIComponent(m.identifiant)}/mot-de-passe`);
        const texte = `Ton mot de passe temporaire pour ${adresseAppli()} : ${r.motDePasseTemporaire} (identifiant : ${r.identifiant}). Change-le dans Profil, Mon compte.`;
        ajouter(vider(f.corps),
          h('p', { text: `Mot de passe temporaire de @${r.identifiant} :` }),
          h('p', { class: 'coords p-code', text: r.motDePasseTemporaire }),
          h('p', { class: 'note', text: "Il ne sera plus jamais affiché : transmets-le maintenant. Le membre est déconnecté de tous ses appareils et devra le saisir tel quel, tirets compris." }),
          h('button', { type: 'button', class: 'primary', text: 'Partager', on: { click: () => partager(texte, 'Mot de passe temporaire') } }),
        );
      } catch (err) {
        erreur.textContent = err.message;
        erreur.hidden = false;
      }
    });
    ajouter(f.corps,
      h('p', { text: `@${m.identifiant} · ${m.role === 'admin' ? 'administrateur' : 'membre'} · ${m.actif ? 'compte actif' : 'compte désactivé'} · ${pluriel(m.sorties, 'sortie', 'sorties')}` }),
      m.courriel ? h('p', { class: 'note', text: `Adresse de courriel : ${m.courriel}` }) : null,
      erreur,
      temporaire,
      moi ? null : m.role === 'admin'
        ? agir('Retirer le rôle d\'administrateur', 'secondary', { role: 'membre' }, `${m.nom} n'est plus administrateur.`)
        : agir('Nommer administrateur', 'secondary', { role: 'admin' }, `${m.nom} est maintenant administrateur.`),
      moi ? null : m.actif
        ? agir('Désactiver le compte', 'danger', { actif: false }, `Compte de ${m.nom} désactivé : il est déconnecté partout.`)
        : agir('Réactiver le compte', 'primary', { actif: true }, `Compte de ${m.nom} réactivé.`),
      moi ? h('p', { class: 'note', text: 'Tu ne peux ni te désactiver ni te retirer ton rôle toi-même.' }) : h('p', { class: 'note', text: 'Désactiver un compte le déconnecte partout et l\'empêche de se reconnecter ; ses sorties restent visibles.' }),
    );
  }

  function membres() {
    avec('/admin/membres', (r) => {
      ajouter(corps, h('h2', { text: pluriel(r.membres.length, 'compte', 'comptes') }));
      for (const m of r.membres) {
        const detail = [`@${m.identifiant}`, pluriel(m.sorties, 'sortie', 'sorties'), m.derniereActivite ? `vu ${fmtMoment(m.derniereActivite)}` : 'jamais connecté'].join(' · ');
        ajouter(corps, h('div', { class: `p-membre${m.actif ? '' : ' inactif'}` },
          h('button', { type: 'button', class: 'p-membre-qui', 'aria-label': `Gérer ${m.nom}`, on: { click: () => gerer(m) } },
            avatar(m),
            h('span', null,
              h('b', null, m.nom, m.role === 'admin' ? h('span', { class: 'p-puce', text: 'Admin' }) : null, m.actif ? null : h('span', { class: 'p-puce etat-expiree', text: 'Désactivé' })),
              h('small', { text: detail }),
            ),
          ),
          h('button', { type: 'button', class: 'p-suivre', text: 'Gérer', on: { click: () => gerer(m) } }),
        ));
      }
    });
  }

  function signalements() {
    avec('/admin/signalements', (r) => {
      const ouverts = r.signalements.filter((s) => !s.traite).length;
      ajouter(corps, h('h2', { text: ouverts ? `${pluriel(ouverts, 'signalement', 'signalements')} à traiter` : 'Aucun signalement à traiter' }));
      for (const s of r.signalements) {
        const traiter = h('button', { type: 'button', class: 'primary', text: 'Marquer traité' });
        traiter.addEventListener('click', () => occupe(traiter, async () => {
          try {
            await appel('PUT', `/admin/signalements/${s.id}`, { corps: { traite: true } });
            toast('Signalement traité.');
            signalements();
          } catch (err) {
            toast(err.message);
          }
        }));
        ajouter(corps, h('div', { class: `p-signalement${s.traite ? ' traite' : ''}` },
          h('div', null, h('b', { text: s.titre }), h('span', { class: `p-puce ${s.traite ? 'etat-epuisee' : 'etat-alerte'}`, text: s.traite ? 'Traité' : 'À traiter' })),
          h('small', { text: `Sortie de ${s.auteurNom} · signalée par ${s.parNom} · ${fmtMoment(s.cree)}` }),
          h('p', { class: 'p-motif', text: s.motif }),
          s.traite ? h('small', { text: s.traitePar ? `Traité par @${s.traitePar} · ${fmtMoment(s.traiteLe)}` : 'Fermé : la sortie a été supprimée.' }) : null,
          h('div', { class: 'row' },
            s.sortieExiste ? h('button', { type: 'button', class: 'secondary', text: 'Voir la sortie', on: { click: () => ouvrirSortie(s.sortie) } }) : null,
            s.traite ? null : traiter,
          ),
        ));
      }
    });
  }

  choisir('resume');
}
