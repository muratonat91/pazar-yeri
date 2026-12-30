// Yonetici: uyeler, saticilar, yonetim ekibi, guvenlik, duyuru, sistem durumu
import { Router } from 'express';
import { guvenlikOzeti } from '../guvenlik/index.js';
import { db, tx } from '../db.js';
import { Fail, audit, checkPass, email, hashPass, int, limit, lira, link, must, phone, str } from '../lib.js';
import { MODULES, mod } from '../settings.js';
import { notify, siteUrl } from '../messaging.js';
import { createSubMerchant } from '../iyzico.js';
import { SECTIONS, can, owner } from '../adminteam.js';
import { checkCode, match, newSecret, saveSecret } from '../totp.js';
import { changePoints } from '../wallet.js';
import { eraseUser, sendReset } from './auth.js';
import { score } from './shop.js';
import { clean, dates, filters, found, id, ok, paged } from './adminsales.js';

const r = Router();
// ---- Uyeler
const USORT = { siparis: 'orders DESC, u.id DESC', harcama: 'spent DESC, u.id DESC', cuzdan: 'u.wallet DESC, u.id DESC', eski: 'u.id' };
const SPENT = "(SELECT COALESCE(SUM(i.net),0) FROM order_items i JOIN orders o ON o.id = i.order_id WHERE o.user_id = u.id AND o.status = 'confirmed' AND i.status = 'active')";
r.get('/users', async (req, res) => {
  const f = filters(), q = req.query, s = clean(q.q);
  if (s) f.add("(u.email ILIKE '%' || ? || '%' OR u.name ILIKE '%' || ? || '%' OR u.phone LIKE '%' || ? || '%')", s);
  const W = { yonetici: "u.role = 'admin'", satici: 'EXISTS (SELECT 1 FROM stores s WHERE s.user_id = u.id)', engelli: 'u.blocked', onaysiz: 'NOT u.email_ok', alici: "EXISTS (SELECT 1 FROM orders o WHERE o.user_id = u.id AND o.status = 'confirmed')", izinli: 'u.marketing' };
  if (Object.hasOwn(W, str(q.tur))) f.w.push(W[q.tur]); dates(req, f, 'u.created_at');
  res.json(await paged(req, f, `u.id, u.email, u.name, u.phone, u.role, u.blocked, u.email_ok, u.marketing, u.wallet, u.points, u.created_at, u.last_seen, (SELECT COUNT(*) FROM orders o WHERE o.user_id = u.id AND o.status = 'confirmed') orders, ${SPENT} spent`, 'users u', Object.hasOwn(USORT, str(q.sirala)) ? USORT[q.sirala] : 'u.id DESC'));
});
r.get('/users/:id', async (req, res) => {
  const u = found(await db.one(`SELECT u.id, u.email, u.name, u.phone, u.role, u.perms, u.blocked, u.email_ok, u.phone_ok, u.marketing, u.wallet, u.points, u.note, u.created_at, u.last_seen, (u.pass = 'x:x') social, ${SPENT} spent, (SELECT COUNT(*) FROM orders o WHERE o.user_id = u.id AND o.status = 'confirmed') orders_n FROM users u WHERE u.id = $1`, [id(req)])), p = [u.id];
  const [orders, addresses, wallet, points, reviews, tickets, sessions, store, cart, returns] = await Promise.all([
    db.q('SELECT id, no, status, total, created_at FROM orders WHERE user_id = $1 ORDER BY id DESC LIMIT 20', p), db.q('SELECT title, name, phone, line, district, city FROM addresses WHERE user_id = $1 ORDER BY id', p),
    db.q('SELECT amount, note, test, created_at FROM wallet_tx WHERE user_id = $1 ORDER BY id DESC LIMIT 30', p), db.q('SELECT amount, note, created_at FROM points_tx WHERE user_id = $1 ORDER BY id DESC LIMIT 30', p),
    db.q('SELECT rv.rating, rv.text, rv.created_at, pr.title, pr.id FROM reviews rv JOIN products pr ON pr.id = rv.product_id WHERE rv.user_id = $1 ORDER BY rv.id DESC LIMIT 20', p), db.q('SELECT id, subject, status, created_at FROM tickets WHERE user_id = $1 ORDER BY id DESC LIMIT 20', p),
    db.q('SELECT ip, agent, created_at FROM sessions WHERE user_id = $1 AND expires_at > now() ORDER BY created_at DESC LIMIT 20', p), db.one('SELECT id, name, status FROM stores WHERE user_id = $1', p),
    db.q('SELECT pr.id, pr.title, v.name variant, c.qty, c.added_at FROM cart_items c JOIN variants v ON v.id = c.variant_id JOIN products pr ON pr.id = v.product_id WHERE c.user_id = $1 ORDER BY c.added_at DESC', p),
    db.one("SELECT COUNT(*) n FROM returns WHERE user_id = $1", p)]);
  res.json({ ...u, orders, addresses, wallet_rows: wallet, points_rows: points, reviews, tickets, sessions, store, cart, returns_n: returns.n });
});
r.post('/users/:id', async (req, res) => {
  const u = found(await db.one('SELECT * FROM users WHERE id = $1', [id(req)])), b = req.body || {}, self = u.id === req.user.id;
  if (u.role === 'admin' && !self) owner(req);
  if (typeof b.blocked === 'boolean') { if (self) throw new Fail('Kendi hesabınızı engelleyemezsiniz'); await db.q('UPDATE users SET blocked = $2 WHERE id = $1', [u.id, b.blocked]); if (b.blocked) await db.q('DELETE FROM sessions WHERE user_id = $1', [u.id]); await audit(req, b.blocked ? 'Üye engellendi' : 'Üye engeli kaldırıldı', u.email); }
  for (const [k, col, label] of [['credit', 'wallet', 'Cüzdan'], ['points', 'points', 'Puan']]) if (b[k]) {
    if (!can(req.user, 'para')) throw new Fail('Bakiye değiştirmek için “İade ve satıcı ödemeleri” yetkisi gerekir', 403);
    const a = must(int(b[k], -1e7, 1e7), 'Tutar en çok 100.000 TL olabilir'), note = str(b.note, 200) || 'Site yönetimi düzeltti'; if (Math.abs(a) < 100) throw new Fail('Tutar en az 1 TL olmalı');
    await tx(async (t) => { const x = await t.one(`SELECT ${col} v FROM users WHERE id = $1 FOR UPDATE`, [u.id]); if (x.v + a < 0) throw new Fail(`${label} bakiyesi ${lira(x.v)}, daha fazlası düşülemez`); if (col === 'points') return changePoints(t, u.id, a, note); await t.q('UPDATE users SET wallet = wallet + $2 WHERE id = $1', [u.id, a]); await t.q('INSERT INTO wallet_tx (user_id, amount, note) VALUES ($1,$2,$3)', [u.id, a, note]); });
    await audit(req, `${label} bakiyesi değişti`, `${u.email}: ${lira(a)} (${note})`);
  }
  if ('memo' in b) await db.q('UPDATE users SET note = $2 WHERE id = $1', [u.id, str(b.memo, 2000) || null]);
  if (b.profile) {
    const mail = must(email(b.profile.email), 'Geçerli bir e-posta yazın'), tel = b.profile.phone ? must(phone(b.profile.phone), 'Geçerli bir telefon yazın') : null;
    if (mail !== u.email) { owner(req); if (await db.one('SELECT 1 FROM users WHERE email = $1 AND id <> $2', [mail, u.id])) throw new Fail('Bu e-posta başka üyede kayıtlı', 409); }
    await db.q('UPDATE users SET name = $2, email_ok = email_ok AND email = $3, email = $3, phone_ok = phone_ok AND phone IS NOT DISTINCT FROM $4, phone = $4, marketing = marketing AND $5 WHERE id = $1', [u.id, must(str(b.profile.name, 100), 'Ad yazın'), mail, tel, b.profile.marketing === true]); await audit(req, 'Üye bilgisi değişti', mail === u.email ? mail : `${u.email} > ${mail}`);
  }
  if (b.logout === true) { await db.q('DELETE FROM sessions WHERE user_id = $1 AND hash <> $2', [u.id, req.sessionHash]); await audit(req, 'Üyenin oturumları kapatıldı', u.email); }
  if (b.reset === true) { await sendReset(u); await audit(req, 'Şifre sıfırlama kodu gönderildi', u.email); }
  if (b.message) { await notify(db, u.id, must(str(b.message.title, 120), 'Başlık yazın'), must(str(b.message.body, 2000), 'Mesaj yazın'), '/destek'); await audit(req, 'Üyeye bildirim gönderildi', u.email); }
  if (b.erase === true) { owner(req); if (self) throw new Fail('Kendi hesabınızı silemezsiniz'); await eraseUser(u); await audit(req, 'Üye silindi', `#${u.id}`); }
  ok(res);
});

// ---- Saticilar
r.get('/stores', async (req, res) => {
  const f = filters(), q = req.query, s = clean(q.q); if (['pending', 'approved', 'suspended', 'rejected'].includes(q.durum)) f.add('s.status = ?', q.durum);
  if (s) f.add("(s.name ILIKE '%' || ? || '%' OR s.legal_name ILIKE '%' || ? || '%' OR u.email ILIKE '%' || ? || '%' OR s.tax_no = ? OR s.phone LIKE '%' || ? || '%')", s);
  const sales = "(SELECT COALESCE(SUM(i.net),0) FROM order_items i JOIN packages k ON k.id = i.package_id JOIN orders o ON o.id = i.order_id WHERE k.store_id = s.id AND o.status = 'confirmed' AND i.status = 'active' AND o.created_at > now() - interval '30 days')";
  res.json(await paged(req, f, `s.id, s.name, s.slug, s.logo, s.status, s.legal_name, s.city, s.district, s.phone, s.commission, s.vacation, s.demo, s.iban, s.created_at, (s.submerchant_key IS NOT NULL) iyzico_ready, u.email user_email, (SELECT COUNT(*) FROM products p WHERE p.store_id = s.id AND p.status <> 'archived') products, ${sales} sales30`, 'stores s JOIN users u ON u.id = s.user_id', q.sirala === 'satis' ? 'sales30 DESC, s.id DESC' : q.sirala === 'ad' ? 's.name' : "(s.status = 'pending') DESC, s.id DESC"));
});
r.get('/stores/:id', async (req, res) => {
  const { einvoice, submerchant_key, ...s } = found(await db.one('SELECT s.*, (s.submerchant_key IS NOT NULL) iyzico_ready, u.email user_email, u.name user_name FROM stores s JOIN users u ON u.id = s.user_id WHERE s.id = $1', [id(req)])), p = [s.id];
  const [sum, days, tops, payouts, staff, counts, rate] = await Promise.all([
    db.one("SELECT COALESCE(SUM(i.net),0) sales, COUNT(DISTINCT o.id) orders, COALESCE(SUM(i.commission),0) commission_total, COALESCE(SUM(i.net) FILTER (WHERE o.created_at > now() - interval '30 days'),0) sales30, COALESCE(SUM(i.seller_amount) FILTER (WHERE i.payout_id IS NULL),0) waiting FROM order_items i JOIN packages k ON k.id = i.package_id JOIN orders o ON o.id = i.order_id WHERE k.store_id = $1 AND o.status = 'confirmed' AND i.status = 'active'", p),
    db.q("SELECT to_char(d, 'DD.MM') AS day, COALESCE((SELECT SUM(i.net) FROM order_items i JOIN packages k ON k.id = i.package_id JOIN orders o ON o.id = i.order_id WHERE k.store_id = $1 AND o.status = 'confirmed' AND i.status = 'active' AND (o.created_at AT TIME ZONE 'Europe/Istanbul')::date = d::date),0) total FROM generate_series((now() AT TIME ZONE 'Europe/Istanbul')::date - 29, (now() AT TIME ZONE 'Europe/Istanbul')::date, interval '1 day') d", p),
    db.q("SELECT id, title AS name, sold orders, views, status FROM products WHERE store_id = $1 AND status <> 'archived' ORDER BY sold DESC, views DESC LIMIT 8", p), db.q('SELECT amount, status, reference, created_at FROM payouts WHERE store_id = $1 ORDER BY id DESC LIMIT 20', p),
    db.q('SELECT u.name, u.email, f.perms FROM store_staff f JOIN users u ON u.id = f.user_id WHERE f.store_id = $1', p),
    db.one("SELECT (SELECT COUNT(*) FROM products WHERE store_id = $1 AND status = 'approved') live, (SELECT COUNT(*) FROM products WHERE store_id = $1 AND status = 'pending') pending, (SELECT COUNT(*) FROM packages k JOIN orders o ON o.id = k.order_id WHERE k.store_id = $1 AND o.status = 'confirmed' AND k.status IN ('new','preparing')) open, (SELECT COUNT(*) FROM packages k JOIN orders o ON o.id = k.order_id WHERE k.store_id = $1 AND o.status = 'confirmed' AND k.status IN ('new','preparing') AND k.ship_by < now()) late, (SELECT COUNT(*) FROM returns rt JOIN order_items i ON i.id = rt.item_id JOIN packages k ON k.id = i.package_id WHERE k.store_id = $1) returns, (SELECT COUNT(*) FROM follows WHERE store_id = $1) followers", p), score(s.id)]);
  res.json({ ...s, ...sum, ...counts, score: rate, days, tops, payouts, staff });
});
r.post('/stores/:id', async (req, res) => {
  const s = found(await db.one('SELECT * FROM stores WHERE id = $1', [id(req)])), b = req.body || {}; let warning = '';
  if ('commission' in b) { const c = b.commission === '' || b.commission === null ? null : int(b.commission, 0, 90); if (b.commission && c === null) throw new Fail('Komisyon 0-90 arası olmalı'); await db.q('UPDATE stores SET commission = $2 WHERE id = $1', [s.id, c]); await audit(req, 'Mağaza komisyonu değişti', `${s.name}: ${c ?? 'varsayılan'}`); }
  if (b.edit) { const e = b.edit; await db.q('UPDATE stores SET name = $2, about = $3, email = $4, phone = $5, city = $6, district = $7, address = $8, vacation = $9 WHERE id = $1', [s.id, must(str(e.name, 60), 'Mağaza adı yazın'), str(e.about, 1000), e.email ? must(email(e.email), 'Geçerli bir e-posta yazın') : null, must(phone(e.phone), 'Geçerli bir telefon yazın'), str(e.city, 40), str(e.district, 60), str(e.address, 300), e.vacation === true]); await audit(req, 'Mağaza bilgisi değişti', s.name); }
  if (b.message) { await notify(db, s.user_id, must(str(b.message.title, 120), 'Başlık yazın'), must(str(b.message.body, 2000), 'Mesaj yazın'), '/satici'); await audit(req, 'Satıcıya mesaj gönderildi', s.name); }
  if (['approved', 'suspended', 'rejected'].includes(b.status) && b.status !== s.status) {
    await db.q('UPDATE stores SET status = $2, note = $3 WHERE id = $1', [s.id, b.status, str(b.note, 300) || null]); await audit(req, 'Mağaza durumu değişti', `${s.name}: ${b.status}`);
    await notify(db, s.user_id, { approved: 'Mağazanız onaylandı', suspended: 'Mağazanız askıya alındı', rejected: 'Mağaza başvurunuz reddedildi' }[b.status], str(b.note, 300) || (b.status === 'approved' ? 'Ürün eklemeye başlayabilirsiniz.' : 'Ayrıntı için destek ile görüşün.'), '/satici');
    if (b.status === 'approved' && !s.submerchant_key && !s.demo && mod('iyzico').on && mod('iyzico').pazaryeri === true) try { await db.q('UPDATE stores SET submerchant_key = $2 WHERE id = $1', [s.id, await createSubMerchant(s)]); } catch (e) { warning = `Mağaza onaylandı ama iyzico kaydı açılamadı: ${e.message}`; }
  }
  res.json({ ok: true, warning });
});
r.post('/stores/:id/iyzico', async (req, res) => { const s = found(await db.one('SELECT * FROM stores WHERE id = $1', [id(req)])); await db.q('UPDATE stores SET submerchant_key = $2 WHERE id = $1', [s.id, await createSubMerchant(s)]); await audit(req, 'iyzico alt satıcı kaydı açıldı', s.name); ok(res); });

// ---- Yonetim ekibi (yalnizca tam yetkili)
const full = "role = 'admin' AND perms IS NULL AND NOT blocked";
const perms = (b) => { if (b.full === true) return null; const p = Object.keys(SECTIONS).filter((k) => b.perms?.includes?.(k)); must(p.length, 'En az bir bölüm seçin'); return JSON.stringify(p); };
r.get('/team', async (req, res) => { owner(req); res.json({ sections: SECTIONS, rows: await db.q("SELECT id, name, email, perms, (totp IS NOT NULL) totp, last_seen FROM users WHERE role = 'admin' ORDER BY id") }); });
r.post('/team', async (req, res) => {
  owner(req); const b = req.body || {}, mail = must(email(b.email), 'Geçerli bir e-posta yazın'), p = perms(b); let u = await db.one('SELECT * FROM users WHERE email = $1', [mail]);
  if (u?.id === req.user.id) throw new Fail('Kendi yetkinizi değiştiremezsiniz'); if (u?.blocked) throw new Fail('Bu üye engelli');
  if (!u) { if (typeof b.password !== 'string' || b.password.length < 10) throw new Fail('Bu e-postayla üye yok. Yeni hesap açmak için ad ve en az 10 karakterli şifre yazın'); u = await db.one('INSERT INTO users (email, name, pass) VALUES ($1,$2,$3) RETURNING *', [mail, must(str(b.name, 100), 'Ad yazın'), await hashPass(b.password)]); }
  if (p !== null && u.role === 'admin' && !u.perms && (await db.one(`SELECT COUNT(*) n FROM users WHERE ${full}`)).n < 2) throw new Fail('En az bir tam yetkili yönetici kalmalı');
  await db.q("UPDATE users SET role = 'admin', perms = $2 WHERE id = $1", [u.id, p]); await audit(req, 'Yönetim ekibi değişti', `${mail}: ${p === null ? 'tam yetki' : JSON.parse(p).map((k) => SECTIONS[k]).join(', ')}`); ok(res);
});
r.delete('/team/:id', async (req, res) => { owner(req); if (id(req) === req.user.id) throw new Fail('Kendi yetkinizi kaldıramazsınız'); const u = found(await db.one("UPDATE users SET role = 'customer', perms = NULL WHERE id = $1 AND role = 'admin' RETURNING id, email", [id(req)])); await db.q('DELETE FROM sessions WHERE user_id = $1', [u.id]); await audit(req, 'Yönetici yetkisi kaldırıldı', u.email); ok(res); });

// ---- Guvenlik: herkes kendi hesabi icin
r.get('/security', async (req, res) => res.json({ totp: !!req.user.totp, sessions: (await db.q('SELECT hash, ip, agent, created_at FROM sessions WHERE user_id = $1 AND expires_at > now() ORDER BY created_at DESC', [req.user.id])).map(({ hash, ...s }) => ({ ...s, id: hash.slice(0, 16), here: hash === req.sessionHash })),
  logins: await db.q(`SELECT l.ok, l.ip, l.agent, l.created_at, u.email FROM logins l JOIN users u ON u.id = l.user_id WHERE ${Array.isArray(req.user.perms) ? 'u.id = $1' : "(u.role = 'admin' OR u.id = $1)"} ORDER BY l.id DESC LIMIT 100`, [req.user.id]) }));
r.delete('/security/sessions/:hash', async (req, res) => { const h = str(req.params.hash, 16); if (!/^([a-f0-9]{16}|diger)$/.test(h)) throw new Fail('Geçersiz kayıt'); await db.q(h === 'diger' ? 'DELETE FROM sessions WHERE user_id = $1 AND hash <> $2' : "DELETE FROM sessions WHERE user_id = $1 AND hash LIKE $2 || '%'", [req.user.id, h === 'diger' ? req.sessionHash : h]); ok(res); });
const pending = new Map(); // kurulum bitene kadar gizli anahtar yalnizca bellekte
r.post('/security/totp', async (req, res) => {
  const u = req.user, b = req.body || {}; limit(`totp:${u.id}`, 15, 15);
  if (b.step === 'start') { if (u.totp) throw new Fail('Zaten açık'); if (u.pass !== 'x:x' && !(await checkPass(str(b.password, 200), u.pass))) throw new Fail('Şifre hatalı'); const secret = newSecret(); pending.set(u.id, secret); setTimeout(() => pending.delete(u.id), 9e5).unref(); return res.json({ secret, url: `otpauth://totp/${encodeURIComponent(`${mod('genel').ad}:${u.email}`)}?secret=${secret}&issuer=${encodeURIComponent(mod('genel').ad)}` }); }
  if (b.step === 'finish') { const secret = must(pending.get(u.id), 'Süre doldu, baştan başlayın'), step = match(secret, b.code); if (step === null) throw new Fail('Kod hatalı; telefonunuzun saati doğru mu?'); await saveSecret(u.id, secret, step); pending.delete(u.id); await db.q('UPDATE sessions SET mfa = true WHERE hash = $1', [req.sessionHash]); await audit(req, 'İki adımlı doğrulama açıldı'); return ok(res); }
  if (!u.totp || !(await checkCode(u, b.code))) throw new Fail('Kod hatalı'); await db.q('UPDATE users SET totp = NULL WHERE id = $1', [u.id]); await audit(req, 'İki adımlı doğrulama kapatıldı'); return ok(res);
});

// ---- Toplu duyuru. E-posta yalnizca kampanya izni verenlere gider (ticari ileti kurali).
const WHO = { herkes: ['Tüm üyeler', 'true'], alici: ['Alışveriş yapmış üyeler', "EXISTS (SELECT 1 FROM orders o WHERE o.user_id = u.id AND o.status = 'confirmed')"], satici: ['Satıcılar', "EXISTS (SELECT 1 FROM stores s WHERE s.user_id = u.id AND s.status = 'approved')"], sepet: ['Sepetinde ürün bekleyenler', 'EXISTS (SELECT 1 FROM cart_items c WHERE c.user_id = u.id)'], uyuyan: ['60 gündür alışveriş yapmayanlar', "EXISTS (SELECT 1 FROM orders o WHERE o.user_id = u.id AND o.status = 'confirmed') AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.user_id = u.id AND o.status = 'confirmed' AND o.created_at > now() - interval '60 days')"] };
const LIVE = "NOT u.blocked AND u.email NOT LIKE '%.invalid'";
r.get('/announce', async (_req, res) => res.json({ mail: mod('eposta').on, who: await Promise.all(Object.entries(WHO).map(async ([k, [label, w]]) => ({ key: k, label, ...(await db.one(`SELECT COUNT(*) n, COUNT(*) FILTER (WHERE u.marketing) mails FROM users u WHERE ${LIVE} AND ${w}`)) }))), rows: await db.q('SELECT * FROM announcements ORDER BY id DESC LIMIT 50') }));
r.post('/announce', async (req, res) => {
  const b = req.body || {}, w = must(Object.hasOwn(WHO, str(b.who)) && WHO[b.who], 'Kime gideceğini seçin'), title = must(str(b.title, 120), 'Başlık yazın'), text = must(str(b.text, 2000), 'Metin yazın'); limit(`duyuru:${req.user.id}`, 6, 60);
  const to = b.link ? must(/^\/[\w\-/?=&%.]*$/.test(str(b.link, 200)) ? str(b.link, 200) : link(b.link), 'Bağlantı / ile veya https:// ile başlamalı') : '/bildirimler', mail = b.email === true && mod('eposta').on, full = to.startsWith('http') ? to : siteUrl(to);
  const n = await tx(async (t) => {
    const a = (await t.q(`INSERT INTO notifications (user_id, title, body, link) SELECT u.id, $1, $2, $3 FROM users u WHERE ${LIVE} AND ${w[1]} RETURNING id`, [title, text, to])).length;
    const m = mail ? (await t.q(`INSERT INTO outbox (channel, recipient, subject, body) SELECT 'email', u.email, $1, $2 FROM users u WHERE ${LIVE} AND u.marketing AND ${w[1]} RETURNING id`, [title, `${text}\n\nBu tür e-postaları almak istemiyorsanız sitede Hesabım sayfasından kapatabilirsiniz.${full ? `\n@@${full}` : ''}`])).length : 0;
    await t.q('INSERT INTO announcements (title, body, audience, sent, mailed) VALUES ($1,$2,$3,$4,$5)', [title, text, w[0], a, m]); return { sent: a, mailed: m };
  });
  await audit(req, 'Duyuru gönderildi', `${title}: ${n.sent} üye`); res.json(n);
});

// ---- Sistem durumu
r.get('/system', async (req, res) => {
  owner(req); const tables = await db.q("SELECT relname AS name, n_live_tup n, pg_total_relation_size(relid) size FROM pg_stat_user_tables ORDER BY size DESC LIMIT 15"), x = await db.one("SELECT pg_database_size(current_database()) size, version() v, (SELECT COUNT(*) FROM outbox WHERE status = 'queued') queued, (SELECT COUNT(*) FROM outbox WHERE status = 'failed') failed, (SELECT COUNT(*) FROM refunds WHERE status = 'queued') refunds, (SELECT MAX(created_at) FROM orders) last_order, (SELECT COUNT(*) FROM images) images");
  res.json({ ...x, v: x.v.split(' ').slice(0, 2).join(' '), node: process.version, uptime: Math.round(process.uptime()), memory: process.memoryUsage().rss, now: new Date(), address: siteUrl(), guvenlik: guvenlikOzeti(), tables, on: Object.entries(MODULES).filter(([k, m]) => !m.always && mod(k).on).map(([, m]) => m.title) });
});
export default r;
