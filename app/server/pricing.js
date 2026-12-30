// Sepet hesabi. Tek dogru kaynak burasidir; tarayicidan fiyat kabul edilmez.
import { Fail, couponCode, kurus } from './lib.js';
import { feature, mod } from './settings.js';

export function allocate(total, weights) {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!sum || !total) return weights.map(() => 0);
  const raw = weights.map((w) => (total * w) / sum), out = raw.map(Math.floor);
  let left = total - out.reduce((a, b) => a + b, 0);
  for (const i of raw.map((r, i) => [r - out[i], i]).sort((a, b) => b[0] - a[0]).map((x) => x[1])) { if (left-- <= 0) break; out[i]++; }
  return out;
}
export const flashOn = (p) => feature('flas') && p.flash_price && p.flash_until && new Date(p.flash_until) > new Date();
export const priceOf = (p) => (flashOn(p) ? p.flash_price : p.price);
export const LINES = `SELECT v.id variant_id, v.name variant, v.price_diff, v.stock, v.active, p.id product_id, p.title, p.price, p.flash_price, p.flash_until, p.images, p.free_ship, p.ship_days, p.status, p.brand, p.vat, c.name category, c.commission cat_commission, pc.commission parent_commission,
  s.id store_id, s.name store, s.slug store_slug, s.status store_status, s.vacation, s.commission store_commission, s.submerchant_key, s.demo store_demo FROM variants v JOIN products p ON p.id = v.product_id JOIN stores s ON s.id = p.store_id JOIN categories c ON c.id = p.category_id LEFT JOIN categories pc ON pc.id = c.parent_id`;

function campaignDiscount(c, lines) {
  const units = lines.flatMap((l) => Array(l.qty).fill(l.unit_price)).sort((a, b) => a - b);
  if (units.length < c.buy) return 0;
  if (c.kind === 'percent') return Math.round((units.reduce((a, b) => a + b, 0) * c.value) / 100);
  const free = Math.floor(units.length / c.buy) * (c.buy - c.value); // X al Y ode: en ucuzlar bedava
  return units.slice(0, free).reduce((a, b) => a + b, 0);
}
const couponValue = (c, base) => Math.min(base, c.max_discount || Infinity, c.kind === 'percent' ? Math.round((base * c.value) / 100) : c.value);

// want: [{variant_id, qty}]. strict=false iken sorunlu satirlar 'problem' ile isaretlenir ve toplama katilmaz.
export async function quote(t, want, { user, coupon = '', wallet = false, provider = '', strict = false, gift = false } = {}) {
  const rows = want.length ? await t.q(`${LINES} WHERE v.id = ANY($1) ORDER BY s.id, v.id`, [want.map((w) => w.variant_id)]) : [];
  const lines = rows.map((r) => {
    const qty = want.find((w) => w.variant_id === r.variant_id).qty;
    const problem = r.status !== 'approved' || !r.active || r.store_status !== 'approved' ? 'Artık satışta değil' : r.vacation ? 'Mağaza tatilde' : r.stock < 1 ? 'Tükendi' : r.stock < qty ? `Stokta ${r.stock} adet kaldı` : '';
    const unit = priceOf(r) + r.price_diff;
    return { ...r, qty, unit_price: unit, gross: unit * qty, image: r.images[0] || '', problem, images: undefined, store_discount: 0, platform_discount: 0 };
  });
  const bad = lines.find((l) => l.problem);
  if (strict && (bad || rows.length !== want.length)) throw new Fail(bad ? `${bad.title}: ${bad.problem}` : 'Sepetteki bir ürün artık yok', 409);
  const good = lines.filter((l) => !l.problem), sat = mod('satis'), stores = [];
  const camps = good.length && feature('kampanya') ? await t.q('SELECT * FROM campaigns WHERE active AND (ends_at IS NULL OR ends_at > now()) AND store_id = ANY($1)', [[...new Set(good.map((l) => l.store_id))]]) : [];
  for (const id of new Set(good.map((l) => l.store_id))) {
    const own = good.filter((l) => l.store_id === id), best = camps.filter((c) => c.store_id === id).map((c) => ({ name: c.name, off: campaignDiscount(c, own) })).sort((a, b) => b.off - a.off)[0];
    if (best?.off > 0) allocate(best.off, own.map((l) => l.gross)).forEach((d, i) => { own[i].store_discount = d; });
    stores.push({ id, name: own[0].store, slug: own[0].store_slug, campaign: best?.off > 0 ? best : null });
  }
  for (const l of good) l.net = l.gross - l.store_discount;
  let applied = null, couponError = '';
  const code = couponCode(coupon);
  if (code) {
    const c = feature('kupon') && await t.one('SELECT * FROM coupons WHERE code = $1 AND active AND (ends_at IS NULL OR ends_at > now()) AND (usage_limit IS NULL OR used < usage_limit)', [code]);
    const scope = c ? good.filter((l) => !c.store_id || l.store_id === c.store_id) : [], base = scope.reduce((a, l) => a + l.net, 0);
    const mine = c && user ? (await t.one("SELECT COUNT(*) n FROM orders WHERE coupon_id = $1 AND user_id = $2 AND status <> 'cancelled'", [c.id, user.id])).n : 0;
    if (!c) couponError = 'Kupon geçersiz veya süresi dolmuş';
    else if (!scope.length) couponError = 'Bu kupon sepetteki mağazalarda geçmiyor';
    else if (base < c.min_total) couponError = `Bu kupon için en az ${(c.min_total / 100).toLocaleString('tr-TR')} TL'lik ürün gerekir`;
    else if (mine >= c.per_user) couponError = 'Bu kuponu daha önce kullandınız';
    else {
      const off = couponValue(c, base); applied = { id: c.id, code: c.code, off };
      allocate(off, scope.map((l) => l.net)).forEach((d, i) => { scope[i][c.store_id ? 'store_discount' : 'platform_discount'] += d; scope[i].net -= d; });
    }
    if (strict && couponError) throw new Fail(couponError);
  }
  const wrap0 = gift && feature('hediye_paketi') ? kurus(mod('hediye').ucret) || 0 : 0, fee0 = kurus(sat.kargo) || 0, freeFrom = kurus(sat.bedava) || 0;
  for (const s of stores) {
    const own = good.filter((l) => l.store_id === s.id), net = own.reduce((a, l) => a + l.net, 0);
    s.total = net; s.shipping = own.every((l) => l.free_ship) || (freeFrom && net >= freeFrom) ? 0 : fee0; s.free_left = s.shipping && freeFrom ? freeFrom - net : 0; s.shipping += wrap0; // hediye paketini satici yapar, ucreti ona gider
    allocate(s.shipping, own.map((l) => l.gross)).forEach((d, i) => { own[i].ship_share = d; });
  }
  const sum = (f) => good.reduce((a, l) => a + l[f], 0), payable = sum('net') + sum('ship_share');
  const walletUsed = wallet && user && feature('cuzdan') ? Math.min(user.wallet, payable) : 0;
  allocate(walletUsed, good.map((l) => l.net + l.ship_share)).forEach((d, i) => { good[i].wallet_share = d; });
  for (const l of good) {
    l.charged = l.net + l.ship_share - l.wallet_share;
    l.commission_rate = l.store_commission ?? l.cat_commission ?? l.parent_commission ?? (Number(sat.komisyon) || 0);
    const base = l.gross - l.store_discount; // platform kuponunu platform oder, satici oder degil
    l.commission = Math.round((base * l.commission_rate) / 100); l.seller_amount = base - l.commission + l.ship_share;
  }
  const fee = provider === 'kapida' && payable - walletUsed > 0 ? kurus(mod('kapida').ucret) || 0 : 0;
  return { lines, stores, coupon: applied, couponError, subtotal: sum('gross'), discount: sum('store_discount') + sum('platform_discount'), shipping: sum('ship_share'), wrap: wrap0 * stores.length, wallet: walletUsed, fee, total: payable - walletUsed + fee, count: good.reduce((a, l) => a + l.qty, 0) };
}
