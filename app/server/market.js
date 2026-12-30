// En iyi teklif (buybox), oneriler, reklam yerlesimi ve doviz kurlari
import { XMLParser } from 'fast-xml-parser';
import { db } from './db.js';
import { kurus, sha } from './lib.js';
import { feature, mod } from './settings.js';
import { notify } from './messaging.js';

// Ayni kategori ve barkoddaki urunlerden listede yalnizca en iyi teklif gorunur: stok > kargo dahil fiyat > hiz > puan
export async function runBuybox() {
  if (!feature('buybox')) return db.q('UPDATE products SET buybox = true WHERE NOT buybox');
  const fee = kurus(mod('satis').kargo) || 0, free = kurus(mod('satis').bedava) || 2e9;
  return db.q(`WITH o AS (SELECT p.id, row_number() OVER (PARTITION BY p.category_id, COALESCE(NULLIF(v.barcode, ''), 'v' || v.id) ORDER BY (v.stock > 0) DESC, x.unit + CASE WHEN p.free_ship OR x.unit >= $2 THEN 0 ELSE $1::int END, p.ship_days, p.rating DESC, p.id) rn
    FROM products p JOIN stores s ON s.id = p.store_id JOIN variants v ON v.product_id = p.id AND v.active CROSS JOIN LATERAL (SELECT CASE WHEN p.flash_price IS NOT NULL AND p.flash_until > now() THEN p.flash_price ELSE p.price END + v.price_diff unit) x WHERE p.status = 'approved' AND s.status = 'approved' AND NOT s.vacation),
    w AS (SELECT id, bool_or(rn = 1) win FROM o GROUP BY id)
    UPDATE products p SET buybox = COALESCE(w.win, true) FROM products q LEFT JOIN w ON w.id = q.id WHERE q.id = p.id AND p.buybox <> COALESCE(w.win, true)`, [fee, free]);
}
// Birlikte alinanlar + ayni kategori + ayni marka + ilgi
export const RECO = "((SELECT COUNT(DISTINCT o2.user_id) FROM order_items a JOIN orders o1 ON o1.id = a.order_id JOIN orders o2 ON o2.user_id = o1.user_id JOIN order_items b ON b.order_id = o2.id WHERE a.product_id = ANY($1) AND b.product_id = p.id AND o1.status = 'confirmed' AND o2.status = 'confirmed') * 5 + (SELECT COUNT(*) FROM products z WHERE z.id = ANY($1) AND z.category_id = p.category_id) * 3 + (SELECT COUNT(*) FROM products z WHERE z.id = ANY($1) AND z.brand <> '' AND z.brand = p.brand) + LEAST(p.sold, 50) * 0.05 + p.rating * 0.2) DESC, p.id DESC";
export const BOUGHT = "p.id IN (SELECT b.product_id FROM order_items a JOIN orders o1 ON o1.id = a.order_id JOIN orders o2 ON o2.user_id = o1.user_id JOIN order_items b ON b.order_id = o2.id WHERE a.product_id = $1 AND b.product_id <> $1 AND o1.status = 'confirmed' AND o2.status = 'confirmed')";
export const seenBy = async (userId) => (await db.q("(SELECT product_id FROM user_views WHERE user_id = $1 ORDER BY at DESC LIMIT 20) UNION (SELECT product_id FROM favorites WHERE user_id = $1 LIMIT 20) UNION (SELECT i.product_id FROM order_items i JOIN orders o ON o.id = i.order_id WHERE o.user_id = $1 AND o.status = 'confirmed' ORDER BY i.id DESC LIMIT 20)", [userId])).map((x) => x.product_id);

export const AD_OK = "p.id IN (SELECT a.product_id FROM ads a JOIN stores sa ON sa.id = a.store_id WHERE a.active AND sa.ad_balance >= a.cpc AND (SELECT COALESCE(SUM(c.cost),0) FROM ad_clicks c WHERE c.ad_id = a.id AND c.day = CURRENT_DATE) + a.cpc <= a.daily) AND EXISTS (SELECT 1 FROM variants v WHERE v.product_id = p.id AND v.active AND v.stock > 0)";
export const AD_ORDER = '(SELECT a.cpc FROM ads a WHERE a.product_id = p.id) * (1 + p.rating / 5) DESC, random()';
export async function adClick(productId, user, ip) {
  if (!feature('reklam')) return;
  const a = await db.one('SELECT a.*, s.user_id owner FROM ads a JOIN stores s ON s.id = a.store_id WHERE a.product_id = $1 AND a.active', [productId]); if (!a || user?.id === a.owner) return;
  // Ayni kisinin ayni gun tekrar tiklamasi ucretlendirilmez
  const c = await db.one(`WITH c AS (INSERT INTO ad_clicks (ad_id, viewer, cost) SELECT $1, $2, $3 WHERE EXISTS (SELECT 1 FROM stores WHERE id = $4 AND ad_balance >= $3) AND (SELECT COALESCE(SUM(cost),0) FROM ad_clicks WHERE ad_id = $1 AND day = CURRENT_DATE) + $3 <= $5 ON CONFLICT DO NOTHING RETURNING cost)
    UPDATE stores s SET ad_balance = GREATEST(s.ad_balance - c.cost, 0) FROM c WHERE s.id = $4 RETURNING s.ad_balance`, [a.id, sha(user ? `u${user.id}` : ip).slice(0, 24), a.cpc, a.store_id, a.daily]);
  if (c && c.ad_balance < a.cpc) await notify(db, a.owner, 'Reklam bakiyeniz bitti', 'Reklamlarınızın sürmesi için bakiye yükleyin.', '/satici/reklam');
}

let rates = {}, at = 0;
export const currencies = () => (feature('doviz') && Date.now() - at < 5 * 864e5 ? Object.fromEntries(String(mod('doviz').birimler).split(/[\s,]+/).map((x) => x.toUpperCase()).filter((x) => rates[x]).map((x) => [x, rates[x]])) : {});
export async function loadRates() {
  if (!feature('doviz') || Date.now() - at < 6 * 36e5) return;
  const r = await fetch('https://www.tcmb.gov.tr/kurlar/today.xml', { signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error(`TCMB HTTP ${r.status}`);
  const x = new XMLParser({ ignoreAttributes: false, parseTagValue: false, attributeNamePrefix: '@' }).parse(await r.text()), out = {};
  for (const c of [x.Tarih_Date?.Currency].flat().filter(Boolean)) { const v = Number(c.ForexSelling) / (Number(c.Unit) || 1); if (v > 0) out[c['@Kod'] || c['@CurrencyCode']] = v; }
  if (!out.USD) throw new Error('TCMB kurları okunamadı'); rates = out; at = Date.now();
}
