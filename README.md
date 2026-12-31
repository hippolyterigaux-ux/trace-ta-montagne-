# Rafale

App iPhone et Apple Watch pour le kite et le wing : spots, prévisions multi-modèles, hauteur des sauts, communauté.
« Rafale » est un nom de travail.

## Fonctions

- **Spots** : 53 spots kite et wing, vent en direct sur la carte, fiche détaillée, classement du jour et record du spot.
- **Prévisions** : un tableau par modèle météo, cases colorées, vue de comparaison, conseil de taille d'aile.
- **Sauts** : hauteur, temps de vol et vitesse d'élan de chaque saut (Apple Watch en direct, Garmin par import .FIT).
- **Coaching vitesse** : sur la montre, couleur rouge, orange ou verte selon l'élan avant de sauter, et vitesse du dernier bord. Dans l'app, comparaison de l'élan des plus hauts sauts et des plus petits.
- **Communauté** : fil de sessions, abonnements, classements par sport, période (24 h, 7 jours, 30 jours, toujours) et cercle (monde, spot maison, abonnements), paliers de hauteur.

## Lancer l'app

1. Installer Xcode (App Store), puis ouvrir `Rafale.xcodeproj`.
2. Cible **Rafale** › Signing & Capabilities : choisir ton équipe (un identifiant Apple gratuit suffit pour tester sur ton iPhone).
3. Si Xcode refuse l'identifiant `com.rafale.app`, le changer dans les réglages du **projet** : `APP_BUNDLE_ID`. La montre en dérive le sien.
4. Choisir le schéma **Rafale**, un iPhone, puis Run. L'app de la montre est embarquée et s'installe avec.

Après avoir ajouté ou supprimé un fichier source : `python3 Tools/gen_project.py`.

## Organisation

| Dossier | Contenu |
| --- | --- |
| `App/` | App iPhone (SwiftUI, iOS 17+) : spots, prévisions, sessions, communauté, profil |
| `Watch/` | App Apple Watch (watchOS 10+) : enregistrement et mesure des sauts |
| `Shared/` | Code commun : modèles, détection des sauts, fusion accéléromètre + baromètre |
| `Config/` | Info.plist et droits HealthKit de la montre |
| `Tools/` | `build_spots.py` (base de spots + identifiants Windguru), `gen_project.py` (projet Xcode) |

## D'où viennent les données

- **Prévisions** : Open-Meteo, qui redistribue en données ouvertes AROME, ARPEGE, ICON, GFS, IFS, HARMONIE, UKMO et GEM. Gratuit pour un usage non commercial ; au-delà, il faut leur offre payante.
- **Windguru** : pas d'API ouverte pour leurs prévisions. L'app affiche leur widget officiel par spot et renvoie vers leur page. Leurs modèles WRF maison ne sont visibles que par ce biais.
- **Spots** : 53 spots rédigés à la main dans `Tools/build_spots.py`.

## Ce qui reste à faire

- **Calibrer la mesure des sauts sur l'eau.** L'algorithme est validé sur des signaux simulés, pas encore au poignet. À comparer avec un capteur de référence sur quelques sessions.
- **Brancher un serveur pour la communauté.** Comptes, fil, abonnements et classement sont aujourd'hui locaux, avec des riders d'exemple (`App/Social.swift`).
- **Garmin en automatique.** Aujourd'hui : import manuel du fichier .FIT. La synchronisation directe passe par le programme développeur Garmin Connect, ou par une app Connect IQ sur la montre.
