// Sepet ve odeme
import { Router, urlencoded } from 'express';
import { db } from '../db.js';
import { Fail, auth, int, ip, lira, limit, must, str } from '../lib.js';
import { mod } from '../settings.js';
import { quote } from '../pricing.js';
import { cancelPending, createExtra, createOrder, markPaid, placeOf, settle } from '../orders.js';
import { createSubMerchant, startPayment } from '../iyzico.js';

const r = Router();
const clean = (a) => { const m = new Map(); for (const x of Array.isArray(a) ? a.slice(0, 60) : []) { const v = int(x?.variant_id, 1), q = int(x?.qty, 1, 20); if (v && q) m.set(v, q); } return [...m].map(([variant_id, qty]) => ({ variant_id, qty })); };
const saved = (u) => db.q('SELECT variant_id, qty FROM cart_items WHERE user_id = $1 ORDER BY added_at', [u.id]);
const show = (c) => ({ ...c, lines: c.lines.map((l) => ({ variant_id: l.variant_id, product_id: l.product_id, title: l.title, variant: l.variant, image: l.image, qty: l.qty, unit_price: l.unit_price, gross: l.gross, net: l.net, problem: l.problem, stock: Math.min(l.stock, 20), store_id: l.store_id, store: l.store, store_slug: l.store_slug })) });

// Uye degilse sepet tarayicidan gelir, uyeyse veritabanindan
r.post('/cart/quote', async (req, res) => {
  const b = req.body || {}, want = req.user ? await saved(req.user) : clean(b.items);
  res.json(show(await quote(db, want, { user: req.user, coupon: str(b.coupon, 40), wallet: b.wallet === true, provider: str(b.provider, 20), gift: b.gift === true })));
});
r.put('/cart', auth, async (req, res) => {
  const v = int(req.body?.variant_id, 1); let q = int(req.body?.qty, 0, 20);
  if (q && req.body?.add === true) q = int(q + ((await db.one('SELECT qty FROM cart_items WHERE user_id = $1 AND variant_id = $2', [req.user.id, v]))?.qty || 0), 0, 20);
  if (!v || q === null) throw new Fail('En çok 20 adet eklenebilir');
  if (!q) await db.q('DELETE FROM cart_items WHERE user_id = $1 AND variant_id = $2', [req.user.id, v]);
  else {
    const s = must(await db.one("SELECT v.stock FROM variants v JOIN products p ON p.id = v.product_id WHERE v.id = $1 AND v.active AND p.status = 'approved'", [v]), 'Ürün satışta değil', 404);
    if (s.stock < q) throw new Fail(s.stock ? `Stokta ${s.stock} adet var` : 'Ürün tükendi', 409);
    await db.q('INSERT INTO cart_items (user_id, variant_id, qty) VALUES ($1,$2,$3) ON CONFLICT (user_id, variant_id) DO UPDATE SET qty = excluded.qty', [req.user.id, v, q]);
  }
  res.json(await db.one('SELECT COALESCE(SUM(qty),0) cart FROM cart_items WHERE user_id = $1', [req.user.id]));
});
r.post('/cart/merge', auth, async (req, res) => {
  for (const x of clean(req.body?.items)) await db.q('INSERT INTO cart_items (user_id, variant_id, qty) SELECT $1, id, $3 FROM variants WHERE id = $2 ON CONFLICT (user_id, variant_id) DO UPDATE SET qty = GREATEST(cart_items.qty, excluded.qty)', [req.user.id, x.variant_id, x.qty]);
  res.json({ ok: true });
});
// Sozlesmenin alicinin gordugu hali siparisle birlikte saklanir
async function contractText(c, user, a) {
  const g = mod('genel'), page = await db.one("SELECT body FROM pages WHERE slug = 'mesafeli-satis'");
  const sellers = await db.q('SELECT name, legal_name, address, district, city, phone, email FROM stores WHERE id = ANY($1)', [c.stores.map((s) => s.id)]);
  return [`ALICI: ${a.name}, ${a.line} ${a.district}/${a.city}, 0${a.phone}, ${user.email}`, ...sellers.map((s) => `SATICI: ${s.legal_name || s.name} (${s.name}), ${s.address || ''} ${s.district || ''}/${s.city || ''}, 0${s.phone || ''}, ${s.email || ''}`), `ARACI HİZMET SAĞLAYICI: ${g.ad}`, '', 'ÜRÜNLER:', ...c.lines.map((l) => `- ${l.title} (${l.variant}) x ${l.qty}: ${lira(l.net)}`), `Kargo: ${lira(c.shipping - c.wrap)}${c.wrap ? `, hediye paketi: ${lira(c.wrap)}` : ''}${c.fee ? `, hizmet bedeli: ${lira(c.fee)}` : ''}`, `TOPLAM: ${lira(c.total)}`, `Tarih: ${new Date().toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul' })}`, '', page?.body || ''].join('\n');
}
// Donus adresi yalnizca bu sitenin kendi adresi olabilir
function baseOf(req) {
  const base = mod('genel').adres || str(req.body?.base, 300);
  if (!URL.canParse(base) || (!mod('genel').adres && new URL(base).host !== req.get('host'))) throw new Fail('Site adresi ayarlanmamış', 503);
  return base.replace(/[#?].*$/, '').replace(/\/?$/, '/');
}
// Hediye karti ve reklam bakiyesi odemesi
export async function payExtra(req, extra, title) {
  limit(`siparis:${req.user.id}`, 20, 60);
  const provider = str(req.body?.provider, 20), base = provider === 'iyzico' ? baseOf(req) : '', o = await createExtra(req.user, provider, extra);
  if (provider !== 'iyzico') return { no: o.no, next: provider };
  try { const p = await startPayment({ order: o, items: [{ id: o.no, title, category: 'Dijital', charged: o.total }], user: req.user, callbackUrl: `${base}api/odeme/donus`, clientIp: ip(req) }); await db.q('UPDATE orders SET pay_token = $2 WHERE id = $1', [o.id, p.token]); return { no: o.no, next: 'redirect', url: p.url }; }
  catch (e) { await cancelPending(o.id, 'Ödeme sayfası açılamadı'); throw e; }
}
const options = (b) => ({ coupon: str(b.coupon, 40), wallet: b.wallet === true, provider: str(b.provider, 20), gift: b.gift === true });
r.post('/checkout/contract', auth, async (req, res) => {
  const a = await placeOf(db, req.user, req.body || {});
  res.json({ text: await contractText(await quote(db, await saved(req.user), { user: req.user, ...options(req.body) }), req.user, a) });
});
r.post('/checkout', auth, async (req, res) => {
  limit(`siparis:${req.user.id}`, 20, 60);
  const b = req.body || {}; must(b.accept === true, 'Mesafeli satış sözleşmesini onaylayın');
  const want = await saved(req.user), opt = options(b), a = await placeOf(db, req.user, b);
  const q = await quote(db, want, { user: req.user, ...opt });
  if (b.total !== q.total) throw new Fail('Sepetiniz değişti, tutarı kontrol edip tekrar onaylayın', 409);
  const base = opt.provider === 'iyzico' && q.total > 0 ? baseOf(req) : '';
  // Pazaryeri modunda iyzico kaydi eksik magazanin kaydi ilk satista acilir
  if (opt.provider === 'iyzico' && q.total > 0 && mod('iyzico').on && mod('iyzico').pazaryeri === true) for (const s of await db.q('SELECT * FROM stores WHERE id = ANY($1) AND submerchant_key IS NULL', [q.stores.map((x) => x.id)]))
    try { await db.q('UPDATE stores SET submerchant_key = $2 WHERE id = $1 AND submerchant_key IS NULL', [s.id, await createSubMerchant(s)]); } catch (e) { console.error('iyzico alt satici', s.name, e.message); }
  const o = await createOrder({ user: req.user, want, address: a, giftNote: str(b.gift_note, 300) || null, expect: q.total, contract: await contractText(q, req.user, a), ...opt });
  if (o.provider !== 'iyzico') return res.json({ no: o.no, next: o.status === 'confirmed' ? 'done' : o.provider });
  try {
    const items = await db.q('SELECT i.*, c.name category, s.submerchant_key FROM order_items i JOIN products p ON p.id = i.product_id JOIN categories c ON c.id = p.category_id JOIN packages k ON k.id = i.package_id JOIN stores s ON s.id = k.store_id WHERE i.order_id = $1', [o.id]);
    const p = await startPayment({ order: o, items, user: req.user, callbackUrl: `${base}api/odeme/donus`, clientIp: ip(req) });
    await db.q('UPDATE orders SET pay_token = $2 WHERE id = $1', [o.id, p.token]);
    res.json({ no: o.no, next: 'redirect', url: p.url });
  } catch (e) {
    await cancelPending(o.id, 'Ödeme sayfası açılamadı');
    for (const w of want) await db.q('INSERT INTO cart_items (user_id, variant_id, qty) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [req.user.id, w.variant_id, w.qty]);
    throw e;
  }
});
// iyzico tarayiciyi buraya gonderir. Gelen bilgiye guvenilmez; sonuc iyzico'ya sorulur.
r.all('/odeme/donus', urlencoded({ extended: false }), async (req, res) => {
  const token = str(req.body?.token || req.query?.token, 200), o = token && await db.one('SELECT * FROM orders WHERE pay_token = $1', [token]);
  if (o) await settle(o).catch((e) => console.error('odeme donus', o.no, e.message));
  res.redirect(303, `../../#/${o ? `siparis/${o.no}?odeme=1` : 'siparislerim'}`);
});
const own = async (req) => must(await db.one('SELECT * FROM orders WHERE no = $1 AND user_id = $2', [str(req.params.no, 30), req.user.id]), 'Sipariş bulunamadı', 404);
r.post('/orders/:no/check', auth, async (req, res) => { limit(`kontrol:${req.user.id}`, 60, 10); const o = await settle(await own(req)); res.json({ status: o.status, wait: o.wait }); });
r.post('/orders/:no/demo', auth, async (req, res) => {
  const o = await own(req); if (o.provider !== 'deneme' || o.status !== 'pending') throw new Fail('Bu sipariş için geçerli değil', 409);
  if (req.body?.ok === true) await markPaid(o.id); else await cancelPending(o.id, 'Deneme ödemesi reddedildi');
  res.json({ ok: true });
});
r.post('/orders/:no/cancel', auth, async (req, res) => { const o = await settle(await own(req)); if (o.status !== 'pending' || !(await cancelPending(o.id, 'Alıcı iptal etti'))) throw new Fail('Bu sipariş artık bütün olarak iptal edilemez', 409); res.json({ ok: true }); });
export default r;
