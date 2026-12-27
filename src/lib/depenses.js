// Dépenses de la plateforme : 200 000 FCFA par mois au plus, répartis en quatre postes (réglages budget_*_fcfa).
// Une alerte part à 80 % puis à 100 %, une fois par mois, pour chaque poste et pour le total.
// À 100 % du total, les vérifications payantes attendent le mois suivant ; l'équipe peut toujours décider à la main.
import { db } from '../db.js';
import { settings } from './settings.js';

export const POSTES = { sms: 'SMS', verification: 'Vérification', ia: 'IA offerte', serveur: 'Serveur' };
const MOIS = `date_trunc('month', now() AT TIME ZONE 'Africa/Dakar')`;

/** Ajoute une dépense réelle au mois en cours, au coût unitaire réglé. */
export async function depenser(item, t = db) {
  const cout = Number((await settings())[`cost_${item}_fcfa`]) || 0;
  await t.query(`INSERT INTO expenses (month, item, count, fcfa) VALUES (${MOIS}::date, $1, 1, $2)
    ON CONFLICT (month, item) DO UPDATE SET count = expenses.count + 1, fcfa = expenses.fcfa + EXCLUDED.fcfa`, [item, cout]);
}

/** Dépenses du mois, poste par poste. L'IA offerte : appels de la plateforme et des membres qui n'ont jamais rechargé. */
export async function budget(t = db) {
  const s = await settings();
  const rows = Object.fromEntries((await t.many(`SELECT item, count, fcfa::float FROM expenses WHERE month = ${MOIS}::date`)).map((x) => [x.item, x]));
  const ia = await t.one(
    `SELECT count(*)::int n, coalesce(sum(cost_usd), 0)::float usd FROM ai_calls c WHERE created_at >= ${MOIS} AT TIME ZONE 'Africa/Dakar'
       AND (user_id IS NULL OR NOT EXISTS (SELECT 1 FROM payments p WHERE p.user_id = c.user_id AND p.purpose = 'credits' AND p.status = 'paid'))`);
  const depense = {
    sms: [rows.sms?.count || 0, rows.sms?.fcfa || 0], verification: [rows.verification?.count || 0, rows.verification?.fcfa || 0],
    ia: [ia.n, ia.usd * Number(s.usd_xof)], serveur: [null, Number(s.budget_serveur_fcfa) || 0], // coût fixe
  };
  const line = (item, label, count, spent, cap) => ({ item, label, count, spent: Math.round(spent), cap, pct: cap ? Math.floor((spent / cap) * 100) : 0 });
  const items = Object.entries(POSTES).map(([k, label]) => line(k, label, ...depense[k], Number(s[`budget_${k}_fcfa`]) || 0));
  const total = line('total', 'Total', null, items.reduce((a, x) => a + x.spent, 0), items.reduce((a, x) => a + x.cap, 0));
  return { items, total, open: total.spent < total.cap };
}

/** Une vérification payante est possible tant que le total du mois ne dépasse pas le plafond. */
export async function verificationPossible() {
  const { total } = await budget();
  return total.spent + (Number((await settings()).cost_verification_fcfa) || 0) <= total.cap;
}

/** Postes à signaler maintenant (le serveur, coût fixe, n'alerte que s'il dépasse sa part). */
export async function alertesAEnvoyer(t = db) {
  const { items, total } = await budget(t);
  const out = [];
  for (const x of [...items, total]) {
    const level = x.item === 'serveur' ? 0 : x.pct >= 100 ? 100 : x.pct >= 80 ? 80 : 0;
    if (level && await t.one(`INSERT INTO budget_alerts (month, item, level) VALUES (${MOIS}::date, $1, $2) ON CONFLICT DO NOTHING RETURNING item`, [x.item, level])) out.push({ ...x, level });
  }
  return out;
}
