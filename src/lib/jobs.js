// Tâches de fond du serveur API :
// 1. Rapprochement des paiements en ligne (Wave, Orange Money) restés « en attente » : si la notification du
//    prestataire se perd et que le membre ne revient pas sur la page de paiement, on relit l'état chez le prestataire.
// 2. Rappels d'échéance de l'abonnement (essai ou annuel) : 7 jours avant, la veille, puis à l'expiration.
// 3. Demande de note 24 h après la remise, suivi des négociations, contrôles d'identité en attente,
//    alertes du plafond de dépenses et, une fois par jour, durées de conservation.
// Chaque tâche prend un verrou PostgreSQL : avec plusieurs serveurs, une seule exécution à la fois.
import { db } from '../db.js';
import { notify } from './audit.js';
import { refreshPayment } from './payments.js';
import { country, montant, settingOf } from './pays.js';
import { purgeIdempotencyKeys } from './idempotency.js';
import { suivreNegociations } from './negociation.js';
import { reprendreControles } from './identite.js';
import { alertesAEnvoyer } from './depenses.js';
import { conserver } from './conservation.js';

const DAY = 864e5;
const dateFr = (d, timeZone) => new Date(d).toLocaleDateString('fr-FR', { timeZone, day: 'numeric', month: 'long', year: 'numeric' });

// Exécute fn seulement si aucun autre serveur ne tient le verrou de cette tâche
async function exclusive(name, fn) {
  return db.tx(async (t) => {
    const { ok } = await t.one('SELECT pg_try_advisory_xact_lock(hashtext($1)) ok', [`tsena:${name}`]);
    return ok ? fn(t) : { skipped: true };
  });
}

// ---------- 1. Rapprochement des paiements en ligne ----------
// Espacement des contrôles selon l'âge du paiement : toutes les 2 min la première heure,
// toutes les 30 min le premier jour, puis toutes les 6 h jusqu'à 7 jours (ensuite : examen par l'équipe).
export async function reconcilePayments({ at = new Date(), limit = 50 } = {}) {
  return exclusive('reconcile', async (t) => {
    const due = await t.many(
      `SELECT * FROM payments
       WHERE status = 'pending' AND provider <> 'manual' AND created_at > $1::timestamptz - interval '7 days'
         AND (checked_at IS NULL OR checked_at < $1::timestamptz - CASE
               WHEN created_at > $1::timestamptz - interval '1 hour' THEN interval '2 minutes'
               WHEN created_at > $1::timestamptz - interval '1 day' THEN interval '30 minutes'
               ELSE interval '6 hours' END)
       ORDER BY checked_at NULLS FIRST, created_at LIMIT $2`, [at, limit]);
    const out = { checked: 0, paid: 0, closed: 0, errors: 0 };
    for (const p of due) {
      // Hors de la transaction du verrou : markPaid verrouille la même ligne depuis sa propre transaction
      await db.query('UPDATE payments SET checked_at = $2 WHERE id = $1', [p.id, at]);
      try {
        const r = await refreshPayment(p);
        out.checked++;
        if (r.status === 'paid') out.paid++;
        else if (r.status !== 'pending') out.closed++;
      } catch (e) {
        out.errors++;
        console.error(`[rapprochement] ${p.ref} : ${e.message}`);
      }
    }
    return out;
  });
}

// ---------- 2. Rappels d'échéance ----------
const stageOf = (endsAt, at) => {
  const left = new Date(endsAt).getTime() - at.getTime();
  if (left <= 0) return 'expired';
  if (left <= DAY) return '1d';
  if (left <= 7 * DAY) return '7d';
  return null;
};

function message(stage, kind, endsAt, price, pays) {
  const what = kind === 'trial' ? 'votre essai gratuit' : 'votre abonnement annuel';
  const What = kind === 'trial' ? 'Votre Essai' : 'Votre Abonnement';
  const offer = `l’abonnement annuel (${montant(price, pays)})`;
  if (stage === '7d') return [`${What} Se Termine Bientôt`, `${what[0].toUpperCase()}${what.slice(1)} se termine le ${dateFr(endsAt, pays.timezone)}. ${kind === 'trial' ? `Activez ${offer}` : 'Renouvelez-le'} pour garder votre boutique en ligne.`];
  if (stage === '1d') return [`${What} Se Termine Demain`, `${what[0].toUpperCase()}${what.slice(1)} se termine dans moins de 24 heures. ${kind === 'trial' ? `Activez ${offer}` : 'Renouvelez-le'} pour que vos annonces restent visibles.`];
  return ['Votre Boutique Est Hors Ligne', `${what[0].toUpperCase()}${what.slice(1)} a pris fin le ${dateFr(endsAt, pays.timezone)} : vos annonces sont masquées. Activez ${offer} pour les remettre en ligne.`];
}

// Ne concerne que la dernière période de chaque boutique active, sans paiement d'abonnement en attente.
// Si le serveur était arrêté, seule l'étape la plus récente est envoyée (pas de rattrapage en rafale).
export async function sendSubscriptionReminders({ at = new Date() } = {}) {
  return exclusive('reminders', async (t) => {
    const subs = await t.many(
      `SELECT s.id, s.kind, s.ends_at, s.country, sh.owner_id
       FROM subscriptions s JOIN shops sh ON sh.id = s.shop_id
       WHERE s.status = 'active' AND sh.status = 'active' AND NOT sh.provisional
         AND s.ends_at BETWEEN $1::timestamptz - interval '3 days' AND $1::timestamptz + interval '7 days'
         AND s.ends_at = (SELECT max(s2.ends_at) FROM subscriptions s2 WHERE s2.shop_id = s.shop_id AND s2.status = 'active')
         AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.shop_id = sh.id AND p.purpose = 'subscription' AND p.status = 'pending')`, [at]);
    const out = { sent: 0, byStage: {} };
    for (const s of subs) {
      const stage = stageOf(s.ends_at, at);
      if (!stage) continue;
      const fresh = await t.one(
        `INSERT INTO subscription_reminders (subscription_id, stage) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING stage`, [s.id, stage]);
      if (!fresh) continue;
      const pays = await country(s.country);
      const [title, body] = message(stage, s.kind, s.ends_at, Number(await settingOf('subscription_annual_fcfa', pays)) || 0, pays);
      await notify(s.owner_id, 'subscription', title, body, '/ma-boutique/abonnement', t, { sms: true });
      out.sent++; out.byStage[stage] = (out.byStage[stage] || 0) + 1;
    }
    return out;
  });
}

// ---------- 3. Demande de note ----------
export async function askReviews({ at = new Date() } = {}) {
  return exclusive('reviews', async (t) => {
    const due = await t.many(
      `UPDATE orders o SET review_asked_at = $1 FROM users b, users s WHERE b.id = o.buyer_id AND s.id = o.seller_id AND o.status = 'completed'
         AND o.completed_at < $1::timestamptz - interval '24 hours' AND o.review_asked_at IS NULL
       RETURNING o.id, o.ref, o.buyer_id, o.seller_id, b.first_name buyer, s.first_name seller,
         ARRAY(SELECT author_id FROM reviews r WHERE r.order_id = o.id) done`, [at]);
    let sent = 0;
    for (const o of due) {
      for (const [me, other] of [[o.buyer_id, o.seller], [o.seller_id, o.buyer]]) {
        if (o.done.includes(me)) continue;
        await notify(me, 'order', 'Donnez Votre Avis', `Votre commande ${o.ref} est terminée. Notez ${other} en une minute. Vos deux notes s’afficheront ensemble.`, `/commandes/${o.id}/avis`, t);
        sent++;
      }
    }
    return { sent };
  });
}

// ---------- 4. Plafond de dépenses : alerte à 80 % puis à 100 % ----------
export async function sendBudgetAlerts() {
  return exclusive('budget', async (t) => {
    const alerts = await alertesAEnvoyer(t);
    if (!alerts.length) return { sent: 0 };
    const admins = await t.many(`SELECT id FROM users WHERE role = 'admin' AND status = 'active'`);
    for (const a of alerts) {
      const suite = a.item === 'total' && a.level === 100 ? ' Les nouvelles vérifications payantes attendent le mois suivant.' : '';
      for (const u of admins) {
        await notify(u.id, 'budget', a.level === 100 ? 'Plafond Du Mois Atteint' : 'Plafond Du Mois Bientôt Atteint',
          `${a.label} : ${montant(a.spent, { currency: 'XOF' })} dépensés sur ${montant(a.cap, { currency: 'XOF' })}.${suite}`, '/admin/revenus', t);
      }
    }
    return { sent: alerts.length };
  });
}

// ---------- 5. Durées de conservation, une fois par jour ----------
export async function dailyRetention({ at = new Date() } = {}) {
  return exclusive('conservation', async (t) => {
    const go = await t.one(`INSERT INTO daily_tasks (name, last_run) VALUES ('conservation', $1) ON CONFLICT (name) DO UPDATE SET last_run = EXCLUDED.last_run
      WHERE daily_tasks.last_run < EXCLUDED.last_run - interval '20 hours' RETURNING name`, [at]);
    return go ? conserver({ at }) : { skipped: true };
  });
}

// ---------- Démarrage ----------
// Liste commune au serveur (minuteries) et à scripts/run-jobs.mjs (tâche cron)
export const JOBS = [
  ['rapprochement', 60_000, () => reconcilePayments()],
  ['rappels', 30 * 60_000, () => sendSubscriptionReminders()],
  ['négociations', 2 * 60_000, () => exclusive('negotiations', () => suivreNegociations())],
  ['identité', 5 * 60_000, () => exclusive('identity', () => reprendreControles())],
  ['avis', 30 * 60_000, () => askReviews()],
  ['dépenses', 30 * 60_000, () => sendBudgetAlerts()],
  ['conservation', 60 * 60_000, () => dailyRetention()],
  ['nettoyage', 60 * 60_000, async () => ({ supprimées: (await purgeIdempotencyKeys())?.rowCount || 0 })],
];
let timers = [];
export function startJobs() {
  if (timers.length) return;
  const every = (name, ms, fn) => {
    let running = false;
    const run = async () => {
      if (running) return;
      running = true;
      try {
        const r = await fn();
        if (r && !r.skipped && (r.checked || r.sent)) console.log(`[${name}]`, JSON.stringify(r));
      } catch (e) { console.error(`[${name}] ${e.message}`); } finally { running = false; }
    };
    timers.push(setTimeout(run, 15_000), setInterval(run, ms));
  };
  for (const job of JOBS) every(...job);
}
export function stopJobs() { timers.forEach((x) => { clearTimeout(x); clearInterval(x); }); timers = []; }
