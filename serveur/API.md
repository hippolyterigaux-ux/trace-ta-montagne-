# Référence de l'API

Toutes les adresses commencent par `/api`. Les réponses sont en JSON (`application/json; charset=utf-8`),
sauf les images.

## Règles générales

**Connexion.** Sauf `GET /api/etat`, `POST /api/inscription`, `POST /api/connexion`,
`POST /api/courriel/code` et `POST /api/mot-de-passe/reinitialiser`, chaque appel porte le jeton
reçu à la connexion :

```
Authorization: Bearer <jeton>
```

Pour les images seulement (`GET /api/photos/…` et `GET /api/avatars/…`), le jeton peut aussi être
passé dans l'adresse : `?jeton=<jeton>` (pratique pour une balise `<img>`). Nulle part ailleurs.

Un jeton reste valable 90 jours après sa dernière utilisation. Jeton absent, inconnu, expiré, ou
compte désactivé : `401 non_connecte`.

**Envois.** Corps en JSON avec `Content-Type: application/json` (sinon `415 type_non_json`). Le corps
doit être un objet (sinon `400 json_invalide`). Un corps vide vaut `{}`. Les champs inconnus sont ignorés.
Taille maximale : 16 Ko ; 3 Mo pour créer ou modifier une sortie ; 4 Mo pour une photo ; 2 Mo pour
un avatar. Au-delà : `413 trop_gros`.

**Erreurs.** Toujours cette forme, avec le bon statut HTTP :

```json
{ "erreur": "Le titre : ce champ est obligatoire.", "code": "champ_invalide", "champ": "titre" }
```

`erreur` est une phrase en français, affichable telle quelle. `code` est stable, pour le programme.
`champ` n'est présent que pour `champ_invalide` et `trace_invalide`. `reessayerDans` (secondes) est
présent pour `trop_d_essais` et `serveur_occupe`, avec l'en-tête `Retry-After`.

| Statut | Code | Quand |
|---|---|---|
| 400 | `champ_invalide` | Un champ ou un paramètre est manquant ou incorrect (`champ` dit lequel). |
| 400 | `trace_invalide` | La trace est incorrecte (le message donne le numéro du point). |
| 400 | `json_invalide` | Corps illisible, ou qui n'est pas un objet JSON. |
| 400 | `rien_a_modifier` | Modification sans aucun champ reconnu. |
| 400 | `abonnement_soi_meme` | S'abonner à soi-même. |
| 400 | `image_invalide` | Image vide. |
| 400 | `requete_invalide` | Adresse ou requête HTTP illisible. |
| 401 | `non_connecte` | Jeton absent, invalide ou expiré ; compte désactivé. |
| 401 | `identifiants_incorrects` | Mauvais identifiant ou mot de passe. |
| 403 | `compte_desactive` | Connexion avec le bon mot de passe sur un compte désactivé. |
| 403 | `code_invalide`, `code_expire`, `code_epuise` | Code d'invitation inconnu, expiré, déjà utilisé. |
| 403 | `code_courriel_invalide` | Code reçu par courriel faux, expiré, ou jeté après 5 erreurs. |
| 403 | `courriel_inactif` | Appel réservé au mode d'inscription « courriel », sur un serveur réglé « invitation ». |
| 403 | `mot_de_passe_incorrect` | Changement de mot de passe : le mot de passe actuel est faux. |
| 403 | `pas_auteur` | Action réservée à l'auteur (ou à l'auteur et aux admins). |
| 403 | `reserve_admin` | Action réservée aux administrateurs. |
| 403 | `soi_meme` | Un admin ne peut ni se désactiver ni se retirer son rôle. |
| 403 | `origine_refusee` | Pré-vérification CORS depuis un site non autorisé. |
| 404 | `introuvable` | Adresse, sortie, membre, photo, commentaire… inexistant. |
| 405 | `methode_non_autorisee` | Mauvaise méthode HTTP (en-tête `Allow`). |
| 408 | `delai_depasse` | Requête trop lente à arriver. |
| 409 | `identifiant_pris` | Identifiant déjà utilisé. |
| 409 | `courriel_pris` | Adresse de courriel déjà utilisée par un compte. |
| 409 | `dernier_admin` | Il doit rester au moins un administrateur actif. |
| 409 | `trop_de_photos`, `trop_de_commentaires`, `liste_pleine`, `trop_d_invitations` | Limite atteinte (12 photos, 500 commentaires par sortie, 300 « à faire », 200 invitations). |
| 413 | `trop_gros` | Envoi trop volumineux. |
| 415 | `type_non_json` | `Content-Type` autre que JSON. |
| 415 | `type_image`, `image_invalide` | Image d'un type refusé, ou dont le contenu n'est pas une vraie image. |
| 429 | `trop_d_essais` | Trop d'essais ratés. |
| 500 | `stockage` | Enregistrement impossible (disque plein ?). Rien n'a été modifié. |
| 500 | `erreur_interne` | Erreur imprévue. |
| 503 | `serveur_occupe` | Trop de connexions en même temps ; réessayer. |
| 503 | `courriel_indisponible` | Le courriel n'a pas pu partir (relais en panne, plafond quotidien atteint). |
| 507 | `quota_photos` | Espace photos plein. |

**Limitation des essais.** 10 échecs en 15 minutes, par adresse IP ou par identifiant, bloquent
`POST /api/connexion` (mauvais mot de passe) et `POST /api/inscription` (mauvais code, par IP) :
`429 trop_d_essais`, `{"erreur":"Trop d'essais. Réessayez dans 15 minutes.","code":"trop_d_essais","reessayerDans":900}`.
Même règle pour le « mot de passe actuel » de `PUT /api/moi`, et pour les codes reçus par courriel
(`POST /api/inscription`, `POST /api/mot-de-passe/reinitialiser`).
Les demandes de code (`POST /api/courriel/code`) sont toutes comptées, réussies ou non : 5 en 15 minutes
par adresse IP et par adresse de courriel.

**Formats.**
- Identifiant de membre : 3 à 20 caractères parmi `a-z 0-9 . _ -` (les majuscules sont converties).
- Adresse de courriel : 254 caractères au plus, lettres sans accent, chiffres et `. _ % + -` avant
  l'arobase ; convertie en minuscules. Code reçu par courriel : 6 chiffres (espaces et tirets ignorés).
- Identifiants créés par le serveur (sortie, photo, commentaire, signalement) : 20 caractères hexadécimaux.
- Dates de sortie : `AAAA-MM-JJ`. Horodatages (`cree`, `modifie`…) : ISO 8601 UTC.
- Textes : espaces de début et de fin retirés ; un texte facultatif vide devient `null`.
- En-têtes sur toutes les réponses : `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` ;
  sur `/api` : `Cache-Control: no-store` (sauf images).

**Objets renvoyés partout.** Un membre est toujours accompagné de `avatar` (a-t-il une photo de
profil ?) et `avatarV` (numéro qui change à chaque nouvelle photo : à ajouter à l'adresse de l'image
pour contourner le cache, par exemple `/api/avatars/lea?v=1`).

---

## État

### `GET /api/etat` — public

```json
{ "ok": true, "nom": "Les potes du Mont-Blanc", "version": "1.0.0", "inscription": "invitation" }
```

`inscription` dit comment on crée un compte sur ce serveur :

- `"invitation"` : avec un code donné par un administrateur ;
- `"courriel"` : ouvert à tous, avec une adresse de courriel vérifiée par un code. La réponse porte
  alors aussi `premierCompte` (`true` tant qu'aucun administrateur n'existe : l'application propose
  de saisir le code administrateur à l'inscription).

## Comptes et sessions

### `POST /api/inscription` — public

`code` : code d'invitation, ou code administrateur au tout premier compte (casse, espaces et tirets
indifférents). `identifiant` : voir formats. `nom` : 1 à 40 caractères. `motDePasse` : 8 à 200 caractères.

```json
{ "code": "DTK7-53QN-8PTF", "identifiant": "lea", "nom": "Léa", "motDePasse": "un-bon-mot-de-passe" }
```

→ `201`

```json
{ "jeton": "HbdEHW9o4QTjyzi5zQpFmLXvnT98dlEr3A1FXzW3src",
  "moi": { "identifiant": "lea", "nom": "Léa", "role": "membre", "avatar": false, "avatarV": 0,
           "bio": null, "lieu": null, "courriel": null, "cree": "2026-12-31T13:01:56.633Z" } }
```

`courriel` : l'adresse vérifiée du compte (`null` pour un compte créé sur invitation). Elle n'apparaît
que dans `moi` et dans la liste des comptes réservée aux administrateurs, jamais dans les réponses
vues par les autres membres.

Erreurs : `champ_invalide`, `code_invalide`, `code_expire`, `code_epuise` (403), `identifiant_pris` (409), `trop_d_essais`.

**En mode « courriel »**, `code` devient facultatif (il sert au premier administrateur, ou à utiliser
une invitation) et deux champs sont obligatoires : `courriel`, et `codeCourriel`, le code reçu à
cette adresse après `POST /api/courriel/code`.

```json
{ "courriel": "lea@exemple.fr", "codeCourriel": "482 913", "identifiant": "lea", "nom": "Léa",
  "motDePasse": "un-bon-mot-de-passe" }
```

Le code reste valable tant que le compte n'est pas créé (identifiant déjà pris : on réessaie avec le
même). Erreurs en plus : `403 code_courriel_invalide`, `409 courriel_pris`.

### `POST /api/courriel/code` — public, mode « courriel »

Envoie un code à 6 chiffres à `courriel`, valable 15 minutes. `usage` : `inscription` (par défaut)
ou `mot_de_passe`. Un nouveau code remplace le précédent ; 5 erreurs de saisie le rendent inutilisable.

```json
{ "courriel": "lea@exemple.fr", "usage": "inscription" }
```

→ `200 { "ok": true, "valideMinutes": 15 }`

La réponse ne dit jamais si l'adresse a déjà un compte :

- `inscription`, adresse déjà inscrite : le courriel envoyé rappelle l'identifiant du compte, sans code ;
- `mot_de_passe`, adresse sans compte actif : aucun courriel n'est envoyé.

Erreurs : `champ_invalide` (`courriel`, `usage`), `429 trop_d_essais`, `503 courriel_indisponible`,
`403 courriel_inactif`.

### `POST /api/mot-de-passe/reinitialiser` — public, mode « courriel »

Mot de passe oublié : avec le code reçu (`usage: "mot_de_passe"`), choisit un nouveau mot de passe.
Tous les appareils du compte sont déconnectés et une nouvelle session est ouverte.

```json
{ "courriel": "lea@exemple.fr", "codeCourriel": "482913", "motDePasse": "un-nouveau-mot-de-passe" }
```

→ `200 { "jeton": "…", "moi": { … } }`.
Erreurs : `champ_invalide`, `403 code_courriel_invalide`, `429 trop_d_essais`, `403 courriel_inactif`.

### `POST /api/connexion` — public

```json
{ "identifiant": "lea", "motDePasse": "un-bon-mot-de-passe" }
```

→ `200 { "jeton": "…", "moi": { … } }` (même forme que l'inscription).
Erreurs : `401 identifiants_incorrects`, `403 compte_desactive`, `429 trop_d_essais`.

En mode « courriel », `identifiant` peut aussi être l'adresse de courriel du compte.

### `POST /api/deconnexion`

Révoque le jeton utilisé. → `200 { "ok": true }`

### `GET /api/moi`

→ `200 { "moi": { "identifiant", "nom", "role", "avatar", "avatarV", "bio", "lieu", "courriel", "cree" } }`

### `PUT /api/moi`

Champs, tous facultatifs (au moins un) : `nom` (1–40), `bio` (≤ 300, `null` pour effacer),
`lieu` (≤ 60, `null` pour effacer), `nouveauMotDePasse` (8–200) avec `motDePasseActuel` obligatoire.
Changer de mot de passe déconnecte tous les autres appareils (le jeton utilisé reste valable).

```json
{ "bio": "Ski de rando et fondue", "lieu": "Chamonix" }
```

→ `200 { "moi": { … } }`. Erreurs : `champ_invalide`, `rien_a_modifier`, `403 mot_de_passe_incorrect`, `trop_d_essais`.

### `PUT /api/moi/avatar`

Corps : l'image brute (pas de JSON, pas de formulaire). `Content-Type` : `image/jpeg`, `image/png`
ou `image/webp`. 2 Mo au maximum. Le contenu est vérifié (vraie image, du type annoncé). Remplace l'avatar précédent.
→ `200 { "moi": { …, "avatar": true, "avatarV": 1 } }`. Erreurs : `415 type_image`, `415/400 image_invalide`, `413 trop_gros`.

### `DELETE /api/moi/avatar`

→ `200 { "moi": { …, "avatar": false } }` (sans effet s'il n'y en a pas).

### `GET /api/avatars/:identifiant`

Jeton en en-tête ou `?jeton=`. Renvoie l'image avec son type, `Content-Disposition: inline`,
`Cache-Control: private, max-age=31536000, immutable`. `404 introuvable` si le membre n'a pas d'avatar.

## Sorties

### Champs d'une sortie

| Champ | Règle |
|---|---|
| `titre` | obligatoire, 1 à 120 caractères |
| `date` | obligatoire, `AAAA-MM-JJ`, pas dans le futur (un jour de marge pour les fuseaux horaires) |
| `activite` | `ski_rando` (par défaut), `raquettes`, `alpinisme`, `randonnee`, `ski_alpinisme`, `cascade_glace`, `escalade`, `trail`, `autre` |
| `itineraire` | facultatif, ≤ 160 caractères |
| `denivele` | facultatif, entier 0 à 9000 (mètres) |
| `denivelePerdu` | facultatif, entier 0 à 9000 (mètres) |
| `altMax` | facultatif, entier −500 à 9000 (mètres) |
| `distance` | facultatif, 0 à 300000 (mètres, arrondi à l'entier) |
| `duree` | facultatif, 0 à 172800 (secondes, arrondi à l'entier) |
| `conditions` | facultatif : `excellent`, `good`, `average`, `poor`, `awful` |
| `note` | facultatif, ≤ 4000 caractères, retours à la ligne permis |
| `trace` | facultatif : liste d'au plus 20000 points `[lat, lon, altitude, temps]` ; altitude (m) et temps (secondes depuis 1970) peuvent être `null` ou absents |

La trace est enregistrée arrondie : 6 décimales pour lat/lon, 0,1 m pour l'altitude, seconde entière pour le temps.
Une trace vide `[]` équivaut à pas de trace.

### Résumé d'une sortie (forme renvoyée)

```json
{ "id": "09b0e713ca6a1bb7a46f",
  "auteur": "lea", "auteurNom": "Léa", "auteurAvatar": true, "auteurAvatarV": 1,
  "titre": "Col de la Balme", "date": "2026-12-31", "activite": "ski_rando",
  "itineraire": "Depuis Le Tour", "denivele": 900, "denivelePerdu": 900, "altMax": 2204,
  "distance": 9800, "duree": 14400, "conditions": "good", "note": "Poudreuse tassée, vent au col.",
  "nbPoints": 3,
  "bbox": [45.92, 6.87, 45.9204, 6.8702],
  "apercu": [[45.92, 6.87], [45.9202, 6.8701], [45.9204, 6.8702]],
  "cree": "2026-12-31T13:01:56.662Z", "modifie": "2026-12-31T13:01:56.667Z",
  "nbCommentaires": 1,
  "photos": [{ "id": "db7ada18c412a27ef137", "lat": 45.9712, "lon": 6.9621, "legende": "Au col" }],
  "nbPhotos": 1,
  "chams": 1, "chamMoi": true,
  "aFaire": true }
```

- `bbox` : `[latMin, lonMin, latMax, lonMax]` ; `apercu` : trace simplifiée, au plus 120 points
  `[lat, lon]` à 5 décimales. Sans trace : `nbPoints` 0, `bbox` et `apercu` `null`.
- `photos` : les 4 premières dans la liste des sorties, toutes ailleurs ; `nbPhotos` donne le total.
- `chams` : nombre de chams ; `chamMoi` : ai-je donné un cham ; `aFaire` : est-elle dans ma liste « à faire ».
- Les champs facultatifs non renseignés valent `null`.

### `GET /api/sorties`

Paramètres facultatifs :

| Paramètre | Rôle |
|---|---|
| `limite` | 1 à 50, 20 par défaut |
| `avant` | curseur `suivant` de la page précédente |
| `auteur` | seulement les sorties de ce membre |
| `activite` | seulement cette activité |
| `fil` | `tous` (par défaut) ou `abonnements` : mes sorties et celles des membres que je suis |

→ `200 { "sorties": [ résumé, … ], "suivant": "MjAyNi0x…" }`

Tri : date de sortie la plus récente d'abord, puis date de création. `suivant` vaut `null` à la
dernière page. Les pages restent cohérentes (ni doublon ni oubli) même si des sorties sont ajoutées
entre deux appels. Erreur : `champ_invalide` (`limite`, `avant`, `auteur`, `activite`, `fil`).

### `POST /api/sorties`

```json
{ "titre": "Col de la Balme", "date": "2026-12-31", "activite": "ski_rando", "denivele": 900,
  "distance": 9800, "duree": 14400, "conditions": "good",
  "trace": [[45.92, 6.87, 1200, 1767000000], [45.9202, 6.8701, 1203, 1767000020]] }
```

→ `201 { "sortie": résumé }` (la trace n'est pas renvoyée). Erreurs : `champ_invalide`, `trace_invalide`, `413 trop_gros`.

### `GET /api/sorties/:id`

→ `200 { "sortie": … }` : le résumé complet, plus :

```json
{ "chamsDe": [{ "identifiant": "hippo", "nom": "Hippo", "avatar": false, "avatarV": 0 }],
  "commentaires": [{ "id": "34b451aca400825108fc", "auteur": "hippo", "auteurNom": "Hippo",
                     "auteurAvatar": false, "auteurAvatarV": 0,
                     "texte": "Belle sortie !", "cree": "2026-12-31T13:01:56.671Z" }],
  "trace": [[45.92, 6.87, 1200, 1767000000], [45.9202, 6.8701, 1203, 1767000020], [45.9204, 6.8702, 1206, 1767000040]] }
```

`trace` vaut `null` s'il n'y en a pas. Commentaires du plus ancien au plus récent.

### `PUT /api/sorties/:id` — auteur seulement

Mêmes champs que la création, tous facultatifs (au moins un) ; seuls les champs envoyés changent.
`null` efface un champ facultatif ; `"trace": null` retire la trace ; une nouvelle `trace` remplace l'ancienne.
→ `200 { "sortie": résumé }`. Erreurs : `403 pas_auteur`, `champ_invalide`, `trace_invalide`, `rien_a_modifier`.

### `DELETE /api/sorties/:id` — auteur ou admin

Supprime aussi la trace, les photos, les commentaires, et ferme les signalements de cette sortie.
→ `200 { "ok": true }`

### `POST /api/sorties/:id/commentaires`

`texte` : 1 à 1000 caractères.

```json
{ "texte": "Belle sortie !" }
```

→ `201 { "commentaire": { "id", "auteur", "auteurNom", "auteurAvatar", "auteurAvatarV", "texte", "cree" }, "nbCommentaires": 1 }`

### `DELETE /api/sorties/:id/commentaires/:cid` — auteur du commentaire ou admin

→ `200 { "ok": true, "nbCommentaires": 0 }`

### `POST /api/sorties/:id/cham` et `DELETE /api/sorties/:id/cham`

Donner / retirer son cham. Sans corps. Répéter l'appel ne change rien.
→ `200 { "chams": 1, "chamMoi": true }`

## Photos

### `POST /api/sorties/:id/photos` — auteur seulement

Corps : l'image brute. `Content-Type` : `image/jpeg`, `image/png` ou `image/webp`. 4 Mo au maximum,
12 photos par sortie. Le contenu est vérifié : ce doit être une vraie image, du type annoncé.
Paramètres facultatifs dans l'adresse : `lat` et `lon` (ensemble ou pas du tout), `legende` (≤ 200 caractères).

```
POST /api/sorties/09b0e713ca6a1bb7a46f/photos?lat=45.9712&lon=6.9621&legende=Au%20col
Content-Type: image/jpeg
```

→ `201 { "photo": { "id": "db7ada18c412a27ef137", "lat": 45.9712, "lon": 6.9621, "legende": "Au col" }, "nbPhotos": 1 }`

Erreurs : `403 pas_auteur`, `415 type_image`, `415/400 image_invalide`, `413 trop_gros`,
`409 trop_de_photos`, `507 quota_photos`, `champ_invalide` (`lat`, `lon`, `legende`).

### `GET /api/photos/:sortieId/:photoId`

Jeton en en-tête ou `?jeton=`. Renvoie l'image avec son type, `Content-Disposition: inline`,
`Cache-Control: private, max-age=31536000, immutable`.

### `DELETE /api/sorties/:id/photos/:photoId` — auteur de la sortie ou admin

→ `200 { "ok": true, "nbPhotos": 0 }`

## Membres et abonnements

Les comptes désactivés n'apparaissent dans aucune de ces réponses, ni dans les compteurs.

### `GET /api/membres`

Membres actifs, triés par nom.

```json
{ "membres": [
  { "identifiant": "lea", "nom": "Léa", "role": "membre", "avatar": true, "avatarV": 1,
    "sorties": 1, "derniereSortie": "2026-12-31",
    "suivi": true, "meSuit": false, "abonnes": 1, "abonnements": 0 } ] }
```

`suivi` : je suis ce membre ; `meSuit` : il me suit ; `abonnes` / `abonnements` : ses compteurs.

### `GET /api/membres/:identifiant`

```json
{ "membre": { "identifiant": "lea", "nom": "Léa", "role": "membre", "avatar": true, "avatarV": 1,
              "bio": "Ski de rando et fondue", "lieu": "Chamonix",
              "stats": { "sorties": 1, "denivele": 900, "distance": 9800, "derniereSortie": "2026-12-31" },
              "suivi": true, "meSuit": false, "abonnes": 1, "abonnements": 0 } }
```

`404 introuvable` si le membre n'existe pas ou est désactivé.

### `GET /api/membres/:identifiant/stats?jours=30|90|365|0`

`jours` : 30 par défaut ; `0` = depuis la première sortie. Compte les sorties dont la date est dans
les `jours` derniers jours, aujourd'hui compris.

```json
{ "jours": 30, "sorties": 1, "denivele": 900, "distance": 9800, "duree": 14400,
  "parActivite": { "ski_rando": 1 },
  "parSemaine": [ { "debut": "2026-12-21", "sorties": 0, "denivele": 0 },
                  { "debut": "2026-12-28", "sorties": 1, "denivele": 900 } ] }
```

`parSemaine` : toutes les semaines de la période, du lundi (`debut`) au dimanche, y compris les
semaines vides, de la plus ancienne à la plus récente (260 semaines au plus). `parActivite` ne
contient que les activités pratiquées.

### `POST /api/abonnements/:identifiant` et `DELETE /api/abonnements/:identifiant`

S'abonner / se désabonner. Sans corps. Répéter l'appel ne change rien.
→ `200 { "suivi": true, "abonnes": 1 }` (`abonnes` : compteur du membre visé).
Erreurs : `400 abonnement_soi_meme`, `404 introuvable` (membre inconnu ou désactivé).

## Liste « à faire » (privée)

Chaque membre ne voit que la sienne. 300 entrées au plus.

### `GET /api/afaire`

```json
{ "aFaire": [ { "cle": "sortie:09b0e713ca6a1bb7a46f", "type": "sortie", "ref": "09b0e713ca6a1bb7a46f",
                "nom": "Col de la Balme", "cree": "2026-12-31T13:01:56.677Z" } ] }
```

Dans l'ordre d'ajout, de la plus ancienne à la plus récente.

### `PUT /api/afaire/:cle`

`cle` : 1 à 80 caractères parmi `a-z 0-9 : _ -`, choisie par l'application. `type` : `sortie`, `c2c` ou `ign`.
`ref` : 1 à 80 caractères. `nom` : 1 à 160 caractères. Pour `type: "sortie"`, `ref` doit être
l'identifiant d'une sortie existante (sinon `404 introuvable`). Renvoyer la même clé met l'entrée à jour.

```json
{ "type": "sortie", "ref": "09b0e713ca6a1bb7a46f", "nom": "Col de la Balme" }
```

→ `201 { "aFaire": { "cle", "type", "ref", "nom", "cree" } }` (nouvelle entrée) ou `200` (mise à jour).
Erreurs : `champ_invalide`, `409 liste_pleine`.

### `DELETE /api/afaire/:cle`

→ `200 { "ok": true }` (même si l'entrée n'existait pas).

Quand une sortie est supprimée, les entrées `type: "sortie"` qui la visaient disparaissent des listes.

## Signalements

### `POST /api/sorties/:id/signalements`

`motif` : 1 à 500 caractères. Un seul signalement ouvert par membre et par sortie : un second
envoi renvoie le premier, inchangé.

```json
{ "motif": "Photo hors sujet" }
```

→ `201 { "ok": true, "signalement": { "id": "d8bbf9da2ad28a9590ab", "motif": "Photo hors sujet", "cree": "2026-12-31T13:01:56.680Z" } }`
(`200` si un signalement ouvert existait déjà).

## Administration — admins seulement (`403 reserve_admin` sinon)

### `GET /api/admin/resume`

```json
{ "membresActifs": 2, "invitationsValides": 0, "signalementsOuverts": 0,
  "sorties": 1, "photos": 1, "photosMo": 0, "quotaPhotosMo": 2000 }
```

### `GET /api/admin/invitations`

→ `200 { "invitations": [ invitation, … ] }`, de la plus récente à la plus ancienne.

### `POST /api/admin/invitations`

Tous les champs sont facultatifs : `note` (≤ 80), `utilisations` (1 à 50, 1 par défaut),
`joursValidite` (1 à 90, 14 par défaut).

```json
{ "note": "Pour Léa", "utilisations": 1, "joursValidite": 14 }
```

→ `201`

```json
{ "code": "DTK7-53QN-8PTF", "note": "Pour Léa", "utilisations": 1, "utilisees": 0, "utiliseePar": [],
  "creePar": "hippo", "cree": "2026-12-31T13:01:56.620Z", "expire": "2027-01-14T13:01:56.620Z",
  "etat": "valide" }
```

`etat` : `valide`, `epuisee` ou `expiree`. Erreurs : `champ_invalide`, `409 trop_d_invitations`.

### `DELETE /api/admin/invitations/:code`

Révoque le code. → `200 { "ok": true }` ; `404 introuvable` si le code n'existe pas.

### `GET /api/admin/membres`

Tous les comptes, désactivés compris, triés par identifiant.

```json
{ "membres": [ { "identifiant": "lea", "nom": "Léa", "role": "membre", "avatar": true, "avatarV": 1,
                 "actif": true, "cree": "2026-12-31T13:01:56.633Z",
                 "derniereActivite": "2026-12-31T13:01:56.644Z", "sorties": 1, "courriel": null } ] }
```

### `PUT /api/admin/membres/:identifiant`

`actif` (`true`/`false`) et/ou `role` (`admin`/`membre`). Désactiver un compte le déconnecte partout
et l'empêche de se reconnecter ; ses sorties restent.

```json
{ "role": "admin" }
```

→ `200 { "membre": { … } }` (même forme que ci-dessus).
Erreurs : `403 soi_meme` (se désactiver ou se rétrograder soi-même), `409 dernier_admin`,
`champ_invalide`, `rien_a_modifier`, `404 introuvable`.

### `POST /api/admin/membres/:identifiant/mot-de-passe`

Sans corps. Remplace le mot de passe du membre par un mot de passe temporaire, affiché une seule
fois, et le déconnecte partout.

→ `200 { "identifiant": "lea", "motDePasseTemporaire": "DQJU-5GF2-JNA3" }`

Le membre se connecte avec ce mot de passe (à saisir tel quel, tirets compris) puis le change avec `PUT /api/moi`.

### `GET /api/admin/signalements`

Les signalements ouverts d'abord, puis les plus récents.

```json
{ "signalements": [ { "id": "d8bbf9da2ad28a9590ab", "sortie": "09b0e713ca6a1bb7a46f", "sortieExiste": true,
    "titre": "Col de la Balme", "auteur": "lea", "auteurNom": "Léa", "par": "hippo", "parNom": "Hippo",
    "motif": "Photo hors sujet", "cree": "2026-12-31T13:01:56.680Z",
    "traite": false, "traiteLe": null, "traitePar": null } ] }
```

`auteur` : auteur de la sortie ; `par` : membre qui signale. Si la sortie a été supprimée,
`sortieExiste` vaut `false`, `titre` garde le dernier titre connu et le signalement est fermé (`traitePar: null`).

### `PUT /api/admin/signalements/:sid`

Seul corps accepté : `{ "traite": true }`. → `200 { "signalement": { …, "traite": true, "traiteLe": "…", "traitePar": "hippo" } }`

## CORS et fichiers statiques

- Si `ORIGINS` contient l'origine de l'appelant (ou `*`), les réponses portent
  `Access-Control-Allow-Origin`. La pré-vérification `OPTIONS` répond `204` et autorise les en-têtes
  `Authorization` et `Content-Type`, et les méthodes `GET, POST, PUT, DELETE, OPTIONS`.
  Depuis une origine non listée, la pré-vérification répond `403 origine_refusee`.
- Hors `/api`, si `APP_DIR` est défini, le serveur sert les fichiers de ce dossier (`GET` et `HEAD`
  seulement, `index.html` pour `/` et pour les dossiers). Les fichiers cachés (nom commençant par
  un point) ne sont jamais servis. Tout le reste : `404`.
