import { db } from '../db.js';
import { sendSms } from './sms.js';
import { traduire } from './langue.js';

export const audit = (actorId, action, target, details = {}, t = db) =>
  t.query('INSERT INTO audit_log (actor_id, action, target, details) VALUES ($1,$2,$3,$4)', [actorId, action, target, details]);

// Groupes de préférences (P18) et canaux par défaut.
// Les SMS sont réservés aux codes et aux rappels d'abonnement (plafond de dépenses) : tout le reste se lit dans l'application.
export const NOTIF_GROUPS = {
  orders: { label: 'Commandes', kinds: ['order'], def: { app: true, sms: false, whatsapp: false } },
  messages: { label: 'Messages Tsena Chat', kinds: ['message'], def: { app: true, sms: false, whatsapp: false } },
  smia: { label: 'Tsena IA & Crédits', kinds: ['smia', 'smia_low'], def: { app: true, sms: false, whatsapp: false } },
  account: { label: 'Compte, Abonnement & Modération', kinds: ['verification', 'subscription', 'trial', 'moderation', 'report', 'promotion'], def: { app: true, sms: true, whatsapp: false } },
};
const groupOf = (kind) => Object.entries(NOTIF_GROUPS).find(([, g]) => g.kinds.includes(kind))?.[0];

export async function notify(userId, kind, title, body, link, t = db, { sms = false } = {}) {
  await t.query('INSERT INTO notifications (user_id, kind, title, body, link) VALUES ($1,$2,$3,$4,$5)', [userId, kind, title, body, link]);
  const g = groupOf(kind);
  if (!g || !sms) return;
  // SMS envoyé après la requête, selon les préférences du membre
  setImmediate(async () => {
    try {
      const r = await db.one('SELECT u.phone, u.language, p.prefs FROM users u LEFT JOIN notification_prefs p ON p.user_id = u.id WHERE u.id = $1', [userId]);
      const pref = { ...NOTIF_GROUPS[g].def, ...(r?.prefs?.[g] || {}) };
      if (r && pref.sms) await sendSms(r.phone, `Tsena Market : ${traduire(title, r.language)}. ${traduire(body, r.language) || ''}`.slice(0, 300));
    } catch { /* l'échec d'un SMS ne bloque jamais l'action */ }
  });
}
