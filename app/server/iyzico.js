// iyzico Checkout Form (kart bilgisi iyzico'nun sayfasinda girilir, bu sunucuya hic gelmez)
import crypto from 'node:crypto';
import { feature, mod } from './settings.js';
import { Fail, same } from './lib.js';

const price = (k) => { const s = (k / 100).toFixed(2).replace(/0$/, ''); return s; }; // 10.0, 10.5, 10.55
async function call(path, body, method = 'POST') {
  const c = mod('iyzico');
  if (!c.anahtar || !c.gizli) throw new Fail('iyzico anahtarları girilmemiş', 503);
  const rnd = `${Date.now()}${crypto.randomBytes(8).toString('hex')}`, text = JSON.stringify({ locale: 'tr', ...body });
  const sig = crypto.createHmac('sha256', c.gizli).update(rnd + path + text).digest('hex');
  const r = await fetch(c.url + path, { method, signal: AbortSignal.timeout(25000), headers: { 'Content-Type': 'application/json', 'x-iyzi-rnd': rnd, Authorization: `IYZWSv2 ${Buffer.from(`apiKey:${c.anahtar}&randomKey:${rnd}&signature:${sig}`).toString('base64')}` }, body: text });
  return r.json();
}
const ok = (j) => { if (j.status !== 'success') throw new Fail(`iyzico: ${j.errorMessage || 'işlem başarısız'}`, 502); return j; };
export const isTest = () => /sandbox/.test(mod('iyzico').url);
const signed = (j, fields) => same(j.signature || '', crypto.createHmac('sha256', mod('iyzico').gizli).update(fields.map((f) => String(j[f] ?? '')).join(':')).digest('hex'));

export async function startPayment({ order, items, user, callbackUrl, clientIp }) {
  const c = mod('iyzico'), a = order.address, names = a.name.trim().split(/\s+/), last = names.length > 1 ? names.pop() : '-';
  const addr = { contactName: a.name, city: a.city, country: 'Turkey', address: `${a.line} ${a.district}` };
  const j = ok(await call('/payment/iyzipos/checkoutform/initialize/auth/ecom', {
    conversationId: order.no, price: price(order.total), paidPrice: price(order.total), currency: 'TRY', basketId: order.no, paymentGroup: order.extra ? 'LISTING' : 'PRODUCT', callbackUrl, ...(user.card_key && feature('kayitli_kart') ? { cardUserKey: user.card_key } : {}),
    enabledInstallments: [1, ...String(c.taksit).split(',').map(Number).filter((n) => [2, 3, 6, 9, 12].includes(n))],
    buyer: { id: String(user.id), name: names.join(' ') || a.name, surname: last, gsmNumber: `+90${a.phone}`, email: user.email, identityNumber: '11111111111', registrationAddress: addr.address, ip: clientIp.replace(/^::ffff:/, ''), city: a.city, country: 'Turkey' },
    shippingAddress: addr, billingAddress: addr,
    basketItems: items.filter((i) => i.charged > 0).map((i) => ({ id: String(i.id), name: i.title.slice(0, 200), category1: i.category || 'Genel', itemType: order.extra ? 'VIRTUAL' : 'PHYSICAL', price: price(i.charged), ...(i.gateway_amount > 0 ? { subMerchantKey: i.submerchant_key, subMerchantPrice: price(i.gateway_amount) } : {}) })),
  }));
  return { token: j.token, url: j.paymentPageUrl };
}
// Doner: { state: 'paid'|'failed'|'waiting', ... }. Tarayicidan gelen bilgiye degil, buraya guvenilir.
export async function checkPayment(order) {
  const j = await call('/payment/iyzipos/checkoutform/auth/ecom/detail', { conversationId: order.no, token: order.pay_token });
  if (j.status !== 'success') return { state: 'waiting', error: j.errorMessage };
  if (j.paymentStatus !== 'SUCCESS') return { state: j.paymentStatus === 'FAILURE' ? 'failed' : 'waiting', error: j.errorMessage };
  if (!signed(j, ['paymentStatus', 'paymentId', 'currency', 'basketId', 'conversationId', 'paidPrice', 'price', 'token'])) return { state: 'waiting', error: 'iyzico imzası doğrulanamadı' };
  if (j.fraudStatus === 0) return { state: 'waiting', error: 'iyzico güvenlik incelemesinde' };
  if (j.fraudStatus === -1) return { state: 'failed', error: 'iyzico güvenlik kontrolü reddetti' };
  if (j.basketId !== order.no || j.currency !== 'TRY' || Math.round(Number(j.price) * 100) !== order.total) return { state: 'waiting', error: 'Tutar uyuşmuyor' };
  return { state: 'paid', paymentId: String(j.paymentId), cardKey: feature('kayitli_kart') ? j.cardUserKey : null, items: (j.itemTransactions || []).map((x) => ({ id: Number(x.itemId), ref: String(x.paymentTransactionId) })) };
}
export const refund = async (ref, amount, no) => ok(await call('/payment/refund', { conversationId: no, paymentTransactionId: ref, price: price(amount), currency: 'TRY', ip: '127.0.0.1' }));
export const cancelPayment = async (paymentId, no) => ok(await call('/payment/cancel', { conversationId: no, paymentId, ip: '127.0.0.1' }));
export const approve = async (ref) => ok(await call('/payment/iyzipos/item/approve', { conversationId: ref, paymentTransactionId: ref }));
export async function cards(user) { if (!user.card_key) return []; const j = await call('/cardstorage/cards', { cardUserKey: user.card_key }); return (j.cardDetails || []).map((c) => ({ token: c.cardToken, name: c.cardAlias || c.cardFamily || '', bank: c.cardBankName || '', brand: c.cardAssociation || '', last4: c.lastFourDigits, until: `${c.expireMonth}/${c.expireYear}` })); }
export const removeCard = async (user, token) => ok(await call('/cardstorage/card', { cardUserKey: user.card_key, cardToken: token }, 'DELETE'));
export async function createSubMerchant(s) {
  const [last, ...rest] = String(s.legal_name || s.name).trim().split(/\s+/).reverse(), personal = s.kind === 'PERSONAL';
  const j = ok(await call('/onboarding/submerchant', { conversationId: `S${s.id}`, subMerchantExternalId: `S${s.id}-${Date.now()}`, subMerchantType: s.kind, name: s.name, address: `${s.address} ${s.district}/${s.city}`, email: s.email, gsmNumber: `+90${s.phone}`, iban: s.iban, currency: 'TRY',
    ...(personal ? { contactName: rest.reverse().join(' ') || last, contactSurname: last, identityNumber: s.identity_no } : { legalCompanyTitle: s.legal_name, taxOffice: s.tax_office, ...(s.kind === 'PRIVATE_COMPANY' ? { identityNumber: s.identity_no } : { taxNumber: s.tax_no }) }) }));
  return j.subMerchantKey;
}
// Anahtarlar dogru mu? Olmayan bir token sorulur; yetki hatasi degilse anahtarlar gecerlidir.
export async function testKeys() {
  const j = await call('/payment/iyzipos/checkoutform/auth/ecom/detail', { conversationId: 'test', token: 'deneme' });
  if (['1000', '1001', '100001'].includes(String(j.errorCode)) || /api bilgileri|imza|signature/i.test(j.errorMessage || '')) throw new Fail(`iyzico: ${j.errorMessage}`);
  return isTest() ? 'Anahtarlar geçerli (deneme ortamı)' : 'Anahtarlar geçerli (GERÇEK satış ortamı)';
}
