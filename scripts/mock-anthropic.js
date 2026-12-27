// Simulateur local de l'API Anthropic (Messages) pour les démonstrations hors ligne et le développement.
// Usage : node scripts/mock-anthropic.js 4100, puis ANTHROPIC_BASE_URL=http://127.0.0.1:4100 et ANTHROPIC_API_KEY=demo.
// Ne jamais utiliser en production : les réponses sont fixes.
import http from 'node:http';
import { fileURLToPath } from 'node:url';

/** Contenu d'une réponse selon les outils proposés : partagé avec les tests. */
export function contenu(b) {
  const names = (b.tools || []).map((t) => t.name);
  const lastUser = JSON.stringify(b.messages.at(-1).content);
  const outil = (name, input) => ({ type: 'tool_use', id: `t-${name}`, name, input });
  if (names.includes('ecrire_annonce')) return [outil('ecrire_annonce', { title: 'Smartphone Android 128 Go', description: 'Téléphone en très bon état, batterie testée.' })];
  if (names.includes('resultat')) return [outil('resultat', lastUser.includes('guérit') ? { verdict: 'a_verifier', motifs: ['Allégation médicale'] } : { verdict: 'ok' })];
  if (names.includes('mots_cles')) return [outil('mots_cles', { mots: b.messages[0].content.split(/\s+/) })];
  if (names.includes('lire_reponse')) {
    const texte = b.messages[0].content.toLowerCase();
    const n = Number(texte.replace(/(\d)\s(?=\d)/g, '$1').match(/\d+/)?.[0]);
    return [outil('lire_reponse', n ? { sens: 'prix', prix: n } : /d’accord|d'accord|ok|oui/.test(texte) ? { sens: 'accepte' } : /non|ferme/.test(texte) ? { sens: 'refuse' } : { sens: 'autre' })];
  }
  if (names.includes('transmettre_au_commercant')) {
    const dernier = b.messages[0].content.split('\nAcheteur : ').at(-1).split('\n\n')[0];
    if (names.includes('negocier_prix') && /prix|remise|laissez/i.test(dernier)) {
      const n = Number(dernier.replace(/(\d)\s(?=\d)/g, '$1').match(/\d{3,}/)?.[0]);
      return [outil('negocier_prix', { ...(n ? { offre: n } : {}), si_accord: 'C’est d’accord pour {prix}, à confirmer par chacun.', si_contre_offre: 'Je peux vous le faire à {prix}.' })];
    }
    if (/remise/i.test(dernier)) return [{ type: 'text', text: 'Je transmets votre demande de remise au commerçant.' }, outil('transmettre_au_commercant', { type: 'remise', resume: 'L’acheteur demande 10 % de remise.' })];
    return [{ type: 'text', text: 'Bonjour, l’article est disponible. Le commerçant confirme votre commande dès son retour.' }];
  }
  if (names.includes('proposer_action')) {
    const id = b.system.match(/"id":"([0-9a-f-]{36})"/)[1];
    return [{ type: 'text', text: 'Votre titre peut être plus précis.' }, outil('proposer_action', { kind: 'listing_update', listing_id: id, summary: 'Titre plus précis', title: 'Smartphone Android 128 Go, garanti entre membres' })];
  }
  if (b.system?.includes('un seul message de Tsena Chat')) {
    return [{ type: 'text', text: b.system.includes('Écris exactement {prix}') && !b.system.includes('Ne donne aucun prix') ? 'Que diriez-vous de {prix} ?' : 'Merci, je m’arrête là pour cette fois.' }];
  }
  return [{ type: 'text', text: 'ok' }];
}

const mock = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const b = JSON.parse(body);
    const lastUser = JSON.stringify(b.messages.at(-1).content);
    let content = contenu(b);
    const send = (o) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ id: 'msg_test', type: 'message', role: 'assistant', model: b.model, ...o })); };

    // Comme Claude Haiku 5.5 : un message contenant « [refus] » est décliné (HTTP 200, stop_reason « refusal »)
    if (lastUser.includes('[refus]')) {
      return send({ content: [], stop_reason: 'refusal', stop_details: { type: 'refusal', category: null, explanation: 'Simulation de refus' }, usage: { input_tokens: 1500, output_tokens: 0 } });
    }
    // Comme Claude Haiku 5.5 : réflexion avant la réponse, sauf si un outil est imposé ; elle compte dans max_tokens.
    // Effort « low » : réflexion courte ; sinon (défaut « medium ») assez longue pour épuiser un petit plafond.
    const forced = b.tool_choice && ['tool', 'any'].includes(b.tool_choice.type);
    const thinkTokens = forced ? 0 : b.output_config?.effort === 'low' ? 150 : 900;
    if (thinkTokens && thinkTokens + 300 > b.max_tokens) {
      return send({ content: [{ type: 'thinking', thinking: '', signature: 'sim' }], stop_reason: 'max_tokens', usage: { input_tokens: 1500, output_tokens: b.max_tokens } });
    }
    if (thinkTokens) content = [{ type: 'thinking', thinking: '', signature: 'sim' }, ...content];
    send({ content, stop_reason: content.some((c) => c.type === 'tool_use') ? 'tool_use' : 'end_turn', usage: { input_tokens: 1500, output_tokens: 300 + thinkTokens } });
  });
});

if (process.argv[1] === fileURLToPath(import.meta.url)) mock.listen(Number(process.argv[2] || 4100), '127.0.0.1', () => console.log('Simulateur Anthropic prêt'));
