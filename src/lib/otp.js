// Codes à 6 chiffres envoyés par SMS : seule l'empreinte est gardée, 10 minutes, 5 essais au plus
import crypto from 'node:crypto';
import { db } from '../db.js';
import { bad } from './http.js';

export const hashCode = (phone, code) => crypto.createHash('sha256').update(`${phone}:${code}:${process.env.JWT_SECRET || ''}`).digest('hex');
// Code SMS exigé à l'inscription (désactivable en développement avec OTP_REQUIRED=false)
export const otpRequired = () => process.env.OTP_REQUIRED !== 'false';

export async function checkCode(phone, purpose, code) {
  const c = await db.one(`SELECT * FROM sms_codes WHERE phone = $1 AND purpose = $2 AND consumed_at IS NULL AND expires_at > now() ORDER BY created_at DESC LIMIT 1`, [phone, purpose]);
  if (!c || c.attempts >= 5) throw bad('Code expiré ou trop de tentatives. Demandez un nouveau code.', 'otp_expired');
  const ok = crypto.timingSafeEqual(Buffer.from(c.code_hash), Buffer.from(hashCode(phone, String(code || ''))));
  if (!ok) { await db.query('UPDATE sms_codes SET attempts = attempts + 1 WHERE id = $1', [c.id]); throw bad('Code incorrect.', 'otp_invalid'); }
  await db.query('UPDATE sms_codes SET consumed_at = now() WHERE id = $1', [c.id]);
}
