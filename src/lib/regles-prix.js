// Règles de prix d'une négociation : le calcul est fait ici, jamais par le modèle de langage.
// Le budget de l'acheteur et le prix minimum du vendeur ne sortent pas de ces fonctions.
export const ETAPES = 3;           // offres de chaque côté au plus
export const ECHANGES_MAX = 6;     // messages d'une négociation au plus

// Arrondi lisible selon l'ordre de grandeur : 28 000 → 500, 5 000 → 50
const pas = (prix) => Math.max(1, 5 * 10 ** (Math.floor(Math.log10(prix)) - 2));
const bas = (n, p) => Math.floor(n / p) * p;
const haut = (n, p) => Math.ceil(n / p) * p;

/** Offre de l'acheteur à l'étape k (0, 1, 2) : de 80 % du prix affiché jusqu'à son budget. */
export function offreAcheteur(k, prix, budget) {
  const fin = Math.min(budget, prix);
  const debut = Math.min(Math.round(prix * 0.8), fin);
  if (k >= ETAPES - 1) return fin;
  return Math.max(1, Math.min(fin, bas(debut + ((fin - debut) * k) / (ETAPES - 1), pas(prix))));
}

/** Offre du vendeur à l'étape k (0, 1, 2) : du prix affiché jusqu'à son prix minimum. Sans minimum, le prix est ferme. */
export function offreVendeur(k, prix, minimum) {
  const fin = minimum == null ? prix : Math.min(minimum, prix);
  if (k >= ETAPES - 1) return fin;
  return Math.max(fin, Math.min(prix, haut(prix - ((prix - fin) * (k + 1)) / ETAPES, pas(prix))));
}

/** Réponse du vendeur à une offre (offre nulle : l'acheteur demande une baisse sans donner de prix). */
export function reponseVendeur({ offre, etape, prix, minimum }) {
  const ferme = minimum == null || minimum >= prix;
  const mien = offreVendeur(etape, prix, minimum);
  if (offre != null && offre >= mien) return { action: 'accord', prix: Math.min(offre, prix) };
  if (ferme) return { action: 'ferme', prix };
  // Dernière étape : le prix minimum n'est jamais annoncé, l'IA s'arrête là
  if (etape >= ETAPES - 1) return { action: 'arret' };
  return { action: 'offre', prix: mien };
}

/** Réponse de l'acheteur à un prix demandé par le vendeur. */
export function reponseAcheteur({ demande, ferme, etape, prix, budget }) {
  const fin = Math.min(budget, prix);
  if (ferme || etape >= ETAPES) return demande <= fin ? { action: 'accord', prix: demande } : { action: 'arret' };
  const mien = offreAcheteur(etape, prix, budget);
  if (demande <= mien) return { action: 'accord', prix: demande };
  return { action: 'offre', prix: mien };
}
