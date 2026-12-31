// Publier une sortie (ou la modifier) : trace venue de la carte, du parcours
// enregistré ou d'un fichier GPX (export d'une montre, par exemple), chiffres
// calculés puis corrigeables, photos réduites dans le téléphone avant l'envoi.
//
// Rien de ce qui est saisi ne doit se perdre : pendant la saisie, la sortie
// est gardée en brouillon dans le téléphone ; si l'envoi échoue faute de
// réseau, le brouillon reste et on propose de réessayer.

import { store } from '../store.js';
import { appel, session, oublierImage, cheminPhoto } from './api.js';
import { app, bus, toast } from './contexte.js';
import { h, icone, vider, ACTIVITES, CONDITIONS, fmtKm, fmtM, fmtDuree, jourLocal, confirmer, occupe, pluriel, ajouter } from './outils.js';
import { ouvrirPage } from './navigation.js';
import { lireGpx, statsTrace, versServeur, ligneDe, miniCarte } from './trace.js';
import { photo } from './fil.js';
import { ouvrirSortie } from './sortie.js';

const CLE = 'potes-brouillon'; // champs du formulaire
const CLE_TRACE = 'potes-brouillon-trace';
const CLE_PHOTOS = 'potes-brouillon-photos';
const MAX_PHOTOS = 12;
const MAX_OCTETS = 3.8e6; // le serveur refuse au-delà de 4 Mo

/** Brouillon du membre connecté (champs seulement), ou null. */
export async function lireBrouillon() {
  const b = await store.get(CLE);
  return b && session.moi && b.auteur === session.moi.identifiant ? b : null;
}

async function effacerBrouillon() {
  await Promise.all([store.del(CLE), store.del(CLE_TRACE), store.del(CLE_PHOTOS)]);
  bus.emettre('brouillon');
}

/**
 * Réduit une photo à `max` pixels de grand côté et la réencode en JPEG : elle
 * passe ainsi la limite de taille du serveur, et ses métadonnées (dont le lieu
 * GPS de la prise de vue) disparaissent, ce qui est voulu.
 */
export async function reduirePhoto(fichier, max = 1920, carre = false) {
  const url = URL.createObjectURL(fichier);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    let l = img.naturalWidth;
    let ht = img.naturalHeight;
    if (!l || !ht) throw new Error('vide');
    let sx = 0;
    let sy = 0;
    if (carre) {
      // Avatar : carré pris au centre.
      const c = Math.min(l, ht);
      sx = (l - c) / 2;
      sy = (ht - c) / 2;
      l = ht = c;
    }
    const k = Math.min(1, max / Math.max(l, ht));
    const toile = document.createElement('canvas');
    toile.width = Math.max(1, Math.round(l * k));
    toile.height = Math.max(1, Math.round(ht * k));
    const g = toile.getContext('2d');
    g.fillStyle = '#fff'; // une image transparente devient blanche, pas noire
    g.fillRect(0, 0, toile.width, toile.height);
    g.drawImage(img, sx, sy, l, ht, 0, 0, toile.width, toile.height);
    for (const qualite of [0.86, 0.7, 0.5]) {
      const blob = await new Promise((ok) => toile.toBlob(ok, 'image/jpeg', qualite));
      if (blob && blob.size <= MAX_OCTETS) return blob;
    }
    throw new Error('lourde');
  } catch {
    throw new Error(`« ${fichier.name || 'Cette image'} » n'a pas pu être lue : choisis une photo JPEG ou PNG.`);
  } finally {
    URL.revokeObjectURL(url);
  }
}

const nombre = (texte) => {
  const t = String(texte).trim().replace(',', '.').replace(/\s/g, '');
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
};

/**
 * Ouvre le formulaire. Sans argument : nouvelle sortie (le brouillon en attente
 * est repris). Avec { sortie } : modification de cette sortie (sa trace reste
 * sur le serveur tant qu'on ne la remplace pas).
 */
export function ouvrirPublication({ sortie = null } = {}) {
  const page = ouvrirPage(sortie ? 'Modifier la sortie' : 'Publier une sortie', { classe: 'p-page-publier', apresFermeture: () => {
    ferme = true;
    for (const p of photos) URL.revokeObjectURL(p.url);
  } });
  let ferme = false;
  let id = sortie?.id || null; // connu dès que la sortie existe sur le serveur
  let points = null; // nouvelle trace choisie : [{lat, lon, ele, t}]
  let nomTrace = '';
  let traceRetiree = false; // modification : l'auteur a retiré la trace existante
  let existantes = sortie?.photos ? [...sortie.photos] : [];
  const photos = []; // nouvelles photos : { blob, url, legende }

  // ------------------------------------------------------------ Champs
  const champ = (libelle, input, aide) => h('label', { class: 'field' }, libelle, input, aide ? h('small', { text: aide }) : null);
  const texte = (attrs) => h('input', { class: 'text', type: 'text', ...attrs });
  const c = {
    titre: texte({ maxlength: 120, placeholder: 'Ex. : Pic de Château Renard', enterkeyhint: 'next' }),
    date: h('input', { class: 'text', type: 'date', max: jourLocal() }),
    activite: h('select', null, Object.entries(ACTIVITES).map(([v, nom]) => h('option', { value: v, text: nom }))),
    conditions: h('select', null, h('option', { value: '', text: 'Non précisées' }), Object.entries(CONDITIONS).map(([v, nom]) => h('option', { value: v, text: nom }))),
    itineraire: texte({ maxlength: 160, placeholder: 'Ex. : Depuis Saint-Véran, par le vallon de la Blanche' }),
    note: h('textarea', { class: 'p-zone', rows: 5, maxlength: 4000, placeholder: 'Neige, passages, ambiance, conseils…' }),
    distance: texte({ inputmode: 'decimal', placeholder: 'km' }),
    denivele: texte({ inputmode: 'numeric', placeholder: 'm' }),
    denivelePerdu: texte({ inputmode: 'numeric', placeholder: 'm' }),
    altMax: texte({ inputmode: 'numeric', placeholder: 'm' }),
    heures: texte({ inputmode: 'numeric', placeholder: 'h', 'aria-label': 'Durée : heures' }),
    minutes: texte({ inputmode: 'numeric', placeholder: 'min', 'aria-label': 'Durée : minutes' }),
  };
  for (const [k, e] of Object.entries(c)) e.name = k;
  c.date.value = jourLocal();

  function remplirChiffres(st) {
    c.distance.value = st.distance != null ? (st.distance / 1000).toFixed(1).replace('.', ',') : '';
    c.denivele.value = st.denivele ?? '';
    c.denivelePerdu.value = st.denivelePerdu ?? '';
    c.altMax.value = st.altMax ?? '';
    c.heures.value = st.duree != null ? Math.floor(Math.round(st.duree / 60) / 60) : '';
    c.minutes.value = st.duree != null ? Math.round(st.duree / 60) % 60 : '';
  }

  const lireChamps = () => Object.fromEntries(Object.entries(c).map(([k, e]) => [k, e.value]));
  function ecrireChamps(v) {
    for (const [k, e] of Object.entries(c)) if (v[k] != null) e.value = v[k];
  }

  // ------------------------------------------------------------- Trace
  const zoneTrace = h('div', { class: 'p-trace-choix' });
  const fichier = h('input', { type: 'file', hidden: true, accept: '.gpx,application/gpx+xml,application/xml,text/xml' });

  function prendreTrace(pts, nom, { chiffres = true } = {}) {
    points = pts;
    nomTrace = nom || '';
    traceRetiree = false;
    if (chiffres) {
      const st = statsTrace(pts);
      remplirChiffres(st);
      if (st.debut) c.date.value = jourLocal(new Date(st.debut));
      if (!c.titre.value.trim() && nom) c.titre.value = nom.slice(0, 120);
    }
    peindreTrace();
  }

  async function parcoursEnregistre() {
    if (app.state.rec?.length >= 2) return app.state.rec;
    const garde = await store.get('parcours');
    return garde?.points?.length >= 2 ? garde.points : null;
  }

  async function peindreTrace() {
    vider(zoneTrace);
    if (points) {
      const st = statsTrace(points);
      ajouter(zoneTrace,
        miniCarte(ligneDe(points), null, 'p-moyenne'),
        h('p', { class: 'p-trace-resume', text: [nomTrace, pluriel(points.length, 'point', 'points'), fmtKm(st.distance), st.denivele != null ? `D+ ${fmtM(st.denivele)}` : null, st.duree != null ? fmtDuree(st.duree) : null].filter(Boolean).join(' · ') }),
        h('button', { type: 'button', class: 'secondary', text: 'Changer de trace', on: { click: () => { points = null; peindreTrace(); sauver('trace'); } } }),
      );
      return;
    }
    if (sortie?.nbPoints && !traceRetiree) {
      ajouter(zoneTrace,
        h('p', { class: 'p-trace-resume', text: `Trace actuelle conservée (${pluriel(sortie.nbPoints, 'point', 'points')}).` }),
        h('div', { class: 'row' },
          h('button', { type: 'button', class: 'secondary', text: 'Remplacer', 'aria-label': 'Remplacer la trace par un fichier GPX', on: { click: () => fichier.click() } }),
          h('button', { type: 'button', class: 'secondary', text: 'Retirer la trace', on: { click: () => { traceRetiree = true; peindreTrace(); } } }),
        ),
      );
      return;
    }
    const meta = app.state.meta;
    if (meta?.points?.length >= 2) {
      ajouter(zoneTrace, h('button', { type: 'button', class: 'item', on: { click: () => { prendreTrace(meta.points.map((p) => ({ lat: p.lat, lon: p.lon, ele: p.ele ?? null, t: null })), meta.name); sauver('trace'); } } },
        'La trace chargée dans la carte', h('small', { text: meta.name || 'Trace' })));
    }
    const rec = await parcoursEnregistre();
    if (rec && !points) {
      ajouter(zoneTrace, h('button', { type: 'button', class: 'item', on: { click: () => { prendreTrace(rec.map((p) => ({ lat: p.lat, lon: p.lon, ele: p.ele ?? null, t: p.t ?? null })), 'Mon parcours enregistré'); sauver('trace'); } } },
        'Mon parcours enregistré', h('small', { text: `${rec.length} points enregistrés pendant le guidage, avec les heures` })));
    }
    ajouter(zoneTrace, h('button', { type: 'button', class: 'item', on: { click: () => fichier.click() } },
      'Un fichier GPX', h('small', { text: "Depuis les fichiers du téléphone : export d'une montre, d'une autre appli…" })));
    ajouter(zoneTrace, h('p', { class: 'note', text: traceRetiree ? 'La trace actuelle sera retirée à l\'enregistrement.' : 'La trace est facultative : sans elle, renseigne les chiffres à la main.' }));
  }

  fichier.addEventListener('change', async () => {
    const f = fichier.files[0];
    fichier.value = '';
    if (!f) return;
    try {
      const gpx = lireGpx(await f.text());
      prendreTrace(gpx.points, gpx.name || f.name.replace(/\.gpx$/i, ''));
      sauver('trace');
    } catch (err) {
      toast(err.message || 'Impossible de lire ce fichier.');
    }
  });

  // ------------------------------------------------------------ Photos
  const zonePhotos = h('div', { class: 'p-photos-choix' });
  const choixPhotos = h('input', { type: 'file', hidden: true, accept: 'image/*', multiple: true, id: 'potes-choix-photos' });
  const ajouterPhotos = h('button', { type: 'button', class: 'secondary p-large', on: { click: () => choixPhotos.click() } }, icone('photo'), 'Ajouter des photos');

  function peindrePhotos() {
    vider(zonePhotos);
    for (const p of existantes) {
      const retirer = h('button', { type: 'button', class: 'p-lien', text: 'Supprimer' });
      confirmer(retirer, async () => {
        try {
          await appel('DELETE', `/sorties/${id}/photos/${p.id}`);
          oublierImage(cheminPhoto(id, p.id));
          existantes = existantes.filter((x) => x.id !== p.id);
          peindrePhotos();
          bus.emettre('sortie-modifiee', id);
        } catch (err) {
          toast(err.message);
        }
      }, 'Confirmer ?');
      ajouter(zonePhotos, h('div', { class: 'p-photo-ligne' }, photo(id, p), h('div', null, h('span', { text: p.legende || 'Photo publiée' }), retirer)));
    }
    photos.forEach((p, i) => {
      const legende = texte({ maxlength: 200, placeholder: 'Légende (facultative)', value: p.legende, 'aria-label': `Légende de la photo ${i + 1}` });
      legende.addEventListener('input', () => {
        p.legende = legende.value;
        sauver('photos');
      });
      ajouter(zonePhotos, h('div', { class: 'p-photo-ligne' },
        h('div', { class: 'p-photo' }, h('img', { src: p.url, alt: `Photo ${i + 1} à envoyer` })),
        h('div', null, legende, h('button', { type: 'button', class: 'p-lien', text: 'Retirer', on: { click: () => { URL.revokeObjectURL(p.url); photos.splice(i, 1); peindrePhotos(); sauver('photos'); } } })),
      ));
    });
    const total = existantes.length + photos.length;
    ajouterPhotos.disabled = total >= MAX_PHOTOS;
    ajouter(zonePhotos, h('p', { class: 'note', text: total ? `${pluriel(total, 'photo', 'photos')} sur ${MAX_PHOTOS} au plus. Elles sont réduites avant l'envoi, sans leurs données de lieu.` : `Jusqu'à ${MAX_PHOTOS} photos. Elles sont réduites avant l'envoi, sans leurs données de lieu.` }));
  }

  choixPhotos.addEventListener('change', async () => {
    const choisies = [...choixPhotos.files];
    choixPhotos.value = '';
    for (const f of choisies) {
      if (existantes.length + photos.length >= MAX_PHOTOS) {
        toast(`${MAX_PHOTOS} photos au plus par sortie.`);
        break;
      }
      try {
        const blob = await reduirePhoto(f);
        if (ferme) return;
        photos.push({ blob, url: URL.createObjectURL(blob), legende: '' });
      } catch (err) {
        toast(err.message, 6000);
      }
    }
    peindrePhotos();
    sauver('photos');
  });

  // --------------------------------------------------------- Brouillon
  // Seulement pour une nouvelle sortie pas encore créée sur le serveur.
  const minuteries = {};
  function sauver(quoi = 'champs') {
    if (id || ferme) return;
    clearTimeout(minuteries[quoi]);
    minuteries[quoi] = setTimeout(async () => {
      if (id || !session.moi) return;
      const auteur = session.moi.identifiant;
      if (quoi === 'trace') await store.set(CLE_TRACE, points ? { points, nomTrace } : null);
      if (quoi === 'photos') await store.set(CLE_PHOTOS, photos.map((p) => ({ blob: p.blob, legende: p.legende })));
      if (!id) await store.set(CLE, { auteur, t: Date.now(), champs: lireChamps() });
      // La sortie a été publiée pendant ces écritures : il ne doit rien rester du brouillon.
      if (id) return void effacerBrouillon();
      bus.emettre('brouillon');
    }, quoi === 'champs' ? 700 : 50);
  }

  const noteBrouillon = h('div', { class: 'p-bandeau', hidden: true });
  async function reprendreBrouillon() {
    const b = await lireBrouillon();
    if (!b || ferme) return;
    ecrireChamps(b.champs || {});
    const t = await store.get(CLE_TRACE);
    if (t?.points?.length >= 2) prendreTrace(t.points, t.nomTrace, { chiffres: false });
    const ph = await store.get(CLE_PHOTOS);
    for (const p of ph || []) if (p?.blob) photos.push({ blob: p.blob, url: URL.createObjectURL(p.blob), legende: p.legende || '' });
    peindrePhotos();
    const effacer = h('button', { type: 'button', class: 'secondary', text: 'Tout effacer' });
    confirmer(effacer, async () => {
      await effacerBrouillon();
      await page.fermer();
      ouvrirPublication();
    }, 'Confirmer ?');
    noteBrouillon.hidden = false;
    ajouter(noteBrouillon, h('span', { text: 'Brouillon repris : rien de ce que tu avais saisi n\'est perdu.' }), effacer);
  }

  // ------------------------------------------------------------- Envoi
  const erreur = h('p', { class: 'p-erreur', role: 'alert', hidden: true });
  const etat = h('p', { class: 'p-etat', role: 'status', hidden: true });
  const envoyer = h('button', { type: 'submit', class: 'primary p-large', text: sortie ? 'Enregistrer' : 'Publier la sortie' });

  function montrerErreur(message, nomChamp) {
    erreur.textContent = message;
    erreur.hidden = false;
    etat.hidden = true;
    const cible = { duree: c.heures }[nomChamp] || c[nomChamp];
    if (cible) cible.focus();
    else erreur.scrollIntoView({ block: 'center' });
  }

  function corpsSortie() {
    const v = lireChamps();
    const corps = { titre: v.titre.trim(), date: v.date, activite: v.activite };
    const facultatif = (k, valeur) => {
      // Création : un champ vide n'est pas envoyé. Modification : null l'efface.
      if (valeur != null && valeur !== '') corps[k] = valeur;
      else if (id) corps[k] = null;
    };
    facultatif('conditions', v.conditions);
    facultatif('itineraire', v.itineraire.trim());
    facultatif('note', v.note.trim());
    const km = nombre(v.distance);
    facultatif('distance', km == null ? null : Math.round(km * 1000));
    for (const k of ['denivele', 'denivelePerdu', 'altMax']) {
      const n = nombre(v[k]);
      facultatif(k, n == null ? null : Math.round(n));
    }
    const hh = nombre(v.heures);
    const mm = nombre(v.minutes);
    facultatif('duree', hh == null && mm == null ? null : Math.round((hh || 0) * 3600 + (mm || 0) * 60));
    if (points) corps.trace = versServeur(points);
    else if (id && traceRetiree) corps.trace = null;
    return corps;
  }

  async function soumettre() {
    erreur.hidden = true;
    const corps = corpsSortie();
    // Les nombres illisibles sont refusés ici, avec un message clair.
    for (const [k, nom] of [['distance', 'La distance'], ['denivele', 'Le D+'], ['denivelePerdu', 'Le D−'], ['altMax', "L'altitude max"], ['duree', 'La durée']]) {
      if (Number.isNaN(corps[k])) return montrerErreur(`${nom} : écris un nombre.`, k);
    }
    if (!corps.titre) return montrerErreur('Le titre : ce champ est obligatoire.', 'titre');
    etat.hidden = false;
    try {
      etat.textContent = 'Envoi de la sortie…';
      if (!id) {
        const r = await appel('POST', '/sorties', { corps, delai: 60000 });
        id = r.sortie.id;
        Object.values(minuteries).forEach(clearTimeout);
        // La sortie existe : le brouillon n'a plus lieu d'être. S'il reste des
        // photos à envoyer, ce formulaire devient celui de sa modification.
        points = null;
        await effacerBrouillon();
        bus.emettre('sortie-publiee', id);
      } else {
        await appel('PUT', `/sorties/${id}`, { corps, delai: 60000 });
        points = null;
        traceRetiree = false;
      }
      let n = 0;
      const total = photos.length;
      while (photos.length) {
        const p = photos[0];
        etat.textContent = `Envoi des photos : ${++n} sur ${total}…`;
        const legende = p.legende.trim();
        const r = await appel('POST', `/sorties/${id}/photos${legende ? `?legende=${encodeURIComponent(legende)}` : ''}`, { image: p.blob, delai: 90000 });
        existantes.push(r.photo);
        URL.revokeObjectURL(p.url);
        photos.shift();
      }
      bus.emettre('sortie-modifiee', id);
      const nouvelle = !sortie;
      await page.fermer();
      toast(nouvelle ? 'Sortie publiée.' : 'Sortie enregistrée.');
      if (nouvelle) ouvrirSortie(id);
    } catch (err) {
      if (!session.connecte) return;
      peindrePhotos();
      if (id && !sortie) {
        // Créée, mais des photos manquent : on le dit, et le bouton renvoie le reste.
        envoyer.textContent = 'Envoyer les photos restantes';
        montrerErreur(`La sortie est publiée, mais ${pluriel(photos.length, 'photo reste', 'photos restent')} à envoyer. ${err.message}${err.reseau ? ' Réessaie quand tu auras du réseau.' : ''}`);
      } else if (err.reseau && !id) {
        sauver('champs'); // au cas où la dernière frappe n'était pas encore gardée
        envoyer.textContent = 'Réessayer';
        montrerErreur(`${err.message} Ta sortie est gardée en brouillon dans le téléphone : renvoie-la quand tu auras du réseau.`);
      } else {
        montrerErreur(err.message, err.champ);
      }
    }
  }

  const form = h('form', { class: 'p-form', novalidate: true },
    noteBrouillon,
    h('h3', { text: 'Trace' }), zoneTrace, fichier,
    h('h3', { text: 'La sortie' }),
    champ('Titre', c.titre),
    h('div', { class: 'p-deux' }, champ('Date', c.date), champ('Activité', c.activite)),
    champ('Itinéraire', c.itineraire),
    champ('Conditions', c.conditions),
    h('h3', { text: 'Chiffres' }),
    h('div', { class: 'p-deux' }, champ('Distance (km)', c.distance), champ('Altitude max (m)', c.altMax)),
    h('div', { class: 'p-deux' }, champ('D+ (m)', c.denivele), champ('D− (m)', c.denivelePerdu)),
    h('div', { class: 'field' }, 'Durée', h('div', { class: 'p-duree' }, c.heures, h('span', { text: 'h' }), c.minutes, h('span', { text: 'min' }))),
    h('p', { class: 'note', text: 'Calculés à partir de la trace quand il y en a une ; corrige-les si besoin.' }),
    h('h3', { text: 'Récit' }),
    champ('Note', c.note),
    h('h3', { text: 'Photos' }), zonePhotos, choixPhotos, ajouterPhotos,
    erreur, etat, envoyer,
  );
  form.addEventListener('input', () => sauver('champs'));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    occupe(envoyer, soumettre);
  });
  ajouter(page.corps, form);

  if (sortie) {
    ecrireChamps({ titre: sortie.titre, date: sortie.date, activite: sortie.activite, conditions: sortie.conditions || '', itineraire: sortie.itineraire || '', note: sortie.note || '' });
    remplirChiffres(sortie);
    peindreTrace();
    peindrePhotos();
  } else {
    peindreTrace();
    peindrePhotos();
    reprendreBrouillon();
  }
}
