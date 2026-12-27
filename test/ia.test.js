// Lot 3 : recherche et négociation par Tsena IA, accord des deux membres, identité, plafond de dépenses, durées de conservation.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';
import request from 'supertest';
import { contenu } from '../scripts/mock-anthropic.js';
import { floue, nette } from './photo.js';
import { ECHANGES_MAX, offreAcheteur, offreVendeur, reponseAcheteur, reponseVendeur } from '../src/lib/regles-prix.js';

process.env.STORAGE_DIR = '/tmp/tsena-test-storage';
let panne = false; let phrase = null; const envois = [];
const mock = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const b = JSON.parse(body); envois.push(b);
    if (panne) { res.writeHead(500, { 'content-type': 'application/json' }); return res.end('{"error":{"message":"panne"}}'); }
    const redige = b.system.includes('un seul message de Tsena Chat');
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ content: redige && phrase ? [{ type: 'text', text: phrase }] : contenu(b), stop_reason: 'end_turn', usage: { input_tokens: 800, output_tokens: 100 } }));
  });
});
// Simulateur du contrôle d'identité
let piece = {}; let visage = 'Approved'; const controles = [];
const didit = http.createServer((req, res) => {
  const morceaux = [];
  req.on('data', (c) => morceaux.push(c));
  req.on('end', () => {
    controles.push({ url: req.url, cle: req.headers['x-api-key'], corps: Buffer.concat(morceaux).toString('latin1') });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(req.url.includes('id-verification') ? { id_verification: { status: 'Approved', issuing_state: 'SEN', ...piece } }
      : req.url.includes('liveness') ? { liveness: { status: 'Approved', score: 97 } } : { face_match: { status: visage, score: 90 } }));
  });
});

const { db } = await import('../src/db.js');
const { createApp } = await import('../src/app.js');
const { signToken } = await import('../src/lib/auth.js');
const smia = await import('../src/lib/smia.js');
const nego = await import('../src/lib/negociation.js');
const jobs = await import('../src/lib/jobs.js');
const { budget, depenser } = await import('../src/lib/depenses.js');
const { reprendreControles } = await import('../src/lib/identite.js');
const { sendSms } = await import('../src/lib/sms.js');
const { clearSettingsCache } = await import('../src/lib/settings.js');
const { verifyAuditChain } = await import('../src/lib/audit-verify.js');
const app = createApp();
const as = (tok) => Object.fromEntries(['get', 'post', 'patch', 'put', 'delete'].map((m) => [m, (u) => request(app)[m](u).set('Authorization', `Bearer ${tok}`)]));
const cle = () => `t-${Math.random().toString(36).slice(2)}`;
let seller, buyer, admin, sellerId, buyerId, annonces;
const solde = async (id) => (await db.one('SELECT balance FROM credit_wallets WHERE user_id = $1', [id]))?.balance;
const regler = async (key, value) => { await db.query('UPDATE settings SET value = $2 WHERE key = $1', [key, JSON.stringify(value)]); clearSettingsCache(); };
const lancer = (listingId, b) => as(buyer).post('/api/me/ia/negotiations').set('Idempotency-Key', cle()).send({ listingId, budget: b });
const lire = async (id, tok = buyer) => (await as(tok).get(`/api/me/ia/negotiations/${id}`)).body.negotiation;
const finir = (id, tok = buyer) => as(tok).post(`/api/me/ia/negotiations/${id}/decline`);

before(async () => {
  await new Promise((ok) => mock.listen(0, '127.0.0.1', ok));
  await new Promise((ok) => didit.listen(0, '127.0.0.1', ok));
  process.env.ANTHROPIC_API_KEY = 'cle-de-test';
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${mock.address().port}`;
  await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  execSync('node scripts/migrate.js && node scripts/seed.js --demo', { cwd: fileURLToPath(new URL('..', import.meta.url)), env: process.env, stdio: 'ignore' });
  const id = async (phone) => (await db.one('SELECT id FROM users WHERE phone = $1', [phone])).id;
  sellerId = await id('+221700000012'); buyerId = await id('+221700000015');
  seller = signToken({ id: sellerId }); buyer = signToken({ id: buyerId }); admin = signToken({ id: await id('+221700000001') });
  annonces = Object.fromEntries((await db.many(`SELECT l.id, l.price_fcfa p FROM listings l JOIN shops sh ON sh.id = l.shop_id WHERE sh.owner_id = $1 AND l.status = 'active'`, [sellerId])).map((l) => [l.p, l.id]));
  for (const u of [sellerId, buyerId]) await db.query(`INSERT INTO credit_wallets (user_id, balance) VALUES ($1, 5000) ON CONFLICT (user_id) DO UPDATE SET balance = 5000`, [u]);
  await as(buyer).patch('/api/me/smia').send({ daily_credit_cap: 100000 });
  await as(seller).patch('/api/me/smia').send({ daily_credit_cap: 100000 });
});
after(async () => { mock.close(); didit.close(); await db.end(); });

test('règles de prix : le budget et le prix minimum tiennent dans tous les cas', () => {
  for (const prix of [1, 7, 950, 5000, 32000, 120000, 2_450_000]) {
    for (const f of [null, 0.5, 0.8, 0.93, 1, 1.4]) {
      for (const b of [0.4, 0.75, 0.82, 0.95, 1, 1.5]) {
        const minimum = f === null ? null : Math.max(1, Math.round(prix * f));
        const budget = Math.max(1, Math.round(prix * b));
        let demande = prix; let ferme = false; let echanges = 0; let fin = null;
        for (let k = 0; !fin; k++) {
          const a = reponseAcheteur({ demande, ferme, etape: k, prix, budget });
          echanges++;
          if (a.prix) assert.ok(a.prix <= budget, `offre ${a.prix} au-dessus du budget ${budget}`);
          if (a.action !== 'offre') { fin = a; break; }
          const v = reponseVendeur({ offre: a.prix, etape: k, prix, minimum });
          echanges++;
          if (v.prix) assert.ok(v.prix >= Math.min(minimum ?? prix, prix) && v.prix <= prix, `prix ${v.prix} sous le minimum ${minimum}`);
          if (v.action === 'accord' || v.action === 'arret') { fin = v; break; }
          ferme = v.action === 'ferme'; demande = v.prix;
        }
        assert.ok(echanges <= ECHANGES_MAX, `${echanges} échanges`);
        // Un accord possible est toujours trouvé
        const possible = budget >= Math.min(minimum ?? prix, prix);
        assert.equal(fin.action, possible ? 'accord' : 'arret', JSON.stringify({ prix, minimum, budget, fin }));
      }
    }
  }
  assert.equal(offreAcheteur(0, 32000, 30000), 25500); assert.equal(offreVendeur(0, 32000, 26000), 30000);
});

test('recherche : 20 crédits, budget respecté, zone d’abord, jamais ses propres annonces', async () => {
  const avant = await solde(buyerId);
  const titre = (await db.one('SELECT title FROM listings WHERE id = $1', [annonces[32000]])).title;
  const r = await as(buyer).post('/api/me/ia/missions').set('Idempotency-Key', cle()).send({ query: titre, budget: 30000, zone: 'Dakar' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.ok(r.body.mission.results.some((x) => x.id === annonces[32000]));
  assert.ok(r.body.mission.results.every((x) => x.price <= 37500), 'prix négociable jusqu’au budget');
  assert.equal(await solde(buyerId), avant - 20);
  const mien = await as(seller).post('/api/me/ia/missions').set('Idempotency-Key', cle()).send({ query: titre, budget: 90000 });
  assert.ok(!mien.body.mission.results.some((x) => x.id === annonces[32000]));
  assert.equal((await as(buyer).post('/api/me/ia/missions').set('Idempotency-Key', cle()).send({ query: 'x', budget: 0 })).status, 400);
  panne = true;
  assert.equal((await as(buyer).post('/api/me/ia/missions').set('Idempotency-Key', cle()).send({ query: titre, budget: 30000 })).status, 502);
  panne = false;
  assert.equal(await solde(buyerId), avant - 20, 'réponse échouée : rien n’est débité');
});

test('prix minimum : visible du vendeur seul', async () => {
  assert.equal((await as(seller).put(`/api/me/ia/floors/${annonces[32000]}`).send({ floor: 33000 })).status, 400);
  assert.equal((await as(buyer).put(`/api/me/ia/floors/${annonces[32000]}`).send({ floor: 100 })).status, 404);
  assert.equal((await as(seller).put(`/api/me/ia/floors/${annonces[32000]}`).send({ floor: 26500 })).status, 200);
  assert.equal((await as(seller).get('/api/me/ia/floors')).body.items.find((x) => x.id === annonces[32000]).floor_fcfa, 26500);
  assert.equal((await as(buyer).get('/api/me/ia/floors')).body.items.length, 0);
  assert.ok(!/26500|floor/.test(JSON.stringify((await as(buyer).get(`/api/listings/${annonces[32000]}`)).body)));
});

test('deux IA négocient, les deux membres confirment, la commande naît au prix convenu', async () => {
  await as(seller).patch('/api/me/smia').send({ chatbot_enabled: true, chatbot_mode: 'always' });
  const [a0, v0] = [await solde(buyerId), await solde(sellerId)]; envois.length = 0;
  const r = await lancer(annonces[32000], 29000);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  await smia.idle();
  const id = r.body.negotiation.id; const n = await lire(id);
  assert.equal(n.status, 'agreed');
  assert.ok(n.price >= 26500 && n.price <= 29000, `prix ${n.price}`);
  assert.equal(await solde(buyerId), a0 - 60, 'négociation : 60 crédits, une seule fois');
  const reponses = await db.one(`SELECT count(*)::int n FROM ai_calls WHERE user_id = $1 AND feature = 'negotiation' AND credits = 10`, [sellerId]);
  assert.equal(await solde(sellerId), v0 - 10 * reponses.n, 'vendeur : 10 crédits par réponse');
  // Ni le budget ni le prix minimum ne partent chez le modèle, ni chez l'autre membre
  assert.ok(!/29000|29 000|26500|26 500/.test(JSON.stringify(envois)));
  assert.equal(n.budget, 29000);
  const vu = await lire(id, seller);
  assert.equal(vu.budget, undefined); assert.equal(vu.role, 'seller');
  const fil = (await as(seller).get(`/api/conversations/${n.conversationId}`)).body;
  assert.equal(fil.negotiation.id, id); assert.ok(!('budget' in JSON.parse(JSON.stringify(fil.negotiation))));
  const ia = fil.messages.filter((m) => m.kind === 'ai');
  assert.ok(ia.length <= ECHANGES_MAX);
  assert.match(ia.find((m) => m.sender_id === buyerId).body, /je suis Tsena IA/);
  assert.match(ia.find((m) => m.sender_id === sellerId).body, /je suis Tsena IA/);
  // Double accord
  assert.equal((await as(admin).post(`/api/me/ia/negotiations/${id}/agree`).set('Idempotency-Key', cle()).send({})).status, 404);
  assert.equal((await as(buyer).post(`/api/me/ia/negotiations/${id}/agree`).set('Idempotency-Key', cle()).send({})).status, 400, 'remise et paiement demandés');
  const s1 = await as(seller).post(`/api/me/ia/negotiations/${id}/agree`).set('Idempotency-Key', cle()).send({});
  assert.equal(s1.body.status, 'agreed'); assert.equal(s1.body.order, null);
  const b1 = await as(buyer).post(`/api/me/ia/negotiations/${id}/agree`).set('Idempotency-Key', cle()).send({ deliveryMode: 'hand', payMethod: 'cash' });
  assert.equal(b1.body.status, 'confirmed', JSON.stringify(b1.body));
  const o = await db.one('SELECT * FROM orders WHERE id = $1', [b1.body.order.id]);
  assert.equal(o.total_fcfa, n.price); assert.equal(o.status, 'accepted'); assert.equal(o.buyer_id, buyerId);
  assert.equal((await as(buyer).post(`/api/me/ia/negotiations/${id}/agree`).set('Idempotency-Key', cle()).send({ deliveryMode: 'hand', payMethod: 'cash' })).status, 400);
  await as(buyer).post(`/api/orders/${o.id}/status`).send({ status: 'completed' });
});

test('pas d’accord dans le budget, puis refus d’un prix trouvé', async () => {
  await db.query('UPDATE listings SET stock = 5, status = $2 WHERE id = $1', [annonces[32000], 'active']);
  const r = await lancer(annonces[32000], 20000); await smia.idle();
  assert.equal((await lire(r.body.negotiation.id)).status, 'no_deal');
  const corps = (await db.many(`SELECT body FROM messages WHERE conversation_id = $1`, [r.body.negotiation.conversationId])).map((m) => m.body).join('\n');
  assert.ok(!/26 500/.test(corps), 'le prix minimum n’est jamais annoncé');
  const r2 = await lancer(annonces[32000], 32000); await smia.idle();
  assert.equal((await lancer(annonces[32000], 32000)).body.code, 'negotiation_open');
  assert.equal((await finir(r2.body.negotiation.id, seller)).body.status, 'declined');
  assert.equal((await finir(r2.body.negotiation.id)).status, 404);
});

test('phrase douteuse de l’IA : remplacée par une phrase sûre, dans la langue du lecteur', async () => {
  await db.query(`UPDATE users SET language = 'en' WHERE id = $1`, [sellerId]);
  phrase = 'Mon budget est de 31000, voici {prix} sur www.exemple.com';
  const r = await lancer(annonces[32000], 31000); await smia.idle(); phrase = null;
  const n = await lire(r.body.negotiation.id);
  const offre = await db.one(`SELECT body FROM messages WHERE conversation_id = $1 AND sender_id = $2 AND kind = 'ai' AND created_at >= $3 ORDER BY created_at LIMIT 1`, [n.conversationId, buyerId, n.createdAt]);
  assert.match(offre.body, /I can offer 25,500 FCFA/);
  await db.query(`UPDATE users SET language = 'fr' WHERE id = $1`, [sellerId]);
  await finir(n.id);
});

test('le vendeur répond lui-même : l’IA de l’acheteur lit et continue', async () => {
  await as(seller).patch('/api/me/smia').send({ chatbot_enabled: false });
  const r = await lancer(annonces[120000], 110000); await smia.idle();
  const id = r.body.negotiation.id; let n = await lire(id);
  assert.equal(n.status, 'running'); assert.equal(n.turn, 'seller');
  const dire = async (body) => { await as(seller).post(`/api/conversations/${n.conversationId}/messages`).set('Idempotency-Key', cle()).send({ body }); await smia.idle(); n = await lire(id); };
  await dire('Quelle couleur voulez-vous ?');
  assert.equal(n.turn, 'seller', 'question : l’acheteur est prévenu');
  assert.ok(await db.one(`SELECT 1 FROM notifications WHERE user_id = $1 AND title = 'Le Vendeur Vous Répond'`, [buyerId]));
  await dire('Je le laisse à 115 000');
  assert.equal(n.turn, 'seller'); assert.equal(n.status, 'running');
  await dire('Ok, d’accord');
  assert.equal(n.status, 'agreed'); assert.ok(n.price <= 110000);
  await finir(id);
  // L'acheteur reprend la main
  const r2 = await lancer(annonces[120000], 110000); await smia.idle();
  await as(buyer).post(`/api/conversations/${n.conversationId}/messages`).set('Idempotency-Key', cle()).send({ body: 'Je continue moi-même.' });
  assert.equal((await lire(r2.body.negotiation.id)).status, 'stopped');
  // Annonce retirée pendant la négociation, puis tour repris par la tâche de fond
  const r3 = await lancer(annonces[120000], 110000); await smia.idle();
  await db.query(`UPDATE negotiations SET turn = 'buyer', updated_at = now() - interval '5 minutes' WHERE id = $1`, [r3.body.negotiation.id]);
  await db.query(`UPDATE listings SET status = 'paused' WHERE id = $1`, [annonces[120000]]);
  assert.ok((await nego.suivreNegociations()).checked >= 1);
  assert.equal((await lire(r3.body.negotiation.id)).status, 'stopped');
  await db.query(`UPDATE listings SET status = 'active' WHERE id = $1`, [annonces[120000]]);
  // Sept jours sans réponse
  const r4 = await lancer(annonces[120000], 110000); await smia.idle();
  await db.query(`UPDATE negotiations SET updated_at = now() - interval '8 days' WHERE id = $1`, [r4.body.negotiation.id]);
  assert.equal((await nego.suivreNegociations()).closed, 1);
});

test('l’acheteur écrit lui-même à l’IA du vendeur : jamais sous le prix minimum', async () => {
  await as(seller).patch('/api/me/smia').send({ chatbot_enabled: true, chatbot_mode: 'always' });
  await as(seller).put(`/api/me/ia/floors/${annonces[120000]}`).send({ floor: 105000 });
  const c = await as(buyer).post('/api/conversations').send({ listingId: annonces[120000], body: 'Votre meilleur prix ?' });
  await smia.idle(); const cid = c.body.conversation.id;
  const dernier = async () => (await db.one(`SELECT body FROM messages WHERE conversation_id = $1 AND kind = 'ai' ORDER BY created_at DESC LIMIT 1`, [cid])).body;
  assert.match(await dernier(), /115 000 FCFA/);
  const offrir = async (n) => { await as(buyer).post(`/api/conversations/${cid}/messages`).set('Idempotency-Key', cle()).send({ body: `Mon prix : ${n}` }); await smia.idle(); };
  await offrir(90000); assert.match(await dernier(), /110 000 FCFA/);
  await offrir(100000); assert.doesNotMatch(await dernier(), /105 000/);
  await offrir(110000);
  const n = (await as(buyer).get(`/api/conversations/${cid}`)).body.negotiation;
  assert.equal(n.status, 'agreed'); assert.equal(n.price, 110000);
  // Une commande directe ferme la négociation ouverte
  await as(buyer).post('/api/orders').set('Idempotency-Key', cle()).send({ listingId: annonces[120000], deliveryMode: 'hand', payMethod: 'cash' });
  assert.equal((await lire(n.id)).status, 'stopped'); await smia.idle();
});

test('échec au départ : rien n’est créé ni débité ; crédits à zéro et coupure respectés', async () => {
  const avant = await solde(buyerId); const nb = async () => (await db.one('SELECT count(*)::int n FROM negotiations')).n; const n0 = await nb();
  panne = true; assert.equal((await lancer(annonces[32000], 30000)).status, 502); panne = false;
  assert.equal(await solde(buyerId), avant); assert.equal(await nb(), n0);
  await db.query('UPDATE credit_wallets SET balance = 59 WHERE user_id = $1', [buyerId]);
  assert.equal((await lancer(annonces[32000], 30000)).status, 402);
  // Alerte à 20 % du dernier achat, une seule fois
  await db.query('UPDATE credit_wallets SET balance = 815 WHERE user_id = $1', [buyerId]);
  await db.query(`INSERT INTO credit_ledger (user_id, delta, kind, balance_after) VALUES ($1, 4000, 'recharge', 4000)`, [buyerId]);
  for (let i = 0; i < 2; i++) await as(buyer).post('/api/me/ia/missions').set('Idempotency-Key', cle()).send({ query: 'chaussures cuir', budget: 30000 });
  const bas = await db.many(`SELECT body FROM notifications WHERE user_id = $1 AND kind = 'smia_low'`, [buyerId]);
  assert.equal(bas.length, 1); assert.match(bas[0].body, /Il vous reste 795 crédits/);
  await regler('smia_enabled', false);
  assert.equal((await lancer(annonces[32000], 30000)).status, 503);
  await regler('smia_enabled', true);
  const vue = (await as(buyer).get('/api/me/ia')).body;
  assert.deepEqual(vue.costs, { search: 20, negotiation: 60, reply: 10 }); assert.ok(vue.missions.length && vue.negotiations.length && vue.ledger.length);
  assert.equal((await as(buyer).get('/api/me/export')).body.negociations.length > 0, true);
});

// ---------- Identité ----------
let suite = 0;
async function inscrit(prenom = 'Awa', nom = 'Ndiaye') {
  const u = await db.one(`INSERT INTO users (first_name, last_name, phone, password_hash, city, country, consent_at) VALUES ($1,$2,$3,'x','Dakar','SN',now()) RETURNING id`, [prenom, nom, `+2217711100${String(++suite).padStart(2, '0')}`]);
  return { id: u.id, tok: signToken(u) };
}
const deposer = (tok, doc = nette, selfie = nette) => as(tok).post('/api/me/verification').field('docType', 'cni')
  .attach('document', doc, { filename: 'd.jpg', contentType: 'image/jpeg' }).attach('selfie', selfie, { filename: 's.jpg', contentType: 'image/jpeg' });
const etat = (id) => db.one('SELECT v.*, u.verification_status vs FROM verifications v JOIN users u ON u.id = v.user_id WHERE u.id = $1 ORDER BY submitted_at DESC LIMIT 1', [id]);

test('identité : photo floue refusée avant l’envoi, sans clé une personne décide', async () => {
  const u = await inscrit();
  const f = await deposer(u.tok, floue); assert.equal(f.status, 400); assert.equal(f.body.code, 'photo_document');
  assert.equal((await deposer(u.tok, nette, floue)).body.code, 'photo_selfie');
  assert.equal((await deposer(u.tok)).status, 201); await smia.idle();
  const v = await etat(u.id); assert.equal(v.status, 'pending'); assert.equal(v.auto_status, null); assert.equal(controles.length, 0);
  assert.equal((await as(admin).post(`/api/admin/verifications/${v.id}/decision`).send({ decision: 'approved' })).status, 200);
  const d = await etat(u.id); assert.equal(d.vs, 'verified'); assert.equal(d.doc_file, null);
  assert.ok(!fs.existsSync(v.doc_file) || await new Promise((ok) => setTimeout(() => ok(!fs.existsSync(v.doc_file)), 200)));
});

test('identité automatique : accepte, doute, doublon, plafond du mois', async () => {
  process.env.DIDIT_API_KEY = 'cle-de-test'; process.env.DIDIT_BASE_URL = `http://127.0.0.1:${didit.address().port}`;
  const coupe = await inscrit(); await deposer(coupe.tok); await smia.idle(); assert.equal(controles.length, 0, 'coupé tant que l’administrateur ne l’ouvre pas');
  await regler('identity_auto_enabled', true);
  piece = { first_name: 'AWA MARIE', last_name: 'NDIAYE', document_number: '1 234 567' };
  const a = await inscrit(); await deposer(a.tok); await smia.idle();
  let v = await etat(a.id); assert.equal(v.vs, 'verified'); assert.equal(v.auto_status, 'passed'); assert.equal(v.reviewer_id, null);
  assert.match(v.doc_fingerprint, /^[0-9a-f]{64}$/); assert.ok(!JSON.stringify(v).includes('1234567'));
  assert.equal(controles.length, 3); assert.ok(controles.every((c) => c.cle === 'cle-de-test' && /save_api_request"\r\n\r\nfalse/.test(c.corps)));
  // Même pièce pour une autre personne : jamais refusé, une personne décide
  const b = await inscrit(); await deposer(b.tok); await smia.idle(); v = await etat(b.id);
  assert.equal(v.status, 'pending'); assert.equal(v.auto_status, 'doubt'); assert.equal(v.auto_checks.unique, false); assert.ok(v.doc_file);
  piece.document_number = '999'; visage = 'Declined';
  const c = await inscrit(); await deposer(c.tok); await smia.idle(); assert.equal((await etat(c.id)).auto_checks.visage, false); visage = 'Approved';
  const d = await inscrit('Awa', 'Diop'); await deposer(d.tok); await smia.idle(); assert.equal((await etat(d.id)).auto_checks.nom, false);
  const liste = (await as(admin).get('/api/admin/verifications')).body; assert.equal(liste.auto, true); assert.ok(liste.items.some((x) => x.auto_status === 'doubt'));
  // Plafond atteint : le dossier attend, puis reprend
  await regler('budget_verification_fcfa', 0); await regler('budget_sms_fcfa', 0); await regler('budget_ia_fcfa', 0);
  piece.document_number = '555'; const e = await inscrit(); await deposer(e.tok); await smia.idle(); assert.equal((await etat(e.id)).auto_status, 'waiting');
  assert.equal((await reprendreControles()).checked, 0);
  await regler('budget_verification_fcfa', 105000); await regler('budget_sms_fcfa', 50000); await regler('budget_ia_fcfa', 25000);
  assert.ok((await reprendreControles()).checked >= 1); assert.equal((await etat(e.id)).vs, 'verified');
  await regler('identity_auto_enabled', false); delete process.env.DIDIT_API_KEY;
});

test('plafond de dépenses : compté par poste, alerté une fois à 80 % puis à 100 %', async () => {
  const b0 = (await budget()).items.find((x) => x.item === 'sms').count;
  await sendSms('+221770000000', 'Essai'); assert.equal((await budget()).items[0].count, b0, 'en développement, rien ne part');
  const sms = http.createServer((_q, r) => r.end('{}')); await new Promise((ok) => sms.listen(0, '127.0.0.1', ok));
  process.env.SMS_PROVIDER = 'http'; process.env.SMS_HTTP_URL = `http://127.0.0.1:${sms.address().port}`;
  await sendSms('+221770000000', 'Essai'); process.env.SMS_PROVIDER = 'console'; sms.close();
  const b = await budget(); assert.equal(b.items.find((x) => x.item === 'sms').count, b0 + 1); assert.equal(b.total.cap, 200000); assert.ok(b.total.spent >= 20000);
  await regler('cost_sms_fcfa', 41000); await depenser('sms');
  assert.equal((await jobs.sendBudgetAlerts()).sent, 1); assert.equal((await jobs.sendBudgetAlerts()).sent, 0);
  await regler('cost_sms_fcfa', 140000); await depenser('sms');
  assert.equal((await jobs.sendBudgetAlerts()).sent, 2, 'SMS à 100 % et total à 100 %'); await regler('cost_sms_fcfa', 10);
  const note = await db.one(`SELECT body FROM notifications WHERE kind = 'budget' AND body LIKE 'Total%'`); assert.match(note.body, /attendent le mois suivant/);
  assert.equal((await as(admin).get('/api/admin/revenue')).body.budget.items.length, 4);
});

test('note demandée 24 h après la remise, une seule fois, sans SMS', async () => {
  const o = await db.one(`SELECT id FROM orders WHERE status = 'completed' AND review_asked_at IS NULL AND buyer_id = $1`, [buyerId]);
  const sms = (await budget()).items[0].count;
  assert.equal((await jobs.askReviews()).sent, 0);
  await db.query(`UPDATE orders SET completed_at = now() - interval '25 hours' WHERE id = $1`, [o.id]);
  assert.equal((await jobs.askReviews()).sent, 2); assert.equal((await jobs.askReviews()).sent, 0);
  assert.ok(await db.one(`SELECT 1 FROM notifications WHERE user_id = $1 AND body LIKE '%Vos deux notes s’afficheront ensemble.'`, [buyerId]));
  assert.equal((await budget()).items[0].count, sms);
});

test('durées de conservation : compte, annonces, messages, commandes, journal', async () => {
  const u = await inscrit('Fatou', 'Sarr'); await deposer(u.tok); await smia.idle();
  const v = await etat(u.id);
  await db.query(`UPDATE users SET deletion_requested_at = now() - interval '89 days' WHERE id = $1`, [u.id]);
  await db.query('DELETE FROM daily_tasks');
  assert.equal((await jobs.dailyRetention()).comptes, 0); assert.equal((await jobs.dailyRetention()).skipped, true, 'une fois par jour');
  const dans = (j) => new Date(Date.now() + j * 864e5);
  assert.equal((await jobs.dailyRetention({ at: dans(2) })).comptes, 1);
  const x = await db.one('SELECT * FROM users WHERE id = $1', [u.id]); assert.equal(x.status, 'deleted'); assert.ok(!/Fatou|Sarr|\+221/.test(JSON.stringify(x)));
  assert.equal((await as(u.tok).get('/api/me')).status, 401);
  await new Promise((ok) => setTimeout(ok, 150)); assert.ok(!fs.existsSync(v.doc_file));
  // Annonce retirée depuis 90 jours
  const l = await as(seller).post('/api/listings').field('subcategoryId', (await db.one(`SELECT id FROM subcategories LIMIT 1`)).id).field('title', 'Lampe de bureau').field('description', 'Lampe en bois')
    .field('priceFcfa', 3000).field('condition', 'new').field('payMethods', 'cash').attach('photos', nette, { filename: 'p.jpg', contentType: 'image/jpeg' });
  assert.equal(l.status, 201, JSON.stringify(l.body)); await smia.idle();
  const url = (await db.one('SELECT url FROM listing_photos WHERE listing_id = $1', [l.body.id])).url; const f = path.join('/tmp/tsena-test-storage/public', url.slice(7)); assert.ok(fs.existsSync(f));
  await db.query(`UPDATE listings SET status = 'removed', updated_at = now() - interval '91 days' WHERE id = $1`, [l.body.id]);
  await jobs.dailyRetention({ at: dans(3) }); await new Promise((ok) => setTimeout(ok, 150));
  assert.equal((await db.one('SELECT title FROM listings WHERE id = $1', [l.body.id])).title, 'Annonce supprimée'); assert.ok(!fs.existsSync(f));
  // 400 jours : messages ; 3 ans : commandes et avis ; 10 ans : paiements
  await db.query(`UPDATE orders SET status = 'cancelled' WHERE status NOT IN ('completed','declined','cancelled')`);
  await db.query(`UPDATE payments SET status = 'failed' WHERE status = 'pending'`);
  const an = await jobs.dailyRetention({ at: dans(400) }); assert.ok(an.messages > 0); assert.equal(an.commandes, 0); assert.ok(an.identites >= 0);
  const trois = await jobs.dailyRetention({ at: dans(1200) }); assert.ok(trois.commandes > 0); assert.equal((await db.one('SELECT count(*)::int n FROM orders')).n, 0);
  await jobs.dailyRetention({ at: dans(3700) }); assert.equal((await db.one('SELECT count(*)::int n FROM payments')).n, 0);
});

test('journal de l’équipe : supprimé après un an, la chaîne reste vérifiable', async () => {
  const total = (await db.one('SELECT count(*)::int n FROM audit_log')).n; assert.ok(total > 5);
  await assert.rejects(db.query('DELETE FROM audit_log WHERE id = (SELECT min(id) FROM audit_log)'), /ajout seul/);
  assert.equal((await db.one('SELECT purge_audit() n')).n, 0);
  await db.query('TRUNCATE audit_log');
  const ecrire = (age) => db.query(`INSERT INTO audit_log (action, details, created_at) VALUES ('essai', '{}', now() - $1::interval)`, [age]);
  for (const age of ['3 years', '2 years', '13 months', '2 months', '1 day']) await ecrire(age);
  assert.equal((await db.one('SELECT purge_audit() n')).n, 3);
  assert.deepEqual(await verifyAuditChain(), { total: 2, broken: 0, first_broken: null }, 'la suite se rattache à l’empreinte gardée');
  await ecrire('0'); assert.equal((await verifyAuditChain()).broken, 0);
});
