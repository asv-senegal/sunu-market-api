// Pays : un marché étanche par pays. Première barrière : le pays vient toujours du compte connecté.
// La seconde barrière est dans la base (migration 008) : elle refuse de relier deux lignes de pays différents.
import { db } from '../db.js';
import { settings } from './settings.js';
import { HttpError } from './http.js';
import { nomsDePays } from './langue.js';

export const PAYS_DEPART = 'SN';
let cache = { at: 0, map: new Map() };
export async function countries() {
  if (Date.now() - cache.at < 15_000) return cache.map;
  const rows = await db.many('SELECT * FROM countries ORDER BY name_fr');
  cache = { at: Date.now(), map: new Map(rows.map((c) => [c.code, { ...c, fcfa_rate: c.fcfa_rate == null ? null : Number(c.fcfa_rate) }])) };
  for (const c of rows) nomsDePays.set(c.name_fr, c.name_en);
  return cache.map;
}
export const country = async (code) => (await countries()).get(String(code || '').toUpperCase()) || null;
export const clearCountriesCache = () => { cache.at = 0; };

export const nomPays = (c, langue = 'fr') => (langue === 'en' ? c.name_en : c.name_fr);
// Francs CFA d'Afrique de l'Ouest (XOF) et d'Afrique centrale (XAF) : même valeur, même nom courant
export const isFcfa = (c) => ['XOF', 'XAF'].includes(c.currency);
export const devise = (c) => (isFcfa(c) ? 'FCFA' : c.currency);
export const montant = (n, c) => `${Number(n || 0).toLocaleString('fr-FR').replace(/\s/g, ' ')} ${devise(c)}`;

/** Réglages de la plateforme, remplacés par les tarifs propres au pays quand ils existent. */
export async function settingsOf(c) {
  return { ...(await settings()), ...(c?.prices || {}) };
}
export const settingOf = async (key, c) => (await settingsOf(c))[key];

export function requireOpen(c, langue) {
  if (c.state !== 'open') throw new HttpError(403, `Le marché de ce pays n’est pas encore ouvert : ${nomPays(c, langue)}.`, 'country_closed');
}

// Tarifs à fixer dans la monnaie du pays, hors zone FCFA
export const PRICE_KEYS = ['subscription_annual_fcfa', 'featured_price_per_day_fcfa', 'campaign_price_per_day_fcfa', 'ad_price_per_day_fcfa',
  'smia_credits_per_1000_fcfa', 'smia_recharge_packs_fcfa', 'smia_min_recharge_fcfa'];

/** Ce qui manque avant de pouvoir ouvrir un pays (liste vide : tout est prêt). */
export function missingToOpen(c) {
  const out = [];
  let tz = !!c.timezone;
  try { if (tz) new Intl.DateTimeFormat('fr', { timeZone: c.timezone }); } catch { tz = false; }
  if (!tz) out.push('timezone');
  if (c.decimals > 0) out.push('decimals');
  if (!isFcfa(c)) {
    if (!c.fcfa_rate) out.push('fcfa_rate');
    if (PRICE_KEYS.some((k) => c.prices?.[k] == null)) out.push('prices');
  }
  return out;
}

/** Tarifs annoncés aux visiteurs, dans la monnaie du pays (null : pas encore réglé). */
export async function tarifsPublics(c) {
  const p = await settingsOf(c);
  return { abonnement: p.subscription_annual_fcfa ?? null, miseEnAvant: p.featured_price_per_day_fcfa ?? null, campagne: p.campaign_price_per_day_fcfa ?? null,
    publicite: p.ad_price_per_day_fcfa ?? null, credits: p.smia_credits_per_1000_fcfa ?? null, essai: p.trial_days ?? null };
}

/** Ce que le site et les visiteurs peuvent lire d’un pays. */
export const publicCountry = (c) => ({
  code: c.code, name: c.name_fr, nameEn: c.name_en, currency: c.currency, decimals: c.decimals, dialCode: c.dial_code,
  phoneExample: c.phone_example, languages: c.languages, payMethods: c.pay_methods, timezone: c.timezone, state: c.state,
});
