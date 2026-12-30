// Satici panelinin ek bolumleri (seller yetkisi seller.js icinde kontrol edilmistir)
import crypto from 'node:crypto';
import { Router } from 'express';
import { db, tx } from '../db.js';
import { Fail, approved, email, int, kurus, limit, lira, must, seal, sha, str } from '../lib.js';
import { feature, mod, need } from '../settings.js';
import { PERMS } from '../team.js';
import { splitPackage } from '../orders.js';
import { cancelInvoice, invoiceOn, invoicePackage, invoicePdf } from '../invoices.js';
import * as E from '../einvoice.js';
import { runBuybox } from '../market.js';
import { runFeeds } from '../feedimport.js';
import { notify, siteUrl } from '../messaging.js';
import { listMessages, sendPdf, writeMessage } from './extra.js';
import { payExtra } from './checkout.js';
import { setPrice, tell } from './seller.js';

const r = Router(), id = (req) => must(int(req.params.id, 1), 'Geçersiz kayıt'), ok = (res) => res.json({ ok: true });
r.get('/categories', async (_req, res) => res.json(await db.q('SELECT id, parent_id, name FROM categories ORDER BY sort, name')));
// ---- Toplu fiyat ve stok: [{barcode, price (TL), stock}] veya {percent}
r.post('/products/bulk', approved, async (req, res) => {
  need('toplu_fiyat'); limit(`toplufiyat:${req.store.id}`, 120, 60); const b = req.body || {}, out = { updated: 0, errors: [] }, touched = new Set();
  if (b.percent !== undefined) {
    const p = Number(String(b.percent).replace(',', '.')); if (!(p >= -90 && p <= 500) || !p) throw new Fail('Yüzde -90 ile 500 arasında olmalı');
    for (const x of await db.q("UPDATE products SET price = GREATEST(100, ROUND(price * (100 + $2::numeric) / 100)), flash_price = CASE WHEN flash_price >= GREATEST(100, ROUND(price * (100 + $2::numeric) / 100)) THEN NULL ELSE flash_price END WHERE store_id = $1 AND status <> 'archived' RETURNING id", [req.store.id, p])) { touched.add(x.id); out.updated++; }
  } else for (const [i, x] of (Array.isArray(b.rows) ? b.rows.slice(0, 1000) : []).entries()) try {
    const code = must(str(x.barcode, 40), 'barkod yok'), v = must(await db.one("SELECT v.id, v.product_id FROM variants v JOIN products p ON p.id = v.product_id WHERE p.store_id = $1 AND v.barcode = $2 AND v.active AND p.status <> 'archived' LIMIT 1", [req.store.id, code]), `barkod bulunamadı: ${code}`);
    const price = str(x.price) ? must(kurus(x.price), 'fiyat hatalı') : null, stock = str(x.stock) ? int(x.stock, 0, 20000) : null; if (str(x.stock) && stock === null) throw new Fail('stok hatalı'); if (price !== null && price < 100) throw new Fail('fiyat en az 1 TL olmalı');
    if (price === null && stock === null) throw new Fail('fiyat veya stok yazın');
    await tx((t) => setPrice(t, v.id, price, stock)); touched.add(v.product_id); out.updated++;
  } catch (e) { if (!(e instanceof Fail)) throw e; out.errors.push(`${i + 1}. satır: ${e.message}`); }
  for (const p of touched) await tell(p); runBuybox().catch(() => {}); res.json(out);
});
// ---- Paket bolme ve fatura
const pack = async (req) => must(await db.one("SELECT k.id FROM packages k JOIN orders o ON o.id = k.order_id WHERE k.id = $1 AND k.store_id = $2 AND o.status = 'confirmed'", [id(req), req.store.id]), 'Paket bulunamadı', 404).id;
r.post('/packages/:id/split', async (req, res) => { need('paket_bol'); res.json({ id: await splitPackage(await pack(req), req.store.id, (Array.isArray(req.body?.items) ? req.body.items : []).map(Number)) }); });
r.post('/packages/:id/einvoice', async (req, res) => { limit(`fatura:${req.store.id}`, 100, 60); res.json(await invoicePackage(await pack(req))); });
r.get('/packages/:id/einvoice', async (req, res) => sendPdf(res, await invoicePdf(await pack(req))));
r.post('/packages/:id/einvoice/cancel', async (req, res) => { await cancelInvoice(await pack(req)); ok(res); });
r.get('/einvoice', async (req, res) => { const p = E.provider(), a = req.store.einvoice; res.json({ on: invoiceOn(), provider: p, name: E.NAMES[p], test: E.isTestInvoice(), saved: a?.provider === p ? { user: a.user, at: a.at, company: a.company } : null }); });
r.put('/einvoice', async (req, res) => {
  const p = must(invoiceOn() && E.provider(), 'e-Fatura kapalı', 403); limit(`efatura:${req.store.id}`, 15, 60); if (req.body?.remove === true) { await db.q('UPDATE stores SET einvoice = NULL WHERE id = $1', [req.store.id]); return ok(res); }
  const user = str(req.body?.user, 200), pass = must(str(req.body?.pass, 3000), 'Şifre veya API anahtarı yazın'); if (p === 'uyumsoft') must(user, 'Kullanıcı adı yazın');
  let who; try { who = await E.whoAmI({ p, url: mod(p).url, user, pass }); } catch (e) { throw e instanceof Fail ? e : new Fail(`${E.NAMES[p]} yanıt vermedi`, 502); }
  await db.q('UPDATE stores SET einvoice = $2 WHERE id = $1', [req.store.id, { provider: p, user, pass: seal(pass), company: `${who.name} (${who.no})`, at: new Date() }]); res.json({ company: who.name });
});
// ---- Mesajlar
r.get('/messages', async (req, res) => { need('mesaj'); res.json(await db.q("SELECT t.id, u.name, t.store_unread unread, t.last_at, (SELECT left(m.text, 120) FROM messages m WHERE m.thread_id = t.id ORDER BY m.id DESC LIMIT 1) last FROM threads t JOIN users u ON u.id = t.user_id WHERE t.store_id = $1 ORDER BY t.last_at DESC LIMIT 200", [req.store.id])); });
const thread = async (req) => must(await db.one('SELECT t.*, u.name FROM threads t JOIN users u ON u.id = t.user_id WHERE t.id = $1 AND t.store_id = $2', [id(req), req.store.id]), 'Konuşma bulunamadı', 404);
r.get('/messages/:id', async (req, res) => { need('mesaj'); const t = await thread(req); await db.q('UPDATE threads SET store_unread = 0 WHERE id = $1 AND store_unread > 0', [t.id]); res.json({ who: { name: t.name }, orders: await db.q("SELECT DISTINCT o.no, o.id FROM orders o JOIN packages k ON k.order_id = o.id WHERE o.user_id = $1 AND k.store_id = $2 AND o.status = 'confirmed' ORDER BY o.id DESC LIMIT 5", [t.user_id, req.store.id]), messages: await listMessages(t.id, req.query.after) }); });
r.post('/messages/:id', async (req, res) => { need('mesaj'); limit(`mesajs:${req.store.id}`, 300, 10); res.json(await writeMessage(await thread(req), true, must(str(req.body?.text, 2000), 'Mesajınızı yazın'))); });
// ---- Reklam
r.get('/ads', async (req, res) => { need('reklam'); res.json({ balance: req.store.ad_balance, min_cpc: kurus(mod('reklam').en_az) || 100, min_load: kurus(mod('reklam').yukleme) || 10000, can_load: !req.via, ads: await db.q("SELECT a.*, p.title, p.images, p.slug, p.status pstatus, (SELECT COUNT(*) FROM ad_clicks c WHERE c.ad_id = a.id) clicks, (SELECT COALESCE(SUM(cost),0) FROM ad_clicks c WHERE c.ad_id = a.id) spent FROM ads a JOIN products p ON p.id = a.product_id WHERE a.store_id = $1 ORDER BY a.id DESC", [req.store.id]), products: await db.q("SELECT id, title FROM products WHERE store_id = $1 AND status = 'approved' AND NOT EXISTS (SELECT 1 FROM ads a WHERE a.product_id = products.id) ORDER BY title LIMIT 500", [req.store.id]) }); });
const bid = (b) => { const min = kurus(mod('reklam').en_az) || 100, cpc = int(b.cpc, min, 1e6), daily = int(b.daily, 100, 1e8); if (!cpc) throw new Fail(`Tıklama ücreti en az ${lira(min)} olmalı`); if (!daily || daily < cpc) throw new Fail('Günlük bütçe tıklama ücretinden düşük olamaz'); return [cpc, daily]; };
r.post('/ads', approved, async (req, res) => { need('reklam'); const v = bid(req.body || {}), p = must(await db.one("SELECT id FROM products WHERE id = $1 AND store_id = $2 AND status = 'approved'", [int(req.body?.product_id, 1), req.store.id]), 'Yayındaki bir ürün seçin'); must(await db.one('INSERT INTO ads (store_id, product_id, cpc, daily) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id', [req.store.id, p.id, ...v]), 'Bu ürünün reklamı zaten var', 409); ok(res); });
r.put('/ads/:id', async (req, res) => { need('reklam'); must(await db.one('UPDATE ads SET cpc = $3, daily = $4, active = $5 WHERE id = $1 AND store_id = $2 RETURNING id', [id(req), req.store.id, ...bid(req.body || {}), req.body?.active !== false]), 'Reklam bulunamadı', 404); ok(res); });
r.post('/ads/load', approved, async (req, res) => { need('reklam'); if (req.via) throw new Fail('Bakiyeyi mağaza sahibi yükler', 403); const min = kurus(mod('reklam').yukleme) || 10000, amount = int(req.body?.amount, min, 1e7); if (!amount) throw new Fail(`En az ${lira(min)} yükleyebilirsiniz`); res.json(await payExtra(req, { type: 'ad', amount, store_id: req.store.id }, 'Reklam bakiyesi')); });
// ---- API anahtari ve XML
r.get('/integration', async (req, res) => { need('satici_api'); res.json({ base: siteUrl() ? `${siteUrl()}api/seller/` : '', feed_url: siteUrl() ? `${siteUrl()}api/feed.xml?magaza=${req.store.slug}` : '', keys: await db.q('SELECT id, name, tail, used_at, created_at FROM api_keys WHERE store_id = $1 ORDER BY id DESC', [req.store.id]), feed: await db.one('SELECT url, category_id, margin, active, last_at, next_at, result FROM feeds WHERE store_id = $1', [req.store.id]) || null }); });
r.post('/integration/keys', approved, async (req, res) => { need('satici_api'); if ((await db.one('SELECT COUNT(*) n FROM api_keys WHERE store_id = $1', [req.store.id])).n >= 5) throw new Fail('En çok 5 anahtar açılabilir'); const key = `pz_${crypto.randomBytes(24).toString('hex')}`; await db.q('INSERT INTO api_keys (store_id, name, hash, tail) VALUES ($1,$2,$3,$4)', [req.store.id, str(req.body?.name, 60) || 'Anahtar', sha(key), key.slice(-4)]); res.json({ key }); });
r.delete('/integration/keys/:id', async (req, res) => { await db.q('DELETE FROM api_keys WHERE id = $1 AND store_id = $2', [id(req), req.store.id]); ok(res); });
r.put('/integration/feed', approved, async (req, res) => {
  need('satici_api'); limit(`xml:${req.store.id}`, 20, 60); const b = req.body || {}; if (b.remove === true) { await db.q('DELETE FROM feeds WHERE store_id = $1', [req.store.id]); return ok(res); }
  const url = str(b.url, 1000); if (!/^https:\/\/[^\s"<>]+$/i.test(url)) throw new Fail('XML adresi https:// ile başlamalı'); const margin = int(b.margin || 0, -50, 300); if (margin === null) throw new Fail('Fiyat farkı yüzdesi -50 ile 300 arasında olmalı');
  await db.q('INSERT INTO feeds (store_id, url, category_id, margin, active) VALUES ($1,$2,(SELECT id FROM categories WHERE id = $3),$4,$5) ON CONFLICT (store_id) DO UPDATE SET url = excluded.url, category_id = excluded.category_id, margin = excluded.margin, active = excluded.active, next_at = now(), result = NULL', [req.store.id, url, int(b.category_id, 1), margin, b.active !== false]);
  runFeeds().catch((e) => console.error('xml', e.message)); ok(res);
});
// ---- Ekip
const team = (sid) => db.q('SELECT f.user_id id, u.name, u.email, f.perms FROM store_staff f JOIN users u ON u.id = f.user_id WHERE f.store_id = $1 ORDER BY f.created_at', [sid]);
r.get('/team', async (req, res) => { need('ekip'); res.json({ perms: PERMS, members: await team(req.store.id) }); });
r.put('/team', approved, async (req, res) => {
  need('ekip'); limit(`ekip:${req.store.id}`, 30, 60); const perms = (Array.isArray(req.body?.perms) ? req.body.perms : []).filter((p) => Object.hasOwn(PERMS, p)); if (!perms.length) throw new Fail('En az bir yetki seçin');
  const u = must(await db.one('SELECT id, name FROM users WHERE email = $1 AND NOT blocked', [must(email(req.body?.email), 'Geçerli bir e-posta yazın')]), 'Bu e-postayla üye yok; önce siteye üye olmalı', 404);
  if (await db.one('SELECT 1 FROM stores WHERE user_id = $1', [u.id])) throw new Fail('Bu kişinin kendi mağazası var');
  must(await db.one('INSERT INTO store_staff (user_id, store_id, perms) VALUES ($1,$2,$3) ON CONFLICT (user_id) DO UPDATE SET perms = excluded.perms WHERE store_staff.store_id = $2 RETURNING user_id', [u.id, req.store.id, JSON.stringify(perms)]), 'Bu kişi başka bir mağazanın ekibinde', 409);
  await notify(db, u.id, `${req.store.name} ekibine eklendiniz`, 'Satıcı paneline Hesabım sayfasından girebilirsiniz.', '/satici'); ok(res);
});
r.delete('/team/:id', async (req, res) => { await db.q('DELETE FROM store_staff WHERE user_id = $1 AND store_id = $2', [id(req), req.store.id]); ok(res); });
export default r;
