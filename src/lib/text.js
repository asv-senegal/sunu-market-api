export const slugify = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/&/g, ' et ').replace(/[’']/g, '-').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

// Numéro au format international, contrôlé avec la règle du pays (table countries). Un numéro d'un autre pays est refusé.
const SENEGAL = { dial_code: '+221', phone_pattern: '^7[015678][0-9]{7}$' };
export function normalizePhone(input, pays = SENEGAL) {
  const dial = pays.dial_code.slice(1);
  let d = String(input || '').replace(/[^\d+]/g, '').replace(/^00/, '+');
  const rule = new RegExp(pays.phone_pattern || '^[0-9]{6,12}$');
  if (d.startsWith('+')) { if (!d.startsWith(`+${dial}`)) return null; d = d.slice(dial.length + 1); }
  // Indicatif écrit sans « + » : 221 77 123 45 67
  else if (!rule.test(d) && d.startsWith(dial)) d = d.slice(dial.length);
  return rule.test(d) ? `+${dial}${d}` : null;
}
