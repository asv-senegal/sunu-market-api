// Une personne, un compte par pays : ouvrir un compte dans un autre pays, passer de l'un à l'autre, déménager.
import { db } from '../db.js';
import { bad, HttpError } from './http.js';
import { balance, move as moveCredits, pricing } from './credits.js';
import { settingOf } from './pays.js';
import { slugify } from './text.js';

// Inscriptions fermées par INSCRIPTIONS_FERMEES=1 (avant l'ouverture publique) : aucun numéro n'est enregistré
export const refuseIfClosed = () => {
  if (process.env.INSCRIPTIONS_FERMEES === '1') throw new HttpError(403, 'Les inscriptions ne sont pas encore ouvertes.', 'registration_closed');
};

export const accountsOf = (personId) => db.many(
  `SELECT u.id, u.country, u.status, u.verification_status, u.created_at, '•• ' || right(u.phone, 2) phone_end
   FROM users u WHERE u.person_id = $1 AND u.status NOT IN ('moved','deleted') ORDER BY u.created_at`, [personId]);

// Ville : Dakar au Sénégal, à indiquer ailleurs
export function cityFor(pays, city) {
  if (city) return city;
  if (pays.code !== 'SN') throw bad('Indiquez votre ville.', 'city_required');
  return 'Dakar';
}

/** Ouvre le compte d'une personne déjà connue dans un autre pays. L'identité vérifiée la suit. */
export async function openAccount(t, from, pays, { phone, passwordHash, quarter, city, phoneVerified }) {
  const old = await t.one('SELECT * FROM users WHERE person_id = $1 AND country = $2 FOR UPDATE', [from.person_id, pays.code]);
  if (old && !['moved', 'deleted'].includes(old.status)) throw bad('Vous avez déjà un compte dans ce pays.', 'account_exists');
  const verification = from.verification_status === 'verified' ? 'verified' : 'unverified';
  const values = [from.first_name, from.last_name, phone, passwordHash, quarter || null, city, from.language, verification, phoneVerified];
  // Retour dans un pays quitté : l'ancien compte est rouvert
  if (old) {
    return t.one(`UPDATE users SET first_name = $2, last_name = $3, phone = $4, password_hash = $5, quarter = $6, city = $7, language = $8, verification_status = $9,
        phone_verified_at = CASE WHEN $10 THEN now() END, status = 'active', moved_to = NULL, password_changed_at = now(), updated_at = now() WHERE id = $1 RETURNING *`, [old.id, ...values]);
  }
  return t.one(`INSERT INTO users (first_name, last_name, phone, password_hash, quarter, city, language, verification_status, phone_verified_at, consent_at, person_id, country)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8, CASE WHEN $9 THEN now() END, now(), $10, $11) RETURNING *`, [...values, from.person_id, pays.code]);
}

/** Ce qui empêche de déménager maintenant, et ce qui suivra le membre. */
export async function moveCheck(user, t = db) {
  const k = await t.one(
    `SELECT (SELECT count(*)::int FROM orders WHERE (buyer_id = $1 OR seller_id = $1) AND status IN ('new','accepted','scheduled')) orders,
       (SELECT count(*)::int FROM payments WHERE user_id = $1 AND status IN ('pending','refund_requested')) payments,
       (SELECT count(*)::int FROM reports WHERE status = 'open' AND (reported_user_id = $1 OR reporter_id = $1)) reports,
       (SELECT count(*)::int FROM listings l JOIN shops s ON s.id = l.shop_id WHERE s.owner_id = $1 AND l.status IN ('active','paused','draft')) listings,
       (SELECT count(*)::int FROM reviews WHERE target_id IN (SELECT id FROM users WHERE id = $1 OR moved_to = $1)) reviews`, [user.id]);
  return { ...k, credits: await balance(user.id, t), staff: user.role !== 'member', deletion: !!user.deletion_requested_at,
    ready: !k.orders && !k.payments && !k.reports && user.role === 'member' && !user.deletion_requested_at };
}

export function refuseUnready(check) {
  if (check.orders) throw bad(`Vous avez ${check.orders} commande(s) en cours. Terminez-les ou annulez-les avant de déménager.`, 'open_orders');
  if (!check.ready) throw bad('Un paiement, un signalement ou une demande de suppression est en cours, ou votre compte fait partie de l’équipe. Le déménagement attend.', 'move_refused');
}

// Crédits : leur valeur en argent est conservée quand la monnaie change
export async function convertCredits(n, from, to) {
  if (from.currency === to.currency || (from.fcfa_rate === to.fcfa_rate)) return n;
  const [a, b] = [await pricing(from), await pricing(to)];
  return Math.round((n / a.creditsPer1000) * (to.fcfa_rate / from.fcfa_rate) * b.creditsPer1000);
}

/** Déménage le compte : même personne, nouveau pays, nouveau numéro. L'ancien compte est fermé. */
export async function moveAccount(user, from, to, data) {
  return db.tx(async (t) => {
    const src = await t.one(`SELECT * FROM users WHERE id = $1 AND status = 'active' FOR UPDATE`, [user.id]);
    if (!src) throw bad('Ce compte ne peut pas déménager.', 'move_refused');
    const check = await moveCheck(src, t);
    refuseUnready(check);
    const neu = await openAccount(t, src, to, { ...data, passwordHash: src.password_hash });

    const shop = await t.one('SELECT * FROM shops WHERE owner_id = $1', [src.id]);
    let listings = 0;
    if (shop) {
      let slug = slugify(shop.name) || 'boutique';
      if (await t.one('SELECT 1 FROM shops WHERE slug = $1 AND country = $2 AND owner_id <> $3', [slug, to.code, neu.id])) slug += '-' + Math.random().toString(36).slice(2, 6);
      const pay = shop.pay_methods.filter((m) => to.pay_methods.includes(m));
      const payMethods = pay.length ? pay : to.pay_methods;
      const s = await t.one(
        `INSERT INTO shops (owner_id, slug, name, description, quarter, city, universe, banner, delivery_modes, pay_methods, status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         ON CONFLICT (owner_id) DO UPDATE SET slug = EXCLUDED.slug, name = EXCLUDED.name, description = EXCLUDED.description, quarter = EXCLUDED.quarter, city = EXCLUDED.city,
           universe = EXCLUDED.universe, banner = EXCLUDED.banner, delivery_modes = EXCLUDED.delivery_modes, pay_methods = EXCLUDED.pay_methods, status = EXCLUDED.status RETURNING id`,
        [neu.id, slug, shop.name, shop.description, neu.quarter, neu.city, shop.universe, shop.banner, shop.delivery_modes, payMethods, shop.status]);
      await t.query('UPDATE shops n SET kind = o.kind, theme = o.theme, logo = o.logo FROM shops o WHERE n.id = $1 AND o.id = $2', [s.id, shop.id]);
      // Nouvel abonnement dans le nouveau pays : l'ancien reste dans l'ancien pays. Un pays déjà habité ne redonne pas d'essai.
      if (!(await t.one('SELECT 1 FROM subscriptions WHERE shop_id = $1', [s.id]))) {
        await t.query(`INSERT INTO subscriptions (shop_id, kind, amount_fcfa, starts_at, ends_at) VALUES ($1,'trial',0,now(), now() + make_interval(days => $2))`,
          [s.id, Number(await settingOf('trial_days', to)) || 14]);
      }
      // Annonces : en pause, à republier avec un prix local. Le prix converti n'est qu'une proposition.
      await t.query(`UPDATE listings SET status = 'removed', updated_at = now() WHERE shop_id = $1`, [s.id]);
      const rate = to.fcfa_rate / from.fcfa_rate;
      for (const l of await t.many(`SELECT * FROM listings WHERE shop_id = $1 AND status IN ('active','paused','draft') ORDER BY created_at`, [shop.id])) {
        const lp = l.pay_methods.filter((m) => to.pay_methods.includes(m));
        const c = await t.one(
          `INSERT INTO listings (shop_id, subcategory_id, title, description, price_fcfa, condition, stock, delivery, pay_methods, status, price_to_confirm, created_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,true,$11) RETURNING id`,
          [s.id, l.subcategory_id, l.title, l.description, Math.round(l.price_fcfa * rate), l.condition, l.stock, l.delivery, lp.length ? lp : payMethods, l.status === 'draft' ? 'draft' : 'paused', l.created_at]);
        await t.query('INSERT INTO listing_photos (listing_id, url, position) SELECT $1, url, position FROM listing_photos WHERE listing_id = $2', [c.id, l.id]);
        listings++;
      }
      await t.query(`UPDATE listings SET status = 'paused', updated_at = now() WHERE shop_id = $1 AND status = 'active'`, [shop.id]);
      await t.query(`UPDATE shops SET status = 'moved' WHERE id = $1`, [shop.id]);
    }

    // Les négociations restent dans l'ancien pays : elles s'arrêtent avec le compte
    await t.query(`UPDATE negotiations SET status = 'stopped', updated_at = now() WHERE (buyer_id = $1 OR seller_id = $1) AND status IN ('running','agreed')`, [src.id]);

    let credits = 0;
    if (check.credits > 0) {
      credits = await convertCredits(check.credits, from, to);
      await moveCredits(t, src.id, -check.credits, 'move', { note: `Déménagement vers ${to.name_fr}` });
      await moveCredits(t, neu.id, credits, 'move', { note: `Déménagement depuis ${from.name_fr}` });
    }
    await t.query('INSERT INTO notification_prefs (user_id, prefs) SELECT $1, prefs FROM notification_prefs WHERE user_id = $2 ON CONFLICT (user_id) DO NOTHING', [neu.id, src.id]);
    // Les notes reçues suivent : l'ancien compte, et ceux qu'il avait déjà remplacés, désignent le nouveau
    await t.query('UPDATE users SET moved_to = $2 WHERE moved_to = $1 AND id <> $2', [src.id, neu.id]);
    await t.query(`UPDATE users SET status = 'moved', moved_to = $2, updated_at = now() WHERE id = $1`, [src.id, neu.id]);
    return { account: neu, listings, credits };
  });
}
