// Saticinin XML urun dosyasi: barkodu eslesen urunun fiyat ve stogu guncellenir, yenileri onaya duser
import crypto from 'node:crypto';
import { XMLParser } from 'fast-xml-parser';
import { db, tx } from './db.js';
import { Fail, fold, kurus, str } from './lib.js';
import { feature } from './settings.js';
import { download } from './net.js';
import { saveProduct, setPrice, tell } from './routes/seller.js';
const key = (s) => fold(s).replace(/^.*:/, '').replace(/[^a-z0-9]/g, '');
const NAMES = { barcode: ['barcode', 'barkod', 'gtin', 'ean', 'merchantsku', 'sku', 'stokkodu', 'stockcode', 'productcode', 'urunkodu', 'id'], title: ['title', 'name', 'productname', 'urunadi', 'baslik', 'ad', 'label', 'urunismi'], brand: ['brand', 'marka'], category: ['category', 'kategori', 'categoryname', 'producttype', 'maincategory', 'categorypath', 'kategoriadi'], sale: ['saleprice', 'indirimlifiyat', 'discountedprice'], price: ['price', 'fiyat', 'satisfiyati', 'listprice', 'fiyati', 'price1'], stock: ['stock', 'stok', 'quantity', 'miktar', 'stockamount', 'stokadedi', 'stokmiktari', 'adet', 'qty'], description: ['description', 'aciklama', 'detay', 'details'], vat: ['vat', 'kdv', 'tax', 'vatrate', 'kdvorani'], availability: ['availability'] };
const scalar = (v) => (v == null ? '' : typeof v === 'object' ? (Array.isArray(v) ? scalar(v[0]) : str(v['#text'], 9000)) : str(v, 9000));
const plain = (s) => s.replace(/<(br|\/p|\/li)[^>]*>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
const list = (o, depth = 0) => { if (!o || typeof o !== 'object' || depth > 6) return null; for (const v of Object.values(o)) if (Array.isArray(v) && v.length && typeof v[0] === 'object' && Object.keys(v[0]).some((k) => NAMES.price.includes(key(k)) || NAMES.stock.includes(key(k)))) return v; for (const v of Object.values(o)) { if (Array.isArray(v)) continue; const f = list(v, depth + 1); if (f) return f; } return null; };
export function parseFeed(buf) {
  const t = buf.toString('utf8'); if (/<!(DOCTYPE|ENTITY)/i.test(t.slice(0, 5000))) throw new Fail('Bu XML biçimi desteklenmiyor');
  let doc; try { doc = new XMLParser({ ignoreAttributes: false, parseTagValue: false, attributeNamePrefix: '', isArray: (n, p, leaf) => !leaf && /^(product|item|urun|entry)$/i.test(n) }).parse(t); } catch { throw new Fail('XML okunamadı'); }
  const rows = list(doc); if (!rows) throw new Fail('XML içinde ürün listesi bulunamadı');
  return rows.slice(0, 3000).map((o) => {
    const m = {}; for (const [k, v] of Object.entries(o)) m[key(k)] ??= v; const get = (f) => { for (const n of NAMES[f]) { const v = scalar(m[n]); if (v) return v; } return ''; };
    const pics = Object.entries(m).filter(([k]) => /image|resim|picture|foto|gorsel/.test(k)).flatMap(([, v]) => (v && typeof v === 'object' ? JSON.stringify(v).match(/https:\/\/[^"\\\s]+/g) || [] : String(v).match(/https:\/\/[^\s,;|]+/g) || []));
    const sale = kurus(get('sale')), price = kurus(get('price')), av = fold(get('availability')).replace(/\W/g, ''), st = get('stock');
    return { barcode: str(get('barcode'), 40), title: str(get('title'), 160), brand: str(get('brand'), 60), category: get('category').split(/>|\/|»/).map((x) => x.trim()).filter(Boolean).reverse(), price: sale || price, list_price: sale && price > sale ? price : null, stock: st ? Math.min(20000, Math.max(0, Math.floor(Number(st.replace(',', '.')) || 0))) : av === 'instock' ? 10 : 0, description: plain(get('description')).slice(0, 8000), vat: Number(get('vat').replace(/\D/g, '')), images: [...new Set(pics)].slice(0, 4) };
  });
}
const MAGIC = [['image/jpeg', (b) => b[0] === 0xff && b[1] === 0xd8], ['image/png', (b) => b.subarray(0, 4).toString('hex') === '89504e47'], ['image/webp', (b) => b.subarray(8, 12).toString() === 'WEBP']];
async function picture(url, userId) {
  const b = await download(url, { max: 3e6, ms: 15000 }), type = MAGIC.find(([, f]) => f(b))?.[0]; if (!type) throw new Fail('resim biçimi uygun değil');
  const id = crypto.createHash('sha256').update(b).digest('hex').slice(0, 24); await db.q('INSERT INTO images (id, type, data, user_id) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [id, type, b, userId]); return `api/img/${id}`;
}
export async function importFeed(f) {
  const s = await db.one("SELECT * FROM stores WHERE id = $1 AND status = 'approved'", [f.store_id]); if (!s) throw new Fail('Mağaza onaylı değil');
  const rows = parseFeed(await download(f.url, { max: 20e6, ms: 60000 })), cats = await db.q('SELECT id, name FROM categories'), out = { updated: 0, added: 0, waiting: 0, errors: [] };
  const own = new Map((await db.q("SELECT v.id, v.barcode, v.stock, v.product_id, p.price + v.price_diff price FROM variants v JOIN products p ON p.id = v.product_id WHERE p.store_id = $1 AND v.active AND v.barcode <> '' AND p.status <> 'archived'", [s.id])).map((v) => [v.barcode, v]));
  for (const x of rows) try {
    if (!x.barcode || !x.price) throw new Fail('barkod veya fiyat yok');
    const price = Math.round((x.price * (100 + f.margin)) / 100), v = own.get(x.barcode);
    if (v) { if (v.price !== price || v.stock !== x.stock) { await tx((t) => setPrice(t, v.id, price, x.stock)); await tell(v.product_id); out.updated++; } continue; }
    if (out.added >= 60) { out.waiting++; continue; } // resimler indirildigi icin yeni urunler tur tur eklenir
    const cat = x.category.map((n) => cats.find((c) => fold(c.name) === fold(n))).find(Boolean)?.id || f.category_id; if (!cat) throw new Fail(`kategori eşleşmedi: ${x.category[0] || 'boş'}`);
    const images = []; for (const u of x.images) try { images.push(await picture(u, s.user_id)); } catch { /* bozuk resim atlanir */ }
    if (!images.length) throw new Fail('resim indirilemedi');
    const pid = await tx((t) => saveProduct(t, s.id, { title: x.title, brand: x.brand, description: x.description, category_id: cat, price, list_price: x.list_price ? Math.round((x.list_price * (100 + f.margin)) / 100) : null, vat: x.vat, images, variants: [{ name: 'Standart', barcode: x.barcode, stock: x.stock }] }, null, feature('urun_onayi'))); own.set(x.barcode, { id: 0, product_id: pid, price, stock: x.stock }); out.added++;
  } catch (e) { if (out.errors.length < 15) out.errors.push(`${x.title || x.barcode || 'Adsız'}: ${e instanceof Fail ? e.message : 'eklenemedi'}`); if (!(e instanceof Fail)) console.error('xml', e.message); }
  return `${rows.length} ürün okundu, ${out.updated} güncellendi, ${out.added} eklendi${out.waiting ? `, ${out.waiting} ürün sonraki turda` : ''}${out.errors.length ? `\n${out.errors.join('\n')}` : ''}`;
}
export async function runFeeds() {
  if (!feature('satici_api')) return;
  const f = await db.one("UPDATE feeds SET next_at = now() + interval '1 hour' WHERE store_id = (SELECT store_id FROM feeds WHERE active AND next_at <= now() ORDER BY next_at LIMIT 1) RETURNING *"); if (!f) return;
  let r; try { r = await importFeed(f); } catch (e) { r = `Olmadı: ${e instanceof Fail ? e.message : 'beklenmeyen hata'}`; if (!(e instanceof Fail)) console.error('xml', e); }
  await db.q("UPDATE feeds SET last_at = now(), result = $2, next_at = CASE WHEN $2 LIKE '%sonraki turda%' THEN now() + interval '2 minutes' ELSE next_at END WHERE store_id = $1", [f.store_id, r]);
}
