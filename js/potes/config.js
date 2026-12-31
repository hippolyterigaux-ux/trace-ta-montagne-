// Adresse du serveur des potes.
// Vide : le serveur est à la même adresse que l'application (c'est lui qui la
// sert, réglage APP_DIR). Sinon, l'adresse complète sans barre finale, par
// exemple 'https://potes.exemple.fr' (à déclarer aussi dans ORIGINS côté serveur).
export const API = '';

// Bulletins d'avalanche (Météo-France), publiés par la tâche planifiée du dépôt
// dans la branche « donnees-bra » : un fichier <numéro du massif>.json par massif.
export const BRA_URL = 'https://raw.githubusercontent.com/hippolyterigaux-ux/trace-ta-montagne-/donnees-bra/bra';
