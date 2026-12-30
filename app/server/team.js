// Satici paneline kim girebilir: magaza sahibi, yetki verilen ekip uyesi veya API anahtari
import { db } from './db.js';
import { Fail, limit, sha, str } from './lib.js';
import { feature } from './settings.js';
export const PERMS = { urun: 'Ürünler', siparis: 'Sipariş ve iadeler', mesaj: 'Soru ve mesajlar', kampanya: 'Kampanya ve reklam', kazanc: 'Kazanç' };
const MAP = [[/^\/(products|feed|categories)(\/|$)/, 'urun'], [/^\/(orders|packages|items|returns)(\/|$)/, 'siparis'], [/^\/(questions|messages)(\/|$)/, 'mesaj'], [/^\/(marketing|coupons|campaigns|ads)(\/|$)/, 'kampanya'], [/^\/finance$/, 'kazanc'], [/^\/me$/, null]];
export async function seller(req, _res, next) {
  const key = str(req.get('x-api-key'), 90); let perms = null;
  if (key) {
    if (!feature('satici_api')) throw new Fail('Satıcı API kapalı', 403);
    limit(`api:${sha(key)}`, 240, 1);
    const k = await db.one('UPDATE api_keys k SET used_at = now() FROM stores s JOIN users u ON u.id = s.user_id WHERE k.hash = $1 AND s.id = k.store_id AND NOT u.blocked RETURNING s.id, s.user_id', [sha(key)]);
    if (!k) throw new Fail('API anahtarı geçersiz', 401);
    req.store = await db.one('SELECT * FROM stores WHERE id = $1', [k.id]); req.user = await db.one('SELECT * FROM users WHERE id = $1', [k.user_id]); req.via = 'api'; perms = ['urun', 'siparis'];
  } else {
    if (!req.user) throw new Fail('Önce giriş yapın', 401);
    req.store = await db.one('SELECT * FROM stores WHERE user_id = $1', [req.user.id]);
    if (!req.store && feature('ekip')) { const m = await db.one('SELECT s.*, f.perms FROM store_staff f JOIN stores s ON s.id = f.store_id WHERE f.user_id = $1', [req.user.id]); if (m) { ({ perms } = m); delete m.perms; req.store = m; req.via = 'ekip'; } }
    if (!req.store) throw new Fail('Mağazanız yok', 403);
  }
  if (perms) { const need = MAP.find(([re]) => re.test(req.path)); if (!need || (need[1] && !perms.includes(need[1]))) throw new Fail('Bu bölüm için yetkiniz yok', 403); }
  req.perms = perms; next();
}
