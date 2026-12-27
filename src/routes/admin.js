// Espace Administrateur : droits par rôle (P36). verify = vérifications ; moderate = annonces et signalements ;
// revenue = revenus et remboursements ; smia = réglages Tsena IA ; export = exports ; settings = administrateur seul.
import { Router } from 'express';
import fs from 'node:fs';
import { z } from 'zod';
import { db } from '../db.js';
import { bad, notFound, forbidden } from '../lib/http.js';
import { requirePerm, STAFF, permsOf } from '../lib/auth.js';
import { audit, notify } from '../lib/audit.js';
import { controleAutomatique, decider } from '../lib/identite.js';
import { budget } from '../lib/depenses.js';
import { markPaid, purposeLabel } from '../lib/payments.js';
import { ratingOf } from '../lib/reviews.js';
import { supprimerProvisoires } from '../lib/provisoires.js';
import { clearSettingsCache, settings } from '../lib/settings.js';
import { normalizePhone } from '../lib/text.js';
import { traduire } from '../lib/langue.js';
import { verifyAuditChain } from '../lib/audit-verify.js';
import { clearCountriesCache, countries, country, devise, isFcfa, missingToOpen, montant, PRICE_KEYS } from '../lib/pays.js';

const r = Router();
r.use((req, _res, next) => (req.user && STAFF.includes(req.user.role) ? next() : next(forbidden('Accès réservé à l’administration.', 'role'))));
// Pays administré : celui du compte. Seul l'administrateur peut en choisir un autre (en-tête X-Admin-Pays).
r.use(async (req, _res, next) => {
  const asked = req.user.role === 'admin' && await country(req.get('X-Admin-Pays'));
  req.zone = asked || req.pays;
  next();
});
const csv = (res, name, head, rows) => {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}"` })
    .send('﻿' + [head.join(';'), ...rows.map((x) => x.map(esc).join(';'))].join('\r\n'));
};

r.get('/me', async (req, res) => res.json({ role: req.user.role, perms: await permsOf(req.user.role), country: req.zone.code }));

r.get('/stats', async (req, res) => {
  const z = [req.zone.code];
  const k = await db.one(
    `SELECT (SELECT count(*)::int FROM users u WHERE country = $1 AND NOT EXISTS (SELECT 1 FROM shops sp WHERE sp.owner_id = u.id AND sp.provisional) AND verification_status = 'verified' AND status NOT IN ('moved','deleted')) verified_users,
            (SELECT count(*)::int FROM users u WHERE country = $1 AND NOT EXISTS (SELECT 1 FROM shops sp WHERE sp.owner_id = u.id AND sp.provisional) AND status NOT IN ('moved','deleted')) users,
            (SELECT count(*)::int FROM verifications JOIN users vu ON vu.id = user_id AND vu.country = $1 WHERE verifications.status = 'pending') pending_verifications,
            (SELECT count(*)::int FROM shops WHERE country = $1 AND NOT provisional AND status NOT IN ('moved','deleted')) shops,
            (SELECT count(*)::int FROM shops WHERE country = $1 AND provisional) provisional_shops,
            (SELECT count(*)::int FROM subscriptions WHERE country = $1 AND kind = 'annual' AND status = 'active' AND ends_at > now()) paying_shops,
            (SELECT count(*)::int FROM subscriptions sb JOIN shops sp ON sp.id = sb.shop_id AND NOT sp.provisional WHERE sb.country = $1 AND sb.kind = 'trial' AND sb.status = 'active' AND sb.ends_at > now()) trial_shops,
            (SELECT count(*)::int FROM payments WHERE country = $1 AND status = 'pending' AND provider = 'manual') pending_payments,
            (SELECT count(*)::int FROM listings l JOIN shops sp ON sp.id = l.shop_id AND NOT sp.provisional WHERE l.country = $1 AND l.status = 'active') active_listings,
            (SELECT count(*)::int FROM reports WHERE country = $1 AND status = 'open') open_reports,
            (SELECT count(*)::int FROM orders WHERE country = $1 AND created_at > now() - interval '30 days') orders_30d,
            (SELECT coalesce(sum(total_fcfa),0)::int FROM payments WHERE country = $1 AND status = 'paid' AND paid_at > date_trunc('month', now())) revenue_month,
            (SELECT coalesce(sum(CASE WHEN purpose = 'credits' THEN commission_fcfa ELSE total_fcfa END),0)::int FROM payments WHERE country = $1 AND status = 'paid'
               AND paid_at BETWEEN date_trunc('month', now()) - interval '1 month' AND date_trunc('month', now())) revenue_prev,
            (SELECT count(*)::int FROM users u WHERE country = $1 AND NOT EXISTS (SELECT 1 FROM shops sp WHERE sp.owner_id = u.id AND sp.provisional) AND verification_status = 'verified' AND status NOT IN ('moved','deleted') AND updated_at > now() - interval '30 days') verified_30d,
            (SELECT count(DISTINCT rp.target_id)::int FROM reports rp WHERE rp.country = $1 AND rp.target_type = 'listing' AND rp.status = 'open') flagged_listings,
            (SELECT count(*)::int FROM reports WHERE country = $1 AND status = 'open' AND created_at < now() - interval '48 hours') late_reports,
            (SELECT count(*)::int FROM subscriptions WHERE country = $1 AND kind = 'trial' AND status = 'active' AND ends_at BETWEEN now() AND now() + interval '7 days') trials_ending,
            (SELECT coalesce(sum(cost_usd),0)::float FROM ai_calls LEFT JOIN users au ON au.id = user_id WHERE (user_id IS NULL OR au.country = $1) AND ai_calls.created_at > now() - interval '7 days') ai_cost_week,
            (SELECT coalesce(sum(cost_usd),0)::float FROM ai_calls LEFT JOIN users au ON au.id = user_id WHERE (user_id IS NULL OR au.country = $1) AND ai_calls.created_at BETWEEN now() - interval '14 days' AND now() - interval '7 days') ai_cost_prev,
            (SELECT min(submitted_at) FROM verifications JOIN users vu ON vu.id = user_id AND vu.country = $1 WHERE verifications.status = 'pending') oldest_verification`, z);
  const urgent = await db.one(`SELECT r.id, r.ref, r.reason, (SELECT count(*)::int FROM reports x WHERE x.target_id = r.target_id AND x.status = 'open') n
    FROM reports r WHERE r.status = 'open' AND r.country = $1 ORDER BY r.created_at LIMIT 1`, z);
  const byCategory = await db.many(
    `SELECT c.name, coalesce(c.name_en, c.name) name_en, count(l.id)::int n FROM categories c LEFT JOIN subcategories s ON s.category_id = c.id
     LEFT JOIN listings l ON l.subcategory_id = s.id AND l.status = 'active' AND l.country = $1 WHERE NOT c.is_shops GROUP BY c.id ORDER BY c.position`, z);
  const signups = await db.many(
    `SELECT to_char(d, 'YYYY-MM-DD') AS day, (SELECT count(*)::int FROM users u WHERE u.country = $1 AND u.created_at::date = d::date) n
     FROM generate_series(now() - interval '13 days', now(), interval '1 day') d`, z);
  res.json({ kpi: k, urgent, byCategory, signups, revenue: await revenueSeries(req.zone.code) });
});

// Revenus par mois (6 derniers) et par source ; commission seule pour les recharges Tsena IA
async function revenueSeries(zone) {
  const months = await db.many(
    `SELECT to_char(m, 'YYYY-MM') AS month,
       (SELECT coalesce(sum(CASE WHEN purpose = 'credits' THEN commission_fcfa ELSE total_fcfa END),0)::int FROM payments
        WHERE country = $1 AND status = 'paid' AND date_trunc('month', paid_at) = m) total
     FROM generate_series(date_trunc('month', now()) - interval '5 months', date_trunc('month', now()), interval '1 month') m`, [zone]);
  const split = await db.many(
    `SELECT purpose, coalesce(sum(CASE WHEN purpose = 'credits' THEN commission_fcfa ELSE total_fcfa END),0)::int amount, count(*)::int n
     FROM payments WHERE country = $1 AND status = 'paid' AND paid_at > date_trunc('month', now()) - interval '5 months' GROUP BY purpose`, [zone]);
  return { months, split };
}

// Recherche transversale de la barre haute : comptes, commandes, annonces, signalements, paiements
r.get('/search', async (req, res) => {
  const { q } = z.object({ q: z.string().trim().min(2).max(80) }).parse(req.query);
  const perms = await permsOf(req.user.role);
  const like = `%${q}%`;
  const zone = req.zone.code; const out = {};
  out.users = await db.many(`SELECT id, first_name, last_name, phone, quarter, verification_status, status, role FROM users
    WHERE country = $3 AND (first_name || ' ' || last_name ILIKE $1 OR phone ILIKE $1 OR id::text = $2) ORDER BY created_at DESC LIMIT 8`, [like, q, zone]);
  out.orders = await db.many(`SELECT id, ref, title_snapshot, total_fcfa, status FROM orders WHERE country = $2 AND (ref ILIKE $1 OR title_snapshot ILIKE $1) ORDER BY created_at DESC LIMIT 8`, [like, zone]);
  if (perms.includes('moderate')) {
    out.listings = await db.many(`SELECT l.id, l.title, l.status, s.name shop_name FROM listings l JOIN shops s ON s.id = l.shop_id WHERE l.country = $2 AND (l.title ILIKE $1 OR s.name ILIKE $1) ORDER BY l.created_at DESC LIMIT 8`, [like, zone]);
    out.reports = await db.many(`SELECT id, ref, reason, status FROM reports WHERE country = $2 AND (ref ILIKE $1 OR reason ILIKE $1) ORDER BY created_at DESC LIMIT 8`, [like, zone]);
  }
  if (perms.includes('revenue')) out.payments = await db.many(`SELECT id, ref, purpose, total_fcfa, status FROM payments WHERE country = $2 AND (ref ILIKE $1 OR provider_ref ILIKE $1) ORDER BY created_at DESC LIMIT 8`, [like, zone]);
  await audit(req.user.id, 'admin.search', 'search', { q });
  res.json(out);
});

// Rapport mensuel exportable (bouton « Exporter Le Rapport » du tableau de bord)
r.get('/report.csv', requirePerm('export'), async (req, res) => {
  const m = await revenueSeries(req.zone.code);
  const k = await db.one(`SELECT (SELECT count(*)::int FROM users u WHERE country = $1 AND NOT EXISTS (SELECT 1 FROM shops sp WHERE sp.owner_id = u.id AND sp.provisional) AND verification_status = 'verified' AND status NOT IN ('moved','deleted')) verified,
     (SELECT count(*)::int FROM shops WHERE country = $1 AND NOT provisional) shops, (SELECT count(*)::int FROM listings l JOIN shops sp ON sp.id = l.shop_id AND NOT sp.provisional WHERE l.country = $1 AND l.status = 'active') listings,
     (SELECT count(*)::int FROM reports WHERE country = $1 AND created_at > date_trunc('month', now())) reports,
     (SELECT count(*)::int FROM orders WHERE country = $1 AND created_at > date_trunc('month', now())) orders`, [req.zone.code]);
  const rows = [['Indicateur', 'Valeur'], ['Comptes vérifiés', k.verified], ['Boutiques', k.shops], ['Annonces en ligne', k.listings],
    ['Commandes du mois (entre membres, non encaissées)', k.orders], ['Signalements du mois', k.reports],
    ...m.months.map((x) => [`Revenus ${x.month} (${devise(req.zone)})`, x.total]), ...m.split.map((x) => [`Source ${x.purpose} sur 6 mois (${devise(req.zone)})`, x.amount])];
  await audit(req.user.id, 'export.report', 'report', {});
  csv(res, 'rapport-tsena-market.csv', rows[0], rows.slice(1));
});

// ---------- Vérifications d'identité ----------
r.get('/verifications', requirePerm('verify'), async (req, res) => {
  const { status } = z.object({ status: z.enum(['pending', 'approved', 'rejected']).default('pending') }).parse(req.query);
  res.json({ items: await db.many(
    `SELECT v.id, v.doc_type, v.status, v.reason, v.submitted_at, v.decided_at, (v.doc_file IS NOT NULL) has_files, v.auto_status, v.auto_checks,
       u.id user_id, u.first_name, u.last_name, u.phone, u.quarter, u.created_at user_since, (u.phone_verified_at IS NOT NULL) phone_verified
     FROM verifications v JOIN users u ON u.id = v.user_id WHERE v.status = $1 AND u.country = $2 ORDER BY v.submitted_at ASC LIMIT 100`, [status, req.zone.code]), auto: await controleAutomatique() });
});

r.get('/verifications/:id/file/:kind', requirePerm('verify'), async (req, res) => {
  const kind = z.enum(['document', 'selfie']).parse(req.params.kind);
  const v = await db.one('SELECT v.doc_file, v.selfie_file FROM verifications v JOIN users u ON u.id = v.user_id WHERE v.id = $1 AND u.country = $2', [req.params.id, req.zone.code]);
  const p = v && (kind === 'document' ? v.doc_file : v.selfie_file);
  if (!p || !fs.existsSync(p)) throw notFound('Fichier supprimé ou introuvable.');
  await audit(req.user.id, 'verification.file_viewed', `verification:${req.params.id}`, { kind });
  res.set('Cache-Control', 'no-store').sendFile(p);
});

r.post('/verifications/:id/decision', requirePerm('verify'), async (req, res) => {
  const b = z.object({ decision: z.enum(['approved', 'rejected']), reason: z.string().trim().max(300).optional() }).parse(req.body);
  if (b.decision === 'rejected' && !b.reason) throw bad('Indiquez le motif du refus.', 'reason_required');
  if (!(await decider(req.params.id, { ...b, reviewerId: req.user.id, zone: req.zone.code }))) throw notFound('Dossier introuvable ou déjà traité.');
  res.json({ ok: true });
});

// ---------- Annonces, boutiques, catégories, articles interdits (P31) ----------
r.get('/listings', requirePerm('moderate'), async (req, res) => {
  const { q, flagged } = z.object({ q: z.string().trim().max(80).optional(), flagged: z.string().optional() }).parse(req.query);
  const p = [req.zone.code]; const where = ['l.country = $1'];
  if (q) { p.push(q); where.push(`(l.title ILIKE '%' || $${p.length} || '%' OR sh.name ILIKE '%' || $${p.length} || '%')`); }
  if (flagged) where.push(`EXISTS (SELECT 1 FROM reports rp WHERE rp.target_type = 'listing' AND rp.target_id = l.id AND rp.status = 'open')`);
  res.json({ items: await db.many(
    `SELECT l.id, l.title, l.price_fcfa, l.status, l.created_at, sh.name shop_name, sh.slug shop_slug, c.name category, s.name sub, (l.featured_until > now()) featured,
       (SELECT url FROM listing_photos ph WHERE ph.listing_id = l.id ORDER BY position LIMIT 1) photo,
       (SELECT count(*)::int FROM reports rp WHERE rp.target_type = 'listing' AND rp.target_id = l.id AND rp.status = 'open') open_reports,
       (SELECT rp.reason FROM reports rp WHERE rp.target_type = 'listing' AND rp.target_id = l.id AND rp.status = 'open' GROUP BY rp.reason ORDER BY count(*) DESC LIMIT 1) top_reason,
       (SELECT rp.id FROM reports rp WHERE rp.target_type = 'listing' AND rp.target_id = l.id AND rp.status = 'open' ORDER BY rp.created_at LIMIT 1) report_id
     FROM listings l JOIN shops sh ON sh.id = l.shop_id JOIN subcategories s ON s.id = l.subcategory_id JOIN categories c ON c.id = s.category_id
     WHERE ${where.join(' AND ')} ORDER BY open_reports DESC, l.created_at DESC LIMIT 200`, p),
    stats: await db.one(`SELECT (SELECT count(*)::int FROM listings WHERE country = $1 AND status = 'removed' AND updated_at > date_trunc('month', now())) removed_month,
       (SELECT count(*)::int FROM reports WHERE country = $1 AND decision = 'warn' AND decided_at > date_trunc('month', now())) warned_month,
       (SELECT round(avg(extract(epoch FROM decided_at - created_at) / 3600))::int FROM reports WHERE country = $1 AND decided_at > now() - interval '30 days') avg_hours`, [req.zone.code]) });
});

r.post('/listings/:id/remove', requirePerm('moderate'), async (req, res) => {
  const { reason } = z.object({ reason: z.string().trim().min(3).max(300) }).parse(req.body);
  const l = await db.one(`UPDATE listings l SET status = 'removed', updated_at = now() FROM shops sh WHERE l.id = $1 AND l.country = $2 AND sh.id = l.shop_id RETURNING l.id, l.title, sh.owner_id`, [req.params.id, req.zone.code]);
  if (!l) throw notFound();
  await audit(req.user.id, 'listing.removed', `listing:${l.id}`, { reason });
  await notify(l.owner_id, 'moderation', 'Annonce Retirée', `« ${l.title} » a été retirée. Motif : ${reason}`, '/ma-boutique/annonces');
  res.json({ ok: true });
});

r.get('/shops', requirePerm('moderate'), async (req, res) => {
  res.json({ items: await db.many(
    `SELECT sh.id, sh.slug, sh.name, sh.quarter, sh.status, sh.created_at, u.first_name || ' ' || u.last_name owner, u.status owner_status,
       (SELECT kind || ':' || to_char(ends_at, 'YYYY-MM-DD') FROM subscriptions sb WHERE sb.shop_id = sh.id AND sb.status = 'active' ORDER BY ends_at DESC LIMIT 1) subscription,
       (SELECT count(*)::int FROM listings l WHERE l.shop_id = sh.id AND l.status = 'active') listings,
       (SELECT count(*)::int FROM reports rp WHERE rp.reported_user_id = sh.owner_id) reports
     FROM shops sh JOIN users u ON u.id = sh.owner_id WHERE sh.country = $1 ORDER BY sh.created_at DESC LIMIT 300`, [req.zone.code]) });
});

// Boutiques provisoires : toutes retirées d'un geste, avec leurs comptes et leurs annonces
r.post('/provisoires/supprimer', requirePerm('settings'), async (req, res) => {
  const n = await db.tx((t) => supprimerProvisoires(t, req.zone.code));
  await audit(req.user.id, 'shops.provisional_removed', `country:${req.zone.code}`, { shops: n });
  res.json({ removed: n });
});

r.post('/shops/:id/status', requirePerm('moderate'), async (req, res) => {
  const { status, reason } = z.object({ status: z.enum(['active', 'suspended']), reason: z.string().trim().min(3).max(300) }).parse(req.body);
  const s = await db.one(`UPDATE shops SET status = $2 WHERE id = $1 AND country = $3 AND status NOT IN ('moved','deleted') RETURNING id, owner_id, name`, [req.params.id, status, req.zone.code]);
  if (!s) throw notFound();
  await audit(req.user.id, `shop.${status}`, `shop:${s.id}`, { reason });
  await notify(s.owner_id, 'moderation', status === 'suspended' ? 'Boutique Suspendue' : 'Boutique Réactivée', reason, '/ma-boutique');
  res.json({ ok: true });
});

r.get('/categories', requirePerm('moderate'), async (req, res) => {
  res.json({ items: await db.many(
    `SELECT c.id, c.name, c.name_en, c.slug, c.is_shops, json_agg(json_build_object('id', s.id, 'name', s.name, 'nameEn', s.name_en, 'hidden', s.hidden, 'source', s.source,
       'listings', (SELECT count(*)::int FROM listings l WHERE l.subcategory_id = s.id AND l.status = 'active' AND l.country = $1)) ORDER BY s.position) subs
     FROM categories c JOIN subcategories s ON s.category_id = c.id GROUP BY c.id ORDER BY c.position`, [req.zone.code]) });
});
r.patch('/subcategories/:id', requirePerm('settings'), async (req, res) => {
  const b = z.object({ name: z.string().trim().min(2).max(60).optional(), nameEn: z.string().trim().max(60).optional(), hidden: z.boolean().optional(), position: z.number().int().optional() }).parse(req.body);
  const s = await db.one('UPDATE subcategories SET name = coalesce($2,name), hidden = coalesce($3,hidden), position = coalesce($4,position), name_en = coalesce(nullif($5, \'\'), name_en) WHERE id = $1 RETURNING *',
    [req.params.id, b.name ?? null, b.hidden ?? null, b.position ?? null, b.nameEn ?? null]);
  if (!s) throw notFound();
  await audit(req.user.id, 'category.updated', `subcategory:${s.id}`, b);
  res.json({ subcategory: s });
});
r.post('/categories/:id/subcategories', requirePerm('settings'), async (req, res) => {
  const { name, nameEn } = z.object({ name: z.string().trim().min(2).max(60), nameEn: z.string().trim().max(60).optional() }).parse(req.body);
  const slug = name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const s = await db.one(`INSERT INTO subcategories (category_id, slug, name, name_en, source, position)
    VALUES ($1,$2,$3,$4,'P',(SELECT coalesce(max(position),0)+1 FROM subcategories WHERE category_id = $1)) RETURNING *`, [req.params.id, slug, name, nameEn || null]);
  await audit(req.user.id, 'category.created', `subcategory:${s.id}`, { name });
  res.status(201).json({ subcategory: s });
});

// ---------- Signalements (P33) ----------
r.get('/reports', requirePerm('moderate'), async (req, res) => {
  const { status } = z.object({ status: z.enum(['open', 'closed']).default('open') }).parse(req.query);
  res.json({ items: await db.many(
    `SELECT rp.*, coalesce(u.first_name || ' ' || u.last_name, 'Tsena IA (automatique)') reporter_name, ru.first_name || ' ' || ru.last_name reported_name
     FROM reports rp LEFT JOIN users u ON u.id = rp.reporter_id LEFT JOIN users ru ON ru.id = rp.reported_user_id
     WHERE rp.status = $1 AND rp.country = $2 ORDER BY rp.due_at ASC LIMIT 200`, [status, req.zone.code]) });
});

r.get('/reports/:id', requirePerm('moderate'), async (req, res) => {
  const rp = await db.one('SELECT * FROM reports WHERE id = $1 AND country = $2', [req.params.id, req.zone.code]);
  if (!rp) throw notFound();
  const party = async (id) => id && db.one(
    `SELECT u.id, u.first_name || ' ' || u.last_name name, u.verification_status, u.status,
       (SELECT count(*)::int FROM orders WHERE buyer_id = u.id AND status = 'completed') purchases,
       (SELECT count(*)::int FROM orders WHERE seller_id = u.id AND status = 'completed') sales,
       ${ratingOf('seller', 'u.id')} seller_rating, ${ratingOf('buyer', 'u.id')} buyer_rating,
       (SELECT count(*)::int FROM reports WHERE reported_user_id = u.id) reports_against
     FROM users u WHERE u.id = $1`, [id]);
  let target = null; let timeline = [];
  if (rp.target_type === 'listing') target = await db.one('SELECT id, title, description, price_fcfa, status, (SELECT json_agg(url) FROM listing_photos WHERE listing_id = listings.id) photos FROM listings WHERE id = $1', [rp.target_id]);
  if (rp.target_type === 'order') {
    target = await db.one('SELECT id, ref, title_snapshot, total_fcfa, pay_method, delivery_mode, status, meeting_place, created_at, conversation_id FROM orders WHERE id = $1', [rp.target_id]);
    timeline = await db.many(`SELECT kind, body, created_at FROM messages WHERE order_id = $1 ORDER BY created_at`, [rp.target_id]);
  }
  res.json({
    report: rp, target, timeline,
    reporter: await party(rp.reporter_id), reported: await party(rp.reported_user_id),
    messages: await db.many('SELECT party, body, created_at FROM report_messages WHERE report_id = $1 ORDER BY created_at', [rp.id]),
    evidence: await db.many('SELECT e.id, e.created_at, (e.uploader_id = $2) by_reporter FROM report_evidence e WHERE e.report_id = $1 ORDER BY e.created_at', [rp.id, rp.reporter_id]),
  });
});

r.get('/report-evidence/:id', requirePerm('moderate'), async (req, res) => {
  const e = await db.one('SELECT e.file, e.report_id FROM report_evidence e JOIN reports rp ON rp.id = e.report_id WHERE e.id = $1 AND rp.country = $2', [req.params.id, req.zone.code]);
  if (!e || !fs.existsSync(e.file)) throw notFound();
  await audit(req.user.id, 'report.evidence_viewed', `report:${e.report_id}`, {});
  res.set('Cache-Control', 'no-store').sendFile(e.file);
});

// « Demander une précision » à l'une des parties
r.post('/reports/:id/messages', requirePerm('moderate'), async (req, res) => {
  const b = z.object({ to: z.enum(['reporter', 'reported']), body: z.string().trim().min(3).max(1000) }).parse(req.body);
  const rp = await db.one(`SELECT * FROM reports WHERE id = $1 AND status = 'open' AND country = $2`, [req.params.id, req.zone.code]);
  if (!rp) throw notFound();
  await db.query(`INSERT INTO report_messages (report_id, author_id, party, body) VALUES ($1,$2,'staff',$3)`, [rp.id, req.user.id, b.body]);
  const uid = b.to === 'reporter' ? rp.reporter_id : rp.reported_user_id;
  if (uid) await notify(uid, 'report', `Signalement ${rp.ref} : Précision Demandée`, b.body.slice(0, 140), `/signalements/${rp.id}`);
  res.status(201).json({ ok: true });
});

r.post('/reports/:id/decision', requirePerm('moderate'), async (req, res) => {
  const b = z.object({ decision: z.enum(['dismiss', 'warn', 'remove', 'suspend']), note: z.string().trim().min(3).max(500) }).parse(req.body);
  await db.tx(async (t) => {
    const rp = await t.one(`SELECT * FROM reports WHERE id = $1 AND status = 'open' AND country = $2 FOR UPDATE`, [req.params.id, req.zone.code]);
    if (!rp) throw notFound('Signalement introuvable ou déjà traité.');
    const userId = rp.reported_user_id;
    if (b.decision === 'remove' && rp.target_type === 'listing') await t.query(`UPDATE listings SET status = 'removed', updated_at = now() WHERE id = $1`, [rp.target_id]);
    if (b.decision === 'suspend' && userId) await t.query(`UPDATE users SET status = 'suspended' WHERE id = $1`, [userId]);
    await t.query(`UPDATE reports SET status = 'closed', decision = $2, decided_by = $3, decided_at = now(), decision_note = $4 WHERE id = $1`, [rp.id, b.decision, req.user.id, b.note]);
    const label = { dismiss: 'classé', warn: 'avertissement', remove: 'annonce retirée', suspend: 'compte suspendu' }[b.decision];
    // Décision motivée, notifiée aux deux parties
    if (rp.reporter_id) await notify(rp.reporter_id, 'report', `Signalement ${rp.ref} Traité`, `Décision : ${label}. ${b.note}`, `/signalements/${rp.id}`, t);
    if (userId) await notify(userId, 'report', `Signalement ${rp.ref} : Décision`, `Décision : ${label}. ${b.note}`, `/signalements/${rp.id}`, t);
    await audit(req.user.id, `report.${b.decision}`, `report:${rp.id}`, { ref: rp.ref, note: b.note, userId }, t);
  });
  res.json({ ok: true });
});

// ---------- Paiements et revenus (P32) ----------
r.get('/revenue', requirePerm('revenue'), async (req, res) => {
  const { purpose, status } = z.object({ purpose: z.string().optional(), status: z.string().optional() }).parse(req.query);
  const p = [req.zone.code]; const where = ['py.country = $1'];
  if (purpose === 'visibility') where.push(`py.purpose IN ('featured','campaign','ad')`); else if (purpose) { p.push(purpose); where.push(`py.purpose = $${p.length}`); }
  if (status) { p.push(status); where.push(`py.status = $${p.length}`); }
  const kpi = await db.many(
    `SELECT purpose, coalesce(sum(CASE WHEN purpose = 'credits' THEN commission_fcfa ELSE total_fcfa END),0)::int amount, count(*)::int n,
       coalesce(sum(CASE WHEN purpose = 'credits' THEN amount_fcfa ELSE 0 END),0)::int credits_volume
     FROM payments WHERE country = $1 AND status = 'paid' AND paid_at > date_trunc('month', now()) GROUP BY purpose`, [req.zone.code]);
  const items = await db.many(
    `SELECT py.*, coalesce(sh.name, u.first_name || ' ' || u.last_name) merchant FROM payments py JOIN users u ON u.id = py.user_id LEFT JOIN shops sh ON sh.id = py.shop_id
     WHERE ${where.join(' AND ')} ORDER BY py.created_at DESC LIMIT 300`, p);
  res.json({ kpi, items: items.map((x) => ({ ...x, label: traduire(purposeLabel(x.purpose), req.langue) })), series: await revenueSeries(req.zone.code),
    // Plafond de dépenses : commun à tous les pays, réservé à l'administrateur
    budget: req.user.role === 'admin' ? await budget() : null });
});

r.get('/revenue.csv', requirePerm('export'), async (req, res) => {
  const rows = await db.many(`SELECT py.ref, to_char(py.created_at AT TIME ZONE '${req.zone.timezone || 'UTC'}','DD/MM/YYYY HH24:MI') d, py.purpose, py.amount_fcfa, py.commission_fcfa, py.total_fcfa, py.provider, py.provider_ref, py.status, py.currency FROM payments py WHERE py.country = $1 ORDER BY py.created_at DESC`, [req.zone.code]);
  await audit(req.user.id, 'export.revenue', 'payments', { rows: rows.length });
  csv(res, 'revenus-tsena-market.csv', ['Référence', 'Date', 'Service', 'Montant', 'Commission', 'Total', 'Moyen', 'Réf. prestataire', 'État', 'Monnaie'], rows.map((x) => [x.ref, x.d, purposeLabel(x.purpose), x.amount_fcfa, x.commission_fcfa, x.total_fcfa, x.provider, x.provider_ref, x.status, x.currency]));
});

// Paiements déclarés manuellement (Wave ou Orange Money sans API) : à rapprocher du relevé
r.post('/payments/:id/confirm', requirePerm('revenue'), async (req, res) => {
  const { accept } = z.object({ accept: z.boolean() }).parse(req.body);
  const p = await db.one(`SELECT * FROM payments WHERE id = $1 AND status = 'pending' AND country = $2`, [req.params.id, req.zone.code]);
  if (!p) throw notFound('Paiement introuvable ou déjà traité.');
  if (accept) await markPaid(p.id, req.user.id);
  else {
    await db.query(`UPDATE payments SET status = 'failed', confirmed_by = $2, updated_at = now() WHERE id = $1`, [p.id, req.user.id]);
    if (p.purpose_id) await db.query(`UPDATE promotions SET status = 'cancelled' WHERE id = $1`, [p.purpose_id]);
    await notify(p.user_id, 'subscription', 'Paiement Non Retrouvé', `Nous n’avons pas retrouvé le paiement ${p.ref}. Vérifiez la référence et recommencez.`, null);
    await audit(req.user.id, 'payment.rejected', `payment:${p.id}`, { ref: p.ref });
  }
  res.json({ ok: true });
});

// Remboursement d'un service : double validation obligatoire (finance puis administrateur, deux personnes distinctes)
r.post('/payments/:id/refund', requirePerm('revenue'), async (req, res) => {
  const { reason } = z.object({ reason: z.string().trim().min(5).max(300) }).parse(req.body);
  const out = await db.tx(async (t) => {
    const p = await t.one(`SELECT * FROM payments WHERE id = $1 AND status IN ('paid','refund_requested') AND country = $2 FOR UPDATE`, [req.params.id, req.zone.code]);
    if (!p) throw notFound('Paiement non remboursable.');
    const approvals = p.refund_approvals || [];
    if (approvals.some((a) => a.by === req.user.id)) throw bad('La seconde validation doit venir d’une autre personne.', 'same_approver');
    approvals.push({ by: req.user.id, role: req.user.role, at: new Date().toISOString(), reason });
    const roles = new Set(approvals.map((a) => a.role));
    const done = approvals.length >= 2 && roles.has('admin') && (roles.has('finance') || approvals.filter((a) => a.role === 'admin').length >= 2);
    await t.query(`UPDATE payments SET refund_approvals = $2, status = $3, updated_at = now() WHERE id = $1`, [p.id, JSON.stringify(approvals), done ? 'refunded' : 'refund_requested']);
    await audit(req.user.id, `payment.refund_${done ? 'validated' : 'requested'}`, `payment:${p.id}`, { ref: p.ref, step: approvals.length, reason }, t);
    if (done) await notify(p.user_id, 'subscription', `Remboursement ${p.ref}`, `Votre remboursement de ${montant(p.total_fcfa, req.zone)} est validé. Il vous sera versé par ${p.provider === 'orange_money' ? 'Orange Money' : 'Wave'}.`, null, t);
    return { status: done ? 'refunded' : 'refund_requested', step: approvals.length };
  });
  res.json(out);
});

// ---------- Tsena IA et crédits (P34) ----------
r.get('/smia', requirePerm('smia'), async (req, res) => {
  const s = await settings();
  const k = await db.one(
    `SELECT (SELECT coalesce(sum(amount_fcfa),0)::int FROM payments WHERE country = $1 AND purpose = 'credits' AND status = 'paid' AND paid_at > date_trunc('month', now())) recharges_month,
            (SELECT coalesce(sum(commission_fcfa),0)::int FROM payments WHERE country = $1 AND purpose = 'credits' AND status = 'paid' AND paid_at > date_trunc('month', now())) commissions_month,
            (SELECT coalesce(sum(cost_usd),0)::float FROM ai_calls x WHERE (x.user_id IS NULL OR EXISTS (SELECT 1 FROM users u WHERE u.id = x.user_id AND u.country = $1)) AND created_at > date_trunc('month', now())) cost_usd_month,
            (SELECT coalesce(sum(credits),0)::int FROM ai_calls x WHERE (x.user_id IS NULL OR EXISTS (SELECT 1 FROM users u WHERE u.id = x.user_id AND u.country = $1)) AND created_at > date_trunc('month', now())) credits_used_month,
            (SELECT count(*)::int FROM ai_actions x WHERE (x.user_id IS NULL OR EXISTS (SELECT 1 FROM users u WHERE u.id = x.user_id AND u.country = $1)) AND created_at > now() - interval '24 hours') actions_24h,
            (SELECT count(DISTINCT user_id)::int FROM ai_actions x WHERE (x.user_id IS NULL OR EXISTS (SELECT 1 FROM users u WHERE u.id = x.user_id AND u.country = $1)) AND created_at > now() - interval '24 hours' AND user_id IS NOT NULL) shops_24h,
            (SELECT count(*)::int FROM ai_calls x WHERE (x.user_id IS NULL OR EXISTS (SELECT 1 FROM users u WHERE u.id = x.user_id AND u.country = $1)) AND NOT ok AND created_at > now() - interval '24 hours') errors_24h,
            (SELECT coalesce(sum(balance),0)::int FROM credit_wallets w JOIN users u ON u.id = w.user_id AND u.country = $1) credits_outstanding`, [req.zone.code]);
  res.json({
    kpi: { ...k, cost_fcfa_month: Math.round(k.cost_usd_month * Number(s.usd_xof)) },
    configured: !!process.env.ANTHROPIC_API_KEY,
    journal: await db.many(
      `SELECT a.id, a.source, a.kind, a.status, a.summary, a.created_at, coalesce(sh.name, 'Plateforme') shop FROM ai_actions a
       LEFT JOIN shops sh ON sh.owner_id = a.user_id LEFT JOIN users u ON u.id = a.user_id
       WHERE a.user_id IS NULL OR u.country = $1 ORDER BY a.created_at DESC LIMIT 80`, [req.zone.code]),
    byFeature: await db.many(`SELECT feature, count(*)::int calls, coalesce(sum(credits),0)::int credits, coalesce(sum(cost_usd),0)::float cost_usd FROM ai_calls x WHERE (x.user_id IS NULL OR EXISTS (SELECT 1 FROM users u WHERE u.id = x.user_id AND u.country = $1)) AND created_at > date_trunc('month', now()) GROUP BY feature ORDER BY calls DESC`, [req.zone.code]),
  });
});

// Coupure générale : immédiate. La réactivation est journalisée.
r.post('/smia/power', requirePerm('smia'), async (req, res) => {
  const { on } = z.object({ on: z.boolean() }).parse(req.body);
  await db.query(`UPDATE settings SET value = $1, updated_at = now() WHERE key = 'smia_enabled'`, [JSON.stringify(on)]);
  clearSettingsCache();
  await audit(req.user.id, on ? 'smia.global_enabled' : 'smia.global_cut', 'settings:smia_enabled', {});
  res.json({ enabled: on });
});

// ---------- Équipe, rôles et paramètres (P36) ----------
r.get('/team', requirePerm('settings'), async (req, res) => {
  res.json({
    members: await db.many(`SELECT id, first_name, last_name, phone, role, last_seen_at FROM users WHERE role <> 'member' AND country = $1 ORDER BY role, first_name`, [req.zone.code]),
    permissions: (await settings()).role_permissions,
  });
});
r.post('/team', requirePerm('settings'), async (req, res) => {
  const b = z.object({ phone: z.string(), role: z.enum(['member', 'moderator', 'finance', 'support', 'admin']) }).parse(req.body);
  const phone = normalizePhone(b.phone, req.zone);
  const u = phone && await db.one(`UPDATE users SET role = $2 WHERE phone = $1 AND country = $3 AND status = 'active' AND verification_status = 'verified' RETURNING id, first_name, role`, [phone, b.role, req.zone.code]);
  if (!u) throw bad('Aucun compte vérifié avec ce numéro.', 'not_found');
  if (u.id === req.user.id && b.role !== 'admin') throw bad('Vous ne pouvez pas retirer votre propre rôle d’administrateur.', 'self');
  await audit(req.user.id, 'team.role_changed', `user:${u.id}`, { role: b.role });
  res.json({ member: u });
});

r.get('/settings', requirePerm('settings'), async (_req, res) => res.json({ items: await db.many('SELECT * FROM settings ORDER BY key') }));
r.patch('/settings/:key', requirePerm('settings'), async (req, res) => {
  const b = z.object({ value: z.any(), confirmed: z.boolean().optional() }).parse(req.body);
  if (req.params.key === 'role_permissions') {
    z.record(z.enum(['moderator', 'finance', 'support']), z.array(z.enum(['verify', 'moderate', 'revenue', 'smia', 'export']))).parse(b.value);
  }
  const s = await db.one('UPDATE settings SET value = $2, confirmed = coalesce($3, confirmed), updated_at = now() WHERE key = $1 RETURNING *', [req.params.key, JSON.stringify(b.value), b.confirmed ?? null]);
  if (!s) throw notFound();
  clearSettingsCache();
  await audit(req.user.id, 'settings.updated', `settings:${s.key}`, { value: b.value, confirmed: s.confirmed });
  res.json({ setting: s });
});

// ---------- Journal d'audit (P35) ----------
// L'administrateur lit tout le journal ; les autres rôles, seulement les actions de leur pays
const AUDIT_ZONE = `($1::text IS NULL OR u.country = $1)`;
const auditZone = (req) => [req.user.role === 'admin' ? null : req.zone.code];
r.get('/audit', requirePerm('export'), async (req, res) => {
  res.json({ items: await db.many(
    `SELECT a.*, coalesce(u.first_name || ' ' || u.last_name, 'Système') actor_name, u.role actor_role FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id WHERE ${AUDIT_ZONE} ORDER BY a.id DESC LIMIT 300`, auditZone(req)) });
});
// Contrôle d'intégrité : recalcule toute la chaîne d'empreintes (SHA-256 de Node, sans pgcrypto)
r.get('/audit/verify', requirePerm('export'), async (_req, res) => {
  res.json(await verifyAuditChain());
});
r.get('/audit.csv', requirePerm('export'), async (req, res) => {
  const rows = await db.many(`SELECT a.id, to_char(a.created_at AT TIME ZONE '${req.zone.timezone || 'UTC'}','DD/MM/YYYY HH24:MI:SS') d, coalesce(u.first_name || ' ' || u.last_name, 'Système') actor, a.action, a.target, a.details, a.hash FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id WHERE ${AUDIT_ZONE} ORDER BY a.id`, auditZone(req));
  await audit(req.user.id, 'export.audit', 'audit_log', { rows: rows.length });
  csv(res, 'journal-audit-tsena-market.csv', ['N°', 'Horodatage', 'Auteur', 'Action', 'Objet', 'Détails', 'Empreinte'], rows.map((x) => [x.id, x.d, x.actor, x.action, x.target, JSON.stringify(x.details), x.hash]));
});

// ---------- Pays & langues : ouvrir un pays par réglage (AD3) ----------
r.get('/countries', requirePerm('settings'), async (_req, res) => {
  const counts = Object.fromEntries((await db.many(
    `SELECT c.code, (SELECT count(*)::int FROM users u WHERE u.country = c.code AND u.status NOT IN ('moved','deleted')) members,
       (SELECT count(*)::int FROM listings l WHERE l.country = c.code AND l.status = 'active') listings FROM countries c`)).map((x) => [x.code, x]));
  res.json({ items: [...(await countries()).values()].map((c) => ({ ...c, fcfa: isFcfa(c), members: counts[c.code].members, listings: counts[c.code].listings, missing: missingToOpen(c) })),
    priceKeys: PRICE_KEYS, defaults: await settings() });
});
r.patch('/countries/:code', requirePerm('settings'), async (req, res) => {
  const cur = await country(req.params.code);
  if (!cur) throw notFound('Pays introuvable.');
  const price = z.number().int().min(0).max(100_000_000);
  const b = z.object({
    state: z.enum(['open', 'soon']).optional(),
    timezone: z.string().trim().max(60).optional(), fcfaRate: z.number().positive().optional(),
    phonePattern: z.string().trim().max(120).refine((v) => { try { RegExp(v); return true; } catch { return false; } }, 'Règle de numéro invalide.').optional(),
    phoneExample: z.string().trim().max(30).optional(),
    languages: z.array(z.enum(['fr', 'en'])).min(1).optional(),
    payMethods: z.array(z.enum(['wave', 'orange_money', 'cash'])).min(1, 'Choisissez au moins un moyen de paiement.').optional(),
    prices: z.object(Object.fromEntries(PRICE_KEYS.map((k) => [k, (k === 'smia_recharge_packs_fcfa' ? z.array(price.min(1)).min(1).max(6) : price).nullable().optional()]))).optional(),
  }).parse(req.body);
  const next = { ...cur, state: b.state ?? cur.state, timezone: b.timezone ?? cur.timezone, fcfa_rate: isFcfa(cur) ? 1 : b.fcfaRate ?? cur.fcfa_rate,
    phone_pattern: b.phonePattern ?? cur.phone_pattern, phone_example: b.phoneExample ?? cur.phone_example, languages: b.languages ?? cur.languages,
    pay_methods: b.payMethods ?? cur.pay_methods, prices: Object.fromEntries(Object.entries({ ...cur.prices, ...b.prices }).filter(([, v]) => v != null)) };
  // Le contrôle vaut pour l'ouverture et pour toute modification d'un pays déjà ouvert
  if (next.state === 'open' && missingToOpen(next).length) throw bad('Réglages à compléter avant d’ouvrir ce pays : fuseau horaire, taux et tarifs dans la monnaie locale.', 'country_incomplete');
  const c = await db.one(
    `UPDATE countries SET state = $2, timezone = $3, fcfa_rate = $4, phone_pattern = $5, phone_example = $6, languages = $7, pay_methods = $8, prices = $9,
       opened_at = CASE WHEN $2 = 'open' THEN coalesce(opened_at, now()) ELSE opened_at END WHERE code = $1 RETURNING *`,
    [cur.code, next.state, next.timezone, next.fcfa_rate, next.phone_pattern || null, next.phone_example || null, next.languages, next.pay_methods, next.prices]);
  clearCountriesCache();
  await audit(req.user.id, cur.state === c.state ? 'country.updated' : `country.${c.state === 'open' ? 'opened' : 'closed'}`, `country:${c.code}`, b);
  res.json({ country: c });
});

export default r;
