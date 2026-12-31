// Ce que l'application principale (js/app.js) prête à l'édition « potes » :
// état, carte, trace à suivre, message temporaire… Rempli une fois au démarrage.
export const app = {};

export function definirApp(a) {
  Object.assign(app, a);
}

/** Message temporaire de l'application (le même que sur la carte). */
export function toast(message, ms) {
  app.toast?.(message, ms);
}

// Petit fil d'événements entre écrans : une sortie modifiée sur sa page met à
// jour sa carte dans le fil, une sortie supprimée en disparaît, etc.
const abonnes = new Map();
export const bus = {
  /** Retourne la fonction qui annule l'écoute. */
  sur(nom, f) {
    if (!abonnes.has(nom)) abonnes.set(nom, new Set());
    abonnes.get(nom).add(f);
    return () => abonnes.get(nom).delete(f);
  },
  emettre(nom, donnee) {
    for (const f of [...(abonnes.get(nom) || [])]) f(donnee);
  },
};
