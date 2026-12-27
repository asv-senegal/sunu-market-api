import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db.js';
import { bad, notFound } from '../lib/http.js';
import { requireAuth, publicUser, signToken } from '../lib/auth.js';
import { kycUpload, removeFile } from '../lib/upload.js';
import { audit, notify } from '../lib/audit.js';
import bcrypt from 'bcryptjs';
import { currentSubscription } from '../lib/shop.js';
import { estNette, optimize } from '../lib/images.js';
import { balance } from '../lib/credits.js';
import { opened } from '../lib/reviews.js';
import { background } from '../lib/smia.js';
import { controler } from '../lib/identite.js';
import { NOTIF_GROUPS } from '../lib/audit.js';
import { traduire } from '../lib/langue.js';
import { accountsOf } from '../lib/comptes.js';
import { publicCountry } from '../lib/pays.js';

const r = Router();
r.use(requireAuth);

r.get('/', async (req, res) => {
  const shop = await db.one('SELECT id, slug, name, banner FROM shops WHERE owner_id = $1', [req.user.id]);
  const sub = shop && await currentSubscription(db, shop.id);
  const c = await db.one(
    `SELECT (SELECT count(*) FROM notifications WHERE user_id = $1 AND read_at IS NULL)::int notifications,
            (SELECT count(*) FROM messages m JOIN conversations c ON c.id = m.conversation_id
              WHERE (c.buyer_id = $1 OR c.seller_id = $1) AND m.sender_id IS DISTINCT FROM $1 AND m.read_at IS NULL)::int messages`,
    [req.user.id]);
  const v = await db.one(`SELECT decided_at FROM verifications WHERE user_id = $1 AND status = 'approved' ORDER BY decided_at DESC LIMIT 1`, [req.user.id]);
  res.json({ user: { ...publicUser(req.user), verifiedAt: v?.decided_at || null }, shop: shop && { ...shop, subscription: sub && { kind: sub.kind, endsAt: sub.ends_at } }, unread: c,
    credits: await balance(req.user.id), country: publicCountry(req.pays), accounts: await accountsOf(req.user.person_id) });
});

r.patch('/', async (req, res) => {
  const b = z.object({ quarter: z.string().trim().max(80).optional(), city: z.string().trim().max(60).optional(), language: z.enum(['fr', 'en']).optional() }).parse(req.body);
  const u = await db.one('UPDATE users SET quarter = coalesce($2, quarter), city = coalesce($3, city), language = coalesce($4, language), updated_at = now() WHERE id = $1 RETURNING *',
    [req.user.id, b.quarter ?? null, b.city ?? null, b.language ?? null]);
  res.json({ user: publicUser(u) });
});

// Étape 2 : pièce d'identité + selfie (obligatoire)
r.get('/verification', async (req, res) => {
  const v = await db.one('SELECT status, doc_type, reason, submitted_at, decided_at FROM verifications WHERE user_id = $1 ORDER BY submitted_at DESC LIMIT 1', [req.user.id]);
  res.json({ status: req.user.verification_status, last: v });
});

r.post('/verification', kycUpload.fields([{ name: 'document', maxCount: 1 }, { name: 'selfie', maxCount: 1 }]), async (req, res) => {
  const doc = req.files?.document?.[0]; const selfie = req.files?.selfie?.[0];
  const clean = () => { removeFile(doc?.path); removeFile(selfie?.path); };
  try {
    const { docType } = z.object({ docType: z.enum(['cni', 'passport', 'residence']) }).parse(req.body);
    if (!doc || !selfie) throw bad('La pièce d’identité et le selfie sont tous deux obligatoires.', 'kyc_missing');
    if (['pending', 'verified'].includes(req.user.verification_status)) throw bad('Un dossier est déjà en cours ou validé.', 'kyc_exists');
    for (const [f, code] of [[doc, 'photo_document'], [selfie, 'photo_selfie']]) {
      if (!(await estNette(f.path).catch(() => false))) throw bad('Votre photo n’est pas assez nette. Reprenez-la à la lumière du jour, sans reflet. Vos informations sont déjà enregistrées.', code);
    }
    // Recadrage et suppression des métadonnées (position GPS, appareil) avant stockage
    await optimize(doc, { max: 1600, quality: 82, format: 'jpeg' });
    await optimize(selfie, { max: 1200, quality: 82, format: 'jpeg' });
    const vid = await db.tx(async (t) => {
      const v = await t.one('INSERT INTO verifications (user_id, doc_type, doc_file, selfie_file) VALUES ($1,$2,$3,$4) RETURNING id', [req.user.id, docType, doc.path, selfie.path]);
      await t.query(`UPDATE users SET verification_status = 'pending', updated_at = now() WHERE id = $1`, [req.user.id]);
      await audit(req.user.id, 'verification.submitted', `user:${req.user.id}`, { docType }, t);
      return v.id;
    });
    background(controler(vid));
    res.status(201).json({ status: 'pending' });
  } catch (e) { clean(); throw e; }
});

r.get('/notifications', async (req, res) => {
  const items = await db.many('SELECT * FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50', [req.user.id]);
  res.json({ items: items.map((n) => ({ ...n, title: traduire(n.title, req.langue), body: traduire(n.body, req.langue) })) });
});
r.post('/notifications/read', async (req, res) => {
  await db.query('UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL', [req.user.id]);
  res.json({ ok: true });
});

// Préférences de notification par groupe et par canal (P18)
r.get('/notification-prefs', async (req, res) => {
  const p = (await db.one('SELECT prefs FROM notification_prefs WHERE user_id = $1', [req.user.id]))?.prefs || {};
  res.json({ groups: Object.fromEntries(Object.entries(NOTIF_GROUPS).map(([k, g]) => [k, { label: traduire(g.label, req.langue), ...g.def, ...(p[k] || {}) }])) });
});
r.put('/notification-prefs', async (req, res) => {
  const ch = z.object({ app: z.boolean(), sms: z.boolean(), whatsapp: z.boolean() });
  const b = z.record(z.enum(Object.keys(NOTIF_GROUPS)), ch).parse(req.body);
  await db.query(`INSERT INTO notification_prefs (user_id, prefs) VALUES ($1,$2) ON CONFLICT (user_id) DO UPDATE SET prefs = $2, updated_at = now()`, [req.user.id, b]);
  res.json({ ok: true });
});

r.get('/favorites', async (req, res) => {
  res.json({ items: await db.many(
    `SELECT l.id, l.title, l.price_fcfa, l.currency, (SELECT url FROM listing_photos p WHERE p.listing_id = l.id ORDER BY position LIMIT 1) photo
     FROM favorites f JOIN listings l ON l.id = f.listing_id WHERE f.user_id = $1 ORDER BY f.created_at DESC`, [req.user.id]) });
});
r.post('/favorites/:listingId', async (req, res) => {
  const on = await db.one('DELETE FROM favorites WHERE user_id = $1 AND listing_id = $2 RETURNING 1', [req.user.id, req.params.listingId]);
  if (!on) {
    const l = await db.one('SELECT id FROM listings WHERE id = $1 AND country = $2', [req.params.listingId, req.pays.code]);
    if (!l) throw notFound('Annonce introuvable.');
    await db.query('INSERT INTO favorites (user_id, listing_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [req.user.id, l.id]);
  }
  res.json({ favorite: !on });
});

// ---------- Sécurité & Données (loi n° 2008-12) ----------
r.patch('/password', async (req, res) => {
  const b = z.object({ current: z.string().min(1), next: z.string().min(8, 'Au moins 8 caractères.').max(100) }).parse(req.body);
  const u = await db.one('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
  if (!(await bcrypt.compare(b.current, u.password_hash))) throw bad('Mot de passe actuel incorrect.', 'bad_password');
  await db.query('UPDATE users SET password_hash = $2, password_changed_at = now(), updated_at = now() WHERE id = $1', [req.user.id, await bcrypt.hash(b.next, 10)]);
  await audit(req.user.id, 'auth.password_changed', `user:${req.user.id}`, {});
  // Les autres sessions sont fermées ; celle-ci continue avec un nouveau jeton
  res.json({ ok: true, token: signToken(req.user) });
});

// Droit d'accès : copie lisible des données du membre. Les images d'identité ne sont jamais incluses (supprimées après décision).
r.get('/export', async (req, res) => {
  const id = req.user.id;
  // Comptes fermés par un déménagement : leurs données restent accessibles au membre
  const ids = [id, ...(await db.many('SELECT id FROM users WHERE moved_to = $1', [id])).map((x) => x.id)];
  const [shops, listings, orders, messages, reviews, reports, notifications, favorites, payments, credits, missions, negotiations, floors] = await Promise.all([
    db.many('SELECT name, slug, description, quarter, city, country, created_at FROM shops WHERE owner_id = ANY($1)', [ids]),
    db.many(`SELECT l.title, l.price_fcfa, l.currency, l.stock, l.status, l.created_at FROM listings l JOIN shops s ON s.id = l.shop_id WHERE s.owner_id = ANY($1) ORDER BY l.created_at`, [ids]),
    db.many(`SELECT ref, title_snapshot, total_fcfa, currency, pay_method, delivery_mode, status, created_at, CASE WHEN buyer_id = ANY($1) THEN 'achat' ELSE 'vente' END sens FROM orders WHERE buyer_id = ANY($1) OR seller_id = ANY($1) ORDER BY created_at`, [ids]),
    db.many(`SELECT m.body, m.created_at, (m.sender_id = ANY($1)) envoye FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.buyer_id = ANY($1) OR c.seller_id = ANY($1) ORDER BY m.created_at`, [ids]),
    db.many(`SELECT rating, tags, comment, created_at, CASE WHEN author_id = ANY($1) THEN 'donné' ELSE 'reçu' END sens FROM reviews r WHERE author_id = ANY($1) OR (target_id = ANY($1) AND ${opened('r')})`, [ids]),
    db.many('SELECT ref, reason, details, status, decision, created_at FROM reports WHERE reporter_id = ANY($1)', [ids]),
    db.many('SELECT kind, title, body, created_at FROM notifications WHERE user_id = ANY($1) ORDER BY created_at', [ids]),
    db.many('SELECT l.title, f.created_at FROM favorites f JOIN listings l ON l.id = f.listing_id WHERE f.user_id = ANY($1)', [ids]),
    db.many('SELECT ref, purpose, total_fcfa, currency, status, created_at FROM payments WHERE user_id = ANY($1) ORDER BY created_at', [ids]),
    db.many('SELECT delta, kind, note, created_at FROM credit_ledger WHERE user_id = ANY($1) ORDER BY created_at', [ids]),
    db.many('SELECT query, zone, budget_fcfa, currency, credits, created_at FROM missions WHERE user_id = ANY($1) ORDER BY created_at', [ids]),
    db.many(`SELECT l.title, n.status, n.price_fcfa, CASE WHEN n.buyer_id = ANY($1) THEN n.budget_fcfa END budget_fcfa, n.created_at, CASE WHEN n.buyer_id = ANY($1) THEN 'achat' ELSE 'vente' END sens
      FROM negotiations n JOIN listings l ON l.id = n.listing_id WHERE n.buyer_id = ANY($1) OR n.seller_id = ANY($1) ORDER BY n.created_at`, [ids]),
    db.many('SELECT l.title, f.floor_fcfa FROM listing_floors f JOIN listings l ON l.id = f.listing_id JOIN shops s ON s.id = l.shop_id WHERE s.owner_id = ANY($1)', [ids]),
  ]);
  const v = await db.many('SELECT doc_type, status, submitted_at, decided_at FROM verifications WHERE user_id = ANY($1)', [ids]);
  await audit(id, 'data.exported', `user:${id}`, {});
  res.setHeader('Content-Disposition', 'attachment; filename="mes-donnees-tsena-market.json"');
  res.json({
    exporteLe: new Date().toISOString(),
    cadre: 'Loi n° 2008-12 sur la protection des données à caractère personnel (Sénégal). Les images de vérification sont supprimées après la décision.',
    profil: publicUser(req.user), verifications: v, boutique: shops[0] || null, boutiques: shops, comptesParPays: await accountsOf(req.user.person_id), annonces: listings, commandes: orders, messages, avis: reviews,
    signalements: reports, notifications, favoris: favorites, paiements: payments, creditsTsenaIA: credits, recherches: missions, negociations: negotiations, prixMinimums: floors,
  });
});

// Droit à l'effacement : demande enregistrée, traitée par l'équipe [délai à confirmer], annulable d'ici là
r.post('/deletion', async (req, res) => {
  const b = z.object({ confirm: z.literal('SUPPRIMER', { error: 'Tapez SUPPRIMER pour confirmer.' }), reason: z.string().trim().max(300).optional() }).parse(req.body);
  const open = await db.one(`SELECT count(*)::int n FROM orders WHERE (buyer_id = $1 OR seller_id = $1) AND status IN ('new','accepted','scheduled')`, [req.user.id]);
  if (open.n > 0) throw bad(`Vous avez ${open.n} commande(s) en cours. Terminez-les ou annulez-les avant de demander la suppression.`, 'open_orders');
  await db.query('UPDATE users SET deletion_requested_at = now(), updated_at = now() WHERE id = $1', [req.user.id]);
  await audit(req.user.id, 'data.deletion_requested', `user:${req.user.id}`, { reason: b.reason || null });
  await notify(req.user.id, 'account', 'Demande De Suppression Reçue', 'Votre compte sera supprimé après le délai de rétractation. Vous pouvez annuler la demande d’ici là.', '/compte/securite');
  res.json({ ok: true });
});
r.delete('/deletion', async (req, res) => {
  await db.query('UPDATE users SET deletion_requested_at = NULL, updated_at = now() WHERE id = $1', [req.user.id]);
  await audit(req.user.id, 'data.deletion_cancelled', `user:${req.user.id}`, {});
  res.json({ ok: true });
});

export default r;
