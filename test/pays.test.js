// Marchés étanches par pays, comptes par pays, déménagement et langues. Base dédiée : DATABASE_URL de .env.test.
// Un échec ici bloque la mise en ligne : aucune donnée d'un pays ne doit être visible depuis un autre.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import request from 'supertest';

process.env.STORAGE_DIR = '/tmp/tsena-test-storage';
const { db } = await import('../src/db.js');
const { createApp } = await import('../src/app.js');
const { signToken } = await import('../src/lib/auth.js');
const { clearCountriesCache } = await import('../src/lib/pays.js');
const { move } = await import('../src/lib/credits.js');
const app = createApp();
const call = (method, url, { id, pays, langue, admin, body } = {}) => {
  let q = request(app)[method](url);
  if (id) q = q.set('Authorization', `Bearer ${signToken({ id })}`);
  if (pays) q = q.set('X-Pays', pays);
  if (langue) q = q.set('X-Langue', langue);
  if (admin) q = q.set('X-Admin-Pays', admin);
  return body === undefined ? q : q.send(body);
};
const get = (url, o) => call('get', url, o);
const post = (url, body, o) => call('post', url, { ...o, body });
const hash = await bcrypt.hash('motdepasse1', 4);
const member = async (first, phone, pays, role = 'member') => (await db.one(
  `INSERT INTO users (first_name,last_name,phone,password_hash,verification_status,consent_at,country,role,city) VALUES ($1,'Test',$2,$3,'verified',now(),$4,$5,'Ville') RETURNING id`,
  [first, phone, hash, pays, role])).id;
const openShop = async (owner, name, slug) => {
  const s = await db.one(`INSERT INTO shops (owner_id, slug, name, quarter) VALUES ($1,$2,$3,'Centre') RETURNING *`, [owner, slug, name]);
  await db.query(`INSERT INTO subscriptions (shop_id, kind, amount_fcfa, starts_at, ends_at) VALUES ($1,'trial',0,now(),now() + interval '14 days')`, [s.id]);
  return s;
};
const listing = async (shop, title, price = 5000) => db.one(
  `INSERT INTO listings (shop_id, subcategory_id, title, description, price_fcfa, condition, stock, delivery, pay_methods, status)
   VALUES ($1,(SELECT id FROM subcategories WHERE slug = 'beaute'),$2,'Appelez le 77 000 11 22 ou awa@exemple.sn',$3,'new',5,'{hand}','{cash}','active') RETURNING *`, [shop.id, title, price]);

let awa, moussa, koffi, adminSn, modSn, shopSn, shopCi, annSn, annCi;
before(async () => {
  await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  execSync('node scripts/migrate.js && node scripts/seed.js', { cwd: fileURLToPath(new URL('..', import.meta.url)), env: process.env, stdio: 'ignore' });
  await db.query(`UPDATE countries SET state = 'open' WHERE code = 'CI'`);
  clearCountriesCache();
  awa = await member('Awa', '+221770002001', 'SN'); moussa = await member('Moussa', '+221770002002', 'SN');
  koffi = await member('Koffi', '+2250700002003', 'CI');
  adminSn = await member('Admin', '+221770002009', 'SN', 'admin'); modSn = await member('Mod', '+221770002008', 'SN', 'moderator');
  shopSn = await openShop(awa, 'Boutique Karité', 'boutique-karite'); shopCi = await openShop(koffi, 'Boutique Karité', 'boutique-karite');
  annSn = await listing(shopSn, 'Beurre de karité de Dakar'); annCi = await listing(shopCi, 'Beurre de karité d’Abidjan');
});
after(() => db.end());

test('chaque marché ne montre que ses annonces et ses boutiques', async () => {
  for (const [pays, mine, other] of [['SN', annSn, annCi], ['CI', annCi, annSn]]) {
    const ids = (await get('/api/listings', { pays })).body.items.map((x) => x.id);
    assert.deepEqual(ids, [mine.id]);
    assert.equal((await get(`/api/listings/${mine.id}`, { pays })).status, 200);
    assert.equal((await get(`/api/listings/${other.id}`, { pays })).status, 404);
    const shop = (await get('/api/shops/boutique-karite', { pays })).body.shop;
    assert.equal(shop.id, pays === 'SN' ? shopSn.id : shopCi.id, 'même adresse de boutique, un magasin par pays');
    assert.deepEqual((await get('/api/shops', { pays })).body.items.map((x) => x.id), [shop.id]);
  }
  assert.deepEqual((await get('/api/listings')).body.items.map((x) => x.id), [annSn.id], 'sans pays indiqué : le Sénégal');
});

test('un membre ne peut ni acheter, ni écrire, ni signaler, ni garder une annonce dans un autre pays', async () => {
  for (const pays of [undefined, 'SN', 'CI']) {
    const o = { id: moussa, pays };
    const codes = [
      (await post('/api/conversations', { listingId: annCi.id, body: 'Bonjour' }, o)).status,
      (await post('/api/orders', { listingId: annCi.id, deliveryMode: 'hand', payMethod: 'cash' }, o)).status,
      (await post('/api/reports', { targetType: 'listing', targetId: annCi.id, reason: 'fake' }, o)).status,
      (await post(`/api/me/favorites/${annCi.id}`, {}, o)).status,
      (await get(`/api/members/${koffi}`, o)).status,
    ];
    assert.ok(codes.every((c) => c >= 400 && c < 500), `${pays} : ${codes}`);
  }
  const n = await db.one(`SELECT (SELECT count(*) FROM conversations)::int c, (SELECT count(*) FROM orders)::int o, (SELECT count(*) FROM reports)::int r, (SELECT count(*) FROM favorites)::int f`);
  assert.deepEqual(n, { c: 0, o: 0, r: 0, f: 0 });
});

test('la base refuse elle-même de relier deux pays', async () => {
  const conv = (l, b, s) => db.query('INSERT INTO conversations (listing_id, buyer_id, seller_id) VALUES ($1,$2,$3)', [l, b, s]);
  await assert.rejects(conv(annCi.id, moussa, koffi));
  await assert.rejects(conv(annSn.id, koffi, awa));
  await assert.rejects(db.query('INSERT INTO favorites (user_id, listing_id) VALUES ($1,$2)', [moussa, annCi.id]));
  await assert.rejects(db.query(`INSERT INTO orders (listing_id,buyer_id,seller_id,title_snapshot,unit_price_fcfa,total_fcfa,delivery_mode,pay_method) VALUES ($1,$2,$3,'x',1,1,'hand','cash')`, [annCi.id, moussa, koffi]));
  await assert.rejects(db.query('UPDATE listings SET shop_id = $1 WHERE id = $2', [shopCi.id, annSn.id]), 'une annonce ne change pas de pays');
});

test('dans un autre pays, un membre regarde sans nom ni contact des vendeurs', async () => {
  const o = { id: moussa, pays: 'CI' };
  const list = (await get('/api/listings', o)).body;
  assert.equal(list.away, true); assert.equal(list.items.length, 1);
  const one = (await get(`/api/listings/${annCi.id}`, o)).body;
  for (const text of [JSON.stringify(list), JSON.stringify(one)]) {
    assert.ok(!/Boutique Karité|boutique-karite|Koffi|77 000 11 22|awa@exemple/.test(text), text);
  }
  assert.equal((await get('/api/shops/boutique-karite', o)).status, 404);
  assert.deepEqual((await get('/api/shops', o)).body.items, []);
  assert.equal((await get('/api/me/shop', o)).status, 401, 'aucune action de membre dans un autre pays');
});

test('un second compte s’ouvre avec un numéro du pays, identité déjà vérifiée, et l’on passe de l’un à l’autre', async () => {
  const o = { id: moussa, pays: 'CI' };
  assert.equal((await post('/api/auth/otp', { phone: '77 000 20 02', purpose: 'register' }, o)).status, 400, 'numéro du Sénégal refusé en Côte d’Ivoire');
  const otp = await post('/api/auth/otp', { phone: '07 00 00 20 04', purpose: 'register' }, o);
  assert.equal(otp.status, 200, JSON.stringify(otp.body));
  const body = { phone: '07 00 00 20 04', password: 'motdepasse2', city: 'Abidjan', consent: true, code: otp.body.devCode };
  assert.equal((await post('/api/auth/register', { ...body, city: undefined }, o)).body.code, 'city_required');
  const r = await post('/api/auth/register', body, o);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual([r.body.user.country, r.body.user.firstName, r.body.user.verificationStatus], ['CI', 'Moussa', 'verified']);
  assert.equal((await post('/api/auth/register', { ...body, phone: '07 00 00 20 05' }, o)).body.code, 'account_exists', 'un seul compte par personne et par pays');

  const acc = (await get('/api/me/accounts', { id: moussa })).body.items;
  assert.deepEqual(acc.map((a) => a.country), ['SN', 'CI']);
  assert.ok(!JSON.stringify(acc).includes('+2250700002004'), 'numéro masqué');
  const sw = await post('/api/me/accounts/CI/open', {}, { id: moussa });
  assert.equal(sw.body.user.id, r.body.user.id);
  assert.equal((await post('/api/me/accounts/CI/open', {}, { id: awa })).status, 404, 'le compte d’une autre personne reste fermé');
  assert.equal((await post('/api/conversations', { listingId: annCi.id, body: 'Bonjour' }, { id: r.body.user.id, pays: 'CI' })).status, 201);
});

test('un pays pas encore ouvert n’accepte ni inscription ni déménagement', async () => {
  const r = await post('/api/auth/otp', { phone: '90 11 22 33', purpose: 'register' }, { pays: 'TG', langue: 'en' });
  assert.equal(r.status, 403, JSON.stringify(r.body)); assert.equal(r.body.code, 'country_closed');
  assert.match(r.body.error, /^The market of this country is not open yet: Togo/);
  assert.equal((await post('/api/me/move', { country: 'TG', phone: '90 11 22 33', confirm: true, city: 'Lomé' }, { id: awa })).status, 403);
});

test('déménager : l’identité, les notes, les crédits et les annonces suivent ; les commandes doivent être finies', async () => {
  const conv = await post('/api/orders', { listingId: annSn.id, deliveryMode: 'hand', payMethod: 'cash' }, { id: moussa });
  assert.equal(conv.status, 201, JSON.stringify(conv.body));
  const oid = conv.body.order.id;
  await db.tx((t) => move(t, awa, 700, 'adjust'));
  const phone = '07 00 00 20 06';
  const go = (code, o) => post('/api/me/move', { country: 'CI', phone, code, city: 'Bouaké', confirm: true }, { id: awa, ...o });
  const blocked = await go('000000', { langue: 'en' });
  assert.equal(blocked.body.code, 'open_orders'); assert.match(blocked.body.error, /^You have 1 order/);

  for (const [who, status] of [[awa, 'accepted'], [awa, 'scheduled'], [moussa, 'completed']]) {
    assert.equal((await post(`/api/orders/${oid}/status`, { status, meetingPlace: 'Marché Tilène' }, { id: who })).status, 200, status);
  }
  await post(`/api/orders/${oid}/review`, { rating: 4 }, { id: moussa }); await post(`/api/orders/${oid}/review`, { rating: 5 }, { id: awa });

  const plan = (await get('/api/me/move', { id: awa })).body;
  assert.equal(plan.check.ready, true); assert.equal(plan.check.credits, 700); assert.deepEqual(plan.destinations.map((d) => d.code), ['CI']);
  const otp = await post('/api/auth/otp', { phone, purpose: 'register' }, { id: awa, pays: 'CI' });
  assert.equal((await go(otp.body.devCode === '000000' ? '111111' : '000000')).status, 400, 'code faux refusé');
  const r = await go(otp.body.devCode);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const neu = r.body.user.id;
  assert.deepEqual([r.body.user.country, r.body.user.verificationStatus, r.body.listings, r.body.credits], ['CI', 'verified', 1, 700]);

  // L'ancien compte est fermé, ses annonces ne sont plus en ligne
  assert.equal((await get('/api/me', { id: awa })).status, 401);
  assert.equal((await post('/api/auth/login', { phone: '77 000 20 01', password: 'motdepasse1' }, { pays: 'SN' })).body.code, 'account_moved');
  assert.deepEqual((await get('/api/listings', { pays: 'SN' })).body.items, []);
  // Le nouveau compte garde le mot de passe et les notes, avec leur pays d'origine
  assert.equal((await post('/api/auth/login', { phone, password: 'motdepasse1' }, { pays: 'CI' })).status, 200);
  assert.equal((await get('/api/me', { id: neu })).body.credits, 700);
  const slug = (await get('/api/me/shop', { id: neu })).body.shop.slug;
  assert.notEqual(slug, 'boutique-karite', 'adresse déjà prise à Abidjan');
  const shop = (await get(`/api/shops/${slug}`, { pays: 'CI' })).body;
  assert.equal(shop.shop.rating.count, 1); assert.equal(shop.reviews[0].country, 'SN');
  // Annonce en pause : elle ne revient en ligne qu'avec un prix local
  const l = await db.one('SELECT id, status, price_to_confirm FROM listings WHERE country = $1 AND title = $2', ['CI', annSn.title]);
  assert.deepEqual([l.status, l.price_to_confirm], ['paused', true]);
  const patch = (body) => call('patch', `/api/listings/${l.id}`, { id: neu, body });
  assert.equal((await patch({ status: 'active' })).status, 400);
  assert.equal((await patch({ priceFcfa: 6000, status: 'active' })).status, 200);
  assert.equal((await get('/api/listings', { pays: 'CI' })).body.items.length, 2);
});

test('l’équipe d’un pays ne voit que son pays ; l’administrateur choisit', async () => {
  const see = async (id, admin) => (await get('/api/admin/stats', { id, admin })).body.kpi?.verified_users;
  const count = async (c) => (await db.one(`SELECT count(*)::int n FROM users WHERE country = $1 AND verification_status = 'verified' AND status <> 'moved'`, [c])).n;
  assert.equal(await see(adminSn, 'CI'), await count('CI')); assert.equal(await see(adminSn, 'SN'), await count('SN'));
  for (const url of ['/api/admin/listings', '/api/admin/users', '/api/admin/shops', '/api/admin/reports']) {
    const r = await get(url, { id: modSn, admin: 'CI' });
    if (r.status === 200) assert.ok(!JSON.stringify(r.body).includes('Koffi') && !JSON.stringify(r.body).includes(annCi.id), url);
  }
  assert.equal((await post(`/api/admin/listings/${annCi.id}/remove`, { reason: 'Hors zone' }, { id: modSn, admin: 'CI' })).status >= 400, true);
  assert.equal((await db.one('SELECT status FROM listings WHERE id = $1', [annCi.id])).status, 'active');
  assert.equal((await get('/api/admin/countries', { id: modSn })).status, 403);
});

test('un pays hors zone FCFA ne s’ouvre qu’avec son taux et tous ses tarifs', async () => {
  const patch = (code, body) => call('patch', `/api/admin/countries/${code}`, { id: adminSn, body });
  const list = (await get('/api/admin/countries', { id: adminSn })).body;
  assert.ok(list.items.length > 190);
  assert.equal((await patch('GN', { state: 'open', timezone: 'Africa/Conakry' })).body.code, 'country_incomplete');
  const prices = Object.fromEntries(list.priceKeys.map((k) => [k, k === 'smia_recharge_packs_fcfa' ? [15000, 30000] : 15000]));
  const r = await patch('GN', { state: 'open', timezone: 'Africa/Conakry', fcfaRate: 15, prices });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const pub = (await get('/api/countries')).body;
  assert.ok(Object.hasOwn(pub.items.find((c) => c.code === 'SN').tarifs, 'abonnement'), 'tarifs annoncés aux visiteurs');
  assert.ok(JSON.stringify(pub).includes('"GN"'));
  assert.equal((await patch('GN', { prices: { [list.priceKeys[0]]: null } })).status, 400, 'un pays ouvert garde ses tarifs');
  assert.equal((await patch('GN', { state: 'soon' })).status, 200);
});

test('le français et l’anglais : erreurs, catégories et notifications', async () => {
  const err = async (langue) => (await post('/api/auth/login', { phone: '770002002', password: 'faux' }, { langue })).body.error;
  assert.equal(await err('fr'), 'Numéro ou mot de passe incorrect.'); assert.equal(await err('en'), 'Incorrect number or password.');
  const cats = (await get('/api/categories')).body.items;
  assert.ok(cats.every((c) => c.nameEn && c.subs.every((s) => s.nameEn && s.itemsEn?.length)));
  const notes = async (langue) => (await get('/api/me/notifications', { id: moussa, langue })).body.items.map((n) => `${n.title} ${n.body}`).join('\n');
  assert.match(await notes('fr'), /Avis Ouverts/); assert.match(await notes('en'), /Reviews Unlocked/);
  assert.ok(!/[àâçèéêëîïôûœ]/i.test((await notes('en')).replaceAll('Tilène', '')), await notes('en'));
});
