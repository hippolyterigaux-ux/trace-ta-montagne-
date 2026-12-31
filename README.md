# GPS Rando

Application web installable (PWA) de guidage GPS sur trace GPX, pensée pour le ski de randonnée et la haute montagne.

- Charge une trace GPX et guide dessus : flèche de direction, distance et dénivelé restants, heure d'arrivée estimée.
- Alerte sonore, vocale et visuelle quand on s'écarte de la trace, avec la direction pour la rejoindre.
- Fonds de carte IGN TOP 25, IGN Plan, OpenTopoMap, Swisstopo, et calques de pentes (IGN, Swisstopo).
- Cartes téléchargeables autour de la trace pour une utilisation sans réseau.
- Enregistrement du parcours réel, exportable en GPX.

## Installation sur le téléphone

1. Ouvrir l'adresse du site dans Safari (iPhone) ou Chrome (Android).
2. iPhone : bouton Partager, puis « Sur l'écran d'accueil ». Android : menu ⋮, puis « Installer l'application ».
3. Lancer l'application depuis son icône et autoriser la localisation.

## Avant chaque sortie (avec du réseau)

1. Charger la trace GPX.
2. Choisir le fond de carte et les calques voulus.
3. « Carte hors-ligne » puis « Télécharger ».

## Limites à connaître

- L'écran doit rester allumé pendant le guidage : une application web ne reçoit pas le GPS en arrière-plan. Prévoir une batterie externe, gardée au chaud.
- Les estimations de durée sont indicatives.
- Une application ne remplace ni la carte, ni l'altimètre, ni le bulletin d'avalanche, ni le jugement sur le terrain.

## Technique

Site statique sans étape de construction : `index.html`, `style.css`, `js/`, `sw.js`. La carte utilise MapLibre GL JS (dossier `vendor/`). Pour l'essayer en local : `python3 -m http.server` puis ouvrir `http://localhost:8000`.
