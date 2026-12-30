// Siparis yasam dongusu. Durum degisikliklerinin tamami kilitli islem icinde yapilir.
import crypto from 'node:crypto';
import { db, tx } from './db.js';
import { quote } from './pricing.js';
import { feature, mod } from './settings.js';
import { Fail, couponCode, int, kurus, lira, must } from './lib.js';
import { notify } from './messaging.js';
import { PROVIDERS, providers, siteTest } from './providers.js';
import { credit, earnPoints, fulfil, takePoints } from './wallet.js';
import { autoInvoice } from './invoices.js';
import * as iyzico from './iyzico.js';
import * as cargo from './cargo.js';

export { PROVIDERS, providers };
const orderNo = () => `${new Date().toISOString().slice(2, 10).replace(/-/g, '')}${crypto.randomInt(1e6, 1e7)}`;
// Teslimat noktasi secildiyse paket oraya gider, fatura adresi kayitli adres olarak kalir
export async function placeOf(t, user, b) {
  const a = must(await t.one('SELECT title, name, phone, city, district, line, company, tax_office, tax_no, lat, lng FROM addresses WHERE id = $1 AND user_id = $2', [int(b.address_id, 1), user.id]), 'Teslimat adresi seçin');
  if (!b.pickup_id) return a;
  if (!feature('harita')) throw new Fail('Teslimat noktaları kapalı', 403);
  const p = must(await t.one('SELECT * FROM pickup_points WHERE id = $1 AND active', [int(b.pickup_id, 1)]), 'Teslimat noktası artık açık değil', 409);
  return { ...a, bill: { line: a.line, district: a.district, city: a.city }, pickup: p.name, hours: p.hours, line: `${p.name} teslimat noktası, ${p.address}`, district: p.district, city: p.city, lat: p.lat, lng: p.lng };
}
export async function createOrder({ user, want, address, provider, coupon, wallet, contract, expect, gift, giftNote }) {
  if (feature('eposta_onayi') && !user.email_ok) throw new Fail('Önce e-posta adresinizi onaylayın', 403);
  if (feature('sms_onayi') && !user.phone_ok) throw new Fail('Önce telefon numaranızı onaylayın', 403);
  return tx(async (t) => {
    // Once stok satirlari hep ayni sirayla kilitlenir (kilitlenme olmasin), sonra kullanici
    await t.q('SELECT id FROM variants WHERE id = ANY($1) ORDER BY id FOR UPDATE', [want.map((w) => w.variant_id)]);
    const me = await t.one('SELECT * FROM users WHERE id = $1 FOR UPDATE', [user.id]);
    if (coupon) await t.q('SELECT id FROM coupons WHERE code = $1 FOR UPDATE', [couponCode(coupon)]);
    const c = await quote(t, want, { user: me, coupon, wallet, provider, gift, strict: true });
    if (!c.lines.length) throw new Fail('Sepetiniz boş');
    if (c.total !== expect) throw new Fail('Sepetiniz değişti, tutarı kontrol edip tekrar onaylayın', 409);
    const kind = c.total === 0 ? 'cuzdan' : must(providers().find((p) => p.key === provider), 'Ödeme yöntemi seçin').key;
    if (c.lines.some((l) => l.store_demo) && !(kind === 'deneme' || (kind === 'iyzico' && iyzico.isTest()))) throw new Fail('Sepette örnek ürün var; örnek ürünler yalnızca deneme ödemesiyle alınabilir', 409);
    const market = kind === 'iyzico' && mod('iyzico').pazaryeri === true;
    if (market && c.lines.some((l) => !l.submerchant_key)) throw new Fail('Sepetteki bir satıcı kartla ödemeye henüz hazır değil. Başka bir ödeme yöntemi seçin.', 409);
    const o = await t.one(`INSERT INTO orders (no, user_id, provider, test_mode, subtotal, discount, shipping, fee, wallet, total, coupon_id, address, contract, expires_at, gift, gift_note, wrap) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13, now() + $14::interval, $15, $16, $17) RETURNING *`,
      [orderNo(), me.id, kind, kind === 'deneme' || (kind === 'iyzico' && iyzico.isTest()), c.subtotal, c.discount, c.shipping, c.fee, c.wallet, c.total, c.coupon?.id, address, contract, kind === 'havale' ? '3 days' : '40 minutes', gift && feature('hediye_paketi'), gift && feature('hediye_paketi') ? giftNote : null, c.wrap]);
    for (const s of c.stores) {
      const own = c.lines.filter((l) => l.store_id === s.id);
      const p = await t.one('INSERT INTO packages (order_id, store_id, shipping) VALUES ($1,$2,$3) RETURNING id', [o.id, s.id, s.shipping]);
      for (const l of own) {
        if (!(await t.one('UPDATE variants SET stock = stock - $2 WHERE id = $1 AND stock >= $2 RETURNING id', [l.variant_id, l.qty]))) throw new Fail(`${l.title} tükendi`, 409);
        await t.q('INSERT INTO order_items (order_id, package_id, product_id, variant_id, title, variant, image, qty, unit_price, store_discount, platform_discount, net, ship_share, wallet_share, charged, commission_rate, commission, seller_amount, gateway_amount, vat) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)',
          [o.id, p.id, l.product_id, l.variant_id, l.title, l.variant, l.image, l.qty, l.unit_price, l.store_discount, l.platform_discount, l.net, l.ship_share, l.wallet_share, l.charged, l.commission_rate, l.commission, l.seller_amount, market ? Math.min(l.seller_amount, l.charged) : 0, l.vat]);
      }
    }
    if (c.wallet) await credit(t, me.id, -c.wallet, `${o.no} numaralı sipariş`);
    if (c.coupon) await t.q('UPDATE coupons SET used = used + 1 WHERE id = $1', [c.coupon.id]);
    await t.q('DELETE FROM cart_items WHERE user_id = $1 AND variant_id = ANY($2)', [me.id, want.map((w) => w.variant_id)]);
    if (kind === 'cuzdan' || kind === 'kapida') await confirm(t, o);
    else if (kind === 'havale') await notify(t, me.id, 'Siparişiniz alındı, ödemenizi bekliyoruz', `${o.no} numaralı sipariş için ${lira(o.total)} tutarını ${mod('havale').iban} (${mod('havale').alici}) hesabına gönderin. Açıklamaya sipariş numarasını yazın.`, `/siparis/${o.no}`);
    return t.one('SELECT * FROM orders WHERE id = $1', [o.id]);
  });
}
// Urunsuz siparis: hediye karti veya reklam bakiyesi. Deneme odemesiyle alinan bakiye gercek satista kullanilamaz.
export async function createExtra(user, provider, extra) {
  const p = must(providers().find((x) => x.key === provider && x.key !== 'kapida'), 'Ödeme yöntemi seçin');
  if (p.test && !siteTest()) throw new Fail('Bu işlem için gerçek bir ödeme yöntemi seçin');
  const a = await db.one('SELECT name, phone, city, district, line FROM addresses WHERE user_id = $1 ORDER BY id DESC LIMIT 1', [user.id]) || { name: user.name, phone: user.phone || '5000000000', city: 'İstanbul', district: '-', line: 'Dijital teslimat' };
  const o = await db.one("INSERT INTO orders (no, user_id, provider, test_mode, subtotal, discount, shipping, total, address, expires_at, extra) VALUES ($1,$2,$3,$4,$5,0,0,$5,$6, now() + $7::interval, $8) RETURNING *", [orderNo(), user.id, p.key, p.test, extra.amount, a, p.key === 'havale' ? '3 days' : '40 minutes', extra]);
  if (p.key === 'havale') await notify(db, user.id, 'Ödemenizi bekliyoruz', `${o.no} numaralı işlem için ${lira(o.total)} tutarını ${mod('havale').iban} (${mod('havale').alici}) hesabına gönderin. Açıklamaya işlem numarasını yazın.`, `/siparis/${o.no}`);
  return o;
}
async function confirm(t, o) {
  await t.q("UPDATE orders SET status = 'confirmed', paid_at = CASE WHEN provider = 'kapida' THEN NULL ELSE now() END, expires_at = NULL WHERE id = $1", [o.id]);
  if (o.extra) { await fulfil(t, o); return; }
  await t.q("UPDATE packages k SET ship_by = now() + interval '1 day' * (SELECT MAX(p.ship_days) FROM order_items i JOIN products p ON p.id = i.product_id WHERE i.package_id = k.id) WHERE order_id = $1", [o.id]);
  await t.q('UPDATE products p SET sold = sold + x.n FROM (SELECT product_id, SUM(qty) n FROM order_items WHERE order_id = $1 GROUP BY 1) x WHERE x.product_id = p.id', [o.id]);
  await notify(t, o.user_id, 'Siparişiniz onaylandı', `${o.no} numaralı siparişiniz hazırlanıyor. Toplam: ${lira(o.total)}`, `/siparis/${o.no}`, { sms: true });
  for (const s of await t.q('SELECT s.user_id FROM packages k JOIN stores s ON s.id = k.store_id WHERE k.order_id = $1', [o.id])) await notify(t, s.user_id, 'Yeni siparişiniz var', `${o.no} numaralı siparişi hazırlayın.`, '/satici/siparisler');
}
export const markPaid = (id, pay = {}) => tx(async (t) => {
  const o = await t.one('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [id]);
  if (o.status === 'confirmed') return o;
  if (o.status !== 'pending') { // sure dolup stok birakildiktan sonra gelen odeme: para geri verilir
    if (pay.paymentId && !o.payment_id) await t.q("UPDATE orders SET payment_id = $2, pay_ref = 'late' WHERE id = $1", [id, pay.paymentId]);
    return o;
  }
  if (pay.paymentId) await t.q('UPDATE orders SET payment_id = $2 WHERE id = $1', [id, pay.paymentId]);
  if (pay.cardKey) await t.q('UPDATE users SET card_key = $2 WHERE id = $1', [o.user_id, pay.cardKey]);
  if (!o.extra) for (const i of pay.items || []) await t.q('UPDATE order_items SET gateway_item = $3 WHERE id = $1 AND order_id = $2', [i.id, id, i.ref]);
  await confirm(t, o);
  return { ...o, status: 'confirmed' };
});
export const cancelPending = (id, why) => tx(async (t) => {
  const o = await t.one('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [id]);
  if (o.status !== 'pending') return false;
  for (const i of await t.q('SELECT variant_id, SUM(qty) n FROM order_items WHERE order_id = $1 GROUP BY 1 ORDER BY 1', [id])) await t.q('UPDATE variants SET stock = stock + $2 WHERE id = $1', [i.variant_id, i.n]);
  await credit(t, o.user_id, o.wallet, `${o.no} iptal edildi`);
  if (o.coupon_id) await t.q('UPDATE coupons SET used = GREATEST(used - 1, 0) WHERE id = $1', [o.coupon_id]);
  await t.q("UPDATE orders SET status = 'cancelled' WHERE id = $1", [id]);
  await t.q("UPDATE packages SET status = 'cancelled' WHERE order_id = $1", [id]);
  await t.q("UPDATE order_items SET status = 'cancelled', cancel_reason = $2 WHERE order_id = $1", [id, why]);
  await notify(t, o.user_id, 'Siparişiniz iptal edildi', `${o.no}: ${why}`, `/siparis/${o.no}`);
  return true;
});
// Odemeyi saglayiciya sorarak sonuclandirir (donus sayfasi, bekleme ekrani ve zamanlayici ayni yolu kullanir)
export async function settle(o) {
  if (o.provider !== 'iyzico' || !o.pay_token || o.status === 'confirmed') return o;
  const r = await iyzico.checkPayment(o);
  if (r.state === 'paid') return markPaid(o.id, r);
  if (r.state === 'failed' && o.status === 'pending') { await cancelPending(o.id, `Ödeme alınamadı${r.error ? `: ${r.error}` : ''}`); return { ...o, status: 'cancelled' }; }
  return { ...o, wait: r.error };
}

// Para iadesi: once karta giden pay, kalan cuzdan payi
async function refund(t, i, o, amount) {
  const card = Math.min(amount, i.charged), wallet = Math.min(amount - card, i.wallet_share);
  if (wallet) { await credit(t, o.user_id, wallet, `${o.no} iadesi`); await t.q("INSERT INTO refunds (item_id, method, amount, status) VALUES ($1,'cuzdan',$2,'done')", [i.id, wallet]); }
  if (!card || (o.provider === 'kapida' && !i.delivered)) return;
  await t.q('INSERT INTO refunds (item_id, method, amount, status) VALUES ($1,$2,$3,$4)', [i.id, o.provider === 'iyzico' ? 'iyzico' : o.provider === 'deneme' ? 'deneme' : 'elle', card, o.provider === 'iyzico' ? 'queued' : o.provider === 'deneme' ? 'done' : 'manual']);
}
export const cancelItem = (itemId, scope, why) => tx(async (t) => {
  const i = await t.one('SELECT i.*, k.status pstatus, k.store_id FROM order_items i JOIN packages k ON k.id = i.package_id WHERE i.id = $1', [itemId]);
  const o = i && await t.one('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [i.order_id]);
  if (!i || (scope.user && o.user_id !== scope.user) || (scope.store && i.store_id !== scope.store)) throw new Fail('Ürün bulunamadı', 404);
  const now = await t.one('SELECT i.status, k.status pstatus FROM order_items i JOIN packages k ON k.id = i.package_id WHERE i.id = $1 FOR UPDATE', [itemId]);
  if (o.status !== 'confirmed') throw new Fail('Ödemesi tamamlanmamış sipariş bütün olarak iptal edilir');
  if (now.status !== 'active' || !['new', 'preparing'].includes(now.pstatus)) throw new Fail('Kargoya verilen ürün iptal edilemez, teslim alınca iade edebilirsiniz', 409);
  await t.q("UPDATE order_items SET status = 'cancelled', cancel_reason = $2 WHERE id = $1", [itemId, why]);
  await t.q('UPDATE variants SET stock = stock + $2 WHERE id = $1', [i.variant_id, i.qty]);
  await t.q('UPDATE products SET sold = GREATEST(sold - $2, 0) WHERE id = $1', [i.product_id, i.qty]);
  await refund(t, i, o, i.net + i.ship_share);
  if (!(await t.one("SELECT 1 FROM order_items WHERE package_id = $1 AND status = 'active'", [i.package_id]))) await t.q("UPDATE packages SET status = 'cancelled' WHERE id = $1", [i.package_id]);
  await notify(t, o.user_id, 'Ürün iptal edildi', `${i.title}: ${why}. Tutar ödeme yönteminize iade edilir.`, `/siparis/${o.no}`);
  if (scope.user) await notify(t, (await t.one('SELECT user_id FROM stores WHERE id = $1', [i.store_id])).user_id, 'Alıcı ürünü iptal etti', `${o.no}: ${i.title}`, '/satici/siparisler');
});
export const acceptReturn = (id, storeId) => tx(async (t) => {
  const r = must(await t.one("SELECT * FROM returns WHERE id = $1 AND status IN ('requested','shipped') FOR UPDATE", [id]), 'İade talebi bulunamadı', 404);
  const i = await t.one('SELECT i.*, k.store_id FROM order_items i JOIN packages k ON k.id = i.package_id WHERE i.id = $1 FOR UPDATE OF i', [r.item_id]);
  if (storeId && i.store_id !== storeId) throw new Fail('İade talebi bulunamadı', 404);
  const o = await t.one('SELECT * FROM orders WHERE id = $1', [i.order_id]);
  await t.q("UPDATE returns SET status = 'accepted', closed_at = now() WHERE id = $1", [id]);
  await t.q("UPDATE order_items SET status = 'returned' WHERE id = $1", [i.id]);
  await t.q('UPDATE variants SET stock = stock + $2 WHERE id = $1', [i.variant_id, i.qty]);
  await refund(t, { ...i, delivered: true }, o, i.net); await takePoints(t, i, o);
  await notify(t, r.user_id, 'İadeniz onaylandı', `${i.title} için ${lira(i.net)} iade ediliyor.`, `/siparis/${o.no}`, { sms: true });
});
export async function shipPackage(k, { carrier, trackingNo }) {
  if (!cargo.carriers().some((c) => c.key === carrier)) throw new Fail('Kargo firması seçin');
  if (!/^[\w-]{5,40}$/.test(trackingNo)) throw new Fail('Geçerli bir takip numarası yazın');
  await tx(async (t) => {
    const n = await t.one("UPDATE packages SET status = 'shipped', carrier = $2, tracking_no = $3, shipped_at = now() WHERE id = $1 AND status IN ('new','preparing') RETURNING order_id", [k.id, carrier, trackingNo]);
    if (!n) throw new Fail('Paket kargoya verilebilecek durumda değil', 409);
    const o = await t.one('SELECT * FROM orders WHERE id = $1', [n.order_id]);
    if (o.status !== 'confirmed') throw new Fail('Siparişin ödemesi onaylanmamış', 409);
    await notify(t, o.user_id, 'Siparişiniz kargoya verildi', `${o.no} numaralı siparişiniz ${cargo.carrierName(carrier)} ile yola çıktı. Takip no: ${trackingNo}`, `/siparis/${o.no}`, { sms: true });
  });
  autoInvoice(k.id).catch((e) => console.error('otomatik fatura', k.id, e.message)); // kargoya verme islemini bekletmez
}
export const deliver = (id, scope = {}) => tx(async (t) => {
  const k = await t.one("UPDATE packages k SET status = 'delivered', delivered_at = now() FROM orders o WHERE k.id = $1 AND k.status = 'shipped' AND o.id = k.order_id AND ($2::int IS NULL OR o.user_id = $2) RETURNING o.no, o.user_id, o.provider, o.test_mode, o.id oid", [id, scope.user ?? null]);
  if (!k) throw new Fail('Paket teslim alınabilecek durumda değil', 409);
  if (k.provider === 'kapida') await t.q('UPDATE orders SET paid_at = COALESCE(paid_at, now()) WHERE id = $1', [k.oid]);
  await earnPoints(t, id, k);
  await notify(t, k.user_id, 'Siparişiniz teslim edildi', `${k.no} numaralı siparişinizi değerlendirebilirsiniz.`, `/siparis/${k.no}`);
});

// Paketi boler: secilen urunler ayni saticinin yeni paketine tasinir
export const splitPackage = (id, storeId, ids) => tx(async (t) => {
  const k = must(await t.one("SELECT k.* FROM packages k JOIN orders o ON o.id = k.order_id WHERE k.id = $1 AND k.store_id = $2 AND o.status = 'confirmed' FOR UPDATE OF k", [id, storeId]), 'Paket bulunamadı', 404);
  if (!['new', 'preparing'].includes(k.status)) throw new Fail('Yalnızca kargoya verilmemiş paket bölünebilir', 409);
  const items = await t.q("SELECT id FROM order_items WHERE package_id = $1 AND status = 'active' FOR UPDATE", [id]), move = items.filter((i) => ids.includes(i.id));
  if (!move.length || move.length === items.length) throw new Fail('Yeni pakete geçecek ürünleri seçin; en az bir ürün eski pakette kalmalı');
  const n = await t.one('INSERT INTO packages (order_id, store_id, status, ship_by) VALUES ($1,$2,$3,$4) RETURNING id', [k.order_id, k.store_id, k.status, k.ship_by]);
  await t.q('UPDATE order_items SET package_id = $1 WHERE id = ANY($2)', [n.id, move.map((i) => i.id)]);
  const o = await t.one('SELECT no, user_id FROM orders WHERE id = $1', [k.order_id]); await notify(t, o.user_id, 'Siparişiniz ayrı paketlerle gelecek', `${o.no}: satıcı ürünleri birden çok pakette gönderecek. Ek ücret alınmaz.`, `/siparis/${o.no}`, { mail: false });
  return n.id;
});

// ---- Zamanlanmis isler
export async function runRefunds() {
  for (const r of await db.q("SELECT r.*, i.gateway_item, o.no FROM refunds r JOIN order_items i ON i.id = r.item_id JOIN orders o ON o.id = i.order_id WHERE r.status = 'queued' ORDER BY r.id LIMIT 10")) {
    // Iki kez iade olmasin diye once isaretlenir; sonuc belirsizse yoneticiye duser
    if (!(await db.one("UPDATE refunds SET status = 'failed', error = 'Sonuç alınamadı, iyzico panelinden kontrol edin' WHERE id = $1 AND status = 'queued' RETURNING id", [r.id]))) continue;
    try { if (!r.gateway_item) throw new Error('iyzico işlem numarası yok'); await iyzico.refund(r.gateway_item, r.amount, r.no); await db.q("UPDATE refunds SET status = 'done', error = NULL WHERE id = $1", [r.id]); }
    catch (e) { if (e instanceof Fail) await db.q('UPDATE refunds SET error = $2 WHERE id = $1', [r.id, e.message.slice(0, 300)]); }
  }
  for (const o of await db.q("SELECT * FROM orders WHERE status = 'cancelled' AND pay_ref = 'late' LIMIT 5")) try { await iyzico.cancelPayment(o.payment_id, o.no); await db.q("UPDATE orders SET pay_ref = 'late_refunded' WHERE id = $1", [o.id]); } catch (e) { await db.q("UPDATE orders SET pay_ref = 'late_failed' WHERE id = $1", [o.id]); console.error('gec odeme iadesi', o.no, e.message); }
}
export async function expireOrders() {
  for (const o of await db.q("SELECT * FROM orders WHERE status = 'pending' AND ((provider = 'iyzico' AND pay_token IS NOT NULL AND created_at < now() - interval '2 minutes') OR expires_at < now()) ORDER BY id LIMIT 20")) try {
    const r = await settle(o); // saglayici yanit vermezse hata olur ve siparis iptal edilmez, sonraki turda yine sorulur
    if (r.status === 'pending' && new Date(o.expires_at) < new Date()) await cancelPending(o.id, 'Ödeme süresi doldu');
  } catch (e) { console.error('odeme kontrolu', o.no, e.message); }
  for (const o of await db.q("SELECT * FROM orders WHERE status = 'cancelled' AND provider = 'iyzico' AND pay_token IS NOT NULL AND payment_id IS NULL AND created_at > now() - interval '3 hours'")) await settle(o).catch(() => {});
}
export async function trackPackages() {
  for (const k of await db.q("SELECT * FROM packages WHERE status = 'shipped' AND (checked_at IS NULL OR checked_at < now() - interval '3 hours') ORDER BY checked_at NULLS FIRST LIMIT 15")) {
    await db.q('UPDATE packages SET checked_at = now() WHERE id = $1', [k.id]);
    if (cargo.canTrack(k.carrier)) try {
      const r = await cargo.track(k.carrier, k.tracking_no);
      await db.q('UPDATE packages SET tracking = $2 WHERE id = $1', [k.id, JSON.stringify(r)]);
      if (r.status === 'delivered') { await deliver(k.id); continue; }
    } catch (e) { console.error('kargo', k.carrier, e.message); }
    if (new Date(k.shipped_at) < Date.now() - 12 * 864e5) await deliver(k.id).catch(() => {}); // 12 gun itiraz yoksa teslim sayilir
  }
}
export async function makePayouts() {
  const days = Number(mod('satis').iade_gun) || 14;
  const rows = await db.q(`SELECT i.*, k.store_id FROM order_items i JOIN packages k ON k.id = i.package_id JOIN orders o ON o.id = i.order_id WHERE i.status = 'active' AND i.payout_id IS NULL AND k.status = 'delivered' AND NOT o.test_mode
    AND k.delivered_at < now() - interval '1 day' * $1 AND NOT EXISTS (SELECT 1 FROM returns r WHERE r.item_id = i.id AND r.status IN ('requested','shipped')) LIMIT 500`, [days]);
  const ready = [];
  for (const i of rows) { if (i.gateway_amount > 0 && i.gateway_item) try { await iyzico.approve(i.gateway_item); } catch (e) { console.error('hakedis onayi', i.id, e.message); continue; } ready.push(i); }
  for (const id of new Set(ready.map((i) => i.store_id))) await tx(async (t) => {
    const own = ready.filter((i) => i.store_id === id), rest = own.reduce((a, i) => a + i.seller_amount - i.gateway_amount, 0);
    const p = await t.one('INSERT INTO payouts (store_id, amount, status, reference, paid_at) VALUES ($1,$2,$3,$4,$5) RETURNING id', [id, rest, rest > 0 ? 'pending' : 'paid', rest > 0 ? null : 'iyzico', rest > 0 ? null : new Date()]);
    await t.q('UPDATE order_items SET payout_id = $1 WHERE id = ANY($2) AND payout_id IS NULL', [p.id, own.map((i) => i.id)]);
  });
}
