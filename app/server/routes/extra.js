// Alicinin ek ozellikleri: mesaj, puan, hediye karti, kayitli kart, oneri, harita noktalari, ceviri, uygulama dosyalari
import { Router } from 'express';
import { db, tx } from '../db.js';
import { Fail, auth, int, ip, kurus, limit, must, str } from '../lib.js';
import { feature, mod, need } from '../settings.js';
import { convertPoints, giftCards, pointsState, redeemGift } from '../wallet.js';
import { unseal } from '../lib.js';
import * as iyzico from '../iyzico.js';
import { invoicePdf } from '../invoices.js';
import { RECO, adClick, currencies, seenBy } from '../market.js';
import { siteUrl, notify } from '../messaging.js';
import { payExtra } from './checkout.js';
import { cards } from './shop.js';

const r = Router();
// ---- Mesajlar (alici tarafi ve ortak islevler)
const text = (req) => must(str(req.body?.text, 2000), 'Mesajınızı yazın');
export const listMessages = (id, after) => db.q('SELECT id, staff, text, created_at at FROM messages WHERE thread_id = $1 AND id > $2 ORDER BY id DESC LIMIT 200', [id, int(after, 0) || 0]).then((x) => x.reverse());
export async function writeMessage(th, staff, body) {
  const m = await tx(async (t) => { const x = await t.one('INSERT INTO messages (thread_id, staff, text) VALUES ($1,$2,$3) RETURNING id, staff, text, created_at at', [th.id, staff, body]); const u = await t.one(`UPDATE threads SET last_at = now(), ${staff ? 'user_unread = user_unread + 1' : 'store_unread = store_unread + 1'} WHERE id = $1 RETURNING *`, [th.id]); return { ...x, first: (staff ? u.user_unread : u.store_unread) === 1 }; });
  if (m.first) { const s = await db.one('SELECT name, user_id FROM stores WHERE id = $1', [th.store_id]); await notify(db, staff ? th.user_id : s.user_id, staff ? `${s.name} size yazdı` : 'Yeni müşteri mesajı', body.slice(0, 200), staff ? `/mesajlar/${th.store_id}` : `/satici/mesajlar/${th.id}`); }
  return m;
}
r.get('/account/messages', auth, async (req, res) => { need('mesaj'); res.json(await db.q("SELECT t.store_id id, s.name, s.logo, t.user_unread unread, t.last_at, (SELECT left(m.text, 120) FROM messages m WHERE m.thread_id = t.id ORDER BY m.id DESC LIMIT 1) last FROM threads t JOIN stores s ON s.id = t.store_id WHERE t.user_id = $1 ORDER BY t.last_at DESC LIMIT 100", [req.user.id])); });
r.get('/account/messages/:id', auth, async (req, res) => {
  need('mesaj'); const s = must(await db.one("SELECT id, name, slug, logo FROM stores WHERE id = $1 AND status = 'approved'", [int(req.params.id, 1)]), 'Mağaza bulunamadı', 404), th = await db.one('UPDATE threads SET user_unread = 0 WHERE user_id = $1 AND store_id = $2 RETURNING id', [req.user.id, s.id]);
  res.json({ who: s, messages: th ? await listMessages(th.id, req.query.after) : [] });
});
r.post('/account/messages/:id', auth, async (req, res) => {
  need('mesaj'); limit(`mesaj:${req.user.id}`, 60, 10); const body = text(req), s = must(await db.one("SELECT id, user_id FROM stores WHERE id = $1 AND status = 'approved'", [int(req.params.id, 1)]), 'Mağaza bulunamadı', 404);
  if (s.user_id === req.user.id) throw new Fail('Kendi mağazanıza yazamazsınız');
  res.json(await writeMessage(await db.one('INSERT INTO threads (user_id, store_id) VALUES ($1,$2) ON CONFLICT (user_id, store_id) DO UPDATE SET last_at = now() RETURNING *', [req.user.id, s.id]), false, body));
});
// ---- Puan, hediye karti, kayitli kart
r.get('/account/points', auth, async (req, res) => { need('puan'); res.json({ ...(await pointsState(db, req.user)), rate: mod('puan').oran, rows: await db.q('SELECT amount, note, created_at FROM points_tx WHERE user_id = $1 ORDER BY id DESC LIMIT 100', [req.user.id]) }); });
r.post('/account/points/convert', auth, async (req, res) => { need('puan'); need('cuzdan'); res.json({ amount: await convertPoints(req.user.id) }); });
const amounts = () => String(mod('hediye').tutarlar).split(',').map((x) => kurus(x)).filter(Boolean).slice(0, 12);
r.get('/account/gift-cards', auth, async (req, res) => { need('hediye_karti'); res.json({ amounts: amounts(), cards: (await giftCards(req.user.id)).map((c) => ({ ...c, code: unseal(c.code) })) }); });
r.post('/account/gift-cards', auth, async (req, res) => {
  need('hediye_karti'); need('cuzdan'); const b = req.body || {}, amount = int(b.amount, 1); if (!amounts().includes(amount)) throw new Fail('Tutar seçin');
  const to = str(b.email, 200).toLowerCase(); if (to && !/^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(to)) throw new Fail('Alıcının e-posta adresi hatalı');
  res.json(await payExtra(req, { type: 'gift', amount, email: to || null, from: req.user.name, note: str(b.note, 300) }, 'Hediye kartı'));
});
r.post('/account/gift-cards/redeem', auth, async (req, res) => { need('hediye_karti'); need('cuzdan'); limit(`hediye:${req.user.id}`, 10, 60); limit(`hediye:${ip(req)}`, 20, 60); res.json({ amount: await redeemGift(req.user.id, str(req.body?.code, 40)) }); });
r.get('/account/cards', auth, async (req, res) => { need('kayitli_kart'); res.json(await iyzico.cards(req.user)); });
r.delete('/account/cards/:token', auth, async (req, res) => { need('kayitli_kart'); if (!(await iyzico.cards(req.user)).some((c) => c.token === req.params.token)) throw new Fail('Kart bulunamadı', 404); await iyzico.removeCard(req.user, req.params.token); res.json({ ok: true }); });
export const sendPdf = (res, buf) => res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': 'inline; filename="fatura.pdf"', 'Cache-Control': 'private, no-store' }).send(buf);
r.get('/account/packages/:id/invoice', auth, async (req, res) => { const k = must(await db.one('SELECT k.id FROM packages k JOIN orders o ON o.id = k.order_id WHERE k.id = $1 AND o.user_id = $2', [int(req.params.id, 1), req.user.id]), 'Fatura bulunamadı', 404); sendPdf(res, await invoicePdf(k.id)); });
// ---- Vitrin
r.get('/recommend', async (req, res) => {
  if (!feature('oneri')) return res.json([]);
  const ids = [...new Set([...str(req.query.ids, 400).split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0 && n < 2147483648).slice(0, 20), ...(req.user ? await seenBy(req.user.id) : [])])]; if (!ids.length) return res.json([]);
  res.json(await cards("NOT (p.id = ANY($1)) AND p.buybox AND EXISTS (SELECT 1 FROM products z WHERE z.id = ANY($1) AND (z.category_id = p.category_id OR (z.brand <> '' AND z.brand = p.brand) OR p.category_id IN (SELECT c.id FROM categories c JOIN categories d ON d.parent_id = c.parent_id WHERE d.id = z.category_id)))", [ids], RECO, 12));
});
r.post('/ads/:id/click', async (req, res) => { limit(`reklam:${ip(req)}`, 60, 10); await adClick(int(req.params.id, 1) || 0, req.user, ip(req)); res.json({ ok: true }); });
r.get('/pickup-points', async (_req, res) => res.json(feature('harita') ? await db.q('SELECT id, name, address, city, district, hours, lat, lng FROM pickup_points WHERE active ORDER BY city, name LIMIT 2000') : []));
r.get('/i18n/:lang', (req, res) => res.json(Object.fromEntries(String(mod('diller').ek).split('\n').map((l) => /^\s*(\w\w)\s*\|\s*(.+?)\s*=\s*(.+?)\s*$/.exec(l)).filter((m) => m && m[1] === req.params.lang).map((m) => [m[2], m[3]]))));
const xe = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
// Google Merchant / Facebook katalog bicimi
r.get('/feed.xml', async (req, res) => {
  need('satici_api'); limit(`feed:${ip(req)}`, 30, 10); const base = must(siteUrl(), 'Site adresi ayarlanmamış', 503), slug = str(req.query.magaza, 100), g = mod('genel');
  const rows = await cards(slug ? 's.slug = $1' : 'true', slug ? [slug] : [], 'p.id DESC', 5000), money = (k) => `${(k / 100).toFixed(2)} TRY`;
  res.set('Cache-Control', 'public, max-age=900').type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:g="http://base.google.com/ns/1.0"><channel><title>${xe(g.ad)}</title><link>${xe(base)}</link><description>${xe(g.slogan)}</description>${rows.map((p) => `<item><g:id>${p.id}</g:id><title>${xe(p.title)}</title><link>${xe(`${base}#/urun/${p.id}/${p.slug}`)}</link><g:image_link>${xe(base + p.image)}</g:image_link><g:brand>${xe(p.brand)}</g:brand><g:condition>new</g:condition><g:availability>${p.stock > 0 ? 'in_stock' : 'out_of_stock'}</g:availability><g:price>${money(p.old || p.price)}</g:price>${p.old ? `<g:sale_price>${money(p.price)}</g:sale_price>` : ''}</item>`).join('')}</channel></rss>`);
});
r.get('/manifest.webmanifest', (_req, res) => { need('mobil'); const g = mod('genel'); res.type('application/manifest+json').send(JSON.stringify({ name: g.ad, short_name: g.ad.slice(0, 12), description: g.slogan, lang: 'tr', id: '../', start_url: '../', scope: '../', display: 'standalone', background_color: '#f5f7f6', theme_color: '#0b5c5e', icons: [192, 512].flatMap((n) => ['any', 'maskable'].map((purpose) => ({ src: `../icons/${n}.png`, sizes: `${n}x${n}`, type: 'image/png', purpose }))) })); });
export { currencies };
export default r;
