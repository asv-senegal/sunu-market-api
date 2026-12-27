// Notes dans les deux sens : l'acheteur note le vendeur et le vendeur note l'acheteur.
// Un avis s'ouvre quand les deux ont noté ; si l'un des deux ne note pas, il s'ouvre après review_open_days jours.
// Ainsi, personne ne répond à une note reçue par une note de représailles.
import { db } from '../db.js';

const DELAY = `coalesce((SELECT (value #>> '{}')::int FROM settings WHERE key = 'review_open_days'), 14)`;
/** Condition SQL « avis ouvert », pour l'alias donné de la table reviews. */
export const opened = (r = 'r') => `(${r}.created_at < now() - make_interval(days => ${DELAY})
  OR EXISTS (SELECT 1 FROM reviews autre WHERE autre.order_id = ${r}.order_id AND autre.author_id = ${r}.target_id))`;

// Déménagement : les notes reçues dans l'ancien compte suivent le membre (users.moved_to)
const accounts = (member) => `(SELECT ac.id FROM users ac WHERE ac.id = ${member} OR ac.moved_to = ${member})`;

/** Moyenne et nombre d'avis reçus par un membre, dans un rôle donné ('seller' ou 'buyer'). */
export const ratingOf = (role, member) => `(SELECT json_build_object('avg', round(avg(r.rating)::numeric, 1)::float, 'count', count(*)::int)
  FROM reviews r JOIN orders ro ON ro.id = r.order_id WHERE r.target_id IN ${accounts(member)} AND ro.${role}_id = r.target_id AND ${opened('r')})`;

export const receivedAs = (role, memberId, limit = 50) => db.many(
  `SELECT r.id, r.rating, r.tags, r.comment, r.created_at, r.country, o.ref, o.title_snapshot, u.first_name, u.last_name,
     CASE WHEN o.seller_id = r.author_id THEN sh.name ELSE u.first_name || ' ' || left(u.last_name, 1) || '.' END author
   FROM reviews r JOIN orders o ON o.id = r.order_id JOIN users u ON u.id = r.author_id LEFT JOIN shops sh ON sh.owner_id = r.author_id
   WHERE r.target_id IN ${accounts('$1')} AND o.${role}_id = r.target_id AND ${opened('r')} ORDER BY r.created_at DESC LIMIT ${Number(limit)}`, [memberId]);

/** Moyenne, répartition par nombre d'étoiles et points forts d'une liste d'avis. */
export function summary(items) {
  const tags = {};
  for (const x of items) for (const t of x.tags || []) tags[t] = (tags[t] || 0) + 1;
  return {
    average: items.length ? Math.round(items.reduce((a, x) => a + x.rating, 0) / items.length * 10) / 10 : null,
    distribution: [5, 4, 3, 2, 1].map((stars) => ({ stars, count: items.filter((x) => x.rating === stars).length })),
    tags: Object.entries(tags).sort((a, b) => b[1] - a[1]).map(([tag, count]) => ({ tag, count })),
  };
}
