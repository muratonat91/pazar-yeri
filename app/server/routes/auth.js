import crypto from 'node:crypto';
import { Router } from 'express';
import { db, tx } from '../db.js';
import { Fail, audit, auth, checkPass, email, hashPass, ip, limit, must, needsCode, newSession, oldPass, phone, same, sha, str } from '../lib.js';
import { feature, mod, saveModule } from '../settings.js';
import { notify, queue, siteUrl, smsOn } from '../messaging.js';
import { checkCode } from '../totp.js';

const r = Router();
export const me = (u) => ({ id: u.id, email: u.email, name: u.name, phone: u.phone, role: u.role, email_ok: u.email_ok, phone_ok: u.phone_ok, wallet: u.wallet, points: u.points, marketing: u.marketing, has_pass: u.pass !== 'x:x', ...(u.role === 'admin' ? { perms: u.perms, totp: !!u.totp, need_code: needsCode(u) } : {}) });
const pass = (v) => { if (typeof v !== 'string' || v.length < 8 || v.length > 200) throw new Fail('Şifre en az 8 karakter olmalı'); return v; };
async function code(kind, user, minutes) {
  const c = String(crypto.randomInt(100000, 1000000));
  await db.q('DELETE FROM tokens WHERE kind = $1 AND user_id = $2', [kind, user.id]);
  await db.q("INSERT INTO tokens (kind, user_id, hash, data, expires_at) VALUES ($1,$2,$3,$4, now() + interval '1 minute' * $5)", [kind, user.id, sha(c), kind === 'phone' ? user.phone : user.email, minutes]);
  return c;
}
async function useCode(kind, userId, value) {
  const t = await db.one('UPDATE tokens SET attempts = attempts + 1 WHERE kind = $1 AND user_id = $2 AND expires_at > now() AND attempts < 5 RETURNING *', [kind, userId]);
  if (!t || !same(t.hash, sha(str(value, 10)))) throw new Fail('Kod hatalı veya süresi dolmuş');
  await db.q('DELETE FROM tokens WHERE id = $1', [t.id]);
  return t;
}
const sendVerify = async (u) => queue(db, 'email', u.email, 'E-posta onay kodunuz', `Onay kodunuz: ${await code('email', u, 60)}\nKod 1 saat geçerlidir.`, true);

r.post('/register', async (req, res) => {
  limit(`kayit:${ip(req)}`, 8, 60);
  const b = req.body || {}, name = must(str(b.name, 100), 'Adınızı yazın'), mail = must(email(b.email), 'Geçerli bir e-posta yazın'), tel = b.phone ? must(phone(b.phone), 'Geçerli bir telefon yazın') : null;
  pass(b.password); must(b.terms === true, 'Üyelik sözleşmesini onaylayın');
  const u = await db.one('INSERT INTO users (email, name, phone, pass, marketing) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (email) DO NOTHING RETURNING *', [mail, name, tel, await hashPass(b.password), b.marketing === true]);
  must(u, 'Bu e-posta zaten kayıtlı, giriş yapın', 409);
  await sendVerify(u);
  res.json({ token: await newSession(u.id, req), user: me(u) });
});
r.post('/login', async (req, res) => {
  const mail = str(req.body?.email).toLowerCase();
  limit(`giris:${ip(req)}`, 30, 15); limit(`giris:${mail}`, 10, 15);
  const u = await db.one('SELECT * FROM users WHERE email = $1', [mail]);
  if (!(await checkPass(str(req.body?.password, 200), u?.pass)) || !u) { if (u) await db.q('INSERT INTO logins (user_id, ok, ip, agent) VALUES ($1,false,$2,$3)', [u.id, ip(req), str(req.get('user-agent'), 300)]); throw new Fail('E-posta veya şifre hatalı', 401); }
  if (u.blocked) throw new Fail('Hesabınız kapatılmış, destek ile görüşün', 403);
  if (oldPass(u.pass)) await db.q('UPDATE users SET pass = $2 WHERE id = $1', [u.id, await hashPass(req.body.password)]);
  // Yoneticiye daha once gorulmemis bir baglantidan giriste haber verilir
  if (u.role === 'admin' && await db.one('SELECT 1 FROM logins WHERE user_id = $1 AND ok', [u.id]) && !(await db.one('SELECT 1 FROM logins WHERE user_id = $1 AND ok AND ip = $2', [u.id, ip(req)]))) await notify(db, u.id, 'Yönetim hesabınıza yeni bir yerden girildi', `IP: ${ip(req)}. Siz değilseniz şifrenizi hemen değiştirin.`, '/yonetim/guvenlik');
  res.json({ token: await newSession(u.id, req), user: me(u) });
});
r.post('/logout', auth, async (req, res) => { await db.q('DELETE FROM sessions WHERE hash = $1', [req.sessionHash]); res.json({ ok: true }); });
r.get('/me', auth, async (req, res) => {
  const n = await db.one('SELECT (SELECT COUNT(*) FROM notifications WHERE user_id = $1 AND NOT read) unread, (SELECT COALESCE(SUM(qty),0) FROM cart_items WHERE user_id = $1) cart, COALESCE((SELECT status FROM stores WHERE user_id = $1), (SELECT s.status FROM store_staff f JOIN stores s ON s.id = f.store_id WHERE f.user_id = $1 AND $2)) store, (SELECT COALESCE(SUM(user_unread),0) FROM threads WHERE user_id = $1) messages', [req.user.id, feature('ekip')]);
  res.json({ ...me(req.user), ...n, sms: smsOn(), mail: mod('eposta').on });
});
export async function sendReset(u) { if (!mod('eposta').on) throw new Fail('Önce Ayarlar’dan e-posta gönderimini açın', 503); await queue(db, 'email', u.email, 'Şifre sıfırlama kodunuz', `Kodunuz: ${await code('reset', u, 20)}\nGiriş sayfasındaki “Şifremi unuttum” bölümüne yazın. Kod 20 dakika geçerlidir. Bu isteği siz yapmadıysanız dikkate almayın.`, true); }
r.post('/forgot', async (req, res) => {
  const mail = str(req.body?.email).toLowerCase(); limit(`unut:${ip(req)}`, 10, 60); limit(`unut:${mail}`, 4, 60);
  if (!mod('eposta').on) throw new Fail(`Şifre sıfırlama e-postası şu an gönderilemiyor. ${mod('genel').eposta ? `${mod('genel').eposta} adresine yazın.` : 'Site yönetimiyle görüşün.'}`, 503);
  const u = await db.one('SELECT * FROM users WHERE email = $1 AND NOT blocked', [mail]);
  if (u) await sendReset(u);
  res.json({ ok: true }); // hesap var mi yok mu belli edilmez
});
r.post('/reset', async (req, res) => {
  limit(`sifirla:${ip(req)}`, 15, 60); pass(req.body?.password);
  const u = await db.one('SELECT * FROM users WHERE email = $1 AND NOT blocked', [str(req.body?.email).toLowerCase()]);
  if (!u) throw new Fail('Kod hatalı veya süresi dolmuş');
  await useCode('reset', u.id, req.body?.code);
  await db.q('UPDATE users SET pass = $2, email_ok = true WHERE id = $1', [u.id, await hashPass(req.body.password)]);
  await db.q('DELETE FROM sessions WHERE user_id = $1', [u.id]);
  res.json({ token: await newSession(u.id, req), user: me(u) });
});
r.post('/verify-send', auth, async (req, res) => {
  limit(`kod:${req.user.id}`, 5, 60);
  if (req.body?.kind === 'phone') {
    must(req.user.phone, 'Önce telefon numaranızı kaydedin'); if (!smsOn()) throw new Fail('SMS gönderimi kapalı', 503);
    await queue(db, 'sms', req.user.phone, 'Onay kodu', `${mod('genel').ad} onay kodunuz: ${await code('phone', req.user, 10)}`, true);
  } else { if (!mod('eposta').on) throw new Fail('E-posta gönderimi kapalı', 503); await sendVerify(req.user); }
  res.json({ ok: true });
});
r.post('/verify', auth, async (req, res) => {
  const kind = req.body?.kind === 'phone' ? 'phone' : 'email', t = await useCode(kind, req.user.id, req.body?.code);
  if (t.data !== req.user[kind]) throw new Fail('Bilginiz değişmiş, yeni kod isteyin');
  await db.q(`UPDATE users SET ${kind}_ok = true WHERE id = $1`, [req.user.id]); res.json({ ok: true });
});
r.put('/profile', auth, async (req, res) => {
  const b = req.body || {}, tel = b.phone ? must(phone(b.phone), 'Geçerli bir telefon yazın') : null;
  res.json(me(await db.one('UPDATE users SET name = $2, phone_ok = phone_ok AND phone IS NOT DISTINCT FROM $3, phone = $3, marketing = $4 WHERE id = $1 RETURNING *', [req.user.id, must(str(b.name, 100), 'Adınızı yazın'), tel, b.marketing === true])));
});
r.put('/password', auth, async (req, res) => {
  limit(`sifre:${req.user.id}`, 8, 60); pass(req.body?.password);
  if (req.user.pass !== 'x:x' && !(await checkPass(str(req.body?.old, 200), req.user.pass))) throw new Fail('Mevcut şifre hatalı'); // Google/Apple ile acilan hesap ilk sifresini koyar
  await db.q('UPDATE users SET pass = $2 WHERE id = $1', [req.user.id, await hashPass(req.body.password)]);
  await db.q('DELETE FROM sessions WHERE user_id = $1 AND hash <> $2', [req.user.id, req.sessionHash]);
  await notify(db, req.user.id, 'Şifreniz değiştirildi', 'Bu işlemi siz yapmadıysanız hemen destek ile görüşün.', '/hesap'); res.json({ ok: true });
});
export async function eraseUser(u) {
  if (await db.one('SELECT 1 FROM stores WHERE user_id = $1', [u.id])) throw new Fail('Mağazası olan hesap silinemez; önce mağazayı kapatıp üyeyi engelleyin');
  if (await db.one("SELECT 1 FROM orders o JOIN packages k ON k.order_id = o.id WHERE o.user_id = $1 AND (o.status = 'pending' OR k.status IN ('new','preparing','shipped'))", [u.id])) throw new Fail('Devam eden siparişi var');
  await tx(async (t) => {
    for (const x of ['addresses', 'favorites', 'follows', 'collections', 'notifications', 'cart_items', 'sessions', 'tokens', 'stock_alerts', 'threads', 'user_views', 'store_staff', 'logins']) await t.q(`DELETE FROM ${x} WHERE user_id = $1`, [u.id]);
    await t.q("UPDATE users SET email = 'silindi-' || id || '@silindi.invalid', name = 'Silinmiş üye', phone = NULL, google_id = NULL, apple_id = NULL, card_key = NULL, pass = 'x:x', blocked = true, marketing = false, note = NULL, role = 'customer', perms = NULL, totp = NULL WHERE id = $1", [u.id]);
  });
}
// Hesap silme: kisisel bilgiler temizlenir, yasal olarak saklanmasi gereken siparis kayitlari kalir
r.post('/delete', auth, async (req, res) => {
  limit(`sil:${req.user.id}`, 5, 60);
  if (req.user.pass !== 'x:x' && !(await checkPass(str(req.body?.password, 200), req.user.pass))) throw new Fail('Şifre hatalı');
  if (req.user.role === 'admin' || await db.one('SELECT 1 FROM stores WHERE user_id = $1', [req.user.id])) throw new Fail('Mağaza ve yönetici hesapları için destek ile görüşün');
  if (await db.one("SELECT 1 FROM orders o JOIN packages k ON k.order_id = o.id WHERE o.user_id = $1 AND (o.status = 'pending' OR k.status IN ('new','preparing','shipped'))", [req.user.id])) throw new Fail('Devam eden siparişiniz var');
  await eraseUser(req.user);
  res.json({ ok: true });
});
// Yonetici olma: kurulumla gelen anahtari bilen kisi tam yetkili olur. Telefonunu kaybeden yonetici de dogrulamayi bununla sifirlar.
const checkKey = (req) => { limit(`yonetici:${ip(req)}`, 8, 60); if (!process.env.ADMIN_KEY || !same(str(req.body?.key, 200), process.env.ADMIN_KEY)) throw new Fail('Anahtar hatalı', 403); };
async function crown(req, u) {
  await db.q("UPDATE users SET role = 'admin', perms = NULL, totp = NULL WHERE id = $1", [u.id]);
  const base = str(req.body?.base, 300);
  if (!siteUrl() && URL.canParse(base) && new URL(base).host === String(req.get('host')).replace(/^admin\./, '')) await saveModule('genel', { values: { adres: base } });
  req.user = u; await audit(req, 'Yönetici yetkisi alındı');
}
r.post('/admin-claim', auth, async (req, res) => { checkKey(req); await crown(req, req.user); res.json({ ok: true }); });
// admin. adresinden ilk giris: hesap acma ve yetki alma tek adimda
r.post('/admin-setup', async (req, res) => {
  checkKey(req); const b = req.body || {}, mail = must(email(b.email), 'Geçerli bir e-posta yazın'); pass(b.password);
  let u = await db.one('SELECT * FROM users WHERE email = $1', [mail]);
  if (u && (u.blocked || !(await checkPass(b.password, u.pass)))) throw new Fail('Bu e-posta zaten üye; o hesabın şifresini yazın', 401);
  if (!u) u = await db.one('INSERT INTO users (email, name, pass) VALUES ($1,$2,$3) RETURNING *', [mail, must(str(b.name, 100), 'Adınızı yazın'), await hashPass(b.password)]);
  await crown(req, u); u = await db.one('SELECT * FROM users WHERE id = $1', [u.id]);
  res.json({ token: await newSession(u.id, req), user: me(u) });
});
r.post('/admin-code', auth, async (req, res) => { limit(`dogrulama:${req.user.id}`, 10, 15); if (req.user.role !== 'admin' || !req.user.totp || !(await checkCode(req.user, req.body?.code))) throw new Fail('Kod hatalı', 400); await db.q('UPDATE sessions SET mfa = true WHERE hash = $1', [req.sessionHash]); res.json({ ok: true }); });
export default r;
