// Yonetici: siparis ve urun listeleri, ayrintilari, toplu islemler
import { Router } from 'express';
import { db, tx } from '../db.js';
import { Fail, audit, fold, int, isDay, limit, must, phone, str } from '../lib.js';
import { PROVIDERS } from '../orders.js';
import { notify } from '../messaging.js';
import { runBuybox } from '../market.js';
import { invoicePdf } from '../invoices.js';
import { packageView } from './account.js';
import { saveProduct } from './seller.js';
import { sendPdf } from './extra.js';

export const id = (req) => must(int(req.params.id, 1), 'Geçersiz kayıt'), ok = (res) => res.json({ ok: true }), found = (x) => must(x, 'Kayıt bulunamadı', 404);
export const clean = (v) => str(v, 60).replace(/[%_\\]/g, '');
// Suzgec + sayfalama. hepsi=1 disa aktarma icindir.
export function filters() { const w = ['true'], p = []; return { w, p, add: (sql, v) => { p.push(v); w.push(sql.replaceAll('?', `$${p.length}`)); } }; }
export async function paged(req, f, cols, from, order, map = (x) => x) {
  const all = req.query.hepsi === '1', size = all ? 10000 : 40, page = all ? 1 : int(req.query.sayfa, 1, 100000) || 1, where = f.w.join(' AND ');
  const [rows, n] = await Promise.all([db.q(`SELECT ${cols} FROM ${from} WHERE ${where} ORDER BY ${order} LIMIT ${size} OFFSET ${(page - 1) * size}`, f.p), db.one(`SELECT COUNT(*) n FROM ${from} WHERE ${where}`, f.p)]);
  return { rows: rows.map(map), total: n.n, page, pages: Math.max(1, Math.ceil(n.n / size)) };
}
const DAY = (c) => `(${c} AT TIME ZONE 'Europe/Istanbul')::date`;
export const dates = (req, f, c) => { for (const [k, op] of [['bas', '>='], ['bit', '<=']]) if (isDay(req.query[k])) f.add(`${DAY(c)} ${op} ?`, req.query[k]); };
const r = Router();

r.get('/orders', async (req, res) => {
  const f = filters(), q = req.query, s = clean(q.q);
  if (['pending', 'confirmed', 'cancelled'].includes(q.durum)) f.add('o.status = ?', q.durum);
  if (['new', 'preparing', 'shipped', 'delivered', 'cancelled'].includes(q.paket)) f.add("o.status = 'confirmed' AND EXISTS (SELECT 1 FROM packages k WHERE k.order_id = o.id AND k.status = ?)", q.paket);
  if (q.paket === 'bekleyen') f.w.push("o.status = 'confirmed' AND EXISTS (SELECT 1 FROM packages k WHERE k.order_id = o.id AND k.status IN ('new','preparing'))");
  if (q.paket === 'geciken') f.w.push("o.status = 'confirmed' AND EXISTS (SELECT 1 FROM packages k WHERE k.order_id = o.id AND k.status IN ('new','preparing') AND k.ship_by < now())");
  if (q.paket === 'iade') f.w.push("EXISTS (SELECT 1 FROM returns rt JOIN order_items i ON i.id = rt.item_id WHERE i.order_id = o.id AND rt.status IN ('requested','shipped'))");
  if (str(q.odeme, 20)) f.add('o.provider = ?', str(q.odeme, 20)); if (int(q.magaza, 1)) f.add('EXISTS (SELECT 1 FROM packages k WHERE k.order_id = o.id AND k.store_id = ?)', int(q.magaza, 1)); if (int(q.uye, 1)) f.add('o.user_id = ?', int(q.uye, 1));
  if (s) f.add("(o.no ILIKE '%' || ? || '%' OR u.email ILIKE '%' || ? || '%' OR u.name ILIKE '%' || ? || '%' OR o.address->>'name' ILIKE '%' || ? || '%' OR o.address->>'phone' LIKE '%' || ? || '%' OR EXISTS (SELECT 1 FROM packages k WHERE k.order_id = o.id AND k.tracking_no = ?))", s);
  dates(req, f, 'o.created_at');
  const order = { eski: 'o.id', tutar: 'o.total DESC, o.id DESC' }[q.sirala] || 'o.id DESC';
  res.json({ ...(await paged(req, f, "o.id, o.no, o.status, o.provider, o.total, o.wallet, o.test_mode, o.pay_ref, o.created_at, u.name, u.email, o.address->>'city' city, o.extra->>'type' extra, (SELECT COUNT(*) FROM order_notes n WHERE n.order_id = o.id) notes, COALESCE((SELECT json_agg(DISTINCT k.status) FROM packages k WHERE k.order_id = o.id), '[]') packages", 'orders o JOIN users u ON u.id = o.user_id', order, (o) => ({ ...o, provider: PROVIDERS[o.provider] || 'Cüzdan', havale: o.provider === 'havale' }))), providers: PROVIDERS });
});
r.get('/orders/:id', async (req, res) => {
  const o = found(await db.one('SELECT o.*, u.name, u.email, u.phone, c.code coupon, (SELECT COUNT(*) FROM orders x WHERE x.user_id = o.user_id AND x.status = \'confirmed\') user_orders FROM orders o JOIN users u ON u.id = o.user_id LEFT JOIN coupons c ON c.id = o.coupon_id WHERE o.id = $1', [id(req)]));
  const [items, returns, packs, refunds, notes] = await Promise.all([
    db.q('SELECT * FROM order_items WHERE order_id = $1 ORDER BY id', [o.id]), db.q('SELECT rt.* FROM returns rt JOIN order_items i ON i.id = rt.item_id WHERE i.order_id = $1 ORDER BY rt.id', [o.id]),
    db.q('SELECT k.*, s.name store FROM packages k JOIN stores s ON s.id = k.store_id WHERE k.order_id = $1 ORDER BY k.id', [o.id]), db.q('SELECT rf.* FROM refunds rf JOIN order_items i ON i.id = rf.item_id WHERE i.order_id = $1 ORDER BY rf.id', [o.id]),
    db.q('SELECT n.id, n.text, n.created_at, u.name FROM order_notes n LEFT JOIN users u ON u.id = n.user_id WHERE n.order_id = $1 ORDER BY n.id', [o.id])]);
  const ev = [[o.created_at, 'Sipariş verildi'], [o.paid_at, 'Ödeme alındı']];
  for (const k of packs) ev.push([k.shipped_at, `${k.store} kargoya verdi`], [k.delivered_at, `${k.store} paketi teslim edildi`]);
  for (const x of returns) ev.push([x.created_at, `İade istendi: ${x.reason}`], [x.closed_at, x.status === 'accepted' ? 'İade kabul edildi' : 'İade reddedildi']);
  for (const x of refunds) ev.push([x.created_at, 'Para iadesi başlatıldı']);
  const { pay_token, ...rest } = o;
  res.json({ ...rest, provider_name: PROVIDERS[o.provider] || 'Cüzdan', notes, refunds, events: ev.filter((x) => x[0]).sort((a, b) => a[0] - b[0]), packages: packs.map((k) => ({ ...packageView(k), items: items.filter((i) => i.package_id === k.id).map((i) => ({ ...i, returns: returns.filter((x) => x.item_id === i.id) })) })) });
});
r.post('/orders/:id/notes', async (req, res) => { const o = found(await db.one('SELECT id FROM orders WHERE id = $1', [id(req)])); await db.q('INSERT INTO order_notes (order_id, user_id, text) VALUES ($1,$2,$3)', [o.id, req.user.id, must(str(req.body?.text, 1000), 'Notunuzu yazın')]); ok(res); });
r.put('/orders/:id/address', async (req, res) => {
  const b = req.body || {}, a = { name: must(str(b.name, 100), 'Ad yazın'), phone: must(phone(b.phone), 'Geçerli bir telefon yazın'), city: must(str(b.city, 40), 'İl yazın'), district: must(str(b.district, 60), 'İlçe yazın'), line: must(str(b.line, 300), 'Adres yazın') };
  const o = await tx(async (t) => {
    const x = found(await t.one('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [id(req)]));
    if (x.status === 'cancelled' || x.extra || x.address.pickup) throw new Fail('Bu siparişin adresi değiştirilemez');
    if (await t.one("SELECT 1 FROM packages WHERE order_id = $1 AND status IN ('shipped','delivered')", [x.id])) throw new Fail('Kargoya verilen siparişin adresi değiştirilemez', 409);
    await t.q('UPDATE orders SET address = $2 WHERE id = $1', [x.id, { ...x.address, ...a, lat: null, lng: null }]); return x;
  });
  await notify(db, o.user_id, 'Teslimat adresiniz güncellendi', `${o.no}: ${a.line} ${a.district}/${a.city}`, `/siparis/${o.no}`); await audit(req, 'Sipariş adresi değişti', o.no); ok(res);
});
r.get('/packages/:id/invoice', async (req, res) => sendPdf(res, await invoicePdf(id(req))));

const PSORT = { satan: 'p.sold DESC, p.id DESC', gorulen: 'p.views DESC, p.id DESC', ucuz: 'p.price, p.id', pahali: 'p.price DESC, p.id DESC', eski: 'p.id' };
r.get('/products', async (req, res) => {
  const f = filters(), q = req.query, s = fold(clean(q.q)), ST = '(SELECT COALESCE(SUM(stock),0) FROM variants v WHERE v.product_id = p.id AND v.active)';
  if (['pending', 'approved', 'rejected', 'archived'].includes(q.durum)) f.add('p.status = ?', q.durum);
  if (s) { f.p.push(s, clean(q.q)); f.w.push(`(p.search LIKE '%' || $${f.p.length - 1} || '%' OR s.name ILIKE '%' || $${f.p.length} || '%')`); }
  if (int(q.magaza, 1)) f.add('p.store_id = ?', int(q.magaza, 1)); if (int(q.kategori, 1)) f.add('(p.category_id = ? OR c.parent_id = ?)', int(q.kategori, 1));
  if (q.stok === 'yok') f.w.push(`${ST} = 0`); if (q.stok === 'az') f.w.push(`${ST} BETWEEN 1 AND 5`); if (q.one === '1') f.w.push('p.featured'); if (q.ornek === '1') f.w.push('p.demo');
  res.json(await paged(req, f, `p.id, p.slug, p.title, p.brand, p.price, p.list_price, p.images, p.status, p.reject_reason, p.featured, p.demo, p.description, p.sold, p.views, p.rating, p.rating_count, p.created_at, c.name category, s.name store, s.id store_id, ${ST} stock`, 'products p JOIN stores s ON s.id = p.store_id JOIN categories c ON c.id = p.category_id', Object.hasOwn(PSORT, str(q.sirala)) ? PSORT[q.sirala] : 'p.id DESC'));
});
const one = (pid) => db.one('SELECT p.*, s.name store, s.user_id FROM products p JOIN stores s ON s.id = p.store_id WHERE p.id = $1', [pid]);
r.get('/products/:id', async (req, res) => { const p = found(await one(id(req))); res.json({ ...p, variants: await db.q('SELECT id, name, barcode, price_diff, stock FROM variants WHERE product_id = $1 AND active ORDER BY id', [p.id]) }); });
r.put('/products/:id', async (req, res) => {
  const p = found(await one(id(req)));
  await tx(async (t) => { await saveProduct(t, p.store_id, req.body || {}, p, false); await t.q('UPDATE products SET status = $2, reject_reason = $3 WHERE id = $1', [p.id, p.status, p.reject_reason]); });
  await audit(req, 'Ürün düzenlendi', p.title); if (p.price !== int(req.body?.price)) await notify(db, p.user_id, 'Ürününüz site yönetimince düzenlendi', p.title, '/satici/urunler', { mail: false }); runBuybox().catch(() => {}); ok(res);
});
async function decide(req, p, status, why) {
  await db.q('UPDATE products SET status = $2, reject_reason = $3 WHERE id = $1', [p.id, status, why]);
  await audit(req, { approved: 'Ürün onaylandı', rejected: 'Ürün reddedildi', archived: 'Ürün yayından kaldırıldı' }[status], p.title);
  if (p.status !== status) await notify(db, p.user_id, { approved: 'Ürününüz yayında', rejected: 'Ürününüz reddedildi', archived: 'Ürününüz yayından kaldırıldı' }[status], why ? `${p.title}: ${why}` : p.title, '/satici/urunler', { mail: status !== 'approved' });
}
r.post('/products/bulk', async (req, res) => {
  const b = req.body || {}, ids = [...new Set((Array.isArray(b.ids) ? b.ids : []).map((x) => int(x, 1)).filter(Boolean))].slice(0, 200); must(ids.length, 'Ürün seçin'); limit(`toplu:${req.user.id}`, 60, 10);
  const why = b.do === 'rejected' ? must(str(b.reason, 300), 'Ret nedenini yazın') : null, cat = b.do === 'category' ? found(await db.one('SELECT id FROM categories WHERE id = $1', [int(b.category_id, 1)])).id : null;
  if (!['approved', 'rejected', 'archived', 'feature', 'unfeature', 'category'].includes(b.do)) throw new Fail('İşlem seçin');
  if (['feature', 'unfeature'].includes(b.do)) await db.q('UPDATE products SET featured = $2 WHERE id = ANY($1)', [ids, b.do === 'feature']);
  else if (cat) await db.q('UPDATE products SET category_id = $2 WHERE id = ANY($1)', [ids, cat]);
  else for (const pid of ids) { const p = await one(pid); if (p) await decide(req, p, b.do, why); }
  if (cat || b.do.includes('feature')) await audit(req, 'Toplu ürün işlemi', `${ids.length} ürün: ${{ feature: 'öne çıkarıldı', unfeature: 'öne çıkarma kaldırıldı', category: 'kategori değişti' }[b.do]}`);
  runBuybox().catch(() => {}); res.json({ ok: true, n: ids.length });
});
r.post('/products/:id', async (req, res) => {
  const p = found(await one(id(req))), b = req.body || {};
  if (typeof b.featured === 'boolean') await db.q('UPDATE products SET featured = $2 WHERE id = $1', [p.id, b.featured]);
  if (['approved', 'rejected', 'archived'].includes(b.status)) { await decide(req, p, b.status, b.status === 'rejected' ? must(str(b.reason, 300), 'Ret nedenini yazın') : null); runBuybox().catch(() => {}); }
  ok(res);
});
export default r;
