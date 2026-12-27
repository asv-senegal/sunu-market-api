// Boutiques personnalisées, caractéristiques des annonces et boutiques provisoires
import { fileURLToPath } from 'node:url';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import request from 'supertest';

process.env.STORAGE_DIR = '/tmp/tsena-test-storage';
const { db } = await import('../src/db.js');
const { createApp } = await import('../src/app.js');
const { signToken } = await import('../src/lib/auth.js');
const { BOUTIQUES, creerProvisoires, supprimerProvisoires } = await import('../src/lib/provisoires.js');
const { sendSubscriptionReminders } = await import('../src/lib/jobs.js');
const app = createApp();
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

before(async () => {
  await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  execSync('node scripts/migrate.js && node scripts/seed.js', { cwd: fileURLToPath(new URL('..', import.meta.url)), env: process.env, stdio: 'ignore' });
});
after(() => db.end());

const membre = async (n, role = 'member') => {
  const u = await db.one(`INSERT INTO users (first_name, last_name, phone, password_hash, role, verification_status, consent_at) VALUES ('Test',$1,$2,'x',$3,'verified',now()) RETURNING *`, [`N${n}`, `+22177000000${n}`, role]);
  const tok = signToken(u);
  return { id: u.id, call: (m, url) => request(app)[m](url).set('Authorization', `Bearer ${tok}`) };
};

test('boutique : type, adresse, position, thème et zones', async () => {
  const v = await membre(1);
  const sans = await v.call('post', '/api/me/shop').send({ name: 'Boutique Fixe', kind: 'fixed' });
  assert.equal(sans.body.code, 'address_required');
  const c = await v.call('post', '/api/me/shop').send({ name: 'Boutique Fixe', kind: 'fixed', address: 'Rue 10', region: 'Dakar', commune: 'Médina', quarter: 'Médina' });
  assert.equal(c.status, 201, JSON.stringify(c.body));
  const p = await v.call('patch', '/api/me/shop').send({ position: { lat: 14.68, lng: -17.45 }, theme: { color: '#8C2F5B', template: 'magazine', announcement: 'Bienvenue' }, deliveryZones: [{ zone: 'Dakar', price: 1500, delay: '24 h' }] });
  assert.equal(p.status, 200, JSON.stringify(p.body));
  const s = (await request(app).get('/api/shops/boutique-fixe')).body.shop;
  assert.deepEqual([s.kind, s.lat, s.theme.template, s.delivery_zones[0].price, s.provisional], ['fixed', 14.68, 'magazine', 1500, false]);
  // La position et l'adresse ne vont pas dans le journal
  const log = await db.one(`SELECT details::text d FROM audit_log WHERE action = 'shop.settings' ORDER BY id DESC LIMIT 1`);
  assert.doesNotMatch(log.d, /14\.68/);
  assert.equal((await v.call('patch', '/api/me/shop').send({ theme: { color: 'red;}' } })).status, 400);
  assert.equal((await v.call('patch', '/api/me/shop').send({ theme: { instagram: 'https://instagram.com.piege.net/x' } })).status, 400);
  assert.equal((await v.call('patch', '/api/me/shop').send({ address: '' })).body.code, 'address_required');
  const img = await v.call('post', '/api/me/shop/images').attach('logo', PNG, { filename: 'l.png', contentType: 'image/png' });
  assert.match(img.body.shop.logo, /^\/files\/listings\/.+\.webp$/);
  assert.equal((await request(app).get('/api/shops?map=1')).body.items.length, 1);
  await v.call('patch', '/api/me/shop').send({ position: null });
  assert.equal((await request(app).get('/api/shops?map=1')).body.items.length, 0);
});

test('annonces : caractéristiques et filtres', async () => {
  const v = await membre(2);
  await v.call('post', '/api/me/shop').send({ name: 'Téléphones', kind: 'online', region: 'Dakar', commune: 'Yoff' });
  const sub = await db.one(`SELECT id FROM subcategories WHERE slug = 'telephones'`);
  const poser = (attributes) => v.call('post', '/api/listings').field({ subcategoryId: sub.id, title: 'Téléphone de test', priceFcfa: 1000, condition: 'new', payMethods: 'cash', attributes }).attach('photos', PNG, { filename: 'p.png', contentType: 'image/png' });
  assert.equal((await poser('{"marque":"Tecno","memoire":"128 Go"}')).status, 201);
  assert.equal((await poser('{"Marque <b>":"x"}')).status, 400);
  assert.equal((await poser('pas du json')).status, 400);
  const n = async (q) => (await request(app).get(`/api/listings?${q}`)).body.total;
  assert.equal(await n('attr.marque=Tecno&attr.memoire=128%20Go'), 1);
  assert.equal(await n('attr.marque=Samsung'), 0);
  assert.deepEqual([await n('kind=online&region=Dakar&commune=Yoff'), await n('kind=fixed'), await n('region=Thi%C3%A8s')], [1, 0, 0]);
});

test('boutiques provisoires : visibles, signalées, sans commande, supprimées d’un geste', async () => {
  const vrais = await db.one('SELECT (SELECT count(*)::int FROM users) u, (SELECT count(*)::int FROM shops) s');
  await db.tx((t) => creerProvisoires(t)); await db.tx((t) => creerProvisoires(t));
  const l = (await request(app).get('/api/shops')).body.items.filter((s) => s.provisional);
  assert.equal(l.length, BOUTIQUES.length);
  // Une boutique au moins par catégorie d'articles
  assert.equal(new Set(l.map((s) => s.universe_slug)).size, 11);
  assert.ok((await request(app).get('/api/listings?promo=1')).body.total >= 5);
  const a = await membre(3), item = (await request(app).get('/api/listings?category=artisanat')).body.items[0];
  assert.equal(item.provisional, true);
  assert.equal((await a.call('post', '/api/conversations').send({ listingId: item.id, body: 'Bonjour' })).body.code, 'provisional');
  assert.equal((await a.call('post', '/api/orders').send({ listingId: item.id, quantity: 1, deliveryMode: 'delivery', payMethod: 'cash' })).body.code, 'provisional');
  assert.equal((await request(app).post('/api/auth/login').send({ phone: 'provisoire-1', password: 'x' })).status, 401);
  // Aucun rappel d'abonnement pour un compte fictif
  assert.equal((await sendSubscriptionReminders({ at: new Date(Date.now() + 364 * 864e5) })).sent, 0);
  await a.call('post', `/api/me/favorites/${item.id}`);
  assert.equal((await a.call('post', '/api/admin/provisoires/supprimer')).status, 403);
  const chef = await membre(4, 'admin');
  const stats = (await chef.call('get', '/api/admin/stats')).body;
  assert.match(JSON.stringify(stats), new RegExp(`"provisional_shops":${BOUTIQUES.length}`));
  const r = await chef.call('post', '/api/admin/provisoires/supprimer');
  assert.equal(r.body.removed, BOUTIQUES.length, JSON.stringify(r.body));
  assert.deepEqual(await db.one('SELECT (SELECT count(*)::int - 2 FROM users) u, (SELECT count(*)::int FROM shops) s'), vrais);
  assert.equal(await db.tx((t) => supprimerProvisoires(t)), 0);
});
