// Vérification d'identité : décision commune (équipe ou contrôle automatique) et contrôle automatique par Didit.
// Sans clé DIDIT_API_KEY, ou tant que le réglage identity_auto_enabled est coupé, chaque dossier est lu par l'équipe.
// Le contrôle automatique peut accepter, jamais refuser : au moindre doute, une personne décide.
// Rien n'est gardé chez le prestataire (save_api_request=false) ; les images sont supprimées à la décision.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { db } from '../db.js';
import { config } from '../config.js';
import { audit, notify } from './audit.js';
import { depenser, verificationPossible } from './depenses.js';
import { settings } from './settings.js';
import { removeFile } from './upload.js';

const base = () => process.env.DIDIT_BASE_URL || 'https://verification.didit.me';
export const controleAutomatique = async () => !!process.env.DIDIT_API_KEY && !!(await settings()).identity_auto_enabled;

/** Enregistre la décision et supprime les images. Renvoie null si le dossier est déjà traité. */
export async function decider(id, { decision, reason, reviewerId = null, zone = null, checks = null, fingerprint = null }) {
  const v = await db.tx(async (t) => {
    const v = await t.one(`SELECT v.* FROM verifications v JOIN users u ON u.id = v.user_id WHERE v.id = $1 AND v.status = 'pending' AND ($2::text IS NULL OR u.country = $2) FOR UPDATE OF v`, [id, zone]);
    if (!v) return null;
    const ok = decision === 'approved';
    // Minimisation (loi n° 2008-12) : seuls le résultat, la date et une empreinte protégée sont conservés
    await t.query(
      `UPDATE verifications SET status = $2, reason = $3, reviewer_id = $4, decided_at = now(), doc_file = NULL, selfie_file = NULL,
         auto_status = CASE WHEN $5::jsonb IS NULL THEN auto_status ELSE 'passed' END, auto_checks = coalesce($5, auto_checks), auto_checked_at = CASE WHEN $5::jsonb IS NULL THEN auto_checked_at ELSE now() END,
         doc_fingerprint = coalesce($6, doc_fingerprint) WHERE id = $1`,
      [id, decision, reason || null, reviewerId, checks && JSON.stringify(checks), fingerprint]);
    await t.query(`UPDATE users SET verification_status = $2, updated_at = now() WHERE id = $1`, [v.user_id, ok ? 'verified' : 'rejected']);
    await audit(reviewerId, `verification.${decision}`, `user:${v.user_id}`, { reason, auto: !reviewerId }, t);
    await notify(v.user_id, 'verification', ok ? 'Compte Vérifié' : 'Vérification Refusée',
      ok ? 'Bienvenue sur Tsena Market ! Vous pouvez acheter, écrire et ouvrir votre boutique.' : `Motif : ${reason}. Vous pouvez soumettre un nouveau dossier.`,
      ok ? '/' : '/verification', t);
    return v;
  });
  if (v) { removeFile(v.doc_file); removeFile(v.selfie_file); }
  return v;
}

// ---------- Contrôle automatique ----------
async function appel(route, files) {
  const form = new FormData();
  for (const [name, file] of Object.entries(files)) form.append(name, new Blob([await fs.readFile(file)], { type: 'image/jpeg' }), path.basename(file));
  form.append('save_api_request', 'false');
  const r = await fetch(`${base()}/v3/${route}/`, { method: 'POST', headers: { 'x-api-key': process.env.DIDIT_API_KEY }, body: form, signal: AbortSignal.timeout(45_000) });
  if (!r.ok) throw new Error(`contrôle d'identité ${route} : ${r.status}`);
  return r.json();
}
const simple = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().split(/[^a-z]+/).filter(Boolean);
// Le nom et au moins un prénom du compte figurent sur la pièce
const memeNom = (u, d) => {
  const lu = new Set(simple(`${d.first_name || ''} ${d.last_name || ''} ${d.full_name || ''}`));
  const nom = simple(u.last_name);
  return nom.length > 0 && nom.every((x) => lu.has(x)) && simple(u.first_name).some((x) => lu.has(x));
};
export const empreinte = (pays, numero) => crypto.createHmac('sha256', process.env.EMPREINTE_SECRET || config.jwtSecret)
  .update(`${pays}:${String(numero).toUpperCase().replace(/[^A-Z0-9]/g, '')}`).digest('hex');
const ok = (x) => x?.status === 'Approved';

export async function controler(id) {
  if (!(await controleAutomatique())) return null;
  if (!(await verificationPossible())) {
    await db.query(`UPDATE verifications SET auto_status = 'waiting' WHERE id = $1 AND status = 'pending'`, [id]);
    return 'waiting';
  }
  const v = await db.one(`SELECT v.*, u.first_name, u.last_name, u.person_id FROM verifications v JOIN users u ON u.id = v.user_id WHERE v.id = $1 AND v.status = 'pending' AND v.doc_file IS NOT NULL`, [id]);
  if (!v) return null;
  const checks = {}; let fingerprint = null;
  try {
    const doc = (await appel('id-verification', { front_image: v.doc_file })).id_verification || {};
    await depenser('verification');
    checks.document = ok(doc);
    checks.nom = memeNom(v, doc);
    const numero = doc.document_number || doc.personal_number;
    if (numero) {
      fingerprint = empreinte(doc.issuing_state || '', numero);
      checks.unique = !(await db.one(`SELECT 1 FROM verifications o JOIN users u ON u.id = o.user_id WHERE o.doc_fingerprint = $1 AND u.person_id <> $2 AND o.status <> 'rejected'`, [fingerprint, v.person_id]));
    } else checks.unique = false;
    const [vivant, visage] = await Promise.all([
      appel('passive-liveness', { user_image: v.selfie_file }), appel('face-match', { user_image: v.selfie_file, ref_image: v.doc_file })]);
    checks.vivant = ok(vivant.liveness);
    checks.visage = ok(visage.face_match);
  } catch (e) {
    console.error('[identité]', e.message);
    checks.indisponible = true;
  }
  const passe = !checks.indisponible && ['document', 'nom', 'unique', 'vivant', 'visage'].every((k) => checks[k]);
  if (passe) { await decider(id, { decision: 'approved', checks, fingerprint }); return 'passed'; }
  await db.query(`UPDATE verifications SET auto_status = 'doubt', auto_checks = $2, auto_checked_at = now(), doc_fingerprint = $3 WHERE id = $1 AND status = 'pending'`, [id, JSON.stringify(checks), fingerprint]);
  return 'doubt';
}

/** Reprend les dossiers mis en attente par le plafond du mois, et ceux dont le contrôle a été interrompu. */
export async function reprendreControles() {
  if (!(await controleAutomatique()) || !(await verificationPossible())) return { checked: 0 };
  const due = await db.many(`SELECT id FROM verifications WHERE status = 'pending' AND doc_file IS NOT NULL AND (auto_status = 'waiting' OR (auto_status IS NULL AND submitted_at < now() - interval '3 minutes')) ORDER BY submitted_at LIMIT 10`);
  for (const v of due) await controler(v.id);
  return { checked: due.length };
}
