// Paket faturasi: bir kez kesilir, hata olursa ayni kimlikle tekrar denenir (cift fatura olusmaz)
import crypto from 'node:crypto';
import { db, tx } from './db.js';
import { Fail, must } from './lib.js';
import { feature, mod } from './settings.js';
import { carrierName } from './cargo.js';
import { PROVIDERS } from './providers.js';
import { notify, siteUrl } from './messaging.js';
import * as E from './einvoice.js';
export const invoiceOn = () => feature('efatura') && !!E.provider();
const save = (id, v) => db.q('UPDATE packages SET invoice = $2 WHERE id = $1', [id, v]);
const load = async (id) => must(await db.one('SELECT k.*, o.no, o.user_id buyer_id, o.address, o.provider, o.paid_at, o.created_at ordered, s.user_id seller_id FROM packages k JOIN orders o ON o.id = k.order_id JOIN stores s ON s.id = k.store_id WHERE k.id = $1', [id]), 'Paket bulunamadı', 404);
const storeOf = (k) => db.one('SELECT * FROM stores WHERE id = $1', [k.store_id]);
export async function invoicePackage(id) {
  if (!invoiceOn()) throw new Fail('e-Fatura kapalı', 403);
  const inv = await tx(async (t) => {
    const k = must(await t.one("SELECT k.invoice, k.status FROM packages k JOIN orders o ON o.id = k.order_id WHERE k.id = $1 AND o.status = 'confirmed' FOR UPDATE OF k", [id]), 'Paket bulunamadı', 404), i = k.invoice;
    if (k.status === 'cancelled') throw new Fail('İptal edilen pakete fatura kesilmez');
    if (i?.status === 'sent') throw new Fail('Bu paketin faturası zaten kesildi', 409);
    if (i?.status === 'sending' && Date.now() - new Date(i.at) < 120000) throw new Fail('Fatura kesiliyor, biraz bekleyin', 409);
    const n = { uuid: i?.status === 'cancelled' || !i ? crypto.randomUUID() : i.uuid, tried: i && i.status !== 'cancelled', status: 'sending', at: new Date() };
    await t.q('UPDATE packages SET invoice = $2 WHERE id = $1', [id, n]); return n;
  });
  const k = await load(id), s = await storeOf(k), a = k.address, now = new Date(); let r;
  try {
    const acc = E.accountOf(s), open = !acc.own; // ortak deneme hesabina gercek kisi bilgisi gonderilmez
    const items = await db.q("SELECT * FROM order_items WHERE package_id = $1 AND status = 'active' ORDER BY id", [id]);
    const c = mod(k.carrier || 'yurtici'), bill = a.bill || a, no = /^\d{10,11}$/.test(a.tax_no || '') ? a.tax_no : '11111111111';
    r = await E.send(s, { uuid: inv.uuid, local: inv.uuid, no: k.no, date: now, ordered: k.ordered, paid: k.paid_at || now, shipped: k.shipped_at || now, site: open ? 'https://example.com' : siteUrl() || 'https://example.com', payName: PROVIDERS[k.provider] || 'Cüzdan', payType: { iyzico: 'KREDIKARTI/BANKAKARTI', havale: 'EFT/HAVALE', kapida: 'KAPIDAODEME' }[k.provider] || `DIGER - ${PROVIDERS[k.provider] || 'Cüzdan'}`, carrier: k.carrier && c.vkn ? { name: carrierName(k.carrier), no: c.vkn } : null, test: E.isTestInvoice(),
      seller: open ? { address: 'Örnek adres', district: 'Kadıköy', city: 'İstanbul' } : { address: s.address, district: s.district, city: s.city, phone: s.phone, mail: s.email, office: s.tax_office },
      buyer: open ? { no: '11111111111', name: 'Deneme Alıcı', address: 'Örnek adres', district: 'Bornova', city: 'İzmir' } : { no, name: (no.length === 10 && a.company) || a.name, office: a.tax_office, address: bill.line, district: bill.district, city: bill.city, phone: a.phone },
      lines: E.lines(items, items.reduce((x, i) => x + i.ship_share, 0)) });
  } catch (e) {
    if (inv.tried && /LocalDocumentId|mevcut/i.test(e.message)) r = { provider: E.provider(), id: inv.uuid, number: '', kind: 'e-Arşiv' }; // onceki deneme aslinda ulasmis
    else { await save(id, { uuid: inv.uuid, status: 'error', error: e.message.slice(0, 300), at: now }); throw e instanceof Fail ? e : new Fail(`Fatura kesilemedi: ${e.message}`.slice(0, 200), 502); }
  }
  await save(id, { uuid: inv.uuid, ...r, status: 'sent', test: E.isTestInvoice(), at: now });
  await notify(db, k.buyer_id, 'Faturanız hazır', `${k.no} numaralı siparişinizin faturasını sipariş sayfasından açabilirsiniz.`, `/siparis/${k.no}`);
  return r;
}
export async function autoInvoice(id) {
  if (!invoiceOn() || !mod(E.provider()).otomatik) return;
  try { await invoicePackage(id); } catch (e) { const k = await load(id); await notify(db, k.seller_id, 'Fatura kesilemedi', `${k.no}: ${e.message}. Siparişler sayfasından tekrar deneyebilirsiniz.`, '/satici/siparisler'); }
}
export async function invoicePdf(id) { const k = await load(id); if (k.invoice?.status !== 'sent') throw new Fail('Bu paketin faturası yok', 404); return E.pdf(await storeOf(k), k.invoice); }
export async function cancelInvoice(id) { const k = await load(id); if (k.invoice?.status !== 'sent') throw new Fail('İptal edilecek fatura yok', 404); await E.cancel(await storeOf(k), k.invoice); await save(id, { ...k.invoice, status: 'cancelled' }); await notify(db, k.buyer_id, 'Faturanız iptal edildi', `${k.no} numaralı sipariş`, `/siparis/${k.no}`); }
