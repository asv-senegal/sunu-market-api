// Tsena IA Commandes : réponses automatiques du vendeur dans Tsena Chat (P24).
// 10 crédits par réponse. Chaque vente attend l'accord du vendeur ; le prix d'une remise vient des règles de regles-prix.js.
import { db } from '../db.js';
import { settings } from './settings.js';
import { balance, costs } from './credits.js';
import { notify } from './audit.js';
import { aiSettings, background, callClaude, memberContext, style } from './smia.js';
import { postMessage } from './echanges.js';
import { avecPrix, repondreALAcheteur } from './negociation.js';

export function triggerChatbot(conversationId) { background(runChatbot(conversationId)); }

/** Prévient d'une pause (solde ou limite du jour), une fois par 24 heures. */
export async function prevenirPause(userId, texte) {
  const recent = await db.one(`SELECT 1 FROM notifications WHERE user_id = $1 AND kind = 'smia_low' AND title = 'Tsena IA En Pause' AND created_at > now() - interval '24 hours'`, [userId]);
  if (!recent) await notify(userId, 'smia_low', 'Tsena IA En Pause', texte, '/compte/credits');
}

/** L'IA du vendeur peut-elle répondre maintenant ? Prévient le vendeur quand ses crédits sont finis. */
export async function vendeurActif(sellerId, sellerSeen) {
  const s = await settings();
  if (!s.smia_enabled || !s.smia_chatbot_enabled || !process.env.ANTHROPIC_API_KEY) return false;
  const st = await aiSettings(sellerId);
  if (!st.enabled || !st.chatbot_enabled) return false;
  if (st.chatbot_mode === 'offline' && sellerSeen && Date.now() - new Date(sellerSeen).getTime() < 3 * 60_000) return false;
  const [bal, { reply }] = await Promise.all([balance(sellerId), costs()]);
  if (bal < Math.max(st.min_balance_stop, reply)) {
    await prevenirPause(sellerId, `Votre solde (${bal} crédits) ne suffit plus pour répondre à vos clients. Vos discussions restent ouvertes.`);
    return false;
  }
  return st;
}

async function runChatbot(conversationId) {
  const c = await db.one(`SELECT c.*, u.last_seen_at seller_seen, u.first_name seller_first, b.language buyer_language FROM conversations c JOIN users u ON u.id = c.seller_id JOIN users b ON b.id = c.buyer_id WHERE c.id = $1`, [conversationId]);
  if (!c?.listing_id) return;
  const st = await vendeurActif(c.seller_id, c.seller_seen);
  if (!st) return;
  const last = await db.one('SELECT * FROM messages WHERE conversation_id = $1 ORDER BY created_at DESC LIMIT 1', [c.id]);
  if (!last || last.sender_id !== c.buyer_id) return; // ne répond qu'au dernier message de l'acheteur
  const info = await db.one(
    `SELECT l.id, l.title, l.price_fcfa, l.stock, l.condition, l.delivery, l.pay_methods, l.status, l.description, sh.name shop, sh.quarter,
       EXISTS (SELECT 1 FROM listing_floors f WHERE f.listing_id = l.id) remise
     FROM listings l JOIN shops sh ON sh.id = l.shop_id WHERE l.id = $1`, [c.listing_id]);
  const { remise, ...annonce } = info;
  const { pays, lieu } = await memberContext(c.seller_id);
  const orders = await db.many(`SELECT id, ref, status, quantity, total_fcfa, pay_method, delivery_mode FROM orders WHERE conversation_id = $1 AND status IN ('new','accepted','scheduled')`, [c.id]);
  const hist = (await db.many('SELECT sender_id, kind, body FROM messages WHERE conversation_id = $1 ORDER BY created_at DESC LIMIT 12', [c.id])).reverse();
  const tools = [];
  if (remise) tools.push({ name: 'negocier_prix', description: 'À utiliser quand l’acheteur demande un meilleur prix ou propose un prix. Le prix de la réponse est calculé par la plateforme : écris {prix} à sa place, sans aucun autre nombre.',
    input_schema: { type: 'object', properties: { offre: { type: 'integer', description: 'Prix proposé par l’acheteur, en nombre entier. Absent s’il n’en donne pas.' },
      si_accord: { type: 'string', description: 'Phrase à envoyer si son offre convient, avec {prix}' }, si_contre_offre: { type: 'string', description: 'Phrase à envoyer pour proposer un autre prix, avec {prix}' } }, required: ['si_accord', 'si_contre_offre'] } });
  if (st.perm_meeting) tools.push({ name: 'proposer_rendez_vous', description: 'Propose un lieu et une heure de remise, uniquement dans les créneaux et lieux du commerçant.', input_schema: { type: 'object', properties: { lieu: { type: 'string' }, quand: { type: 'string' } }, required: ['lieu', 'quand'] } });
  tools.push({ name: 'transmettre_au_commercant', description: 'Transmet au commerçant toute demande que tu ne peux pas traiter seul : remise, changement de prix, annulation, réclamation, question hors annonce.', input_schema: { type: 'object', properties: { type: { type: 'string', enum: ['remise', 'annulation', 'reclamation', 'autre'] }, resume: { type: 'string' } }, required: ['type', 'resume'] } });
  const transcript = hist.map((m) => `${m.sender_id === c.buyer_id ? 'Acheteur' : m.sender_id ? 'Commerçant' : 'Système'} : ${m.body}`).join('\n');
  let r;
  try {
    r = await callClaude({
      userId: c.seller_id, feature: 'chatbot', maxTokens: 1000, tools, flat: (await costs()).reply,
      system: `Tu es Tsena IA, l’assistant de la boutique « ${info.shop} » sur Tsena Market (${lieu}). Tu réponds dans Tsena Chat à la place du commerçant ${c.seller_first}, qui est absent. Si on te le demande, dis que tu es une IA. ${style(pays, 'dans la langue du dernier message de l’acheteur, français ou anglais, avec des mots simples et chaleureux')}
Règles strictes : utilise uniquement les informations de l’annonce ci-dessous ; n’annonce jamais toi-même un autre prix que le prix affiché, n’annule rien, ne promets aucun remboursement (Tsena Market n’encaisse pas les paiements, ils se font directement à la remise) ; transmets ces demandes au commerçant. ${remise ? 'Pour une demande de prix, utilise toujours l’outil negocier_prix, sans autre texte.' : 'N’accorde aucune remise : transmets la demande.'} N’accepte jamais une commande : le commerçant donne toujours son accord. Conseille de payer à la remise après vérification. Réponse courte (3 phrases maximum).
${st.perm_answer ? '' : 'Tu ne réponds pas aux questions : transmets-les au commerçant et indique à l’acheteur qu’il sera recontacté.'}
Annonce : ${JSON.stringify(annonce)}
Commandes en cours dans cette conversation : ${JSON.stringify(orders)}
Créneaux et lieux de remise du commerçant : ${st.meeting_info || 'non précisés : propose de convenir du lieu avec le commerçant'}`,
      messages: [{ role: 'user', content: `Conversation :\n${transcript}\n\nRédige la réponse de Tsena IA au dernier message de l’acheteur, et utilise les outils si nécessaire.` }],
    });
  } catch (e) {
    if (e.code === 'credits_insufficient' || e.code === 'daily_cap') await prevenirPause(c.seller_id, e.message);
    return;
  }
  const nego = r.tools.find((x) => x.name === 'negocier_prix');
  await db.tx(async (t) => {
    let texte = r.text;
    if (nego) {
      const i = nego.input || {};
      const rep = await repondreALAcheteur(t, c, info.id, Number.isInteger(i.offre) && i.offre > 0 ? i.offre : null);
      if (rep) texte = avecPrix(rep.action === 'accord' ? i.si_accord : i.si_contre_offre, rep, pays, c.buyer_language, 'seller');
    }
    for (const tu of r.tools) {
      const i = tu.input || {};
      if (tu.name === 'proposer_rendez_vous') {
        await t.query(`INSERT INTO ai_actions (user_id, source, kind, status, summary, payload, conversation_id) VALUES ($1,'chatbot','propose_meeting','done',$2,$3,$4)`,
          [c.seller_id, `Rendez-vous proposé : ${i.lieu}, ${i.quand}`, i, c.id]);
      } else if (tu.name === 'transmettre_au_commercant') {
        await t.query(`INSERT INTO ai_actions (user_id, source, kind, status, summary, payload, conversation_id) VALUES ($1,'chatbot',$2,'pending',$3,$4,$5)`,
          [c.seller_id, `${i.type}_request`, `Demande transmise (${i.type}) : ${String(i.resume).slice(0, 200)}`, i, c.id]);
        await notify(c.seller_id, 'smia', 'Votre Accord Est Requis', String(i.resume).slice(0, 140), `/messages/${c.id}`, t);
      }
    }
    if (texte) await postMessage(t, c.id, c.seller_id, texte.slice(0, 1500), 'ai');
    await t.query(`INSERT INTO ai_actions (user_id, source, kind, status, summary, credits, conversation_id) VALUES ($1,'chatbot','reply','done',$2,$3,$4)`,
      [c.seller_id, `Réponse : ${(texte || 'demande transmise').slice(0, 120)}`, r.credits, c.id]);
  });
}
