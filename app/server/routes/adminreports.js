// Yonetici: ozet, raporlar, genel arama
import { Router } from 'express';
import { db } from '../db.js';
import { Fail, fold, isDay, str } from '../lib.js';
import { mod } from '../settings.js';
import { isTest } from '../iyzico.js';
import { PROVIDERS } from '../orders.js';
import { can } from '../adminteam.js';

const r = Router();
const TZ = "AT TIME ZONE 'Europe/Istanbul'", D = (c) => `(${c} ${TZ})::date`;
const iso = (d) => d.toISOString().slice(0, 10);
export async function range(req) {
  const { today } = await db.one(`SELECT to_char(now() ${TZ}, 'YYYY-MM-DD') today`);
  const to = isDay(req.query.bit) ? req.query.bit : today, from = isDay(req.query.bas) ? req.query.bas : iso(new Date(Date.parse(to) - 29 * 864e5));
  if (from > to) throw new Fail('Başlangıç tarihi bitişten sonra olamaz');
  const days = Math.round((Date.parse(to) - Date.parse(from)) / 864e5) + 1; if (days > 1100) throw new Fail('En çok 3 yıllık aralık seçin');
  return { from, to, days, pfrom: iso(new Date(Date.parse(from) - days * 864e5)), pto: iso(new Date(Date.parse(from) - 864e5)) };
}
// Satis: onayli siparislerin iptal/iade edilmemis urunleri
const SOLD = "order_items i JOIN orders o ON o.id = i.order_id AND o.status = 'confirmed' AND i.status = 'active'", IN = (c) => `${D(c)} BETWEEN $1 AND $2`;
const totals = async (a, b) => {
  const [s, x] = await Promise.all([
    db.one(`SELECT COUNT(DISTINCT o.id) orders, COALESCE(SUM(i.net),0) sales, COALESCE(SUM(i.qty),0) units, COALESCE(SUM(i.commission - i.platform_discount),0) commission, COUNT(DISTINCT o.user_id) buyers FROM ${SOLD} WHERE ${IN('o.created_at')}`, [a, b]),
    db.one(`SELECT (SELECT COUNT(*) FROM users WHERE ${IN('created_at')}) users, (SELECT COUNT(*) FROM visitors WHERE day BETWEEN $1 AND $2) visitors, (SELECT COALESCE(SUM(amount),0) FROM refunds WHERE status = 'done' AND ${IN('created_at')}) refunds`, [a, b])]);
  return { ...s, ...x, basket: s.orders ? Math.round(s.sales / s.orders) : 0, conversion: x.visitors >= s.orders && x.visitors ? Math.round((s.orders / x.visitors) * 1000) / 10 : null };
};
const top = (cols, join, group, p, extra = '') => db.q(`SELECT ${cols}, SUM(i.net) total, COUNT(DISTINCT o.id) orders FROM ${SOLD} ${join} WHERE ${IN('o.created_at')} ${extra} GROUP BY ${group} ORDER BY total DESC LIMIT 8`, p);
const pay = (k) => PROVIDERS[k] || 'Cüzdan';

const counts = () => db.one(`SELECT (SELECT COUNT(*) FROM stores WHERE status = 'pending') stores_pending, (SELECT COUNT(*) FROM products WHERE status = 'pending') products_pending, (SELECT COUNT(*) FROM orders WHERE status = 'pending' AND provider = 'havale') havale,
    (SELECT COUNT(*) FROM refunds WHERE status IN ('manual','failed')) + (SELECT COUNT(*) FROM orders WHERE pay_ref = 'late_failed') refunds_open, (SELECT COUNT(*) FROM tickets WHERE status = 'open') tickets, (SELECT COUNT(*) FROM payouts WHERE status = 'pending') payouts,
    (SELECT COUNT(*) FROM packages k JOIN orders o ON o.id = k.order_id WHERE o.status = 'confirmed' AND k.status IN ('new','preparing') AND k.ship_by < now()) late, (SELECT COUNT(*) FROM packages k JOIN orders o ON o.id = k.order_id WHERE o.status = 'confirmed' AND k.status IN ('new','preparing')) preparing, (SELECT COUNT(*) FROM returns WHERE status IN ('requested','shipped')) returns,
    (SELECT COUNT(*) FROM outbox WHERE status = 'failed' AND created_at > now() - interval '7 days') mail_failed, (SELECT COUNT(*) FROM products WHERE demo) demo, (SELECT COUNT(*) FROM users) all_users, (SELECT COUNT(*) FROM stores WHERE status = 'approved') stores, (SELECT COUNT(*) FROM products WHERE status = 'approved') products,
    (SELECT COUNT(*) FROM variants v JOIN products p ON p.id = v.product_id WHERE p.status = 'approved' AND v.active AND v.stock <= 3) low, (SELECT COUNT(*) FROM pages WHERE body LIKE '%[TASLAK]%') drafts`);
// Menudeki rozetler; yetkisi olmayan bolumun sayisi gonderilmez
const BADGE = { havale: 'siparis', late: 'siparis', refunds_open: 'para', payouts: 'para', products_pending: 'urun', stores_pending: 'satici', tickets: 'destek', mail_failed: 'tam' };
r.get('/badges', async (req, res) => { const n = await counts(); res.json(Object.fromEntries(Object.entries(BADGE).filter(([, s]) => can(req.user, s)).map(([k]) => [k, n[k]]))); });
r.get('/dashboard', async (req, res) => {
  const g = await range(req), p = [g.from, g.to], monthly = g.days > 92, unit = monthly ? 'month' : 'day', fmt = monthly ? 'MM.YYYY' : 'DD.MM', u = req.user, money = can(u, 'rapor') || can(u, 'para');
  const n = await counts();
  const iyz = mod('iyzico'), todo = [];
  if (!Array.isArray(u.perms)) {
    if (!mod('genel').adres) todo.push(['Sitenin tam adresini girin', '/yonetim/ayarlar/genel']);
    if (!iyz.on || !iyz.anahtar) todo.push(['iyzico anahtarlarını girip kartla ödemeyi açın', '/yonetim/ayarlar/iyzico']); else if (isTest()) todo.push(['iyzico deneme ortamında; gerçek satış için canlı anahtarları girin', '/yonetim/ayarlar/iyzico']);
    if (mod('deneme').on) todo.push(['Deneme ödemesi açık; gerçek satıştan önce kapatın', '/yonetim/ayarlar/deneme']);
    if (!mod('eposta').on) todo.push(['E-posta gönderimini açın (şifre sıfırlama buna bağlı)', '/yonetim/ayarlar/eposta']);
    if (n.drafts) todo.push([`${n.drafts} yasal sayfa taslak durumda; kendi bilgilerinizle doldurun`, '/yonetim/icerik']);
    if (n.demo) todo.push([`${n.demo} örnek ürün yayında; satışa açmadan önce kaldırın`, '/yonetim/icerik']);
    if (!u.totp) todo.push(['Hesabınıza iki adımlı doğrulama ekleyin', '/yonetim/guvenlik']);
  }
  const out = { ...n, todo, range: g, monthly };
  if (money) Object.assign(out, Object.fromEntries(await Promise.all(Object.entries({
    now: totals(g.from, g.to), prev: totals(g.pfrom, g.pto),
    series: db.q(`SELECT to_char(d, '${fmt}') AS day, COALESCE(s.total,0) total, COALESCE(s.orders,0) orders, COALESCE(v.n,0) visitors, COALESCE(m.n,0) users FROM generate_series(date_trunc('${unit}', $1::date::timestamp), $2::date::timestamp, interval '1 ${unit}') d
      LEFT JOIN (SELECT date_trunc('${unit}', o.created_at ${TZ}) k, SUM(i.net) total, COUNT(DISTINCT o.id) orders FROM ${SOLD} WHERE ${IN('o.created_at')} GROUP BY 1) s ON s.k = d LEFT JOIN (SELECT date_trunc('${unit}', day::timestamp) k, COUNT(*) n FROM visitors WHERE day BETWEEN $1 AND $2 GROUP BY 1) v ON v.k = d
      LEFT JOIN (SELECT date_trunc('${unit}', created_at ${TZ}) k, COUNT(*) n FROM users WHERE ${IN('created_at')} GROUP BY 1) m ON m.k = d ORDER BY d`, p),
    top_products: top('i.product_id id, max(i.title) AS name, SUM(i.qty) qty', '', 'i.product_id', p), top_stores: top('s.id, s.name', 'JOIN packages k ON k.id = i.package_id JOIN stores s ON s.id = k.store_id', 's.id, s.name', p),
    top_categories: top('c.id, c.name', 'JOIN products p ON p.id = i.product_id JOIN categories c ON c.id = p.category_id', 'c.id, c.name', p), cities: top("initcap(o.address->>'city') AS name", '', '1', p, "AND o.address->>'city' <> ''"),
    pays: top('o.provider AS name', '', 'o.provider', p).then((x) => x.map((y) => ({ ...y, name: pay(y.name) }))),
    states: db.q(`SELECT k.status, COUNT(*) n FROM packages k JOIN orders o ON o.id = k.order_id WHERE o.status = 'confirmed' AND ${IN('o.created_at')} GROUP BY 1`, p),
  }).map(async ([k, v]) => [k, await v]))));
  if (can(u, 'siparis')) out.recent = (await db.q("SELECT o.id, o.no, o.status, o.total, o.wallet, o.provider, o.created_at, u.name FROM orders o JOIN users u ON u.id = o.user_id ORDER BY o.id DESC LIMIT 8")).map((o) => ({ ...o, provider: pay(o.provider) }));
  res.json(out);
});

// Her rapor: baslik, sutunlar [anahtar, etiket, tur], sorgu. Tarihsizler o anki durumu gosterir.
const R = {
  gunluk: ['Gün gün satış', [['gun', 'Gün', 'gun'], ['orders', 'Sipariş', 'num'], ['units', 'Adet', 'num'], ['sales', 'Satış', 'money'], ['commission', 'Net komisyon', 'money'], ['users', 'Yeni üye', 'num'], ['visitors', 'Ziyaretçi', 'num']], `SELECT to_char(d, 'YYYY-MM-DD') gun, COUNT(DISTINCT s.oid) orders, COALESCE(SUM(s.qty),0) units, COALESCE(SUM(s.net),0) sales, COALESCE(SUM(s.com),0) commission, (SELECT COUNT(*) FROM users WHERE ${D('created_at')} = d::date) users, (SELECT COUNT(*) FROM visitors v WHERE v.day = d::date) visitors FROM generate_series($1::date, $2::date, interval '1 day') d LEFT JOIN (SELECT ${D('o.created_at')} k, o.id oid, i.qty, i.net, i.commission - i.platform_discount com FROM ${SOLD} WHERE ${IN('o.created_at')}) s ON s.k = d::date GROUP BY d ORDER BY d DESC`],
  urun: ['Ürünler', [['name', 'Ürün'], ['store', 'Mağaza'], ['units', 'Adet', 'num'], ['orders', 'Sipariş', 'num'], ['sales', 'Satış', 'money'], ['back', 'İade', 'num'], ['views', 'Toplam görüntülenme', 'num'], ['stock', 'Stok', 'num']], `SELECT p.title AS name, s.name store, COALESCE(SUM(i.qty) FILTER (WHERE i.status = 'active'),0) units, COUNT(DISTINCT o.id) orders, COALESCE(SUM(i.net) FILTER (WHERE i.status = 'active'),0) sales, COALESCE(SUM(i.qty) FILTER (WHERE i.status = 'returned'),0) back, p.views, (SELECT COALESCE(SUM(stock),0) FROM variants v WHERE v.product_id = p.id AND v.active) stock FROM order_items i JOIN orders o ON o.id = i.order_id AND o.status = 'confirmed' JOIN products p ON p.id = i.product_id JOIN stores s ON s.id = p.store_id WHERE ${IN('o.created_at')} GROUP BY p.id, s.name ORDER BY sales DESC LIMIT 1000`],
  magaza: ['Mağazalar', [['name', 'Mağaza'], ['orders', 'Sipariş', 'num'], ['units', 'Adet', 'num'], ['sales', 'Satış', 'money'], ['commission', 'Komisyon', 'money'], ['seller', 'Satıcının payı', 'money']], `SELECT s.name, COUNT(DISTINCT o.id) orders, SUM(i.qty) units, SUM(i.net) sales, SUM(i.commission) commission, SUM(i.seller_amount) seller FROM ${SOLD} JOIN packages k ON k.id = i.package_id JOIN stores s ON s.id = k.store_id WHERE ${IN('o.created_at')} GROUP BY s.id ORDER BY sales DESC LIMIT 1000`],
  kategori: ['Kategoriler', [['name', 'Kategori'], ['units', 'Adet', 'num'], ['orders', 'Sipariş', 'num'], ['sales', 'Satış', 'money']], `SELECT c.name, SUM(i.qty) units, COUNT(DISTINCT o.id) orders, SUM(i.net) sales FROM ${SOLD} JOIN products p ON p.id = i.product_id JOIN categories c ON c.id = p.category_id WHERE ${IN('o.created_at')} GROUP BY c.id ORDER BY sales DESC`],
  sehir: ['Şehirler', [['name', 'İl'], ['buyers', 'Alıcı', 'num'], ['orders', 'Sipariş', 'num'], ['sales', 'Satış', 'money']], `SELECT initcap(o.address->>'city') AS name, COUNT(DISTINCT o.user_id) buyers, COUNT(DISTINCT o.id) orders, SUM(i.net) sales FROM ${SOLD} WHERE ${IN('o.created_at')} GROUP BY 1 ORDER BY sales DESC LIMIT 200`],
  musteri: ['En çok alan üyeler', [['name', 'Üye'], ['email', 'E-posta'], ['orders', 'Sipariş', 'num'], ['sales', 'Harcama', 'money'], ['last', 'Son sipariş', 'date']], `SELECT u.name, u.email, COUNT(DISTINCT o.id) orders, SUM(i.net) sales, MAX(o.created_at) AS last FROM ${SOLD} JOIN users u ON u.id = o.user_id WHERE ${IN('o.created_at')} GROUP BY u.id ORDER BY sales DESC LIMIT 1000`, 'uye'],
  odeme: ['Ödeme yöntemleri', [['name', 'Yöntem'], ['orders', 'Sipariş', 'num'], ['lost', 'Tamamlanmayan', 'num'], ['sales', 'Tahsil edilen', 'money']], `SELECT provider AS name, COUNT(*) FILTER (WHERE status = 'confirmed') orders, COUNT(*) FILTER (WHERE status = 'cancelled') lost, COALESCE(SUM(total) FILTER (WHERE status = 'confirmed'),0) sales FROM orders WHERE ${IN('created_at')} GROUP BY 1 ORDER BY sales DESC`],
  kupon: ['Kuponlar', [['name', 'Kod'], ['store', 'Mağaza'], ['orders', 'Kullanım', 'num'], ['discount', 'Siparişlerdeki toplam indirim', 'money'], ['sales', 'Sipariş tutarı', 'money']], `SELECT c.code AS name, COALESCE(s.name, 'Site') store, COUNT(*) orders, SUM(o.discount) discount, SUM(o.total) sales FROM orders o JOIN coupons c ON c.id = o.coupon_id LEFT JOIN stores s ON s.id = c.store_id WHERE o.status = 'confirmed' AND ${IN('o.created_at')} GROUP BY c.id, s.name ORDER BY orders DESC`],
  iade: ['İade nedenleri', [['name', 'Neden'], ['n', 'Talep', 'num'], ['ok', 'Kabul edilen', 'num'], ['sales', 'Tutar', 'money']], `SELECT rt.reason AS name, COUNT(*) n, COUNT(*) FILTER (WHERE rt.status = 'accepted') ok, SUM(i.net) sales FROM returns rt JOIN order_items i ON i.id = rt.item_id WHERE ${IN('rt.created_at')} GROUP BY 1 ORDER BY n DESC`],
  kdv: ['KDV dökümü', [['name', 'KDV oranı'], ['gross', 'KDV dahil', 'money'], ['tax', 'İçindeki KDV', 'money'], ['net', 'KDV hariç', 'money']], `SELECT '%' || i.vat AS name, SUM(i.net) gross, ROUND(SUM(i.net * i.vat::numeric / (100 + i.vat)))::int tax, (SUM(i.net) - ROUND(SUM(i.net * i.vat::numeric / (100 + i.vat))))::int net FROM ${SOLD} WHERE ${IN('o.created_at')} GROUP BY i.vat ORDER BY i.vat DESC`],
  saat: ['Günün saatleri', [['name', 'Saat'], ['orders', 'Sipariş', 'num'], ['sales', 'Satış', 'money']], `SELECT lpad(h::text, 2, '0') || ':00' AS name, COUNT(DISTINCT s.id) orders, COALESCE(SUM(s.net),0) sales FROM generate_series(0,23) h LEFT JOIN (SELECT o.id, i.net, extract(hour FROM o.created_at ${TZ}) k FROM ${SOLD} WHERE ${IN('o.created_at')}) s ON s.k = h GROUP BY h ORDER BY h`],
  arama: ['Sitede arananlar', [['name', 'Aranan'], ['n', 'Arama', 'num'], ['results', 'Son bulunan ürün', 'num']], 'SELECT q AS name, SUM(n) n, (array_agg(results ORDER BY day DESC))[1] results FROM searches WHERE day BETWEEN $1 AND $2 GROUP BY q ORDER BY n DESC LIMIT 500'],
  bos_arama: ['Sonuçsuz aramalar', [['name', 'Aranan'], ['n', 'Arama', 'num'], ['last', 'Son arama', 'gun']], "SELECT q AS name, SUM(n) n, to_char(MAX(day), 'YYYY-MM-DD') AS last FROM searches WHERE day BETWEEN $1 AND $2 GROUP BY q HAVING (array_agg(results ORDER BY day DESC))[1] = 0 ORDER BY n DESC LIMIT 500"],
  stok: ['Azalan stoklar (şu an)', [['name', 'Ürün'], ['variant', 'Seçenek'], ['store', 'Mağaza'], ['stock', 'Stok', 'num'], ['sold', 'Toplam satış', 'num'], ['waiting', 'Haber bekleyen', 'num']], "SELECT p.title AS name, v.name variant, s.name store, v.stock, p.sold, (SELECT COUNT(*) FROM stock_alerts a WHERE a.variant_id = v.id) waiting FROM variants v JOIN products p ON p.id = v.product_id JOIN stores s ON s.id = p.store_id WHERE p.status = 'approved' AND v.active AND v.stock <= 5 AND $1 <= $2 ORDER BY v.stock, p.sold DESC LIMIT 1000"],
  sepet: ['Sepette bekleyenler (şu an)', [['name', 'Üye'], ['email', 'E-posta'], ['units', 'Adet', 'num'], ['sales', 'Sepet tutarı', 'money'], ['last', 'Son ekleme', 'date']], "SELECT u.name, u.email, SUM(c.qty) units, SUM(c.qty * (p.price + v.price_diff)) sales, MAX(c.added_at) AS last FROM cart_items c JOIN users u ON u.id = c.user_id JOIN variants v ON v.id = c.variant_id JOIN products p ON p.id = v.product_id WHERE $1 <= $2 GROUP BY u.id HAVING MAX(c.added_at) < now() - interval '1 hour' ORDER BY last DESC LIMIT 1000", 'uye'],
};
r.get('/report', (req, res) => res.json(Object.entries(R).filter(([, x]) => !x[3] || can(req.user, x[3])).map(([k, x]) => [k, x[0]])));
r.get('/report/:kind', async (req, res) => {
  const x = Object.hasOwn(R, req.params.kind) && R[req.params.kind]; if (!x) throw new Fail('Rapor yok', 404); if (x[3] && !can(req.user, x[3])) throw new Fail('Bu rapor için yetkiniz yok', 403);
  const g = await range(req); let rows = await db.q(x[2], [g.from, g.to]); if (req.params.kind === 'odeme') rows = rows.map((y) => ({ ...y, name: pay(y.name) }));
  res.json({ title: x[0], cols: x[1], rows, range: g });
});

r.get('/search', async (req, res) => {
  const q = str(req.query.q, 60).replace(/[%_\\]/g, ''); if (q.length < 2) return res.json([]);
  const u = req.user, get = (s, sql, f, v = q) => (can(u, s) ? db.q(sql, [v]).then((x) => x.map(f)) : []);
  res.json((await Promise.all([
    get('siparis', "SELECT o.id, o.no, u.name FROM orders o JOIN users u ON u.id = o.user_id WHERE o.no ILIKE '%' || $1 || '%' ORDER BY o.id DESC LIMIT 5", (x) => ['Sipariş', `${x.no}, ${x.name}`, `/yonetim/siparis/${x.id}`]),
    get('uye', "SELECT id, name, email FROM users WHERE name ILIKE '%' || $1 || '%' OR email ILIKE '%' || $1 || '%' OR phone LIKE '%' || $1 || '%' ORDER BY id DESC LIMIT 5", (x) => ['Üye', `${x.name}, ${x.email}`, `/yonetim/uye/${x.id}`]),
    get('satici', "SELECT id, name FROM stores WHERE name ILIKE '%' || $1 || '%' ORDER BY id DESC LIMIT 5", (x) => ['Satıcı', x.name, `/yonetim/satici/${x.id}`]),
    get('urun', "SELECT id, title FROM products WHERE search LIKE '%' || $1 || '%' ORDER BY sold DESC LIMIT 5", (x) => ['Ürün', x.title, `/yonetim/urun/${x.id}`], fold(q)),
  ])).flat());
});
export default r;
