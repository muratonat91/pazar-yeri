// Yonetici: teslimat noktalari, hediye kartlari, reklam ozeti
import { Router } from 'express';
import { db, tx } from '../db.js';
import { Fail, audit, int, lira, must, str, unseal } from '../lib.js';
import { siteTest } from '../providers.js';
import { makeGiftCard } from '../wallet.js';
const r = Router(), id = (req) => must(int(req.params.id, 1), 'Geçersiz kayıt'), ok = (res) => res.json({ ok: true });
const point = (b) => { const lat = Number(b.place?.lat), lng = Number(b.place?.lng); if (!b.place || !(Math.abs(lat) <= 90) || !(Math.abs(lng) <= 180)) throw new Fail('Haritada yerini işaretleyin'); return [must(str(b.name, 80), 'Ad yazın'), must(str(b.address, 300), 'Adres yazın'), must(str(b.city, 40), 'İl yazın'), must(str(b.district, 60), 'İlçe yazın'), str(b.hours, 120) || null, lat, lng, b.active !== false]; };
r.get('/points', async (_req, res) => res.json(await db.q('SELECT * FROM pickup_points ORDER BY active DESC, city, name')));
r.post('/points', async (req, res) => { await db.q('INSERT INTO pickup_points (name, address, city, district, hours, lat, lng, active) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', point(req.body || {})); await audit(req, 'Teslimat noktası eklendi', str(req.body?.name, 80)); ok(res); });
r.put('/points/:id', async (req, res) => { must(await db.one('UPDATE pickup_points SET name=$2, address=$3, city=$4, district=$5, hours=$6, lat=$7, lng=$8, active=$9 WHERE id = $1 RETURNING id', [id(req), ...point(req.body || {})]), 'Nokta bulunamadı', 404); ok(res); });
r.delete('/points/:id', async (req, res) => { await db.q('DELETE FROM pickup_points WHERE id = $1', [id(req)]); ok(res); });
r.get('/gifts', async (_req, res) => res.json({ cards: (await db.q('SELECT g.*, b.email buyer, u.email used FROM gift_cards g LEFT JOIN users b ON b.id = g.buyer_id LEFT JOIN users u ON u.id = g.used_by ORDER BY g.id DESC LIMIT 300')).map(({ hash, code, ...g }) => ({ ...g, tail: unseal(code).slice(-4) })), ads: await db.q("SELECT s.name, s.ad_balance balance, (SELECT COALESCE(SUM(c.cost),0) FROM ad_clicks c JOIN ads a ON a.id = c.ad_id WHERE a.store_id = s.id) spent, (SELECT COUNT(*) FROM ad_clicks c JOIN ads a ON a.id = c.ad_id WHERE a.store_id = s.id) clicks FROM stores s WHERE s.ad_balance > 0 OR EXISTS (SELECT 1 FROM ads a WHERE a.store_id = s.id) ORDER BY spent DESC LIMIT 100") }));
r.post('/gifts', async (req, res) => {
  const amount = must(int(req.body?.amount, 100, 1e7), 'Tutar 1 TL ile 100.000 TL arasında olmalı'), n = int(req.body?.count, 1, 100) || 1;
  const codes = await tx(async (t) => { const out = []; for (let i = 0; i < n; i++) out.push(await makeGiftCard(t, { amount, test: siteTest() })); return out; }); await audit(req, 'Hediye kartı üretildi', `${n} adet, ${lira(amount)}`); res.json({ codes });
});
r.post('/gifts/:id/cancel', async (req, res) => { must(await db.one('UPDATE gift_cards SET active = false WHERE id = $1 AND used_by IS NULL RETURNING id', [id(req)]), 'Kullanılmış kart iptal edilemez', 409); await audit(req, 'Hediye kartı iptal edildi', String(id(req))); ok(res); });
export default r;
