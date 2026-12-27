// Français et anglais. Les textes restent écrits en français dans le code ; src/i18n/en.json donne leur traduction.
// Une phrase avec des parties variables s'écrit {ref}, {n}… dans le dictionnaire.
import fs from 'node:fs';

const dict = JSON.parse(fs.readFileSync(new URL('../i18n/en.json', import.meta.url), 'utf8'));
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const patterns = Object.entries(dict).filter(([fr]) => /\{\w+\}/.test(fr))
  .map(([fr, en]) => {
    const names = [];
    const re = new RegExp(`^${fr.split(/(\{\w+\})/).map((x) => (/^\{\w+\}$/.test(x) ? (names.push(x), '([\\s\\S]*?)') : esc(x))).join('')}$`);
    return { re, en, names, weight: fr.replace(/\{\w+\}/g, '').length };
  }).sort((a, b) => b.weight - a.weight); // la phrase la plus précise d'abord

export const langueDe = (v) => (v === 'en' ? 'en' : 'fr');
export const known = (text) => Object.hasOwn(dict, text) || patterns.some((p) => p.re.test(text));

// Valeurs glissées dans une phrase : mots du dictionnaire, noms de pays (remplis par pays.js), dates
export const nomsDePays = new Map();
const MOIS = { janvier: 'January', février: 'February', mars: 'March', avril: 'April', mai: 'May', juin: 'June', juillet: 'July', août: 'August',
  septembre: 'September', octobre: 'October', novembre: 'November', décembre: 'December' };
const valeur = (v) => dict[v] ?? nomsDePays.get(v) ?? v.replace(/^(\d{1,2})(?:er)? (\p{L}+) (\d{4})$/u, (x, j, m, a) => (MOIS[m] ? `${j} ${MOIS[m]} ${a}` : x));

/** Traduit un texte de l'application. Un texte inconnu (écrit par un membre) est rendu tel quel. */
export function traduire(text, langue) {
  if (langue !== 'en' || !text) return text;
  if (Object.hasOwn(dict, text)) return dict[text];
  for (const p of patterns) {
    const m = p.re.exec(text);
    if (m) return p.names.reduce((out, name, i) => out.replaceAll(name, () => valeur(m[i + 1])), p.en);
  }
  return text;
}
