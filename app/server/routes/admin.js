// Yonetici paneli
import { Router } from 'express';
import { db, tx } from '../db.js';
import { Fail, admin, audit, email, image, int, limit, link, lira, must, phone, slugify, str } from '../lib.js';
import { MODULES, adminView, mod, saveModule } from '../settings.js';
import { notify, testMessage } from '../messaging.js';
import { testKeys } from '../iyzico.js';
import { acceptReturn, cancelItem, cancelPending, deliver, makePayouts, markPaid } from '../orders.js';
import { reRate } from './account.js';
import { couponRow } from './seller.js';
import { addDemo, removeDemo } from '../seed.js';
import { purgeTest } from '../wallet.js';
import { runBuybox, loadRates } from '../market.js';
import { testAccount } from '../einvoice.js';
import extra from './adminextra.js';
import reports from './adminreports.js';
import sales from './adminsales.js';
import people from './adminpeople.js';
import { guard } from '../adminteam.js';
import { siteUrl } from '../messaging.js';

const r = Router(); r.use(admin); r.use(guard); r.use(reports); r.use(sales); r.use(people); r.use(extra);
const id = (req) => must(int(req.params.id, 1), 'Geçersiz kayıt');
const ok = (res) => res.json({ ok: true });
const found = (x) => must(x, 'Kayıt bulunamadı', 404);

const view = () => adminView().map((m) => (m.help?.includes('{geri}') ? { ...m, help: m.help.replace('{geri}', siteUrl() ? `${siteUrl()}api/auth/${m.name}/donus` : '(önce Genel ayarlardan site adresini girin)') } : m));
r.get('/settings', (_req, res) => res.json(view()));
r.put('/settings/:name', async (req, res) => { const old = mod('iyzico'); await saveModule(req.params.name, req.body || {});
  // Hesap degisirse eski hesabin satici kayitlari gecersizdir
  if (req.params.name === 'iyzico' && (old.url !== mod('iyzico').url || old.anahtar !== mod('iyzico').anahtar)) { await db.q('UPDATE stores SET submerchant_key = NULL'); await db.q('UPDATE users SET card_key = NULL'); }
  await purgeTest(); // gercek odeme acildiysa deneme bakiyeleri silinir
  if (['ozellikler', 'satis'].includes(req.params.name)) runBuybox().catch(() => {}); if (['ozellikler', 'doviz'].includes(req.params.name)) loadRates().catch(() => {});
  await audit(req, 'Ayar değişti', MODULES[req.params.name].title); res.json(view()); });
r.post('/settings/:name/test', async (req, res) => {
  limit(`deneme:${req.user.id}`, 20, 60); const n = req.params.name;
  try {
    if (n === 'uyumsoft' || n === 'nilvera') { const c = mod(n); return res.json({ message: await testAccount(n, { url: c.url, user: c.kullanici, pass: must(c.sifre, 'Önce şifreyi veya anahtarı kaydedin') }) }); }
    if (n === 'iyzico') return res.json({ message: await testKeys() });
    if (n === 'eposta') { await testMessage(n, must(email(req.body?.to), 'Denenecek e-posta adresini yazın')); return res.json({ message: 'E-posta gönderildi, gelen kutusuna bakın' }); }
    if (n === 'netgsm' || n === 'smsapi') { await testMessage(n, must(phone(req.body?.to), 'Denenecek telefonu yazın')); return res.json({ message: 'SMS firması mesajı kabul etti' }); }
  } catch (e) { throw e instanceof Fail ? e : new Fail(`Çalışmadı: ${e.message}`.slice(0, 300), 502); }
  throw new Fail('Bu ayarın denemesi yok');
});

r.get('/categories', async (_req, res) => res.json(await db.q('SELECT c.*, (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id) products FROM categories c ORDER BY sort, name')));
const cat = async (b, self) => {
  const parent = b.parent_id ? found(await db.one('SELECT id, parent_id FROM categories WHERE id = $1', [int(b.parent_id, 1)])) : null;
  if (parent && (parent.id === self || parent.parent_id || (self && await db.one('SELECT 1 FROM categories WHERE parent_id = $1', [self])))) throw new Fail('Kategoriler en çok iki seviye olabilir');
  const c = b.commission === '' || b.commission == null ? null : int(b.commission, 0, 90); if (b.commission && c === null) throw new Fail('Komisyon 0-90 arası olmalı');
  return [must(str(b.name, 60), 'Kategori adı yazın'), parent?.id ?? null, c, int(b.sort) || 0];
};
r.post('/categories', async (req, res) => { const v = await cat(req.body || {}); let s = slugify(v[0]); if (await db.one('SELECT 1 FROM categories WHERE slug = $1', [s])) s += `-${Date.now().toString(36)}`; await db.q('INSERT INTO categories (name, parent_id, commission, sort, slug) VALUES ($1,$2,$3,$4,$5)', [...v, s]); ok(res); });
r.put('/categories/:id', async (req, res) => { found(await db.one('UPDATE categories SET name=$2, parent_id=$3, commission=$4, sort=$5 WHERE id = $1 RETURNING id', [id(req), ...(await cat(req.body || {}, id(req)))])); ok(res); });
r.delete('/categories/:id', async (req, res) => { if (await db.one('SELECT 1 FROM products WHERE category_id = $1 UNION ALL SELECT 1 FROM categories WHERE parent_id = $1', [id(req)])) throw new Fail('İçinde ürün veya alt kategori olan kategori silinemez'); await db.q('DELETE FROM categories WHERE id = $1', [id(req)]); ok(res); });

r.post('/orders/:id/paid', async (req, res) => { const o = found(await db.one("SELECT * FROM orders WHERE id = $1 AND provider = 'havale'", [id(req)])); if (o.status !== 'pending') throw new Fail('Bu sipariş ödeme beklemiyor', 409); await markPaid(o.id); await audit(req, 'Havale onaylandı', `${o.no}: ${lira(o.total)}`); ok(res); });
r.post('/orders/:id/cancel', async (req, res) => { const o = found(await db.one('SELECT * FROM orders WHERE id = $1', [id(req)])); if (o.provider === 'iyzico') throw new Fail('Kart ödemeleri süre dolunca kendiliğinden kapanır'); if (!(await cancelPending(o.id, 'Site yönetimi iptal etti'))) throw new Fail('Bu sipariş ödeme beklemiyor', 409); await audit(req, 'Sipariş iptal edildi', o.no); ok(res); });
r.post('/orders/:id/late', async (req, res) => { const o = found(await db.one("UPDATE orders SET pay_ref = 'late_refunded' WHERE id = $1 AND pay_ref = 'late_failed' RETURNING no", [id(req)])); await audit(req, 'Geç ödeme iadesi yapıldı', o.no); ok(res); });
r.post('/items/:id/cancel', async (req, res) => { await cancelItem(id(req), {}, `Site yönetimi iptal etti${str(req.body?.reason, 150) ? `: ${str(req.body.reason, 150)}` : ''}`); await audit(req, 'Sipariş ürünü iptal edildi', String(id(req))); ok(res); });
r.post('/packages/:id/delivered', async (req, res) => { await deliver(id(req)); await audit(req, 'Paket teslim edildi yapıldı', String(id(req))); ok(res); });
r.post('/returns/:id/accept', async (req, res) => {
  const x = found(await db.one('SELECT rt.status, i.payout_id FROM returns rt JOIN order_items i ON i.id = rt.item_id WHERE rt.id = $1', [id(req)]));
  if (x.payout_id) throw new Fail('Bu ürünün hakedişi satıcıya aktarılmış; iadeyi satıcıyla elle çözün', 409);
  if (x.status === 'rejected') must(await db.one("UPDATE returns SET status = 'requested' WHERE id = $1 AND status = 'rejected' RETURNING id", [id(req)]).catch(() => null), 'Bu ürün için başka bir açık talep var', 409);
  await acceptReturn(id(req)); await audit(req, 'İade yönetici tarafından onaylandı', String(id(req))); ok(res);
});

r.get('/finance', async (_req, res) => res.json({
  refunds: await db.q("SELECT rf.*, o.no, o.provider, i.title, u.name, u.email FROM refunds rf JOIN order_items i ON i.id = rf.item_id JOIN orders o ON o.id = i.order_id JOIN users u ON u.id = o.user_id ORDER BY (rf.status IN ('manual','failed')) DESC, rf.id DESC LIMIT 200"),
  late: await db.q("SELECT o.id, o.no, o.total, o.payment_id, u.name FROM orders o JOIN users u ON u.id = o.user_id WHERE o.pay_ref = 'late_failed'"),
  payouts: await db.q("SELECT p.*, s.name store, s.legal_name, s.iban FROM payouts p JOIN stores s ON s.id = p.store_id ORDER BY (p.status = 'pending') DESC, p.id DESC LIMIT 200"),
}));
r.post('/refunds/:id', async (req, res) => { const retry = req.body?.retry === true; const x = found(await db.one(retry ? "UPDATE refunds SET status = 'queued', error = NULL WHERE id = $1 AND status = 'failed' AND method = 'iyzico' RETURNING amount" : "UPDATE refunds SET status = 'done', error = NULL WHERE id = $1 AND status IN ('manual','failed') RETURNING amount", [id(req)])); await audit(req, retry ? 'İade yeniden denendi' : 'İade yapıldı olarak işaretlendi', `${id(req)}: ${lira(x.amount)}`); ok(res); });
r.post('/payouts/run', async (_req, res) => { await makePayouts(); ok(res); });
r.post('/payouts/:id', async (req, res) => { const p = found(await db.one("UPDATE payouts p SET status = 'paid', paid_at = now(), reference = $2 FROM stores s WHERE p.id = $1 AND p.status = 'pending' AND s.id = p.store_id RETURNING p.amount, s.name, s.user_id", [id(req), str(req.body?.reference, 100) || null])); await notify(db, p.user_id, 'Hakedişiniz ödendi', `${lira(p.amount)} hesabınıza gönderildi.`, '/satici/kazanc'); await audit(req, 'Hakediş ödendi', `${p.name}: ${lira(p.amount)}`); ok(res); });

r.get('/content', async (_req, res) => res.json({ coupons: await db.q('SELECT c.*, s.name store FROM coupons c LEFT JOIN stores s ON s.id = c.store_id ORDER BY c.id DESC LIMIT 200'), banners: await db.q('SELECT * FROM banners ORDER BY sort, id'), pages: await db.q('SELECT * FROM pages ORDER BY title'), demo: (await db.one('SELECT COUNT(*) n FROM products WHERE demo')).n }));
r.post('/coupons', async (req, res) => { await couponRow(req.body || {}, null); await audit(req, 'Kupon eklendi', str(req.body?.code, 30)); ok(res); });
r.post('/coupons/:id/toggle', async (req, res) => { await db.q('UPDATE coupons SET active = NOT active WHERE id = $1', [id(req)]); ok(res); });
const banner = (b) => [must(str(b.title, 120), 'Başlık yazın'), str(b.text, 200), image(b.image), /^\/[\w\-/?=&%.]*$/.test(str(b.link, 200)) ? str(b.link, 200) : link(b.link), /^#[0-9a-f]{6}$/i.test(b.color) ? b.color : '#0b5c5e', int(b.sort) || 0, b.active !== false];
r.post('/banners', async (req, res) => { await db.q('INSERT INTO banners (title, text, image, link, color, sort, active) VALUES ($1,$2,$3,$4,$5,$6,$7)', banner(req.body || {})); ok(res); });
r.put('/banners/:id', async (req, res) => { await db.q('UPDATE banners SET title=$2, text=$3, image=$4, link=$5, color=$6, sort=$7, active=$8 WHERE id = $1', [id(req), ...banner(req.body || {})]); ok(res); });
r.delete('/banners/:id', async (req, res) => { await db.q('DELETE FROM banners WHERE id = $1', [id(req)]); ok(res); });
r.put('/pages', async (req, res) => { const t = must(str(req.body?.title, 120), 'Başlık yazın'), s = slugify(req.body?.slug || t); await db.q('INSERT INTO pages VALUES ($1,$2,$3) ON CONFLICT (slug) DO UPDATE SET title = excluded.title, body = excluded.body', [s, t, str(req.body?.body, 60000)]); await audit(req, 'Sayfa kaydedildi', s); ok(res); });
r.delete('/pages/:slug', async (req, res) => { if (['uyelik-sozlesmesi', 'mesafeli-satis', 'gizlilik-kvkk'].includes(req.params.slug)) throw new Fail('Bu sayfa sitede zorunludur, silinemez'); await db.q('DELETE FROM pages WHERE slug = $1', [req.params.slug]); ok(res); });
r.post('/demo', async (req, res) => { if (req.body?.on === true) await addDemo(); else await removeDemo(); await audit(req, req.body?.on === true ? 'Örnek ürünler eklendi' : 'Örnek ürünler kaldırıldı'); ok(res); });

r.get('/moderation', async (_req, res) => res.json({ reviews: await db.q('SELECT rv.id, rv.rating, rv.text, rv.images, rv.hidden, rv.created_at, u.name, p.title, p.id product_id, p.slug FROM reviews rv JOIN users u ON u.id = rv.user_id JOIN products p ON p.id = rv.product_id ORDER BY rv.id DESC LIMIT 200'), questions: await db.q('SELECT q.id, q.text, q.answer, q.hidden, q.created_at, u.name, p.title, p.id product_id, p.slug FROM questions q JOIN users u ON u.id = q.user_id JOIN products p ON p.id = q.product_id ORDER BY q.id DESC LIMIT 200') }));
r.post('/reviews/:id/toggle', async (req, res) => { await tx(async (t) => { const x = found(await t.one('UPDATE reviews SET hidden = NOT hidden WHERE id = $1 RETURNING product_id', [id(req)])); await reRate(t, x.product_id); }); await audit(req, 'Yorum görünürlüğü değişti', String(id(req))); ok(res); });
r.post('/questions/:id/toggle', async (req, res) => { await db.q('UPDATE questions SET hidden = NOT hidden WHERE id = $1', [id(req)]); ok(res); });

r.get('/tickets', async (_req, res) => res.json(await db.q("SELECT t.*, u.name, u.email, (SELECT json_agg(json_build_object('staff', m.staff, 'text', m.text, 'at', m.created_at) ORDER BY m.id) FROM ticket_messages m WHERE m.ticket_id = t.id) messages FROM tickets t JOIN users u ON u.id = t.user_id ORDER BY (t.status = 'open') DESC, t.id DESC LIMIT 200")));
r.post('/tickets/:id', async (req, res) => {
  const text = str(req.body?.text, 3000), k = found(await db.one('SELECT * FROM tickets WHERE id = $1', [id(req)]));
  if (text) { await db.q('INSERT INTO ticket_messages (ticket_id, staff, text) VALUES ($1,true,$2)', [k.id, text]); await notify(db, k.user_id, 'Destek talebiniz yanıtlandı', `${k.subject}: ${text}`, '/destek'); }
  await db.q('UPDATE tickets SET status = $2 WHERE id = $1', [k.id, req.body?.close === true ? 'closed' : text ? 'answered' : k.status]); ok(res);
});
r.get('/logs', async (_req, res) => res.json({ outbox: await db.q("SELECT id, channel, recipient, subject, CASE WHEN secret THEN '(gizli kod)' ELSE body END body, status, attempts, error, created_at FROM outbox ORDER BY id DESC LIMIT 200"), audit: await db.q('SELECT a.*, u.email FROM audit a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.id DESC LIMIT 200') }));
r.post('/outbox/:id/retry', async (req, res) => { found(await db.one("UPDATE outbox SET status = 'queued', attempts = 0, next_at = now() WHERE id = $1 AND status IN ('failed','skipped') AND NOT secret RETURNING id", [id(req)])); ok(res); });
export default r;
