// Notes dans les deux sens et sessions. Base dédiée : DATABASE_URL de .env.test (vidée à chaque lancement).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import request from 'supertest';

const { db } = await import('../src/db.js');
const { createApp } = await import('../src/app.js');
const { signToken, SESSION_DAYS } = await import('../src/lib/auth.js');
const { config } = await import('../src/config.js');
const app = createApp();
const as = (id) => ({
  get: (u) => request(app).get(u).set('Authorization', `Bearer ${signToken({ id })}`),
  post: (u, body) => request(app).post(u).set('Authorization', `Bearer ${signToken({ id })}`).send(body),
});
const member = async (first, n) => (await db.one(
  `INSERT INTO users (first_name,last_name,phone,password_hash,verification_status,consent_at) VALUES ($1,'Test',$2,$3,'verified',now()) RETURNING id`,
  [first, `+2217700010${n}`, await bcrypt.hash('motdepasse1', 4)])).id;
const order = async () => (await db.one(
  `INSERT INTO orders (buyer_id,seller_id,title_snapshot,unit_price_fcfa,total_fcfa,delivery_mode,pay_method,status)
   VALUES ($1,$2,'Panier',9000,9000,'hand','cash','completed') RETURNING id, ref`, [buyer, seller]));

let seller, buyer, stranger;
before(async () => {
  await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  execSync('node scripts/migrate.js', { cwd: fileURLToPath(new URL('..', import.meta.url)), env: process.env, stdio: 'ignore' });
  seller = await member('Awa', '01'); buyer = await member('Moussa', '02'); stranger = await member('Fatou', '03');
  await db.query(`INSERT INTO shops (owner_id, slug, name) VALUES ($1,'boutique-awa','Boutique Awa')`, [seller]);
});
after(() => db.end());

test('les deux avis s’ouvrent ensemble, chacun dans son rôle', async () => {
  const o = await order();
  assert.match(o.ref, /^TS-\d+$/);
  const first = await as(buyer).post(`/api/orders/${o.id}/review`, { rating: 2, comment: 'Retard' });
  assert.equal(first.status, 201); assert.equal(first.body.opened, false);

  // Le vendeur sait qu'un avis l'attend, sans en voir la note ni le texte
  const before = await as(seller).get(`/api/orders/${o.id}`);
  assert.deepEqual(before.body.theirReview, { locked: true });
  assert.ok(!JSON.stringify(before.body).includes('Retard'));
  assert.equal((await request(app).get('/api/shops/boutique-awa')).body.shop.rating.count, 0, 'note fermée : absente de la vitrine');
  const list = await as(seller).get('/api/reviews');
  assert.equal(list.body.toGive.length, 1); assert.equal(list.body.toGive[0].received, true); assert.equal(list.body.asSeller.items.length, 0);
  assert.equal((await as(seller).get('/api/me/reviews')).body.items.length, 0);
  assert.equal((await as(seller).get('/api/me/export')).body.avis.length, 0, 'l’export ne révèle pas un avis fermé');

  const second = await as(seller).post(`/api/orders/${o.id}/review`, { rating: 5, tags: ['Paiement Rapide'] });
  assert.equal(second.body.opened, true);
  const after = await as(seller).get(`/api/orders/${o.id}`);
  assert.equal(after.body.theirReview.rating, 2); assert.equal(after.body.myReview.rating, 5);
  const shop = (await request(app).get('/api/shops/boutique-awa')).body;
  assert.equal(shop.shop.rating.avg, 2); assert.equal(shop.reviews.length, 1); assert.equal(shop.summary.average, 2);
  const mine = (await as(buyer).get('/api/reviews')).body;
  assert.equal(mine.asBuyer.average, 5); assert.equal(mine.asBuyer.items[0].author, 'Boutique Awa'); assert.equal(mine.asSeller.items.length, 0);
});

test('un avis resté seul s’ouvre après le délai', async () => {
  const o = await order();
  await as(seller).post(`/api/orders/${o.id}/review`, { rating: 1 });
  assert.equal((await as(buyer).get('/api/reviews')).body.asBuyer.items.length, 1);
  await db.query(`UPDATE reviews SET created_at = now() - interval '15 days' WHERE order_id = $1`, [o.id]);
  assert.equal((await as(buyer).get('/api/reviews')).body.asBuyer.items.length, 2);
});

test('le profil d’un acheteur est réservé aux membres qui échangent avec lui', async () => {
  const p = await as(seller).get(`/api/members/${buyer}`);
  assert.equal(p.status, 200); assert.equal(p.body.member.name, 'Moussa T.'); assert.equal(p.body.member.purchases, 2);
  assert.ok(!JSON.stringify(p.body).includes('+221'), 'aucun numéro de téléphone');
  assert.equal((await as(stranger).get(`/api/members/${buyer}`)).status, 404);
  assert.equal((await as(seller).get('/api/members/abc')).status, 404);
  assert.equal((await request(app).get(`/api/members/${buyer}`)).status, 401);
});

test('la session dure 7 jours et se ferme quand le mot de passe change', async () => {
  const t = signToken({ id: buyer }); const { iat, exp } = jwt.decode(t);
  assert.equal(SESSION_DAYS, 7); assert.equal(exp - iat, 7 * 86400);
  const old = jwt.sign({ sub: buyer, iat: iat - 60 }, config.jwtSecret, { expiresIn: '7d' });
  const me = (tok) => request(app).get('/api/me').set('Authorization', `Bearer ${tok}`);
  assert.equal((await me(old)).status, 200);
  const r = await request(app).patch('/api/me/password').set('Authorization', `Bearer ${old}`).send({ current: 'motdepasse1', next: 'motdepasse2' });
  assert.equal(r.status, 200);
  assert.equal((await me(old)).status, 401, 'ancienne session fermée');
  assert.equal((await me(r.body.token)).status, 200, 'session en cours gardée');
  const none = jwt.sign({ sub: buyer }, '', { algorithm: 'none' });
  assert.equal((await me(none)).status, 401, 'jeton sans signature refusé');
});

test('un envoi illisible, trop lourd ou à une adresse inconnue reçoit une réponse claire, sans détail technique', async () => {
  const send = (body) => request(app).post('/api/auth/login').set('Content-Type', 'application/json').send(body);
  const broken = await send('{mal');
  assert.deepEqual([broken.status, broken.body.code], [400, 'bad_json']);
  const heavy = await send(JSON.stringify({ phone: 'a'.repeat(250_000) }));
  assert.deepEqual([heavy.status, heavy.body.code], [413, 'too_large']);
  const unknown = await request(app).get('/inconnu');
  assert.deepEqual([unknown.status, unknown.body.error], [404, 'Adresse inconnue.']);
});

test('inscriptions fermées : aucun numéro enregistré, connexion conservée', async () => {
  process.env.INSCRIPTIONS_FERMEES = '1';
  try {
    const otp = await request(app).post('/api/auth/otp').send({ phone: '770001099', purpose: 'register' });
    assert.equal(otp.status, 403); assert.equal(otp.body.code, 'registration_closed');
    assert.equal((await request(app).post('/api/auth/register').send({})).status, 403);
    assert.equal((await db.one(`SELECT count(*)::int n FROM sms_codes WHERE phone = '+221770001099'`)).n, 0);
    assert.equal((await request(app).post('/api/auth/login').send({ phone: '770001001', password: 'motdepasse1' })).status, 200);
  } finally { delete process.env.INSCRIPTIONS_FERMEES; }
});
