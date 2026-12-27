// Mon IA : elle cherche et négocie pour l'acheteur, elle respecte le prix minimum du vendeur. Les deux membres confirment chaque vente.
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db.js';
import { bad, notFound } from '../lib/http.js';
import { requireVerified } from '../lib/auth.js';
import { balance, costs, usedToday } from '../lib/credits.js';
import { aiSettings } from '../lib/smia.js';
import { settingsOf } from '../lib/pays.js';
import { idempotent } from '../lib/idempotency.js';
import { traduire } from '../lib/langue.js';
import { VISIBLE, PROMO } from '../lib/shop.js';
import { chercher, confirmer, demarrer, listeDe, refuser } from '../lib/negociation.js';

const r = Router();
r.use(requireVerified);
const budget = z.number({ error: 'Indiquez votre budget maximum.' }).int().min(1, 'Indiquez votre budget maximum.').max(100_000_000, 'Ce budget est trop élevé.');
const idOf = (req) => { if (!z.uuid().safeParse(req.params.id).success) throw notFound('Négociation introuvable.'); return req.params.id; };

// Résultats encore visibles : une annonce vendue ou retirée disparaît de la liste
const missionsDe = async (userId, limit) => {
  const missions = await db.many('SELECT id, query, zone, budget_fcfa, credits, created_at FROM missions WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2', [userId, limit]);
  const found = await db.many(
    `SELECT m.mission_id, l.id, l.title, coalesce(${PROMO}, l.price_fcfa) price, l.condition, sh.name shop, sh.quarter, sh.city,
       (SELECT url FROM listing_photos p WHERE p.listing_id = l.id ORDER BY position LIMIT 1) photo
     FROM mission_results m JOIN listings l ON l.id = m.listing_id JOIN shops sh ON sh.id = l.shop_id WHERE m.mission_id = ANY($1) AND ${VISIBLE} AND l.stock > 0 ORDER BY m.position`, [missions.map((x) => x.id)]);
  return missions.map((m) => ({ ...m, results: found.filter((x) => x.mission_id === m.id).map(({ mission_id: _, ...x }) => x) }));
};

r.get('/', async (req, res) => {
  const uid = req.user.id;
  const [st, bal, today, c, s, missions, negotiations, ledger] = await Promise.all([
    aiSettings(uid), balance(uid), usedToday(uid), costs(), settingsOf(req.pays), missionsDe(uid, 5), listeDe(uid),
    db.many('SELECT delta, kind, note, balance_after, created_at FROM credit_ledger WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT 30', [uid])]);
  res.json({ enabled: st.enabled, balance: bal, usedToday: today, dailyCap: st.daily_credit_cap, costs: c,
    available: !!s.smia_enabled && !!process.env.ANTHROPIC_API_KEY, missions, negotiations, ledger: ledger.map((x) => ({ ...x, note: traduire(x.note, req.langue) })) });
});

r.post('/missions', idempotent('ia_mission'), async (req, res) => {
  const b = z.object({ query: z.string().trim().min(3, 'Dites ce que vous cherchez.').max(200), budget, zone: z.string().trim().max(80).optional() }).parse(req.body);
  const m = await chercher(req.user, req.pays, b);
  res.status(201).json({ mission: (await missionsDe(req.user.id, 5)).find((x) => x.id === m.id) });
});

r.post('/negotiations', idempotent('ia_negotiation'), async (req, res) => {
  const b = z.object({ listingId: z.uuid(), budget }).parse(req.body);
  const id = await demarrer(req.user, req.pays, b);
  res.status(201).json({ negotiation: (await listeDe(req.user.id, 'n.id = $2', [id]))[0] });
});
r.get('/negotiations/:id', async (req, res) => {
  const [n] = await listeDe(req.user.id, 'n.id = $2', [idOf(req)]);
  if (!n) throw notFound('Négociation introuvable.');
  res.json({ negotiation: n });
});
r.post('/negotiations/:id/agree', idempotent('ia_agree'), async (req, res) => {
  const b = z.object({ deliveryMode: z.enum(['hand', 'delivery', 'pickup']).optional(), payMethod: z.enum(['wave', 'orange_money', 'cash']).optional() }).parse(req.body || {});
  const n = await confirmer(req.user.id, idOf(req), b);
  res.json({ status: n.status, order: n.order || null });
});
// Refuser le prix trouvé ou arrêter la négociation
r.post('/negotiations/:id/decline', async (req, res) => res.json({ status: (await refuser(req.user.id, idOf(req))).status }));

// Prix minimums du vendeur : lus par lui seul, jamais par l'acheteur ni par le modèle
const mesPrix = (uid) => db.many(
  `SELECT l.id, l.title, l.price_fcfa, l.status, f.floor_fcfa, (SELECT url FROM listing_photos p WHERE p.listing_id = l.id ORDER BY position LIMIT 1) photo
   FROM listings l JOIN shops sh ON sh.id = l.shop_id LEFT JOIN listing_floors f ON f.listing_id = l.id WHERE sh.owner_id = $1 AND l.status IN ('active','paused') ORDER BY l.created_at DESC`, [uid]);
r.get('/floors', async (req, res) => res.json({ items: await mesPrix(req.user.id) }));
r.put('/floors/:id', async (req, res) => {
  const { floor } = z.object({ floor: z.number().int().min(1).max(100_000_000).nullable() }).parse(req.body);
  const l = z.uuid().safeParse(req.params.id).success && await db.one('SELECT l.id, l.price_fcfa FROM listings l JOIN shops sh ON sh.id = l.shop_id WHERE l.id = $1 AND sh.owner_id = $2', [req.params.id, req.user.id]);
  if (!l) throw notFound('Annonce introuvable.');
  if (floor === null) await db.query('DELETE FROM listing_floors WHERE listing_id = $1', [l.id]);
  else {
    if (floor > l.price_fcfa) throw bad('Le prix minimum ne peut pas dépasser le prix affiché.', 'floor');
    await db.query('INSERT INTO listing_floors (listing_id, floor_fcfa) VALUES ($1,$2) ON CONFLICT (listing_id) DO UPDATE SET floor_fcfa = EXCLUDED.floor_fcfa, updated_at = now()', [l.id, floor]);
  }
  res.json({ floor });
});

export default r;
