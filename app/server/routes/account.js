// Alicinin hesap sayfalari
import crypto from 'node:crypto';
import { Router } from 'express';
import { db, tx } from '../db.js';
import { Fail, auth, email, iban, image, int, limit, must, phone, slugify, str, tckn } from '../lib.js';
import { feature, mod, need } from '../settings.js';
import { cancelItem, deliver, PROVIDERS } from '../orders.js';
import { STATUS, carrierName, carriers, trackLink } from '../cargo.js';
import { notify } from '../messaging.js';
import { priceOf } from '../pricing.js';
import { cards } from './shop.js';

const r = Router(); r.use(auth);
const id = (req) => must(int(req.params.id, 1), 'Geçersiz kayıt');
const addr = (b) => { const a = { title: str(b.title, 40) || 'Adresim', name: must(str(b.name, 100), 'Ad soyad yazın'), phone: must(phone(b.phone), 'Geçerli bir telefon yazın'), city: must(str(b.city, 40), 'İl yazın'), district: must(str(b.district, 60), 'İlçe yazın'), line: must(str(b.line, 300), 'Açık adresi yazın'), company: str(b.company, 150) || null, tax_office: str(b.tax_office, 80) || null, tax_no: str(b.tax_no, 11) || null, lat: Math.abs(b.place?.lat) <= 90 ? Number(b.place.lat) : null, lng: Math.abs(b.place?.lng) <= 180 ? Number(b.place.lng) : null }; if (a.line.length < 10) throw new Fail('Açık adres çok kısa'); return Object.values(a); };
r.get('/addresses', async (req, res) => res.json(await db.q('SELECT * FROM addresses WHERE user_id = $1 ORDER BY id DESC', [req.user.id])));
r.post('/addresses', async (req, res) => {
  if ((await db.one('SELECT COUNT(*) n FROM addresses WHERE user_id = $1', [req.user.id])).n >= 20) throw new Fail('En çok 20 adres eklenebilir');
  res.json(await db.one('INSERT INTO addresses (user_id, title, name, phone, city, district, line, company, tax_office, tax_no, lat, lng) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *', [req.user.id, ...addr(req.body || {})]));
});
r.put('/addresses/:id', async (req, res) => res.json(must(await db.one('UPDATE addresses SET title=$3, name=$4, phone=$5, city=$6, district=$7, line=$8, company=$9, tax_office=$10, tax_no=$11, lat=$12, lng=$13 WHERE id = $1 AND user_id = $2 RETURNING *', [id(req), req.user.id, ...addr(req.body || {})]), 'Adres bulunamadı', 404)));
r.delete('/addresses/:id', async (req, res) => { await db.q('DELETE FROM addresses WHERE id = $1 AND user_id = $2', [id(req), req.user.id]); res.json({ ok: true }); });

const LABEL = { new: 'Sipariş alındı', preparing: 'Hazırlanıyor', shipped: 'Kargoda', delivered: 'Teslim edildi', cancelled: 'İptal edildi' };
export const packageView = (k) => ({ ...k, label: LABEL[k.status], carrier_name: k.carrier && carrierName(k.carrier), track_url: k.carrier ? trackLink(k.carrier, k.tracking_no) : '', track_label: k.tracking?.status ? STATUS[k.tracking.status] : null, late: ['new', 'preparing'].includes(k.status) && k.ship_by && new Date(k.ship_by) < new Date() });
r.get('/orders', async (req, res) => res.json(await db.q(`SELECT o.no, o.status, o.total, o.wallet, o.created_at, o.test_mode, (SELECT json_agg(json_build_object('title', i.title, 'image', i.image, 'qty', i.qty, 'status', i.status) ORDER BY i.id) FROM order_items i WHERE i.order_id = o.id) items, (SELECT json_agg(DISTINCT k.status) FROM packages k WHERE k.order_id = o.id) packages FROM orders o WHERE o.user_id = $1 AND o.extra IS NULL ORDER BY o.id DESC LIMIT 100`, [req.user.id])));
r.get('/orders/:no', async (req, res) => {
  const o = must(await db.one('SELECT * FROM orders WHERE no = $1 AND user_id = $2', [str(req.params.no, 30), req.user.id]), 'Sipariş bulunamadı', 404);
  const items = await db.q('SELECT i.id, i.package_id, i.product_id, i.title, i.variant, i.image, i.qty, i.unit_price, i.net, i.status, i.cancel_reason, i.reviewed, p.slug FROM order_items i JOIN products p ON p.id = i.product_id WHERE i.order_id = $1 ORDER BY i.id', [o.id]);
  const returns = await db.q('SELECT rt.* FROM returns rt JOIN order_items i ON i.id = rt.item_id WHERE i.order_id = $1 ORDER BY rt.id', [o.id]);
  const refunds = await db.q('SELECT rf.item_id, rf.method, rf.amount, rf.status FROM refunds rf JOIN order_items i ON i.id = rf.item_id WHERE i.order_id = $1', [o.id]);
  const packs = await db.q('SELECT k.*, s.name store, s.slug store_slug FROM packages k JOIN stores s ON s.id = k.store_id WHERE k.order_id = $1 ORDER BY k.id', [o.id]), days = Number(mod('satis').iade_gun) || 14, h = mod('havale');
  res.json({ no: o.no, status: o.status, provider: o.provider, provider_name: PROVIDERS[o.provider] || 'Cüzdan', test_mode: o.test_mode, subtotal: o.subtotal, discount: o.discount, shipping: o.shipping, fee: o.fee, wrap: o.wrap, gift: o.gift, gift_note: o.gift_note, extra: o.extra && { type: o.extra.type, amount: o.extra.amount }, wallet: o.wallet, total: o.total, address: o.address, contract: o.contract, created_at: o.created_at, expires_at: o.expires_at,
    bank: o.provider === 'havale' && o.status === 'pending' ? { iban: h.iban, name: h.alici, bank: h.banka } : null, return_days: days, carriers: carriers().map(({ key, name }) => ({ key, name })),
    packages: packs.map((k) => ({ ...packageView(k), can_return: k.status === 'delivered' && new Date(k.delivered_at) > Date.now() - days * 864e5, items: items.filter((i) => i.package_id === k.id).map((i) => ({ ...i, return: returns.filter((x) => x.item_id === i.id).at(-1) || null, refunds: refunds.filter((x) => x.item_id === i.id) })) })) });
});
r.post('/items/:id/cancel', async (req, res) => { await cancelItem(id(req), { user: req.user.id }, str(req.body?.reason, 200) || 'Alıcı iptal etti'); res.json({ ok: true }); });
r.post('/packages/:id/received', async (req, res) => { await deliver(id(req), { user: req.user.id }); res.json({ ok: true }); });
r.post('/items/:id/return', async (req, res) => {
  const reason = must(str(req.body?.reason, 100), 'İade nedenini seçin'), days = Number(mod('satis').iade_gun) || 14;
  const i = must(await db.one("SELECT i.*, k.delivered_at, s.user_id seller, o.no FROM order_items i JOIN packages k ON k.id = i.package_id JOIN orders o ON o.id = i.order_id JOIN stores s ON s.id = k.store_id WHERE i.id = $1 AND o.user_id = $2 AND i.status = 'active' AND k.status = 'delivered'", [id(req), req.user.id]), 'Bu ürün iade edilemez', 404);
  if (i.payout_id || new Date(i.delivered_at) < Date.now() - days * 864e5) throw new Fail(`İade süresi (${days} gün) doldu`);
  const x = await db.one('INSERT INTO returns (item_id, user_id, code, reason, note) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING *', [i.id, req.user.id, `IA${crypto.randomInt(1e7, 1e8)}`, reason, str(req.body?.note, 500)]);
  must(x, 'Bu ürün için zaten açık bir iade talebi var', 409);
  await notify(db, i.seller, 'Yeni iade talebi', `${i.no}: ${i.title}. Neden: ${reason}`, '/satici/iadeler'); res.json(x);
});
r.post('/returns/:id/shipped', async (req, res) => { must(await db.one("UPDATE returns SET status = 'shipped', carrier = $3, tracking_no = $4 WHERE id = $1 AND user_id = $2 AND status = 'requested' RETURNING id", [id(req), req.user.id, str(req.body?.carrier, 30), must(str(req.body?.tracking_no, 40), 'Takip numarası yazın')]), 'İade talebi bulunamadı', 404); res.json({ ok: true }); });
r.post('/items/:id/review', async (req, res) => {
  need('yorum'); const rating = must(int(req.body?.rating, 1, 5), 'Puan verin'), images = (Array.isArray(req.body?.images) ? req.body.images : []).map(image).filter(Boolean).slice(0, 4);
  await tx(async (t) => {
    const i = must(await t.one("SELECT i.* FROM order_items i JOIN packages k ON k.id = i.package_id JOIN orders o ON o.id = i.order_id WHERE i.id = $1 AND o.user_id = $2 AND k.status = 'delivered' AND i.status <> 'cancelled' AND NOT i.reviewed FOR UPDATE OF i", [id(req), req.user.id]), 'Bu ürün değerlendirilemez', 404);
    await t.q('INSERT INTO reviews (product_id, user_id, item_id, rating, text, images) VALUES ($1,$2,$3,$4,$5,$6)', [i.product_id, req.user.id, i.id, rating, str(req.body?.text, 1500), JSON.stringify(images)]);
    await t.q('UPDATE order_items SET reviewed = true WHERE id = $1', [i.id]); await reRate(t, i.product_id);
  });
  res.json({ ok: true });
});
export const reRate = (t, productId) => t.q('UPDATE products SET rating = COALESCE((SELECT AVG(rating) FROM reviews WHERE product_id = $1 AND NOT hidden), 0), rating_count = (SELECT COUNT(*) FROM reviews WHERE product_id = $1 AND NOT hidden) WHERE id = $1', [productId]);

r.get('/favorites', async (req, res) => res.json({ items: await cards('p.id IN (SELECT product_id FROM favorites WHERE user_id = $1)', [req.user.id], 'p.id DESC', 200), collections: feature('koleksiyon') ? await db.q('SELECT c.*, (SELECT COUNT(*) FROM collection_items x WHERE x.collection_id = c.id) n FROM collections c WHERE user_id = $1 ORDER BY id DESC', [req.user.id]) : [], stores: await db.q('SELECT s.name, s.slug, s.logo FROM follows f JOIN stores s ON s.id = f.store_id WHERE f.user_id = $1', [req.user.id]) }));
r.post('/favorites/:id', async (req, res) => {
  need('favori'); const p = must(await db.one("SELECT * FROM products WHERE id = $1 AND status = 'approved'", [id(req)]), 'Ürün bulunamadı', 404);
  const gone = await db.one('DELETE FROM favorites WHERE user_id = $1 AND product_id = $2 RETURNING 1', [req.user.id, p.id]);
  if (!gone) await db.q('INSERT INTO favorites (user_id, product_id, price) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [req.user.id, p.id, priceOf(p)]);
  res.json({ on: !gone });
});
r.post('/follow/:id', async (req, res) => { need('takip'); const gone = await db.one('DELETE FROM follows WHERE user_id = $1 AND store_id = $2 RETURNING 1', [req.user.id, id(req)]); if (!gone) await db.q("INSERT INTO follows SELECT $1, id FROM stores WHERE id = $2 AND status = 'approved'", [req.user.id, id(req)]); res.json({ on: !gone }); });
r.post('/stock-alert/:id', async (req, res) => { await db.q('INSERT INTO stock_alerts SELECT $1, id FROM variants WHERE id = $2 ON CONFLICT DO NOTHING', [req.user.id, id(req)]); res.json({ ok: true }); });
r.post('/collections', async (req, res) => { need('koleksiyon'); limit(`kol:${req.user.id}`, 30, 60); res.json(await db.one('INSERT INTO collections (user_id, name, public) VALUES ($1,$2,$3) RETURNING *', [req.user.id, must(str(req.body?.name, 60), 'Ad yazın'), req.body?.public === true])); });
r.delete('/collections/:id', async (req, res) => { await db.q('DELETE FROM collections WHERE id = $1 AND user_id = $2', [id(req), req.user.id]); res.json({ ok: true }); });
r.post('/collections/:id/items', async (req, res) => {
  const c = must(await db.one('SELECT id FROM collections WHERE id = $1 AND user_id = $2', [id(req), req.user.id]), 'Koleksiyon bulunamadı', 404), p = int(req.body?.product_id, 1);
  if (req.body?.remove) await db.q('DELETE FROM collection_items WHERE collection_id = $1 AND product_id = $2', [c.id, p]); else await db.q('INSERT INTO collection_items SELECT $1, id FROM products WHERE id = $2 ON CONFLICT DO NOTHING', [c.id, p]);
  res.json({ ok: true });
});
r.get('/wallet', async (req, res) => res.json({ balance: req.user.wallet, rows: await db.q('SELECT amount, note, created_at FROM wallet_tx WHERE user_id = $1 ORDER BY id DESC LIMIT 100', [req.user.id]) }));
r.get('/notifications', async (req, res) => { const rows = await db.q('SELECT * FROM notifications WHERE user_id = $1 ORDER BY id DESC LIMIT 60', [req.user.id]); await db.q('UPDATE notifications SET read = true WHERE user_id = $1 AND NOT read', [req.user.id]); res.json(rows); });
r.get('/questions', async (req, res) => res.json(await db.q('SELECT q.*, p.title, p.slug FROM questions q JOIN products p ON p.id = q.product_id WHERE q.user_id = $1 ORDER BY q.id DESC LIMIT 100', [req.user.id])));

// Destek
r.get('/tickets', async (req, res) => res.json(await db.q("SELECT t.*, (SELECT json_agg(json_build_object('staff', m.staff, 'text', m.text, 'at', m.created_at) ORDER BY m.id) FROM ticket_messages m WHERE m.ticket_id = t.id) messages FROM tickets t WHERE t.user_id = $1 ORDER BY t.id DESC LIMIT 50", [req.user.id])));
r.post('/tickets', async (req, res) => {
  need('destek'); limit(`destek:${req.user.id}`, 6, 60); const text = must(str(req.body?.text, 3000), 'Mesajınızı yazın');
  await tx(async (t) => { const k = await t.one('INSERT INTO tickets (user_id, order_no, subject) VALUES ($1,$2,$3) RETURNING id', [req.user.id, str(req.body?.order_no, 30) || null, must(str(req.body?.subject, 120), 'Konu yazın')]); await t.q('INSERT INTO ticket_messages (ticket_id, staff, text) VALUES ($1,false,$2)', [k.id, text]); });
  res.json({ ok: true });
});
r.post('/tickets/:id', async (req, res) => { limit(`destek2:${req.user.id}`, 30, 60); const text = must(str(req.body?.text, 3000), 'Mesajınızı yazın'); const k = must(await db.one("UPDATE tickets SET status = 'open' WHERE id = $1 AND user_id = $2 RETURNING id", [id(req), req.user.id]), 'Talep bulunamadı', 404); await db.q('INSERT INTO ticket_messages (ticket_id, staff, text) VALUES ($1,false,$2)', [k.id, text]); res.json({ ok: true }); });

// Satici basvurusu ve magaza bilgileri (ayni form)
r.put('/store', async (req, res) => {
  const b = req.body || {}, old = await db.one('SELECT * FROM stores WHERE user_id = $1', [req.user.id]);
  if (!old) need('satici_basvuru');
  const kind = ['PERSONAL', 'PRIVATE_COMPANY', 'LIMITED_OR_JOINT_STOCK_COMPANY'].includes(b.kind) ? b.kind : 'PERSONAL';
  const v = { name: must(str(b.name, 60), 'Mağaza adı yazın'), legal_name: must(str(b.legal_name, 150), kind === 'PERSONAL' ? 'Ad soyad yazın' : 'Ticari unvan yazın'), kind, identity_no: kind === 'LIMITED_OR_JOINT_STOCK_COMPANY' ? null : must(tckn(b.identity_no), 'T.C. kimlik numarası hatalı'), tax_office: kind === 'PERSONAL' ? null : must(str(b.tax_office, 80), 'Vergi dairesi yazın'), tax_no: kind === 'LIMITED_OR_JOINT_STOCK_COMPANY' ? must(/^\d{10}$/.test(str(b.tax_no)) && str(b.tax_no), 'Vergi numarası 10 haneli olmalı') : null,
    iban: must(iban(b.iban), 'IBAN hatalı'), phone: must(phone(b.phone), 'Geçerli bir telefon yazın'), email: must(email(b.email), 'Geçerli bir e-posta yazın'), city: must(str(b.city, 40), 'İl yazın'), district: must(str(b.district, 60), 'İlçe yazın'), address: must(str(b.address, 300), 'Adres yazın'), about: str(b.about, 1000), logo: image(b.logo), vacation: b.vacation === true };
  const keys = Object.keys(v);
  if (old) {
    // Para ve kimlik bilgisi degisirse iyzico kaydi yenilenmeli; hesap ele gecirilmesine karsi yeniden onay istenir
    const risky = ['legal_name', 'kind', 'identity_no', 'tax_no', 'iban'].some((k) => v[k] !== old[k]);
    await db.q(`UPDATE stores SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}${risky ? ", submerchant_key = NULL, status = CASE WHEN status = 'suspended' THEN status ELSE 'pending' END" : ", status = CASE WHEN status = 'rejected' THEN 'pending' ELSE status END"} WHERE id = $1`, [old.id, ...keys.map((k) => v[k])]);
    return res.json({ ok: true, pending: risky });
  }
  let slug = slugify(v.name); if (await db.one('SELECT 1 FROM stores WHERE slug = $1', [slug])) slug += `-${req.user.id}`;
  await db.q(`INSERT INTO stores (user_id, slug, ${keys.join(', ')}) VALUES ($1,$2,${keys.map((_, i) => `$${i + 3}`).join(',')})`, [req.user.id, slug, ...keys.map((k) => v[k])]);
  for (const a of await db.q("SELECT id FROM users WHERE role = 'admin'")) await notify(db, a.id, 'Yeni satıcı başvurusu', v.name, '/yonetim/saticilar');
  res.json({ ok: true, pending: true });
});
export default r;
