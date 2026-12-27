import { Router } from 'express';
import bcrypt from 'bcryptjs';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { z } from 'zod';
import { db } from '../db.js';
import { bad, HttpError } from '../lib/http.js';
import { normalizePhone } from '../lib/text.js';
import { signToken, publicUser } from '../lib/auth.js';
import crypto from 'node:crypto';
import { sendSms, smsIsConsole } from '../lib/sms.js';
import { audit } from '../lib/audit.js';
import { checkCode, hashCode, otpRequired } from '../lib/otp.js';
import { cityFor, openAccount, refuseIfClosed } from '../lib/comptes.js';
import { nomPays, requireOpen } from '../lib/pays.js';
import { traduire } from '../lib/langue.js';

const r = Router();
// Limites comptées par numéro de téléphone : le navigateur ne parle jamais à l'API, toutes les demandes
// arrivent du serveur web avec la même adresse IP ; une limite par IP bloquerait tous les membres à la fois.
const byPhone = (req) => {
  const p = normalizePhone(String(req.body?.phone ?? ''), req.pays);
  return p ? `tel:${p}` : `ip:${ipKeyGenerator(req.ip || '')}`;
};
const limiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false, skip: () => process.env.NODE_ENV === 'test',
  keyGenerator: byPhone, message: (req) => ({ error: traduire('Trop de tentatives. Réessayez dans quelques minutes.', req.langue), code: 'rate_limit' }) });

// Le numéro doit être un numéro du pays de l'adresse (/sn, /ci) : c'est aussi ce qui choisit le compte à ouvrir
const phoneOf = (req) => z.string().transform((v, ctx) => {
  const p = normalizePhone(v, req.pays);
  if (!p) {
    const ex = req.pays.phone_example ? ` (ex. ${req.pays.phone_example})` : '';
    ctx.addIssue({ code: 'custom', message: `Numéro invalide pour ce pays : ${nomPays(req.pays, req.langue)}${ex}.` });
    return z.NEVER;
  }
  return p;
});
const refuseMoved = async (u) => {
  if (u.status !== 'moved') return;
  const to = await db.one('SELECT c.name_fr FROM users u JOIN countries c ON c.code = u.country WHERE u.id = $1', [u.moved_to]);
  throw new HttpError(403, `Ce compte a déménagé : ${to?.name_fr || 'autre pays'}. Connectez-vous depuis ce pays.`, 'account_moved');
};

const otpLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false, skip: () => process.env.NODE_ENV === 'test',
  keyGenerator: byPhone, message: (req) => ({ error: traduire('Trop de demandes de code. Réessayez dans 15 minutes.', req.langue), code: 'rate_limit' }) });

// Envoi d'un code à 6 chiffres, valable 10 minutes, 5 essais maximum
r.post('/otp', otpLimiter, async (req, res) => {
  const b = z.object({ phone: phoneOf(req), purpose: z.enum(['register', 'login', 'reset']) }).parse(req.body);
  if (b.purpose === 'register') { refuseIfClosed(); requireOpen(req.pays, req.langue); }
  const u = await db.one('SELECT status FROM users WHERE phone = $1', [b.phone]);
  // Le numéro d'un compte déménagé redevient libre pour la personne qui revient dans ce pays
  const exists = u && (u.status !== 'moved' || b.purpose !== 'register');
  if (b.purpose === 'register' && exists) throw bad('Ce numéro est déjà utilisé.', 'phone_taken');
  if (b.purpose !== 'register' && !exists) return res.json({ sent: true }); // ne révèle pas l'existence du compte
  const recent = await db.one(`SELECT count(*)::int n FROM sms_codes WHERE phone = $1 AND created_at > now() - interval '15 minutes'`, [b.phone]);
  if (recent.n >= 3) throw bad('Trois codes envoyés récemment. Patientez 15 minutes.', 'rate_limit');
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  await db.query(`INSERT INTO sms_codes (phone, purpose, code_hash, expires_at) VALUES ($1,$2,$3, now() + interval '10 minutes')`, [b.phone, b.purpose, hashCode(b.phone, code)]);
  await sendSms(b.phone, traduire(`Votre code Tsena Market : ${code}. Il expire dans 10 minutes. Ne le communiquez à personne.`, req.langue));
  // En développement uniquement, le code est renvoyé pour faciliter les essais
  res.json({ sent: true, ...(smsIsConsole() && process.env.NODE_ENV !== 'production' ? { devCode: code } : {}) });
});

// Connexion par code SMS (P07)
r.post('/login-otp', limiter, async (req, res) => {
  const b = z.object({ phone: phoneOf(req), code: z.string().regex(/^\d{6}$/) }).parse(req.body);
  await checkCode(b.phone, 'login', b.code);
  const u = await db.one('SELECT * FROM users WHERE phone = $1', [b.phone]);
  if (!u) throw new HttpError(401, 'Numéro ou code incorrect.', 'bad_credentials');
  await refuseMoved(u);
  await db.query('UPDATE users SET phone_verified_at = coalesce(phone_verified_at, now()) WHERE id = $1', [u.id]);
  res.json({ token: signToken(u), user: publicUser(u) });
});

// Étape 1 de l'inscription. Le compte reste inactif tant que la vérification n'est pas validée.
// Un membre connecté dans un autre pays (req.ailleurs) ouvre un second compte : même personne, identité déjà vérifiée.
r.post('/register', limiter, async (req, res) => {
  refuseIfClosed();
  requireOpen(req.pays, req.langue);
  const from = req.ailleurs;
  const name = z.string().trim().min(2).max(60);
  const b = z.object({
    firstName: from ? name.optional() : name, lastName: from ? name.optional() : name,
    phone: phoneOf(req),
    password: z.string().min(8, 'Au moins 8 caractères.').max(100),
    quarter: z.string().trim().max(80).optional(),
    city: z.string().trim().min(2).max(60).optional(),
    consent: z.literal(true, { error: 'Le consentement est obligatoire.' }),
    code: z.string().optional(),
  }).parse(req.body);
  const city = cityFor(req.pays, b.city);
  const taken = await db.one('SELECT person_id, status FROM users WHERE phone = $1', [b.phone]);
  if (taken && !(from && taken.status === 'moved' && taken.person_id === from.person_id)) throw bad('Ce numéro est déjà utilisé.', 'phone_taken');
  if (from?.status === 'suspended') throw new HttpError(403, 'Votre compte est suspendu.', 'suspended');
  if (from && await db.one(`SELECT 1 FROM users WHERE person_id = $1 AND country = $2 AND status NOT IN ('moved','deleted')`, [from.person_id, req.pays.code])) throw bad('Vous avez déjà un compte dans ce pays.', 'account_exists');
  if (otpRequired()) await checkCode(b.phone, 'register', b.code);
  const hash = await bcrypt.hash(b.password, 10);
  const u = from
    ? await db.tx((t) => openAccount(t, from, req.pays, { phone: b.phone, passwordHash: hash, quarter: b.quarter, city, phoneVerified: otpRequired() }))
    : await db.one(
      `INSERT INTO users (first_name, last_name, phone, password_hash, quarter, city, country, language, consent_at, phone_verified_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now(),${otpRequired() ? 'now()' : 'NULL'}) RETURNING *`,
      [b.firstName, b.lastName, b.phone, hash, b.quarter || null, city, req.pays.code, req.langue]);
  if (from) await audit(u.id, 'account.country_opened', `user:${u.id}`, { from: from.country, to: u.country });
  res.status(201).json({ token: signToken(u), user: publicUser(u) });
});

// Mot de passe oublié : code SMS puis nouveau mot de passe (P07, lien « Mot De Passe Oublié »)
r.post('/reset-password', limiter, async (req, res) => {
  const b = z.object({ phone: phoneOf(req), code: z.string().regex(/^\d{6}$/, 'Le code compte 6 chiffres.'), password: z.string().min(8, 'Au moins 8 caractères.').max(100) }).parse(req.body);
  await checkCode(b.phone, 'reset', b.code);
  const u = await db.one(`UPDATE users SET password_hash = $2, password_changed_at = now(), phone_verified_at = coalesce(phone_verified_at, now()), updated_at = now()
    WHERE phone = $1 AND status NOT IN ('moved','deleted') RETURNING *`, [b.phone, await bcrypt.hash(b.password, 10)]);
  if (!u) throw new HttpError(400, 'Code expiré ou incorrect.', 'otp_invalid');
  await audit(u.id, 'auth.password_reset', `user:${u.id}`, {});
  res.json({ token: signToken(u), user: publicUser(u) });
});

r.post('/login', limiter, async (req, res) => {
  const b = z.object({ phone: z.string(), password: z.string() }).parse(req.body);
  const p = normalizePhone(b.phone, req.pays);
  const u = p && await db.one('SELECT * FROM users WHERE phone = $1', [p]);
  if (!u || !(await bcrypt.compare(b.password, u.password_hash))) throw new HttpError(401, 'Numéro ou mot de passe incorrect.', 'bad_credentials');
  await refuseMoved(u);
  res.json({ token: signToken(u), user: publicUser(u) });
});

export default r;
