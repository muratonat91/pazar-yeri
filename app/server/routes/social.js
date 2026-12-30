// Google ve Apple ile giris. Kimlik bilgisi dogrudan saglayicinin sunucusundan (TLS) alinir, tarayicidan gelene guvenilmez.
import crypto from 'node:crypto';
import { Router } from 'express';
import { db } from '../db.js';
import { Fail, email, ip, limit, must, newSession, same, sha, str } from '../lib.js';
import { feature, mod } from '../settings.js';
import { siteUrl } from '../messaging.js';
import { me } from './auth.js';

const r = Router();
const P = {
  google: { ready: (c) => c.id && c.gizli, auth: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token', iss: ['https://accounts.google.com', 'accounts.google.com'], extra: { scope: 'openid email profile' }, secret: (c) => c.gizli },
  apple: { ready: (c) => c.id && c.ekip && c.anahtar_id && c.p8, auth: 'https://appleid.apple.com/auth/authorize', token: 'https://appleid.apple.com/auth/token', iss: ['https://appleid.apple.com'], extra: { scope: 'name email', response_mode: 'form_post' }, secret: appleSecret },
};
const b64 = (x) => Buffer.from(typeof x === 'string' ? x : JSON.stringify(x)).toString('base64url');
function appleSecret(c) {
  const now = Math.floor(Date.now() / 1000), body = `${b64({ alg: 'ES256', kid: c.anahtar_id })}.${b64({ iss: c.ekip, iat: now, exp: now + 600, aud: 'https://appleid.apple.com', sub: c.id })}`;
  let key; try { key = crypto.createPrivateKey(c.p8.replace(/\\n/g, '\n')); } catch { throw new Fail('Apple .p8 anahtarı okunamadı', 503); }
  return `${body}.${crypto.sign('sha256', Buffer.from(body), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
}
export const socials = () => (feature('sosyal') && siteUrl() ? Object.keys(P).filter((k) => mod(k).on && P[k].ready(mod(k))) : []);
const KEY = crypto.randomBytes(32), mac = (v) => crypto.createHmac('sha256', KEY).update(v).digest('base64url');
const back = (k) => `${siteUrl()}api/auth/${k}/donus`, cookie = (req) => /(?:^|;\s*)pz_giris=([\w-]+)/.exec(req.get('cookie') || '')?.[1] || '';
const known = (req) => must(socials().includes(req.params.p) && req.params.p, 'Bu giriş yöntemi kapalı', 404);
r.get('/:p/basla', (req, res) => {
  const k = known(req), c = mod(k); limit(`sosyal:${ip(req)}`, 30, 15);
  const nonce = crypto.randomBytes(24).toString('base64url'), don = /^\/[\w/-]*$/.test(str(req.query.don, 200)) ? str(req.query.don, 200) : '/', data = b64({ k, don, exp: Date.now() + 600000, n: sha(nonce) }), https = siteUrl().startsWith('https:');
  res.set({ 'Cache-Control': 'no-store', 'Set-Cookie': `pz_giris=${nonce}; Path=/; Max-Age=600; HttpOnly; ${https ? 'Secure; SameSite=None' : 'SameSite=Lax'}` });
  res.redirect(302, `${P[k].auth}?${new URLSearchParams({ client_id: c.id, redirect_uri: back(k), response_type: 'code', state: `${data}.${mac(data)}`, nonce: sha(nonce), ...P[k].extra })}`);
});
async function finish(req, k) {
  const v = { ...req.query, ...req.body }, [data, sig] = str(v.state, 2000).split('.'), nonce = cookie(req);
  if (!data || !same(sig || '', mac(data))) throw new Fail('Giriş isteği geçersiz, tekrar deneyin');
  const s = JSON.parse(Buffer.from(data, 'base64url'));
  if (s.k !== k || s.exp < Date.now() || !nonce || s.n !== sha(nonce)) throw new Fail('Giriş süresi doldu, tekrar deneyin');
  if (!v.code) throw new Fail('Giriş iptal edildi');
  const c = mod(k), t = await fetch(P[k].token, { method: 'POST', signal: AbortSignal.timeout(20000), headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: c.id, client_secret: P[k].secret(c), code: str(v.code, 2000), grant_type: 'authorization_code', redirect_uri: back(k) }) });
  const j = await t.json().catch(() => ({})); if (!j.id_token) { console.error(k, 'girisi', t.status, j.error, j.error_description); throw new Fail('Giriş sağlayıcısı onaylamadı, ayarları kontrol edin'); }
  const p = JSON.parse(Buffer.from(j.id_token.split('.')[1], 'base64url'));
  if (!P[k].iss.includes(p.iss) || p.aud !== c.id || p.exp * 1000 < Date.now() || p.nonce !== sha(nonce) || !p.sub) throw new Fail('Kimlik doğrulanamadı');
  const col = `${k}_id`, mail = p.email && [true, 'true'].includes(p.email_verified) ? email(p.email) : null;
  let u = await db.one(`SELECT * FROM users WHERE ${col} = $1`, [p.sub]);
  if (!u) {
    if (!mail) throw new Fail('E-posta adresiniz paylaşılmadı veya onaylı değil');
    let name = p.name; try { const n = JSON.parse(v.user).name; name ||= `${n.firstName || ''} ${n.lastName || ''}`.trim(); } catch { /* Apple adi yalnizca ilk giriste yollar */ }
    u = await db.one(`INSERT INTO users (email, name, pass, email_ok, ${col}) VALUES ($1,$2,'x:x',true,$3) ON CONFLICT (email) DO NOTHING RETURNING *`, [mail, str(name, 100) || mail.split('@')[0], p.sub]);
    if (!u) {
      const old = await db.one('SELECT * FROM users WHERE email = $1', [mail]);
      // E-postasi onaylanmamis hesabi baskasi acmis olabilir: eski sifre ve oturumlar gecersiz olur
      u = await db.one(`UPDATE users SET ${col} = $2, email_ok = true${old.email_ok ? '' : ", pass = 'x:x'"} WHERE id = $1 RETURNING *`, [old.id, p.sub]);
      if (!old.email_ok) await db.q('DELETE FROM sessions WHERE user_id = $1', [u.id]);
    }
  }
  if (u.blocked) throw new Fail('Hesabınız kapatılmış, destek ile görüşün');
  const code = crypto.randomBytes(24).toString('hex'); await db.q("INSERT INTO tokens (kind, user_id, hash, expires_at) VALUES ('sso', $1, $2, now() + interval '2 minutes')", [u.id, sha(code)]);
  return `/giris?sso=${code}&don=${encodeURIComponent(s.don)}`;
}
r.all('/:p/donus', async (req, res) => {
  const k = known(req); let to; try { to = await finish(req, k); } catch (e) { if (!(e instanceof Fail)) console.error(e); to = `/giris?hata=${encodeURIComponent(e instanceof Fail ? e.message : 'Giriş yapılamadı')}`; }
  res.set({ 'Cache-Control': 'no-store', 'Set-Cookie': 'pz_giris=; Path=/; Max-Age=0' }).redirect(303, `${siteUrl()}#${to}`);
});
r.post('/sso', async (req, res) => {
  limit(`sso:${ip(req)}`, 30, 15);
  const t = must(await db.one("DELETE FROM tokens WHERE kind = 'sso' AND hash = $1 AND expires_at > now() RETURNING user_id", [sha(str(req.body?.code, 100))]), 'Giriş süresi doldu, tekrar deneyin');
  const u = must(await db.one('SELECT * FROM users WHERE id = $1 AND NOT blocked', [t.user_id]), 'Hesap bulunamadı'); res.json({ token: await newSession(u.id, req), user: me(u) });
});
export default r;
