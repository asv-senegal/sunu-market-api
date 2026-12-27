// Mes comptes par pays : liste, passage d'un compte à l'autre, déménagement
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { db } from '../db.js';
import { bad, notFound } from '../lib/http.js';
import { publicUser, requireVerified, signToken } from '../lib/auth.js';
import { audit, notify } from '../lib/audit.js';
import { accountsOf, cityFor, convertCredits, moveAccount, moveCheck, refuseIfClosed, refuseUnready } from '../lib/comptes.js';
import { checkCode, otpRequired } from '../lib/otp.js';
import { countries, country, nomPays, publicCountry, requireOpen } from '../lib/pays.js';
import { normalizePhone } from '../lib/text.js';
import { traduire } from '../lib/langue.js';

const r = Router();
const limiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false, skip: () => process.env.NODE_ENV === 'test',
  keyGenerator: (req) => `membre:${req.user.id}`, message: (req) => ({ error: traduire('Trop de tentatives. Réessayez dans quelques minutes.', req.langue), code: 'rate_limit' }) });

r.get('/accounts', async (req, res) => res.json({ items: await accountsOf(req.user.person_id) }));

// Passer à un autre de ses comptes : la personne est la même, le mot de passe n'est pas redemandé
r.post('/accounts/:country/open', async (req, res) => {
  const u = await db.one(`SELECT * FROM users WHERE person_id = $1 AND country = $2 AND status NOT IN ('moved','deleted')`, [req.user.person_id, String(req.params.country).toUpperCase()]);
  if (!u) throw notFound('Vous n’avez pas de compte dans ce pays.');
  await audit(u.id, 'account.switched', `user:${u.id}`, { from: req.user.country, to: u.country });
  res.json({ token: signToken(u), user: publicUser(u) });
});

// Déménager : ce qui bloque, ce qui suit, et les pays possibles
r.get('/move', async (req, res) => {
  const mine = new Set((await accountsOf(req.user.person_id)).map((a) => a.country));
  const open = [...(await countries()).values()].filter((c) => c.state === 'open' && !mine.has(c.code));
  const check = await moveCheck(req.user);
  res.json({ check, closed: process.env.INSCRIPTIONS_FERMEES === '1',
    destinations: await Promise.all(open.map(async (c) => ({ ...publicCountry(c), credits: await convertCredits(check.credits, req.pays, c) }))) });
});

r.post('/move', requireVerified, limiter, async (req, res) => {
  refuseIfClosed();
  const to = await country(req.body?.country);
  if (!to || to.code === req.user.country) throw bad('Choisissez votre nouveau pays.', 'country');
  requireOpen(to, req.langue);
  const b = z.object({ phone: z.string(), code: z.string().optional(), city: z.string().trim().min(2).max(60).optional(), quarter: z.string().trim().max(80).optional(),
    confirm: z.literal(true, { error: 'Confirmez votre déménagement.' }) }).parse(req.body);
  const phone = normalizePhone(b.phone, to);
  if (!phone) throw bad(`Numéro invalide pour ce pays : ${nomPays(to, req.langue)}.`, 'phone');
  const city = cityFor(to, b.city);
  const taken = await db.one('SELECT person_id, status FROM users WHERE phone = $1', [phone]);
  if (taken && !(taken.status === 'moved' && taken.person_id === req.user.person_id)) throw bad('Ce numéro est déjà utilisé.', 'phone_taken');
  refuseUnready(await moveCheck(req.user)); // avant d'user le code
  if (otpRequired()) await checkCode(phone, 'register', b.code);
  const out = await moveAccount(req.user, req.pays, to, { phone, city, quarter: b.quarter, phoneVerified: otpRequired() });
  await audit(out.account.id, 'account.moved', `user:${out.account.id}`, { from: req.pays.code, to: to.code, listings: out.listings, credits: out.credits });
  await notify(out.account.id, 'account', 'Déménagement Terminé', `Votre compte est maintenant ici : ${to.name_fr}. Vos annonces sont en pause : indiquez leur prix local pour les remettre en ligne.`, '/ma-boutique/annonces');
  res.status(201).json({ token: signToken(out.account), user: publicUser(out.account), listings: out.listings, credits: out.credits });
});

export default r;
