// Satici paneli
import { Router } from 'express';
import { db, tx } from '../db.js';
import { Fail, approved, couponCode, fold, image, int, kurus, limit, link, must, slugify, str } from '../lib.js';
import { feature, mod, need } from '../settings.js';
import { carriers, createShipment } from '../cargo.js';
import { acceptReturn, cancelItem, shipPackage } from '../orders.js';
import { notify } from '../messaging.js';
import { priceOf } from '../pricing.js';
import { packageView } from './account.js';
import { score } from './shop.js';
import { seller } from '../team.js';
import { invoiceOn } from '../invoices.js';
import { runBuybox } from '../market.js';
import extra from './sellerextra.js';

const r = Router(); r.use(seller); r.use((req, res, next) => extra(req, res, next));
const id = (req) => must(int(req.params.id, 1), 'Geçersiz kayıt');
const date = (v) => { const d = v ? new Date(v) : null; if (d && Number.isNaN(d.getTime())) throw new Fail('Tarih hatalı'); return d; };
r.get('/me', async (req, res) => {
  const s = req.store, n = await db.one(`SELECT (SELECT COUNT(*) FROM packages k JOIN orders o ON o.id = k.order_id WHERE k.store_id = $1 AND o.status = 'confirmed' AND k.status IN ('new','preparing')) waiting,
    (SELECT COUNT(*) FROM packages k JOIN orders o ON o.id = k.order_id WHERE k.store_id = $1 AND o.status = 'confirmed' AND k.status IN ('new','preparing') AND k.ship_by < now()) late, (SELECT COUNT(*) FROM questions q JOIN products p ON p.id = q.product_id WHERE p.store_id = $1 AND q.answer IS NULL AND NOT q.hidden) questions,
    (SELECT COUNT(*) FROM returns rt JOIN order_items i ON i.id = rt.item_id JOIN packages k ON k.id = i.package_id WHERE k.store_id = $1 AND rt.status IN ('requested','shipped')) returns, (SELECT COUNT(*) FROM products WHERE store_id = $1 AND status = 'approved') live, (SELECT COUNT(*) FROM variants v JOIN products p ON p.id = v.product_id WHERE p.store_id = $1 AND p.status = 'approved' AND v.active AND v.stock <= 3) low,
    (SELECT COALESCE(SUM(amount),0) FROM payouts WHERE store_id = $1 AND status = 'paid') paid, (SELECT COALESCE(SUM(amount),0) FROM payouts WHERE store_id = $1 AND status = 'pending') pending,
    (SELECT COALESCE(SUM(i.seller_amount),0) FROM order_items i JOIN packages k ON k.id = i.package_id JOIN orders o ON o.id = i.order_id WHERE k.store_id = $1 AND o.status = 'confirmed' AND NOT o.test_mode AND i.status = 'active' AND i.payout_id IS NULL) upcoming, (SELECT COALESCE(SUM(store_unread),0) FROM threads WHERE store_id = $1) messages`, [s.id]);
  const days = await db.q("SELECT to_char(d, 'DD.MM') AS day, COALESCE((SELECT SUM(i.net) FROM order_items i JOIN packages k ON k.id = i.package_id JOIN orders o ON o.id = i.order_id WHERE k.store_id = $1 AND o.status = 'confirmed' AND i.status = 'active' AND (o.created_at AT TIME ZONE 'Europe/Istanbul')::date = d::date),0) total FROM generate_series((now() AT TIME ZONE 'Europe/Istanbul')::date - 13, (now() AT TIME ZONE 'Europe/Istanbul')::date, interval '1 day') d", [s.id]);
  const { einvoice, submerchant_key, ...safe } = s; if (req.via) for (const k of ['identity_no', 'iban', 'tax_no', 'legal_name']) delete safe[k];
  if (req.perms && !req.perms.includes('kazanc')) { for (const k of ['paid', 'pending', 'upcoming']) n[k] = null; days.length = 0; }
  res.json({ store: safe, perms: req.perms, invoice_on: invoiceOn(), ...n, days, score: await score(s.id), commission: s.commission ?? Number(mod('satis').komisyon) });
});
r.get('/products', async (req, res) => res.json(await db.q(`SELECT p.*, c.name category, (SELECT json_agg(json_build_object('id', v.id, 'name', v.name, 'barcode', v.barcode, 'price_diff', v.price_diff, 'stock', v.stock) ORDER BY v.id) FROM variants v WHERE v.product_id = p.id AND v.active) variants FROM products p JOIN categories c ON c.id = p.category_id WHERE p.store_id = $1 ${req.query.arsiv ? "AND p.status = 'archived'" : "AND p.status <> 'archived'"} ORDER BY p.id DESC LIMIT 500`, [req.store.id])));

const parseVariants = (list) => {
  const out = (Array.isArray(list) ? list : []).slice(0, 60).map((v) => ({ id: int(v.id, 1), name: str(v.name, 60) || 'Standart', barcode: str(v.barcode, 40) || null, price_diff: v.price_diff === '' || v.price_diff == null ? 0 : int(v.price_diff, -1e8, 1e8), stock: int(v.stock, 0, 20000) }));
  if (!out.length) throw new Fail('En az bir seçenek ve stok girin');
  if (out.some((v) => v.stock === null || v.price_diff === null)) throw new Fail('Stok 0 ile 20.000 arasında olmalı');
  if (new Set(out.map((v) => fold(v.name))).size !== out.length) throw new Fail('Seçenek adları birbirinden farklı olmalı');
  return out;
};
export async function saveProduct(t, storeId, b, old, needReview) {
  const p = { title: must(str(b.title, 160), 'Ürün adı yazın'), brand: str(b.brand, 60), description: str(b.description, 8000), category_id: must((await t.one('SELECT id FROM categories WHERE id = $1', [int(b.category_id, 1)]))?.id, 'Kategori seçin'), price: must(int(b.price, 100, 1e9), 'Fiyat en az 1 TL olmalı'), list_price: b.list_price ? int(b.list_price, 100, 1e9) : null, flash_price: b.flash_price ? int(b.flash_price, 100, 1e9) : null, flash_until: date(b.flash_until), images: JSON.stringify((Array.isArray(b.images) ? b.images : []).map(image).filter(Boolean).slice(0, 8)), specs: JSON.stringify((Array.isArray(b.specs) ? b.specs : []).map((x) => [str(x?.[0], 60), str(x?.[1], 200)]).filter((x) => x[0] && x[1]).slice(0, 40)), ship_days: int(b.ship_days, 1, 15) || 2, vat: [0, 1, 10, 20].includes(Number(b.vat)) && b.vat !== '' && b.vat != null ? Number(b.vat) : 20, free_ship: b.free_ship === true };
  const variants = parseVariants(b.variants);
  if (p.images === '[]') throw new Fail('En az bir ürün resmi ekleyin');
  if (p.flash_price && (p.flash_price >= p.price || !p.flash_until)) throw new Fail('Flaş fiyat normal fiyattan düşük olmalı ve bitiş tarihi girilmeli');
  if (variants.some((v) => (p.flash_price || p.price) + v.price_diff < 100)) throw new Fail('Seçenek fiyatı 1 TL altına düşemez');
  p.search = fold([p.title, p.brand, p.description.slice(0, 1500), ...variants.map((v) => `${v.name} ${v.barcode || ''}`)].join(' ')); p.slug = slugify(p.title);
  // Metin, resim veya kategori degisirse yeniden onay gerekir; fiyat ve stok hemen gecerli olur
  const content = !old || ['title', 'brand', 'description', 'category_id'].some((k) => p[k] !== (old[k] ?? '')) || JSON.stringify(old.images) !== p.images || JSON.stringify(old.specs) !== p.specs;
  // Barkod degisirse urun baska saticinin urunuyle eslesebilir; o da onaydan gecer
  const codes = (l) => l.map((v) => v.barcode || '').filter(Boolean).sort().join(), moved = old && codes(variants) !== codes(await t.q('SELECT barcode FROM variants WHERE product_id = $1 AND active', [old.id]));
  p.status = needReview && (content || moved || old.status !== 'approved') ? 'pending' : 'approved'; p.reject_reason = null;
  const keys = Object.keys(p), vals = keys.map((k) => p[k]);
  const pid = old ? old.id : (await t.one(`INSERT INTO products (store_id, ${keys.join(', ')}) VALUES ($1,${keys.map((_, i) => `$${i + 2}`).join(',')}) RETURNING id`, [storeId, ...vals])).id;
  if (old) await t.q(`UPDATE products SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1`, [pid, ...vals]);
  const kept = [];
  for (const v of variants) {
    const u = v.id && old ? await t.one('UPDATE variants SET name=$3, barcode=$4, price_diff=$5, stock=$6 WHERE id = $1 AND product_id = $2 AND active RETURNING id', [v.id, pid, v.name, v.barcode, v.price_diff, v.stock]) : null;
    kept.push((u || await t.one('INSERT INTO variants (product_id, name, barcode, price_diff, stock) VALUES ($1,$2,$3,$4,$5) RETURNING id', [pid, v.name, v.barcode, v.price_diff, v.stock])).id);
  }
  await t.q('UPDATE variants SET active = false, stock = 0 WHERE product_id = $1 AND NOT (id = ANY($2))', [pid, kept]); // eski siparisler bozulmasin diye silinmez
  return pid;
}
// Barkodlu secenegin satis fiyatini/stogunu ayarlar; tek secenekli urunde ana fiyat degisir
export async function setPrice(t, variantId, price, stock) {
  const v = await t.one('SELECT v.*, p.price, p.flash_price, (SELECT COUNT(*) FROM variants x WHERE x.product_id = p.id AND x.active) n FROM variants v JOIN products p ON p.id = v.product_id WHERE v.id = $1 FOR UPDATE OF v, p', [variantId]); if (!v) return;
  if (stock !== null) await t.q('UPDATE variants SET stock = $2 WHERE id = $1', [v.id, stock]);
  if (price === null) return;
  if (v.n === 1) await t.q('UPDATE products SET price = $2, flash_price = CASE WHEN flash_price >= $2 THEN NULL ELSE flash_price END WHERE id = $1', [v.product_id, price - v.price_diff < 100 ? price : price - v.price_diff]);
  else { if ((v.flash_price || v.price) + price - v.price < 100) throw new Fail('fiyat ana fiyata göre çok düşük'); await t.q('UPDATE variants SET price_diff = $2 WHERE id = $1', [v.id, price - v.price]); }
  if (v.n === 1 && price - v.price_diff < 100) await t.q('UPDATE variants SET price_diff = 0 WHERE id = $1', [v.id]);
}
// Fiyat dusunce ve stok gelince bekleyenlere haber verilir
export async function tell(pid) {
  const p = await db.one("SELECT * FROM products WHERE id = $1 AND status = 'approved'", [pid]); if (!p) return;
  const now = priceOf(p);
  if (feature('favori')) for (const f of await db.q('UPDATE favorites f SET price = $2 FROM (SELECT user_id, price old FROM favorites WHERE product_id = $1 AND price > $2 FOR UPDATE) x WHERE f.product_id = $1 AND f.user_id = x.user_id RETURNING f.user_id', [pid, now])) await notify(db, f.user_id, 'Favorinizin fiyatı düştü', p.title, `/urun/${p.id}/${p.slug}`);
  for (const a of await db.q('DELETE FROM stock_alerts a USING variants v WHERE v.id = a.variant_id AND v.product_id = $1 AND v.stock > 0 AND v.active RETURNING a.user_id', [pid])) await notify(db, a.user_id, 'Beklediğiniz ürün stokta', p.title, `/urun/${p.id}/${p.slug}`);
}
const own = async (req, t = db) => must(await t.one("SELECT * FROM products WHERE id = $1 AND store_id = $2", [id(req), req.store.id]), 'Ürün bulunamadı', 404);
r.post('/products', approved, async (req, res) => { limit(`urun:${req.store.id}`, 200, 60); const pid = await tx((t) => saveProduct(t, req.store.id, req.body || {}, null, feature('urun_onayi'))); runBuybox().catch(() => {}); res.json({ id: pid, pending: feature('urun_onayi') }); });
r.put('/products/:id', approved, async (req, res) => { const pid = await tx(async (t) => saveProduct(t, req.store.id, req.body || {}, await own(req, t), feature('urun_onayi'))); await tell(pid); runBuybox().catch(() => {}); const p = await db.one('SELECT status FROM products WHERE id = $1', [pid]); res.json({ id: pid, pending: p.status === 'pending' }); });
r.post('/products/:id/quick', approved, async (req, res) => {
  const p = await own(req), stock = Array.isArray(req.body?.stock) ? req.body.stock.slice(0, 60) : [], price = req.body?.price ? must(int(req.body.price, 100, 1e9), 'Fiyat hatalı') : p.price;
  if (stock.some((v) => int(v.stock, 0, 20000) === null)) throw new Fail('Stok 0 ile 20.000 arasında olmalı');
  if (p.flash_price && p.flash_price >= price) throw new Fail('Fiyat, flaş fiyattan yüksek olmalı');
  await tx(async (t) => { await t.q('UPDATE products SET price = $2 WHERE id = $1', [p.id, price]); for (const v of stock) await t.q('UPDATE variants SET stock = $3 WHERE id = $1 AND product_id = $2', [int(v.id, 1), p.id, v.stock]); });
  await tell(p.id); runBuybox().catch(() => {}); res.json({ ok: true });
});
r.post('/products/:id/archive', async (req, res) => { const p = await own(req); await db.q('UPDATE products SET status = $2 WHERE id = $1', [p.id, p.status === 'archived' ? (feature('urun_onayi') ? 'pending' : 'approved') : 'archived']); res.json({ ok: true }); });
r.delete('/products/:id', async (req, res) => { const p = await own(req); if (await db.one('SELECT 1 FROM order_items WHERE product_id = $1', [p.id])) throw new Fail('Siparişi olan ürün silinemez, yayından kaldırabilirsiniz'); await db.q('DELETE FROM products WHERE id = $1', [p.id]); res.json({ ok: true }); });
// Toplu ekleme: Excel'den kopyalanan satirlar (tarayici ayristirir)
r.post('/products/import', approved, async (req, res) => {
  limit(`toplu:${req.store.id}`, 10, 60); const rows = Array.isArray(req.body?.rows) ? req.body.rows.slice(0, 200) : [], out = { added: 0, errors: [] }, cats = await db.q('SELECT id, name FROM categories');
  for (const [i, x] of rows.entries()) try {
    const cat = cats.find((c) => fold(c.name) === fold(x.category)); if (!cat) throw new Fail(`kategori bulunamadı: ${str(x.category, 40)}`);
    await tx((t) => saveProduct(t, req.store.id, { ...x, category_id: cat.id, price: kurus(x.price), list_price: kurus(x.list_price), images: ['demo/kutu.svg'], variants: [{ name: 'Standart', barcode: x.barcode, stock: x.stock }] }, null, true)); out.added++;
  } catch (e) { out.errors.push(`${i + 1}. satır: ${e instanceof Fail ? e.message : 'eklenemedi'}`); }
  res.json(out);
});

r.get('/orders', async (req, res) => {
  const rows = await db.q(`SELECT k.*, o.no, o.created_at, o.address, o.test_mode, o.provider, o.gift, o.gift_note, (SELECT json_agg(json_build_object('id', i.id, 'title', i.title, 'variant', i.variant, 'image', i.image, 'qty', i.qty, 'net', i.net, 'seller_amount', i.seller_amount, 'commission', i.commission, 'status', i.status, 'cancel_reason', i.cancel_reason) ORDER BY i.id) FROM order_items i WHERE i.package_id = k.id) items FROM packages k JOIN orders o ON o.id = k.order_id WHERE k.store_id = $1 AND o.status = 'confirmed' ORDER BY (k.status IN ('new','preparing')) DESC, k.id DESC LIMIT 200`, [req.store.id]);
  res.json({ carriers: carriers(), invoice_on: invoiceOn(), rows: rows.map(packageView) });
});
const pack = async (req) => must(await db.one("SELECT k.*, o.no, o.address, o.status order_status FROM packages k JOIN orders o ON o.id = k.order_id WHERE k.id = $1 AND k.store_id = $2 AND o.status = 'confirmed'", [id(req), req.store.id]), 'Paket bulunamadı', 404);
r.post('/packages/:id/prepare', async (req, res) => { const k = await pack(req); await db.q("UPDATE packages SET status = 'preparing' WHERE id = $1 AND status = 'new'", [k.id]); res.json({ ok: true }); });
r.post('/packages/:id/ship', async (req, res) => {
  const k = await pack(req), carrier = str(req.body?.carrier, 20); if (!['new', 'preparing'].includes(k.status)) throw new Fail('Paket zaten kargoda', 409);
  let no = str(req.body?.tracking_no, 40).replace(/\s/g, '');
  if (req.body?.auto === true) { limit(`gonderi:${k.id}`, 3, 60); no = await createShipment(carrier, { ref: `${k.no}-${k.id}`, store: req.store, address: k.address, grams: int(req.body?.grams, 1, 1e5) || 1000 }); }
  await shipPackage(k, { carrier, trackingNo: no }); res.json({ tracking_no: no });
});
r.post('/packages/:id/invoice', async (req, res) => { const k = await pack(req); await db.q('UPDATE packages SET invoice_url = $2 WHERE id = $1', [k.id, must(link(req.body?.url), 'Fatura bağlantısı https:// ile başlamalı')]); res.json({ ok: true }); });
r.post('/items/:id/cancel', async (req, res) => { await cancelItem(id(req), { store: req.store.id }, `Satıcı tedarik edemedi${str(req.body?.reason, 150) ? `: ${str(req.body.reason, 150)}` : ''}`); res.json({ ok: true }); });
r.get('/returns', async (req, res) => res.json(await db.q('SELECT rt.*, i.title, i.variant, i.image, i.qty, i.net, o.no FROM returns rt JOIN order_items i ON i.id = rt.item_id JOIN packages k ON k.id = i.package_id JOIN orders o ON o.id = i.order_id WHERE k.store_id = $1 ORDER BY rt.id DESC LIMIT 200', [req.store.id])));
r.post('/returns/:id/accept', async (req, res) => { await acceptReturn(id(req), req.store.id); res.json({ ok: true }); });
r.post('/returns/:id/reject', async (req, res) => {
  const why = must(str(req.body?.reason, 300), 'Ret nedenini yazın');
  const x = must(await db.one("UPDATE returns rt SET status = 'rejected', reject_reason = $3, closed_at = now() FROM order_items i JOIN packages k ON k.id = i.package_id WHERE rt.id = $1 AND i.id = rt.item_id AND k.store_id = $2 AND rt.status IN ('requested','shipped') RETURNING rt.user_id, i.title", [id(req), req.store.id, why]), 'İade talebi bulunamadı', 404);
  await notify(db, x.user_id, 'İadeniz reddedildi', `${x.title}: ${why}. İtiraz için destek talebi açabilirsiniz.`, '/destek'); res.json({ ok: true });
});
r.get('/questions', async (req, res) => res.json(await db.q('SELECT q.id, q.text, q.answer, q.created_at, p.title, p.id product_id, p.slug FROM questions q JOIN products p ON p.id = q.product_id WHERE p.store_id = $1 AND NOT q.hidden ORDER BY (q.answer IS NULL) DESC, q.id DESC LIMIT 200', [req.store.id])));
r.post('/questions/:id', async (req, res) => { const x = must(await db.one('UPDATE questions q SET answer = $3, answered_at = now() FROM products p WHERE q.id = $1 AND p.id = q.product_id AND p.store_id = $2 RETURNING q.user_id, p.title, p.id, p.slug', [id(req), req.store.id, must(str(req.body?.answer, 1000), 'Cevap yazın')]), 'Soru bulunamadı', 404); await notify(db, x.user_id, 'Sorunuz cevaplandı', x.title, `/urun/${x.id}/${x.slug}`); res.json({ ok: true }); });

export const couponRow = async (b, storeId) => {
  const kind = b.kind === 'percent' ? 'percent' : 'amount', code = couponCode(b.code); if (!/^[A-Z0-9_-]{3,30}$/.test(code)) throw new Fail('Kupon kodu 3-30 harf veya rakam olmalı');
  const value = kind === 'percent' ? int(b.value, 1, 90) : int(b.value, 100, 1e8);
  return must(await db.one('INSERT INTO coupons (code, store_id, kind, value, min_total, max_discount, ends_at, usage_limit, per_user, listed) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (code) DO NOTHING RETURNING id', [code, storeId, kind, must(value, 'İndirim değeri hatalı (yüzde en çok 90)'), int(b.min_total) || 0, int(b.max_discount, 1), date(b.ends_at), int(b.usage_limit, 1), int(b.per_user, 1, 100) || 1, b.listed !== false]), 'Bu kupon kodu kullanılıyor', 409);
};
r.get('/marketing', async (req, res) => res.json({ coupons: await db.q('SELECT * FROM coupons WHERE store_id = $1 ORDER BY id DESC', [req.store.id]), campaigns: await db.q('SELECT * FROM campaigns WHERE store_id = $1 ORDER BY id DESC', [req.store.id]) }));
r.post('/coupons', approved, async (req, res) => { need('kupon'); res.json(await couponRow(req.body || {}, req.store.id)); });
r.post('/coupons/:id/toggle', async (req, res) => { await db.q('UPDATE coupons SET active = NOT active WHERE id = $1 AND store_id = $2', [id(req), req.store.id]); res.json({ ok: true }); });
r.post('/campaigns', approved, async (req, res) => {
  need('kampanya'); const b = req.body || {}, kind = b.kind === 'percent' ? 'percent' : 'buypay', buy = must(int(b.buy, 2, 20), 'Adet 2-20 arası olmalı'), value = kind === 'percent' ? int(b.value, 1, 90) : int(b.value, 1, buy - 1);
  must(value, kind === 'percent' ? 'Yüzde 1-90 arası olmalı' : 'Ödenecek adet, alınan adetten az olmalı');
  await db.q('INSERT INTO campaigns (store_id, name, kind, buy, value, ends_at) VALUES ($1,$2,$3,$4,$5,$6)', [req.store.id, kind === 'percent' ? `${buy} ürün ve üzeri %${value} indirim` : `${buy} al ${value} öde`, kind, buy, value, date(b.ends_at)]); res.json({ ok: true });
});
r.post('/campaigns/:id/toggle', async (req, res) => { await db.q('UPDATE campaigns SET active = NOT active WHERE id = $1 AND store_id = $2', [id(req), req.store.id]); res.json({ ok: true }); });
r.get('/finance', async (req, res) => res.json({ payouts: await db.q('SELECT * FROM payouts WHERE store_id = $1 ORDER BY id DESC LIMIT 100', [req.store.id]), items: await db.q("SELECT o.no, o.created_at, o.test_mode, i.title, i.qty, i.net, i.commission_rate, i.commission, i.ship_share, i.seller_amount, i.status, i.payout_id, k.status pstatus FROM order_items i JOIN packages k ON k.id = i.package_id JOIN orders o ON o.id = i.order_id WHERE k.store_id = $1 AND o.status = 'confirmed' ORDER BY i.id DESC LIMIT 300", [req.store.id]) }));
export default r;
