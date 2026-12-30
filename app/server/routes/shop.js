// Herkese acik vitrin
import crypto from 'node:crypto';
import { Router } from 'express';
import { db } from '../db.js';
import { Fail, auth, fold, int, ip, kurus, limit, must, sha, str } from '../lib.js';
import { MODULES, feature, look, mod, need } from '../settings.js';
import { carriers } from '../cargo.js';
import { providers } from '../orders.js';
import { flashOn, priceOf } from '../pricing.js';
import { notify } from '../messaging.js';
import { AD_OK, AD_ORDER, BOUGHT, currencies } from '../market.js';
import { socials } from './social.js';

const r = Router();
const LIVE = "p.status = 'approved' AND s.status = 'approved' AND NOT s.vacation";
const PRICE = '(CASE WHEN p.flash_price IS NOT NULL AND p.flash_until > now() THEN p.flash_price ELSE p.price END)';
const COLS = `p.id, p.slug, p.title, p.brand, p.price, p.list_price, p.flash_price, p.flash_until, p.images, p.rating, p.rating_count, p.sold, p.free_ship, p.ship_days, s.name store, s.slug store_slug, (SELECT COALESCE(SUM(stock),0) FROM variants v WHERE v.product_id = p.id AND v.active) stock`;
export const card = (p) => { const f = flashOn(p), old = f ? p.price : p.list_price; return { id: p.id, slug: p.slug, title: p.title, brand: p.brand, price: priceOf(p), old: old > priceOf(p) ? old : null, flash: f ? p.flash_until : null, image: p.images[0] || '', image2: p.images[1] || '', rating: p.rating, rating_count: p.rating_count, sold: p.sold, free_ship: p.free_ship, fast: p.ship_days <= 1, store: p.store, store_slug: p.store_slug, stock: p.stock }; };
export const cards = async (where, params, order = 'p.id DESC', limitN = 12) => (await db.q(`SELECT ${COLS} FROM products p JOIN stores s ON s.id = p.store_id WHERE ${LIVE} AND ${where} ORDER BY ${order} LIMIT ${limitN}`, params)).map(card);
const SORT = { yeni: 'p.id DESC', ucuz: `${PRICE}, p.id`, pahali: `${PRICE} DESC, p.id`, satan: 'p.sold DESC, p.id DESC', puan: 'p.rating DESC, p.rating_count DESC, p.id DESC', onerilen: 'p.featured DESC, (p.sold * 3 + p.rating_count * 2 + p.views * 0.05) DESC, p.id DESC' };

// Kimlik tutulmaz: adres ve tarayici, gune ozel anahtarla ozetlenir
const today = () => new Date().toLocaleDateString('sv', { timeZone: 'Europe/Istanbul' });
function countVisit(req) {
  const ua = req.get('user-agent') || ''; if (req.user?.role === 'admin' || !ua || /bot|crawl|spider|Headless|HealthCheck|Lighthouse/i.test(ua) || /^admin\./.test(req.hostname)) return;
  const day = today(); db.q('INSERT INTO visitors VALUES ($1,$2) ON CONFLICT DO NOTHING', [day, sha(`${process.env.ADMIN_KEY}:${day}:${ip(req)}:${ua}`).slice(0, 20)]).catch(() => {});
}
function countSearch(req, q, results) {
  try { limit(`arama:${ip(req)}`, 60, 10); } catch { return; }
  db.q('INSERT INTO searches VALUES ($1,$2,1,$3) ON CONFLICT (q, day) DO UPDATE SET n = searches.n + 1, results = excluded.results', [q, today(), results]).catch(() => {});
}
r.get('/config', async (req, res) => {
  countVisit(req);
  const g = mod('genel'), o = mod('ozellikler');
  res.json({ name: g.ad, slogan: g.slogan, email: g.eposta, phone: g.telefon, features: Object.fromEntries(MODULES.ozellikler.fields.map((f) => [f.key, o[f.key] === true])), free_from: kurus(mod('satis').bedava) || 0, return_days: Number(mod('satis').iade_gun) || 14,
    categories: await db.q('SELECT id, parent_id, name, slug FROM categories ORDER BY sort, name'), banners: await db.q('SELECT id, title, text, image, link, color FROM banners WHERE active ORDER BY sort, id'), pages: await db.q('SELECT slug, title FROM pages ORDER BY title'), langs: feature('diller') ? String(mod('diller').acik).toLowerCase().split(/[\s,]+/).filter((x) => /^[a-z]{2}$/.test(x) && x !== 'tr') : [], currencies: currencies(), map: { url: mod('harita').url, by: mod('harita').kaynak }, socials: socials(), saved_cards: feature('kayitli_kart') && mod('iyzico').on, wrap_fee: feature('hediye_paketi') ? kurus(mod('hediye').ucret) || 0 : null, providers: providers(), carriers: carriers().map(({ key, name }) => ({ key, name })), look: look() });
});
r.get('/home', async (_req, res) => res.json({
  flash: feature('flas') ? await cards('p.flash_price IS NOT NULL AND p.flash_until > now()', [], 'p.flash_until', 12) : [],
  ads: feature('reklam') ? (await cards(AD_OK, [], AD_ORDER, 6)).map((p) => ({ ...p, ad: true })) : [],
  popular: await cards('p.buybox', [], SORT.onerilen, 12), fresh: await cards('p.buybox', [], SORT.yeni, 12), deals: await cards(`p.buybox AND p.list_price > ${PRICE}`, [], `(p.list_price - ${PRICE})::real / p.list_price DESC`, 12),
  stores: await db.q("SELECT s.name, s.slug, s.logo, (SELECT COUNT(*) FROM products p WHERE p.store_id = s.id AND p.status = 'approved') products FROM stores s WHERE s.status = 'approved' AND NOT s.vacation ORDER BY products DESC LIMIT 8"),
  coupons: feature('kupon') ? await db.q("SELECT c.code, c.kind, c.value, c.min_total, c.ends_at, s.name store, s.slug store_slug FROM coupons c LEFT JOIN stores s ON s.id = c.store_id WHERE c.active AND c.listed AND (c.ends_at IS NULL OR c.ends_at > now()) AND (c.usage_limit IS NULL OR c.used < c.usage_limit) ORDER BY c.id DESC LIMIT 12") : [],
}));
r.get('/products', async (req, res) => {
  const q = req.query, w = ['true'], p = [], add = (sql, v) => { p.push(v); w.push(sql.replaceAll('?', `$${p.length}`)); };
  for (const word of fold(str(q.q, 100)).split(/\s+/).filter(Boolean).slice(0, 6)) add("p.search LIKE '%' || ? || '%'", word.replace(/[%_\\]/g, ''));
  if (q.ids) add('p.id = ANY(?)', str(q.ids, 400).split(',').map(Number).filter(Number.isInteger).slice(0, 40));
  if (q.kategori) add('p.category_id IN (WITH RECURSIVE t AS (SELECT id FROM categories WHERE slug = ? UNION ALL SELECT c.id FROM categories c JOIN t ON c.parent_id = t.id) SELECT id FROM t)', str(q.kategori, 100));
  if (q.magaza) add('s.slug = ?', str(q.magaza, 100)); else if (!q.ids) w.push('p.buybox'); // ayni urunun en iyi teklifi
  const facetWhere = w.join(' AND '), facetParams = [...p];
  if (q.marka) add('p.brand = ANY(?)', str(q.marka, 600).split('|'));
  if (int(q.min, 1)) add(`${PRICE} >= ?`, int(q.min, 1) * 100);
  if (int(q.max, 1)) add(`${PRICE} <= ?`, int(q.max, 1, 1e7) * 100);
  if (int(q.puan, 1, 5)) add('p.rating >= ?', int(q.puan, 1, 5));
  if (q.kargo) w.push('p.free_ship'); if (q.hizli) w.push('p.ship_days <= 1');
  if (q.stok) w.push('EXISTS (SELECT 1 FROM variants v WHERE v.product_id = p.id AND v.active AND v.stock > 0)');
  if (q.flas) w.push('p.flash_price IS NOT NULL AND p.flash_until > now()'); if (q.indirim) w.push(`p.list_price > ${PRICE}`);
  const page = int(q.sayfa, 1, 200) || 1, order = SORT[Object.hasOwn(SORT, str(q.sirala)) ? q.sirala : 'onerilen'], from = `FROM products p JOIN stores s ON s.id = p.store_id WHERE ${LIVE} AND `;
  const [rows, total, brands] = await Promise.all([db.q(`SELECT ${COLS} ${from} ${w.join(' AND ')} ORDER BY ${order} LIMIT 24 OFFSET ${(page - 1) * 24}`, p), db.one(`SELECT COUNT(*) n ${from} ${w.join(' AND ')}`, p), db.q(`SELECT p.brand name, COUNT(*) n ${from} ${facetWhere} AND p.brand <> '' GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 30`, facetParams)]);
  const ads = feature('reklam') && page === 1 && !q.magaza && !q.ids ? (await cards(`${w.filter((x) => x !== 'p.buybox').join(' AND ')} AND ${AD_OK}`, p, AD_ORDER, 3)).map((x) => ({ ...x, ad: true })) : [];
  if (ads.length) db.q('UPDATE ads SET views = views + 1 WHERE product_id = ANY($1)', [ads.map((x) => x.id)]).catch(() => {});
  const word = fold(str(q.q, 60)); if (word.length > 1 && page === 1 && !q.marka && !q.min && !q.max && req.user?.role !== 'admin') countSearch(req, word, total.n);
  res.json({ ads, items: rows.map(card), total: total.n, pages: Math.ceil(total.n / 24), page, brands });
});
r.get('/suggest', async (req, res) => {
  const s = fold(str(req.query.q, 60)).replace(/[%_\\]/g, ''); if (s.length < 2) return res.json({ products: [], categories: [], stores: [] });
  const cats = (await db.q('SELECT name, slug FROM categories')).filter((c) => fold(c.name).includes(s)).slice(0, 4);
  res.json({ products: await db.q(`SELECT p.id, p.slug, p.title FROM products p JOIN stores s ON s.id = p.store_id WHERE ${LIVE} AND p.search LIKE '%' || $1 || '%' ORDER BY p.sold DESC LIMIT 6`, [s]), categories: cats, stores: (await db.q("SELECT name, slug FROM stores WHERE status = 'approved'")).filter((x) => fold(x.name).includes(s)).slice(0, 3) });
});
export const score = async (id) => {
  const x = await db.one(`SELECT (SELECT AVG(rv.rating) FROM reviews rv JOIN products p ON p.id = rv.product_id WHERE p.store_id = $1 AND NOT rv.hidden) rating, COUNT(*) FILTER (WHERE k.shipped_at IS NOT NULL) shipped, COUNT(*) FILTER (WHERE k.shipped_at > k.ship_by OR (k.shipped_at IS NULL AND k.status IN ('new','preparing') AND k.ship_by < now())) late FROM packages k JOIN orders o ON o.id = k.order_id WHERE k.store_id = $1 AND o.status = 'confirmed' AND o.created_at > now() - interval '90 days'`, [id]);
  if (!x.rating && !x.shipped) return null; // yeni magaza
  return Math.max(0, Math.round(((x.rating ? Number(x.rating) * 2 : 8) - (x.shipped + x.late ? Math.min(3, (x.late / Math.max(1, x.shipped)) * 5) : 0)) * 10) / 10);
};
r.get('/products/:id', async (req, res) => {
  const p = must(await db.one(`SELECT p.*, s.name store, s.slug store_slug, s.vacation, s.status store_status, s.user_id owner, c.name category, c.slug category_slug, pc.name parent, pc.slug parent_slug FROM products p JOIN stores s ON s.id = p.store_id JOIN categories c ON c.id = p.category_id LEFT JOIN categories pc ON pc.id = c.parent_id WHERE p.id = $1`, [int(req.params.id, 1)]), 'Ürün bulunamadı', 404);
  const own = req.user && (req.user.role === 'admin' || req.user.id === p.owner);
  if ((p.status !== 'approved' || p.store_status !== 'approved') && !own) throw new Fail('Ürün bulunamadı', 404);
  if (!own) db.q('UPDATE products SET views = views + 1 WHERE id = $1', [p.id]).catch(() => {});
  if (req.user && feature('oneri')) db.q('INSERT INTO user_views VALUES ($1,$2) ON CONFLICT (user_id, product_id) DO UPDATE SET at = now()', [req.user.id, p.id]).catch(() => {});
  const variants = await db.q('SELECT id, name, price_diff, stock, barcode FROM variants WHERE product_id = $1 AND active ORDER BY id', [p.id]), codes = variants.map((v) => v.barcode).filter(Boolean);
  const [reviews, spread, questions, others, similar, camps, coupons, mine, bought] = await Promise.all([
    feature('yorum') ? db.q("SELECT rv.id, rv.rating, rv.text, rv.images, rv.created_at, left(u.name,1) || '***' who FROM reviews rv JOIN users u ON u.id = rv.user_id WHERE rv.product_id = $1 AND NOT rv.hidden ORDER BY rv.id DESC LIMIT 50", [p.id]) : [],
    db.q('SELECT rating, COUNT(*) n FROM reviews WHERE product_id = $1 AND NOT hidden GROUP BY 1', [p.id]),
    feature('soru') ? db.q('SELECT id, text, answer, answered_at, created_at FROM questions WHERE product_id = $1 AND answer IS NOT NULL AND NOT hidden ORDER BY id DESC LIMIT 30', [p.id]) : [],
    codes.length ? cards('p.id <> $1 AND p.category_id = $3 AND EXISTS (SELECT 1 FROM variants v WHERE v.product_id = p.id AND v.active AND v.barcode = ANY($2) AND v.stock > 0)', [p.id, codes, p.category_id], `p.buybox DESC, ${PRICE}`, 6) : [],
    cards('p.id <> $1 AND p.category_id = $2 AND p.buybox', [p.id, p.category_id], SORT.onerilen, 8),
    feature('kampanya') ? db.q('SELECT name FROM campaigns WHERE store_id = $1 AND active AND (ends_at IS NULL OR ends_at > now())', [p.store_id]) : [],
    feature('kupon') ? db.q('SELECT code, kind, value, min_total FROM coupons WHERE store_id = $1 AND active AND listed AND (ends_at IS NULL OR ends_at > now()) AND (usage_limit IS NULL OR used < usage_limit)', [p.store_id]) : [],
    req.user ? db.one('SELECT EXISTS (SELECT 1 FROM favorites WHERE user_id = $1 AND product_id = $2) fav, EXISTS (SELECT 1 FROM follows WHERE user_id = $1 AND store_id = $3) follow', [req.user.id, p.id, p.store_id]) : {}, feature('oneri') ? cards(`p.buybox AND ${BOUGHT}`, [p.id], 'p.sold DESC', 8) : []]);
  const c = card({ ...p, stock: variants.reduce((a, v) => a + v.stock, 0) });
  res.json({ ...c, status: p.status, images: p.images, description: p.description, specs: p.specs, category: p.category, category_slug: p.category_slug, parent: p.parent, parent_slug: p.parent_slug, ship_days: p.ship_days, vacation: p.vacation, store_id: p.store_id, store_score: await score(p.store_id), variants: variants.map(({ barcode, stock, ...v }) => ({ ...v, stock: Math.min(stock, 20), low: stock > 0 && stock <= 5 })), reviews, spread, questions, others, similar, bought, best: feature('buybox') && !p.buybox ? others.find((x) => x.stock > 0) || null : null, campaigns: camps.map((x) => x.name), coupons, ...mine });
});
r.get('/stores/:slug', async (req, res) => {
  const s = must(await db.one("SELECT id, name, slug, about, logo, city, vacation, created_at, legal_name, kind, (SELECT COUNT(*) FROM follows f WHERE f.store_id = s.id) followers FROM stores s WHERE slug = $1 AND status = 'approved'", [str(req.params.slug, 100)]), 'Mağaza bulunamadı', 404);
  res.json({ ...s, legal_name: s.kind === 'PERSONAL' ? null : s.legal_name, score: await score(s.id), follow: !!(req.user && await db.one('SELECT 1 FROM follows WHERE user_id = $1 AND store_id = $2', [req.user.id, s.id])) });
});
r.post('/questions', auth, async (req, res) => {
  need('soru'); limit(`soru:${req.user.id}`, 10, 60);
  const text = must(str(req.body?.text, 500), 'Sorunuzu yazın'), p = must(await db.one("SELECT p.id, p.title, s.user_id FROM products p JOIN stores s ON s.id = p.store_id WHERE p.id = $1 AND p.status = 'approved'", [int(req.body?.product_id, 1)]), 'Ürün bulunamadı', 404);
  await db.q('INSERT INTO questions (product_id, user_id, text) VALUES ($1,$2,$3)', [p.id, req.user.id, text]);
  await notify(db, p.user_id, 'Yeni müşteri sorusu', `${p.title}: ${text}`, '/satici/sorular'); res.json({ ok: true });
});
r.get('/pages/:slug', async (req, res) => res.json(must(await db.one('SELECT * FROM pages WHERE slug = $1', [str(req.params.slug, 60)]), 'Sayfa bulunamadı', 404)));
r.get('/collections/:id', async (req, res) => {
  need('koleksiyon');
  const c = must(await db.one('SELECT id, name FROM collections WHERE id = $1 AND (public OR user_id = $2)', [int(req.params.id, 1), req.user?.id ?? 0]), 'Koleksiyon bulunamadı', 404);
  res.json({ ...c, items: await cards('p.id IN (SELECT product_id FROM collection_items WHERE collection_id = $1)', [c.id], 'p.id DESC', 60) });
});
const MAGIC = [['image/jpeg', (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff], ['image/png', (b) => b.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'], ['image/webp', (b) => b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP']];
r.post('/upload', auth, async (req, res) => {
  limit(`resim:${req.user.id}`, 80, 60);
  const b = Buffer.from(String(req.body?.data || '').replace(/^data:[^,]*,/, ''), 'base64'), type = MAGIC.find(([, f]) => f(b))?.[0];
  if (!type || b.length > 2e6) throw new Fail('JPG, PNG veya WEBP resim seçin (en çok 2 MB)');
  const id = crypto.createHash('sha256').update(b).digest('hex').slice(0, 24);
  await db.q('INSERT INTO images (id, type, data, user_id) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [id, type, b, req.user.id]);
  res.json({ url: `api/img/${id}` });
});
r.get('/img/:id', async (req, res) => {
  const i = /^[a-f0-9]{24}$/.test(req.params.id) && await db.one('SELECT type, data FROM images WHERE id = $1', [req.params.id]);
  if (!i) throw new Fail('Resim yok', 404);
  res.set({ 'Content-Type': i.type, 'Cache-Control': 'public, max-age=31536000, immutable', 'Content-Security-Policy': "default-src 'none'" }).send(i.data);
});
export default r;
