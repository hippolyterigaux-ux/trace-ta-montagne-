# GPS Rando

Application web installable (PWA) de guidage GPS sur trace GPX, pensée pour le ski de randonnée et la haute montagne.

- Charge une trace GPX et guide dessus : flèche de direction, distance et dénivelé restants, heure d'arrivée estimée.
- Alerte sonore, vocale et visuelle quand on s'écarte de la trace, avec la direction pour la rejoindre.
- Fonds de carte IGN Plan net (vectoriel : net à tous les zooms, léger hors-ligne), IGN TOP 25, IGN Plan, OpenTopoMap, Swisstopo, et calques de pentes (IGN, Swisstopo).
- Cartes téléchargeables autour de la trace pour une utilisation sans réseau.
- Enregistrement du parcours réel, exportable en GPX.
- Vue 3D : la carte est plaquée sur le relief.
- Itinéraires de ski de randonnée du Queyras affichés sur la carte : on touche une ligne, un col ou un sommet pour ouvrir sa fiche (dénivelé, cotation, dernières sorties) et choisir l'itinéraire comme trace à suivre. Recherche par nom.
- Traces hivernales de l'IGN et de la Fondation Petzl (ski et raquettes) sur tout le Queyras : 635 traces conçues pour limiter l'exposition aux avalanches, avec leurs variantes et leurs passages délicats en rouge. On les touche comme les autres itinéraires ; pendant le guidage, chaque passage délicat est annoncé à l'approche. Disponibles sans réseau.

## Installation sur le téléphone

1. Ouvrir l'adresse du site dans Safari (iPhone) ou Chrome (Android).
2. iPhone : bouton Partager, puis « Sur l'écran d'accueil ». Android : menu ⋮, puis « Installer l'application ». Le bouton « Télécharger l'appli » de l'application rappelle ces étapes.
3. Lancer l'application depuis son icône, avec du réseau, et autoriser la localisation. Attendre le message « Appli prête ».

Sur iPhone, l'application installée et Safari ne partagent pas leurs données : les cartes doivent être téléchargées depuis l'application installée (son icône), pas depuis Safari.

## Avant chaque sortie (avec du réseau)

1. Charger la trace GPX ou choisir un itinéraire sur la carte.
2. Choisir le fond de carte et les calques voulus.
3. « Carte hors-ligne » puis « Télécharger ». Pour garder une carte partout, y compris loin de la trace : « Télécharger tout le massif ».
4. Vérifier la ligne verte « ✓ Prêt sans réseau » sous la trace : l'application a contrôlé dans le téléphone que l'appli, la trace et chaque morceau de carte y sont.

Ensuite tout fonctionne sans réseau, y compris après avoir éteint et rallumé le téléphone. Si le guidage était en cours, il reprend tout seul à la réouverture.

## Limites à connaître

- L'écran doit rester allumé pendant le guidage : une application web ne reçoit pas le GPS en arrière-plan. Prévoir une batterie externe, gardée au chaud.
- Les estimations de durée sont indicatives.
- Une application ne remplace ni la carte, ni l'altimètre, ni le bulletin d'avalanche, ni le jugement sur le terrain.

## Données des itinéraires

Les itinéraires, cols, sommets et sorties viennent de [Camptocamp.org](https://www.camptocamp.org) et sont diffusés sous licence [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/deed.fr), comme le fichier `donnees/queyras.json` qui en est dérivé. Ce fichier est une photographie prise à une date donnée (indiquée dans l'application) : pour le mettre à jour ou ajouter un massif, lancer `python3 outils/camptocamp.py queyras` (Python 3 et Pillow). Le relief vient des « Terrain Tiles » de Mapzen hébergées par AWS.

Les traces hivernales viennent du jeu « Traces de randonnée hivernale » numérisé par la [Fondation Petzl](https://www.petzl.com/fondation) avec [Skitourenguru](https://www.skitourenguru.ch/) et diffusé par l'IGN sous [Licence Ouverte 2.0](https://www.etalab.gouv.fr/licence-ouverte-open-licence/). Le fichier `donnees/queyras-hiver.json` en est dérivé par `python3 outils/ign_hiver.py queyras` : il rassemble les tronçons de chaque trace, retrouve le départ et l'arrivée en situant leurs noms avec la recherche de lieux de l'IGN, et ajoute les altitudes lues dans le relief (le service n'en fournit pas ; près d'un sommet aigu, elles peuvent s'écarter de quelques dizaines de mètres). Le tracé lui-même n'est pas modifié. Ces traces sont dessinées à la montée et ne disent rien des conditions du jour.

## Technique

Site statique sans étape de construction : `index.html`, `style.css`, `js/`, `sw.js`. La carte utilise MapLibre GL JS (dossier `vendor/`). Pour l'essayer en local : `python3 -m http.server` puis ouvrir `http://localhost:8000`.

## Bulletins d'avalanche (en préparation)

`outils/plan_ign.py` prépare la carte « IGN Plan net » : il télécharge le style vectoriel du Plan IGN sur la [Géoplateforme](https://geoservices.ign.fr/) (licence ouverte Etalab 2.0), l'adapte à la montagne (courbes de niveau plus marquées et gardées à tous les zooms, ombrage glissé sous les tracés) et range dans `carte-ign/` le dessin, les pictogrammes et les polices (Source Sans, licence SIL OFL), enregistrés avec l'appli pour fonctionner sans réseau.

`outils/bra-maj.mjs` lit les bulletins d'estimation du risque d'avalanche de Météo-France
(API publique, Licence Ouverte 2.0) et `.github/workflows/bra.yml` les publie tout seul dans
la branche `donnees-bra`. Il faut une clé personnelle, gratuite, créée sur
portail-api.meteofrance.fr (API « Bulletin Avalanche », jeton de type « API Key ») et rangée
dans les secrets du dépôt sous le nom `MF_API_KEY`. Sans clé, la tâche ne fait rien.
La clé ne doit jamais être écrite dans le code ni dans l'appli.
