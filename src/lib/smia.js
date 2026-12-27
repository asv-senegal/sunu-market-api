// Tsena IA : client de l'API Anthropic (Messages), facturation au token en crédits, garde-fous.
// La clé ANTHROPIC_API_KEY reste côté serveur. Chaque commerçant paie ses propres crédits ;
// la modération est payée par la plateforme. Aucune pièce d'identité n'est envoyée au modèle.
import { db } from '../db.js';
import { settings } from './settings.js';
import { country, devise, montant, nomPays, settingsOf } from './pays.js';
import { balance, move, usedToday, pricing, costOf, estimate, insufficient } from './credits.js';
import { HttpError } from './http.js';

const API = () => process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com';
const pending = new Set();
// Permet aux tests d'attendre la fin des traitements en arrière-plan
export const idle = () => Promise.allSettled([...pending]);
export const background = (p) => { pending.add(p); p.catch((e) => console.error('[Tsena IA]', e.message)).finally(() => pending.delete(p)); };

export async function aiSettings(userId) {
  return (await db.one('SELECT * FROM ai_settings WHERE user_id = $1', [userId]))
    || db.one('INSERT INTO ai_settings (user_id) VALUES ($1) ON CONFLICT (user_id) DO UPDATE SET user_id = EXCLUDED.user_id RETURNING *', [userId]);
}

const unavailable = (m) => new HttpError(503, m, 'smia_unavailable');

// Réponse inutilisable (refus du modèle, ou réponse coupée) : rien n'est débité au commerçant
const refused = () => new HttpError(422, 'Tsena IA ne peut pas traiter cette demande. Reformulez-la. Aucun crédit n’a été débité.', 'smia_refused');
const truncated = () => new HttpError(502, 'La réponse de Tsena IA a été interrompue. Aucun crédit n’a été débité. Réessayez avec une demande plus courte.', 'smia_truncated');

// Appel unique au modèle, avec contrôle du solde, du plafond quotidien et journalisation du coût réel.
// Claude Haiku 5.5 réfléchit avant de répondre et cette réflexion compte dans max_tokens :
// l'effort « low » la garde courte (paramètre smia_effort ; vide = ne pas l'envoyer, pour un modèle qui ne le gère pas).
// « flat » : prix fixe en crédits (recherche, négociation, réponse), débité seulement si la réponse est utilisable.
// Un appel qui force un outil (toolChoice) répond directement, sans réflexion.
export async function callClaude({ userId = null, feature, system, messages, tools, toolChoice, maxTokens = 1200, flat = null }) {
  const s = await settings();
  if (!s.smia_enabled) throw unavailable('Tsena IA est temporairement coupé par l’administration.');
  if (!process.env.ANTHROPIC_API_KEY) throw unavailable('Tsena IA n’est pas encore configuré sur ce serveur.');
  const p = await pricing();
  const chars = JSON.stringify([system, messages, tools || []]).length;
  const reserve = flat ?? estimate(chars, maxTokens, p);
  if (userId) {
    const st = await aiSettings(userId);
    if (!st.enabled) throw new HttpError(403, 'Vous avez coupé Tsena IA. Réactivez-le dans l’Assistant Tsena IA.', 'smia_off');
    const [bal, today] = await Promise.all([balance(userId), usedToday(userId)]);
    if (bal < reserve) throw insufficient(reserve, bal);
    if (reserve > 0 && today + reserve > st.daily_credit_cap) throw new HttpError(429, `Limite quotidienne de ${st.daily_credit_cap} crédits atteinte. Modifiez-la dans l’Assistant Tsena IA.`, 'daily_cap');
  }
  const model = s.smia_model || 'claude-haiku-5-5';
  const effort = s.smia_effort === undefined ? 'low' : s.smia_effort;
  let d; let error = null; let failure = null;
  try {
    const r = await fetch(`${API()}/v1/messages`, {
      method: 'POST',
      headers: { 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({
        model, max_tokens: maxTokens, system, messages,
        ...(tools ? { tools } : {}), ...(toolChoice ? { tool_choice: toolChoice } : {}),
        ...(effort ? { output_config: { effort } } : {}),
      }),
      signal: AbortSignal.timeout(45_000),
    });
    d = await r.json().catch(() => ({}));
    if (!r.ok) error = d?.error?.message || `HTTP ${r.status}`;
  } catch (e) { error = e.message; }
  const blocks = d?.content || [];
  // Réponse reçue mais inutilisable : refus du modèle, ou plafond atteint avant la réponse complète
  if (!error && d?.stop_reason === 'refusal') { error = `refus${d.stop_details?.category ? ` (${d.stop_details.category})` : ''}`; failure = refused; }
  else if (!error && d?.stop_reason === 'max_tokens') { error = `réponse coupée à ${maxTokens} tokens`; failure = truncated; }
  const usage = d?.usage || {};
  // Le coût réel facturé par Anthropic est toujours journalisé ; le commerçant n'est débité que pour une réponse utilisable
  const { usd, credits } = d?.usage ? costOf(usage, p) : { usd: 0, credits: 0 };
  const charged = userId && !error ? flat ?? credits : 0;
  const logCall = (t) => t.one(
    `INSERT INTO ai_calls (user_id, feature, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd, credits, ok, error)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
    [userId, feature, model, usage.input_tokens || 0, usage.output_tokens || 0, usage.cache_read_input_tokens || 0, usage.cache_creation_input_tokens || 0, usd, charged, !error, error]);
  if (error) {
    // Journalisé hors transaction : l'erreur levée ensuite ne doit pas effacer la trace (ni le coût réel)
    await logCall(db);
    throw failure ? failure() : new HttpError(502, 'Tsena IA n’a pas pu répondre. Aucun crédit n’a été débité. Réessayez dans un instant.', 'smia_error');
  }
  return db.tx(async (t) => {
    const call = await logCall(t);
    if (charged) await move(t, userId, -charged, 'usage', { aiCallId: call.id, note: feature });
    return {
      callId: call.id, credits: charged, blocks,
      text: blocks.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim(),
      tools: blocks.filter((b) => b.type === 'tool_use'),
    };
  });
}

// Pays et langue du membre : chaque marché a sa monnaie, sa ville et sa langue
export const memberContext = async (userId) => {
  const u = await db.one('SELECT country, language, city FROM users WHERE id = $1', [userId]);
  const pays = await country(u.country);
  return { pays, lieu: `${u.city}, ${nomPays(pays)}`, langue: u.language };
};
export const LANGUE = { fr: 'en français simple et chaleureux', en: 'en anglais simple et chaleureux' };
export const style = (pays, langue) => `Réponds toujours ${LANGUE[langue] || langue}. Montants en ${devise(pays)} avec espace des milliers (ex. ${montant(2500, pays)}). N’invente jamais de prix, de stock, de délai ni de promesse.`;

// ---------- Rédaction d'annonce (P22) ----------
const LISTING_TOOL = {
  name: 'ecrire_annonce', description: 'Renvoie un titre et une description d’annonce.',
  input_schema: { type: 'object', properties: { title: { type: 'string', description: '90 caractères maximum' }, description: { type: 'string', description: '600 caractères maximum, phrases complètes' } }, required: ['title', 'description'] },
};
export async function describeListing(userId, input) {
  const { pays, lieu, langue } = await memberContext(userId);
  const r = await callClaude({
    userId, feature: 'description', maxTokens: 800, tools: [LISTING_TOOL], toolChoice: { type: 'tool', name: 'ecrire_annonce' },
    system: `Tu es Tsena IA, l’assistant de rédaction des commerçants de Tsena Market (place de marché, ${lieu}). ${style(pays, langue)} Rédige une annonce claire, honnête et vendeuse, uniquement à partir des informations fournies. Mentionne l’état réel. Pas d’allégation médicale, pas de superlatifs invérifiables.`,
    messages: [{ role: 'user', content: `Catégorie : ${input.category || 'non précisée'}\nTitre proposé : ${input.title || ''}\nÉtat : ${input.condition || ''}\nNotes du commerçant : ${input.notes || ''}` }],
  });
  const out = r.tools[0]?.input || {};
  return { title: String(out.title || input.title || '').slice(0, 90), description: String(out.description || '').slice(0, 3000), credits: r.credits };
}

// ---------- Amélioration d'une annonce (P21), soumise à accord ----------
export async function improveListing(userId, listing) {
  const st = await aiSettings(userId);
  const r = await describeListing(userId, { title: listing.title, category: listing.sub, condition: listing.condition, notes: listing.description });
  const auto = st.autonomy === 3;
  const a = await db.one(
    `INSERT INTO ai_actions (user_id, source, kind, status, summary, payload, credits, listing_id, decided_at)
     VALUES ($1,'assistant','listing_update',$2,$3,$4,$5,$6,$7) RETURNING *`,
    [userId, auto ? 'done' : 'pending', `Nouveau texte proposé pour « ${listing.title} »`, { title: r.title, description: r.description }, r.credits, listing.id, auto ? new Date() : null]);
  if (auto) await db.query('UPDATE listings SET title = $2, description = $3, updated_at = now() WHERE id = $1', [listing.id, r.title, r.description]);
  return a;
}

// ---------- Assistant Tsena IA (P27) ----------
const PROPOSE_TOOL = {
  name: 'proposer_action',
  description: 'Propose une action au commerçant. Rien n’est exécuté ni payé sans son accord explicite.',
  input_schema: {
    type: 'object',
    properties: {
      kind: { type: 'string', enum: ['featured', 'campaign', 'listing_update', 'price_change', 'other'] },
      listing_id: { type: 'string', description: 'Identifiant de l’annonce concernée, si applicable' },
      summary: { type: 'string', description: 'Phrase courte expliquant la proposition et sa raison' },
      title: { type: 'string' }, description: { type: 'string' }, price_fcfa: { type: 'integer' }, days: { type: 'integer' },
    },
    required: ['kind', 'summary'],
  },
};

export async function assistantChat(userId, text) {
  const shop = await db.one('SELECT * FROM shops WHERE owner_id = $1', [userId]);
  const st = await aiSettings(userId);
  const ctx = shop ? await db.one(
    `SELECT (SELECT coalesce(sum(total_fcfa),0)::int FROM orders WHERE seller_id = $1 AND status = 'completed' AND updated_at > now() - interval '30 days') ventes_30j,
            (SELECT count(*)::int FROM orders WHERE seller_id = $1 AND status IN ('new','accepted','scheduled')) commandes_en_cours,
            (SELECT json_agg(x) FROM (SELECT l.id, l.title, l.price_fcfa, l.stock, l.views, l.status,
               (SELECT count(*)::int FROM orders o WHERE o.listing_id = l.id AND o.status = 'completed') vendus
             FROM listings l WHERE l.shop_id = $2 AND l.status IN ('active','paused') ORDER BY l.views DESC LIMIT 12) x) annonces`,
    [userId, shop.id]) : null;
  const history = (await db.many('SELECT role, content FROM ai_messages WHERE user_id = $1 ORDER BY created_at DESC LIMIT 10', [userId])).reverse();
  const { pays, lieu, langue } = await memberContext(userId);
  const s = await settingsOf(pays);
  const r = await callClaude({
    userId, feature: 'assistant', maxTokens: 1500, tools: [PROPOSE_TOOL],
    system: `Tu es Tsena IA, le conseiller personnel d’un commerçant sur Tsena Market, place de marché (${lieu}) sans commission sur les ventes (le paiement se fait directement entre membres). ${style(pays, langue)}
Niveau d’autonomie choisi : ${st.autonomy} (1 = tu conseilles et proposes ; 2 = tu prépares des brouillons ; 3 = textes d’annonces appliqués seuls, jamais les prix, annulations ni dépenses).
Tu peux proposer une mise en avant ou une campagne (payantes, jamais lancées sans accord), une nouvelle rédaction d’annonce ou un changement de prix (toujours soumis à accord), via l’outil proposer_action. Maximum deux propositions par réponse. Sois bref (6 phrases maximum).
Date : ${new Date().toLocaleDateString('fr-FR', { timeZone: pays.timezone, dateStyle: 'full' })}. Tarifs de visibilité fixés : ${s.featured_price_per_day_fcfa ? 'oui' : 'non, ne cite aucun prix'}.
Données de la boutique « ${shop?.name || 'non créée'} » : ${JSON.stringify(ctx)}`,
    messages: [...history.map((m) => ({ role: m.role, content: m.content })), { role: 'user', content: text }],
  });
  const proposals = [];
  await db.tx(async (t) => {
    await t.query('INSERT INTO ai_messages (user_id, role, content) VALUES ($1,$2,$3)', [userId, 'user', text]);
    for (const tu of r.tools.slice(0, 2)) {
      const i = tu.input || {};
      const listing = i.listing_id && shop ? await t.one('SELECT id FROM listings WHERE id::text = $1 AND shop_id = $2', [i.listing_id, shop.id]) : null;
      const auto = st.autonomy === 3 && i.kind === 'listing_update' && listing && (i.title || i.description);
      if (auto) await t.query('UPDATE listings SET title = coalesce($2, title), description = coalesce($3, description), updated_at = now() WHERE id = $1', [listing.id, i.title || null, i.description || null]);
      proposals.push(await t.one(
        `INSERT INTO ai_actions (user_id, source, kind, status, summary, payload, listing_id, decided_at) VALUES ($1,'assistant',$2,$3,$4,$5,$6,$7) RETURNING *`,
        [userId, i.kind, auto ? 'done' : 'pending', String(i.summary).slice(0, 400), { title: i.title, description: i.description, price_fcfa: i.price_fcfa, days: i.days }, listing?.id || null, auto ? new Date() : null]));
    }
    const answer = r.text || (proposals.length ? 'Voici ma proposition, à valider de votre côté.' : 'Je n’ai pas de proposition pour le moment.');
    await t.query('INSERT INTO ai_messages (user_id, role, content, credits) VALUES ($1,$2,$3,$4)', [userId, 'assistant', answer, r.credits]);
  });
  return { credits: r.credits, proposals };
}

// ---------- Modération du catalogue (payée par la plateforme) ----------
export function triggerModeration(listingId) { background(moderate(listingId)); }
async function moderate(listingId) {
  const s = await settings();
  if (!s.smia_enabled || !s.smia_moderation_enabled || !process.env.ANTHROPIC_API_KEY) return;
  const l = await db.one(`SELECT l.id, l.title, l.description, s.name sub, sh.owner_id FROM listings l JOIN subcategories s ON s.id = l.subcategory_id JOIN shops sh ON sh.id = l.shop_id WHERE l.id = $1`, [listingId]);
  if (!l) return;
  const r = await callClaude({
    feature: 'moderation', maxTokens: 400, toolChoice: { type: 'tool', name: 'resultat' },
    tools: [{ name: 'resultat', description: 'Résultat de la modération', input_schema: { type: 'object', properties: { verdict: { type: 'string', enum: ['ok', 'a_verifier'] }, motifs: { type: 'array', items: { type: 'string' } } }, required: ['verdict'] } }],
    system: `Tu modères les annonces de Tsena Market. Articles interdits : ${JSON.stringify(s.prohibited_items)}. Signale aussi les allégations médicales ou de santé, les contrefaçons manifestes et les contenus trompeurs. En cas de doute, « a_verifier ». Ta décision n’est qu’un avis : un modérateur humain tranche.`,
    messages: [{ role: 'user', content: `Sous-catégorie : ${l.sub}\nTitre : ${l.title}\nDescription : ${l.description}` }],
  });
  const v = r.tools[0]?.input || {};
  if (v.verdict === 'a_verifier') {
    await db.query(`INSERT INTO reports (reporter_id, target_type, target_id, reason, details, reported_user_id) VALUES (NULL,'listing',$1,'prohibited',$2,$3)`,
      [l.id, `Signalement automatique Tsena IA : ${(v.motifs || []).join(' ; ') || 'à vérifier'}`, l.owner_id]);
    await db.query(`INSERT INTO ai_actions (user_id, source, kind, status, summary, payload, listing_id) VALUES (NULL,'moderation','listing_check','flagged',$1,$2,$3)`,
      [`« ${l.title} » : ${(v.motifs || []).join(', ') || 'à vérifier'}`, v, l.id]);
  }
}
