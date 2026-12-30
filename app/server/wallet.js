// Cuzdan, puan, hediye karti ve reklam bakiyesi. Deneme sirasinda yazilan her hareket 'test' ile isaretlenir.
import crypto from 'node:crypto';
import { db, tx } from './db.js';
import { Fail, fold, kurus, lira, must, seal, sha } from './lib.js';
import { feature, mod } from './settings.js';
import { siteTest } from './providers.js';
import { notify, queue, siteUrl } from './messaging.js';

export async function credit(t, userId, amount, note, test = siteTest()) {
  if (!amount) return;
  await t.q('UPDATE users SET wallet = wallet + $2 WHERE id = $1', [userId, amount]);
  await t.q('INSERT INTO wallet_tx (user_id, amount, note, test) VALUES ($1,$2,$3,$4)', [userId, amount, note, test]);
}
export const changePoints = (t, userId, amount, note) => addPoints(t, userId, amount, note);
const addPoints = async (t, userId, amount, note) => { await t.q('UPDATE users SET points = GREATEST(points + $2, 0) WHERE id = $1', [userId, amount]); await t.q('INSERT INTO points_tx (user_id, amount, note, test) VALUES ($1,$2,$3,$4)', [userId, amount, note, siteTest()]); };
export async function earnPoints(t, packageId, o) {
  if (!feature('puan') || (o.test_mode && !siteTest())) return;
  const rate = Math.min(Number(String(mod('puan').oran).replace(',', '.')) || 0, 50);
  const n = (await t.q("UPDATE order_items SET points = FLOOR(net * $2::numeric / 100) WHERE package_id = $1 AND status = 'active' AND points = 0 RETURNING points", [packageId, rate])).reduce((a, x) => a + x.points, 0);
  if (n > 0) await addPoints(t, o.user_id, n, `${o.no} alışverişi`);
}
export const takePoints = async (t, i, o) => { if (i.points > 0) { await t.q('UPDATE order_items SET points = 0 WHERE id = $1', [i.id]); await addPoints(t, o.user_id, -i.points, `${o.no} iadesi`); } };
// Iade suresi dolmayan urunun puani henuz kullanilamaz
export async function pointsState(t, u) {
  const w = (await t.one("SELECT COALESCE(SUM(i.points),0) n FROM order_items i JOIN packages k ON k.id = i.package_id JOIN orders o ON o.id = i.order_id WHERE o.user_id = $1 AND i.status = 'active' AND k.delivered_at > now() - interval '1 day' * $2", [u.id, Number(mod('satis').iade_gun) || 14])).n;
  return { points: u.points, waiting: Math.min(w, u.points), usable: Math.max(0, u.points - w), min: kurus(mod('puan').alt) || 100 };
}
export const convertPoints = (userId) => tx(async (t) => {
  const u = await t.one('SELECT * FROM users WHERE id = $1 FOR UPDATE', [userId]), s = await pointsState(t, u);
  if (s.usable < s.min) throw new Fail(`Cüzdana çevirmek için en az ${lira(s.min)} değerinde kullanılabilir puan gerekir`);
  await addPoints(t, userId, -s.usable, 'Cüzdana çevrildi'); await credit(t, userId, s.usable, 'Puandan çevrildi'); return s.usable;
});

const ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', norm = (v) => fold(String(v || '')).toUpperCase().replace(/[^A-Z0-9]/g, '');
export async function makeGiftCard(t, { amount, buyer, recipient, order, test }) {
  const raw = Array.from({ length: 12 }, () => ABC[crypto.randomInt(ABC.length)]).join(''), code = `HK-${raw.match(/.{4}/g).join('-')}`;
  await t.q('INSERT INTO gift_cards (hash, code, amount, buyer_id, recipient, order_id, test) VALUES ($1,$2,$3,$4,$5,$6,$7)', [sha(norm(code)), seal(code), amount, buyer ?? null, recipient ?? null, order ?? null, test]);
  return code;
}
export const redeemGift = (userId, value) => tx(async (t) => {
  const g = must(await t.one('UPDATE gift_cards SET used_by = $2, used_at = now() WHERE hash = $1 AND used_by IS NULL AND active AND (NOT test OR $3) RETURNING *', [sha(norm(value)), userId, siteTest()]), 'Kod hatalı, kullanılmış veya geçersiz');
  await credit(t, userId, g.amount, 'Hediye kartı', g.test); return g.amount;
});
// Urunsuz siparisler (hediye karti, reklam bakiyesi) odenince
export async function fulfil(t, o) {
  const x = o.extra;
  if (x.type === 'gift') {
    const code = await makeGiftCard(t, { amount: x.amount, buyer: o.user_id, recipient: x.email, order: o.id, test: o.test_mode });
    if (x.email) await queue(t, 'email', x.email, `${x.from} size hediye kartı gönderdi`, `${x.note ? `“${x.note}”\n\n` : ''}Tutar: ${lira(x.amount)}\nKod: ${code}\n\nSitemizde üye olup Hesabım > Cüzdanım sayfasında kodu girin.${siteUrl('/hesap/cuzdan') ? `\n@@${siteUrl('/hesap/cuzdan')}` : ''}`, true);
    await notify(t, o.user_id, 'Hediye kartınız hazır', `${lira(x.amount)} değerindeki kartın kodu Hediye kartları sayfasında.`, '/hesap/hediye');
  }
  if (x.type === 'ad') {
    await t.q('UPDATE stores SET ad_balance = ad_balance + $2 WHERE id = $1', [x.store_id, x.amount]);
    await t.q('INSERT INTO ad_tx (store_id, amount, note, test) VALUES ($1,$2,$3,$4)', [x.store_id, x.amount, `${o.no} ödemesi`, o.test_mode]);
    await notify(t, o.user_id, 'Reklam bakiyeniz yüklendi', lira(x.amount), '/satici/reklam');
  }
}
export const purgeTest = () => (siteTest() ? null : tx(async (t) => {
  for (const [tbl, own, target, col] of [['wallet_tx', 'user_id', 'users', 'wallet'], ['points_tx', 'user_id', 'users', 'points'], ['ad_tx', 'store_id', 'stores', 'ad_balance']]) {
    const rows = await t.q(`SELECT ${own} id, SUM(amount) n FROM ${tbl} WHERE test GROUP BY 1 HAVING SUM(amount) > 0`);
    await t.q(`UPDATE ${tbl} SET test = false WHERE test`);
    for (const r of rows) { const b = await t.one(`SELECT ${col} v FROM ${target} WHERE id = $1 FOR UPDATE`, [r.id]), off = Math.min(b.v, r.n); if (off > 0) { await t.q(`UPDATE ${target} SET ${col} = ${col} - $2 WHERE id = $1`, [r.id, off]); await t.q(`INSERT INTO ${tbl} (${own}, amount, note) VALUES ($1,$2,'Deneme bakiyesi silindi')`, [r.id, -off]); } }
  }
  await t.q('UPDATE gift_cards SET active = false WHERE test AND used_by IS NULL');
}));
export const giftCards = (userId) => db.q('SELECT id, code, amount, recipient, used_at, active, test, created_at FROM gift_cards WHERE buyer_id = $1 ORDER BY id DESC LIMIT 100', [userId]);
