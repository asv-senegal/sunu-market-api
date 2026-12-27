// Conversations, messages et commandes : gestes communs aux membres (routes/social.js) et à Tsena IA (negociation.js)
import { bad, notFound } from './http.js';
import { VISIBLE, PROMO } from './shop.js';

export async function visibleListing(t, id, pays) {
  const l = await t.one(
    `SELECT l.*, sh.owner_id, sh.provisional, coalesce(${PROMO}, l.price_fcfa) unit_price FROM listings l JOIN shops sh ON sh.id = l.shop_id WHERE l.id = $1 AND l.country = $2 AND ${VISIBLE}`, [id, pays.code]);
  if (!l) throw notFound('Annonce introuvable ou indisponible.');
  if (l.provisional) throw bad('Cette boutique est provisoire : elle montre le marché avant l’ouverture. Commandes et messages ouvriront avec les vraies boutiques.', 'provisional');
  return l;
}

export async function getOrCreateConversation(t, listing, buyerId) {
  if (listing.owner_id === buyerId) throw bad('Vous ne pouvez pas écrire à votre propre boutique.', 'self');
  return (await t.one('SELECT * FROM conversations WHERE listing_id = $1 AND buyer_id = $2', [listing.id, buyerId]))
    || t.one('INSERT INTO conversations (listing_id, buyer_id, seller_id) VALUES ($1,$2,$3) RETURNING *', [listing.id, buyerId, listing.owner_id]);
}

export async function postMessage(t, convId, senderId, body, kind = 'text', orderId = null) {
  const m = await t.one('INSERT INTO messages (conversation_id, sender_id, kind, body, order_id) VALUES ($1,$2,$3,$4,$5) RETURNING *',
    [convId, senderId, kind, body, orderId]);
  await t.query('UPDATE conversations SET last_message_at = now() WHERE id = $1', [convId]);
  return m;
}
