// Durées de conservation validées (dossier de gestion, 4.1). Une fois par jour, ce qui a dépassé sa durée est supprimé.
//   Compte et annonces : vie + 90 jours ; résultat, date et empreinte d'identité : vie du compte + 1 an ;
//   messages : 1 an après le dernier ; commandes et avis : 3 ans ; paiements : 10 ans ; journal de l'équipe : 1 an ; codes SMS : 24 h.
import path from 'node:path';
import { db } from '../db.js';
import { audit } from './audit.js';
import { publicDir, removeFile } from './upload.js';

// Un fichier public n'est effacé que si plus rien ne l'utilise (un déménagement partage les photos entre deux annonces)
async function effacerFichiers(urls) {
  for (const url of new Set(urls.filter(Boolean))) {
    const used = await db.one(`SELECT 1 FROM listing_photos WHERE url = $1 UNION ALL SELECT 1 FROM messages WHERE image_url = $1 UNION ALL SELECT 1 FROM promotions WHERE image_url = $1 LIMIT 1`, [url]);
    if (!used && url.startsWith('/files/')) removeFile(path.join(publicDir, path.normalize(url.slice(7)).replace(/^(\.\.[/\\])+/, '')));
  }
}

async function comptes(at) {
  // Une commande ou un paiement ouvert retarde la suppression
  const due = await db.many(
    `SELECT id FROM users u WHERE status IN ('active','suspended') AND role = 'member' AND deletion_requested_at < $1::timestamptz - interval '90 days'
       AND NOT EXISTS (SELECT 1 FROM orders o WHERE (o.buyer_id = u.id OR o.seller_id = u.id) AND o.status IN ('new','accepted','scheduled'))
       AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.user_id = u.id AND p.status IN ('pending','refund_requested')) LIMIT 200`, [at]);
  for (const { id } of due) {
    const files = await db.tx(async (t) => {
      const v = await t.many('SELECT doc_file, selfie_file FROM verifications WHERE user_id = $1', [id]);
      await t.query('UPDATE verifications SET doc_file = NULL, selfie_file = NULL WHERE user_id = $1', [id]);
      await t.query(`UPDATE negotiations SET status = 'stopped', updated_at = now() WHERE (buyer_id = $1 OR seller_id = $1) AND status IN ('running','agreed')`, [id]);
      for (const table of ['missions', 'ai_actions', 'ai_messages', 'ai_settings', 'notifications', 'notification_prefs', 'favorites', 'idempotency_keys']) await t.query(`DELETE FROM ${table} WHERE user_id = $1`, [id]);
      await t.query(`UPDATE listings SET status = 'removed' WHERE shop_id IN (SELECT id FROM shops WHERE owner_id = $1)`, [id]);
      await t.query(`UPDATE shops SET status = 'moved', name = 'Boutique supprimée', slug = 'supprimee-' || id, description = NULL, quarter = NULL, banner = NULL, hours = NULL, meeting_place = NULL,
         region = NULL, commune = NULL, address = NULL, lat = NULL, lng = NULL, logo = NULL, theme = '{}', delivery_zones = '[]' WHERE owner_id = $1`, [id]);
      // Le nom, le numéro et le mot de passe disparaissent ; la ligne reste pour les commandes et paiements encore à conserver
      await t.query(
        `UPDATE users SET status = 'deleted', deleted_at = $2, first_name = 'Compte', last_name = 'supprimé', phone = 'supprime-' || id, password_hash = '', quarter = NULL, city = '',
           last_seen_at = NULL, phone_verified_at = NULL, updated_at = now() WHERE id = $1`, [id, at]);
      await audit(null, 'data.account_deleted', `user:${id}`, {}, t);
      return v.flatMap((x) => [x.doc_file, x.selfie_file]);
    });
    files.forEach(removeFile);
  }
  return due.length;
}

async function annonces(at) {
  const rows = await db.many(
    `UPDATE listings l SET purged_at = $1, title = 'Annonce supprimée', description = '' FROM shops sh JOIN users u ON u.id = sh.owner_id
     WHERE sh.id = l.shop_id AND l.purged_at IS NULL AND ((l.status = 'removed' AND l.updated_at < $1::timestamptz - interval '90 days') OR u.status = 'deleted'
       OR (u.status = 'moved' AND u.updated_at < $1::timestamptz - interval '90 days')) RETURNING l.id`, [at]);
  const ids = rows.map((x) => x.id);
  if (!ids.length) return 0;
  await db.query('DELETE FROM listing_floors WHERE listing_id = ANY($1)', [ids]);
  const photos = await db.many('DELETE FROM listing_photos WHERE listing_id = ANY($1) RETURNING url', [ids]);
  await effacerFichiers(photos.map((x) => x.url));
  return ids.length;
}

async function messages(at) {
  // Les étapes d'une commande suivent la durée de la commande
  const rows = await db.many(`DELETE FROM messages m USING conversations c WHERE c.id = m.conversation_id AND c.last_message_at < $1::timestamptz - interval '1 year' AND m.order_id IS NULL RETURNING m.image_url`, [at]);
  await effacerFichiers(rows.map((x) => x.image_url));
  await db.query(`DELETE FROM conversations c WHERE last_message_at < $1::timestamptz - interval '1 year'
    AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id) AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.conversation_id = c.id)`, [at]);
  return rows.length;
}

async function commandes(at) {
  return db.tx(async (t) => {
    const ids = (await t.many(`SELECT id FROM orders WHERE status IN ('completed','declined','cancelled') AND coalesce(completed_at, updated_at) < $1::timestamptz - interval '3 years' LIMIT 2000`, [at])).map((x) => x.id);
    if (!ids.length) return 0;
    await t.query('DELETE FROM reviews WHERE order_id = ANY($1)', [ids]);
    await t.query('DELETE FROM messages WHERE order_id = ANY($1)', [ids]);
    await t.query('DELETE FROM orders WHERE id = ANY($1)', [ids]);
    return ids.length;
  });
}

async function paiements(at) {
  return db.tx(async (t) => {
    const ids = (await t.many(`SELECT id FROM payments WHERE created_at < $1::timestamptz - interval '10 years' LIMIT 2000`, [at])).map((x) => x.id);
    if (!ids.length) return 0;
    for (const table of ['credit_ledger', 'promotions', 'subscriptions']) await t.query(`UPDATE ${table} SET payment_id = NULL WHERE payment_id = ANY($1)`, [ids]);
    await t.query('DELETE FROM payments WHERE id = ANY($1)', [ids]);
    return ids.length;
  });
}

export async function conserver({ at = new Date() } = {}) {
  return {
    codes: (await db.query(`DELETE FROM sms_codes WHERE created_at < $1::timestamptz - interval '24 hours'`, [at])).rowCount,
    comptes: await comptes(at), annonces: await annonces(at), messages: await messages(at), commandes: await commandes(at), paiements: await paiements(at),
    identites: (await db.query(`DELETE FROM verifications v USING users u WHERE u.id = v.user_id AND u.deleted_at < $1::timestamptz - interval '1 year'`, [at])).rowCount,
    journal: (await db.one('SELECT purge_audit() n')).n,
  };
}
