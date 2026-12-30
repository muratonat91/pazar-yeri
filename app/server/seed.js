// Ilk kurulum: kategoriler, taslak sayfalar, afisler ve silinebilir ornek urunler
import { db, tx } from './db.js';
import { fold, slugify } from './lib.js';
import { saveModule } from './settings.js';

// iyzico'nun herkese acik ornek deneme anahtarlari (github.com/iyzico/iyzipay-node). Gercek para cekilmez.
const IYZICO_DENEME = { anahtar: 'sandbox-afXhZPW0MQlE4dCUUlHcEopnMBgXnAZI', gizli: 'sandbox-wbwpzKIiplZxI3hh5ALI4FJyAcZKL6kq', pazaryeri: true };

const CATS = { Kadın: ['Elbise', 'Üst Giyim', 'Kadın Ayakkabı', 'Çanta'], Erkek: ['Tişört', 'Erkek Ayakkabı', 'Aksesuar'], 'Anne & Çocuk': ['Oyuncak', 'Bebek Bakım'], 'Ev & Yaşam': ['Dekorasyon', 'Mutfak', 'Ev Tekstili', 'Aydınlatma'], Elektronik: ['Kulaklık & Ses', 'Telefon Aksesuarı', 'Akıllı Saat'], Kozmetik: ['Cilt Bakımı', 'Parfüm'], 'Spor & Outdoor': ['Fitness', 'Kamp'], 'Kitap & Hobi': ['Kitap', 'Kırtasiye'], Süpermarket: ['Atıştırmalık', 'Temizlik'] };
const D = '[TASLAK] Bu metin yer tutucudur; yayına açmadan önce kendi şirket bilgilerinizle ve bir hukukçuyla birlikte düzenleyin.\n\n';
const PAGES = [
  ['hakkimizda', 'Hakkımızda', `${D}Farklı satıcıların ürünlerini tek yerde buluşturan bir pazar yeriyiz.\n\nŞirket unvanı:\nAdres:\nMERSİS / vergi no:\nETBİS kaydı:\nKEP adresi:`],
  ['uyelik-sozlesmesi', 'Üyelik Sözleşmesi', `${D}1. Üye, verdiği bilgilerin doğru olduğunu kabul eder.\n2. Site, satıcılar ile alıcılar arasında aracı hizmet sağlayıcıdır.\n3. Hesap güvenliği üyenin sorumluluğundadır.\n4. Üye, hesabını dilediği zaman Hesabım sayfasından kapatabilir.`],
  ['mesafeli-satis', 'Mesafeli Satış Sözleşmesi', `${D}1. Bu sözleşme alıcı ile ürünün satıcısı arasında kurulur; site aracı hizmet sağlayıcıdır.\n2. Alıcı, teslimden itibaren yasal süre içinde gerekçe göstermeden cayma hakkını kullanabilir.\n3. Cayma talebi Siparişlerim sayfasındaki iade adımıyla iletilir.\n4. Bedel, iadenin kabulünden sonra ödemede kullanılan yönteme geri verilir.\n5. Uyuşmazlıkta tüketici hakem heyetleri ve tüketici mahkemeleri yetkilidir.`],
  ['gizlilik-kvkk', 'Gizlilik ve KVKK', `${D}Toplanan bilgiler: ad, e-posta, telefon, adres ve sipariş kayıtları.\nAmaç: siparişin teslimi, destek ve yasal yükümlülükler.\nPaylaşım: ürünün satıcısı, kargo firması ve ödeme kuruluşu.\nKart bilgileri bu sitede tutulmaz.\nHaklarınız için iletişim adresimize yazabilirsiniz.\n\nVeri sorumlusu:`],
  ['iade-kosullari', 'İptal ve İade', `${D}Kargoya verilmeyen ürünler Siparişlerim sayfasından hemen iptal edilebilir.\nTeslim alınan ürünler için aynı sayfadan iade talebi açılır, verilen iade koduyla ürün satıcıya gönderilir.\nSatıcı iadeyi reddederse destek talebi açabilirsiniz; son kararı site yönetimi verir.`],
  ['satici-sozlesmesi', 'Satıcı Sözleşmesi', `${D}1. Satıcı, ürün bilgilerinin doğruluğundan ve faturadan sorumludur.\n2. Satıştan kategoriye göre komisyon alınır; oran satıcı panelinde görünür.\n3. Hakediş, iade süresi dolduktan sonra satıcının IBAN hesabına ödenir.\n4. Süresinde kargolanmayan siparişler mağaza puanını düşürür.`],
];
const BANNERS = [['Aradığın her şey tek sepette', 'Farklı mağazalardan seç, tek seferde öde.', 'demo/afis-sepet.svg', '/ara', '#0b5c5e', 1], ['Flaş ürünler', 'Süresi dolmadan yakala.', 'demo/afis-flas.svg', '/ara?flas=1', '#8a3b12', 2], ['Sen de satıcı ol', 'Başvurunu yap, ürünlerini eklemeye başla.', 'demo/afis-satici.svg', '/satici', '#27406b', 3]];
export async function seedBase() {
  if (await db.one("SELECT 1 FROM settings WHERE key = 'kurulum'")) return;
  await tx(async (t) => {
    let n = 0;
    for (const [parent, kids] of Object.entries(CATS)) {
      const p = await t.one('INSERT INTO categories (name, slug, sort) VALUES ($1,$2,$3) RETURNING id', [parent, slugify(parent), ++n]);
      for (const k of kids) await t.q('INSERT INTO categories (name, slug, sort, parent_id) VALUES ($1,$2,$3,$4)', [k, slugify(k), ++n, p.id]);
    }
    for (const p of PAGES) await t.q('INSERT INTO pages VALUES ($1,$2,$3)', p);
    for (const b of BANNERS) await t.q('INSERT INTO banners (title, text, image, link, color, sort) VALUES ($1,$2,$3,$4,$5,$6)', b);
    await t.q("INSERT INTO settings VALUES ('kurulum', '{}')");
  });
  await saveModule('iyzico', { on: true, values: IYZICO_DENEME });
  for (const k of ['yurtici', 'mng', 'ptt', 'aras', 'surat', 'hepsijet']) await saveModule(k, { on: true, values: {} }); // takip baglantisi API bilgisi olmadan da calisir
  await saveModule('uyumsoft', { on: true, values: {} }); // herkese acik deneme hesabi
  // Kurulumda secilmeyen ek ozellikler kapali baslar, Ayarlar'dan acilabilir
  if (process.env.SITE_FEATURES !== undefined) { const on = process.env.SITE_FEATURES.split(','); await saveModule('ozellikler', { values: Object.fromEntries(OPTIONAL.map((k) => [k, on.includes(k)])) }); }
  await addDemo();
}
export const OPTIONAL = ['yorum', 'soru', 'kupon', 'kampanya', 'flas', 'favori', 'koleksiyon', 'takip', 'cuzdan', 'destek', 'mesaj', 'buybox', 'oneri', 'reklam', 'puan', 'hediye_karti', 'hediye_paketi', 'kayitli_kart', 'satici_api', 'toplu_fiyat', 'paket_bol', 'ekip', 'efatura', 'harita', 'diller', 'doviz', 'mobil', 'sosyal'];

// [magaza, kategori, ad, marka, resim, fiyat, eski fiyat, secenekler, ozellikler, ek]
const M = 'Örnek Moda', H = 'Örnek Ev', K = 'Örnek Teknoloji', BEDEN = ['S', 'M', 'L', 'XL'];
const ITEMS = [
  [M, 'Elbise', 'Kuşaklı Keten Midi Elbise', 'Lina', 'elbise', 1299.9, 1699.9, ['S', 'M', 'L'], [['Kumaş', '%100 keten'], ['Boy', 'Midi']]],
  [M, 'Tişört', 'Bisiklet Yaka Pamuklu Tişört', 'Kuzey', 'tisort', 349.9, null, BEDEN, [['Kumaş', '%100 pamuk'], ['Kalıp', 'Rahat']], { flash: 279.9 }],
  [M, 'Üst Giyim', 'Örgü Hırka', 'Lina', 'hirka', 899.9, 1099.9, ['S', 'M', 'L'], [['Kumaş', 'Yün karışım']]],
  [M, 'Kadın Ayakkabı', 'Hafif Tabanlı Günlük Spor Ayakkabı', 'Adım', 'ayakkabi', 1499.9, 1899.9, ['37', '38', '39', '40'], [['Taban', 'EVA']], { free: true }],
  [M, 'Çanta', 'Omuz Askılı Kadın Çanta', 'Lina', 'canta', 749.9, null, ['Siyah', 'Taba'], [['Malzeme', 'Suni deri']]],
  [M, 'Aksesuar', 'Klasik Güneş Gözlüğü', 'Kuzey', 'gozluk', 599.9, 799.9, ['Standart'], [['Cam', 'UV400']]],
  [H, 'Dekorasyon', 'El Yapımı Seramik Vazo', 'Toprak', 'vazo', 429.9, null, ['Küçük', 'Büyük'], [['Malzeme', 'Seramik']]],
  [H, 'Aydınlatma', 'Ahşap Ayaklı Masa Lambası', 'Işıltı', 'lamba', 689.9, 849.9, ['Standart'], [['Duy', 'E27'], ['Kablo', '1,5 m']], { flash: 549.9 }],
  [H, 'Mutfak', 'Seramik Kupa 350 ml', 'Toprak', 'kupa', 159.9, null, ['Krem', 'Yeşil', 'Mavi'], [['Hacim', '350 ml'], ['Bulaşık makinesi', 'Uygun']]],
  [H, 'Mutfak', 'Döküm Tava 26 cm', 'Ocakbaşı', 'tava', 979.9, 1249.9, ['Standart'], [['Çap', '26 cm']], { free: true }],
  [H, 'Ev Tekstili', 'Dekoratif Yastık 45x45', 'Işıltı', 'yastik', 249.9, null, ['Hardal', 'Petrol'], [['Ölçü', '45 x 45 cm']]],
  [H, 'Dekorasyon', 'Saksıda Yapay Bitki', 'Toprak', 'bitki', 319.9, 399.9, ['Standart'], [['Boy', '40 cm']]],
  [K, 'Kulaklık & Ses', 'Kablosuz Kulak Üstü Kulaklık', 'Tını', 'kulaklik', 1899.9, 2499.9, ['Siyah', 'Beyaz'], [['Bağlantı', 'Bluetooth 5.3'], ['Pil', '30 saat']], { free: true, flash: 1599.9 }],
  [K, 'Kulaklık & Ses', 'Taşınabilir Bluetooth Hoparlör', 'Tını', 'hoparlor', 1149.9, null, ['Standart'], [['Pil', '12 saat'], ['Suya dayanım', 'IPX5']]],
  [K, 'Akıllı Saat', 'Nabız Ölçerli Akıllı Saat', 'Vakit', 'saat', 2299.9, 2799.9, ['Standart'], [['Ekran', '1,8 inç'], ['Pil', '7 gün']], { free: true }],
  [K, 'Telefon Aksesuarı', 'Şeffaf Telefon Kılıfı', 'Vakit', 'kilif', 129.9, 179.9, ['Küçük model', 'Büyük model'], [['Malzeme', 'TPU']]],
  [K, 'Kamp', 'Çelik Termos 500 ml', 'Yayla', 'termos', 459.9, null, ['Standart'], [['Hacim', '500 ml'], ['Sıcak tutma', '12 saat']]],
  [K, 'Fitness', 'Kaymaz Yoga Matı', 'Yayla', 'mat', 399.9, 549.9, ['Standart'], [['Kalınlık', '6 mm'], ['Ölçü', '183 x 61 cm']], { flash: 329.9 }],
];
export async function addDemo() {
  if (await db.one('SELECT 1 FROM products WHERE demo')) return;
  await tx(async (t) => {
    const cats = await t.q('SELECT id, name FROM categories'), ids = {};
    for (const name of [M, H, K]) {
      const slug = slugify(name), u = await t.one('INSERT INTO users (email, name, pass) VALUES ($1,$2,$3) ON CONFLICT (email) DO UPDATE SET name = excluded.name RETURNING id', [`${slug}@ornek.invalid`, name, 'x:x']); // bu hesaba girilemez
      ids[name] = (await t.one("INSERT INTO stores (user_id, name, slug, status, legal_name, city, district, address, phone, email, about, identity_no, iban, demo) VALUES ($1,$2,$3,'approved',$2,'İstanbul','Kadıköy','Örnek adres','5350000000',$4,'Bu mağaza, sitenin nasıl göründüğünü göstermek için eklenmiş bir örnektir.','10000000146','TR180006200119000006672315',true) ON CONFLICT (slug) DO UPDATE SET status = 'approved' RETURNING id", [u.id, name, slug, `${slug}@example.com`])).id;
    }
    for (const [store, category, title, brand, img, price, old, variants, specs, x = {}] of ITEMS) {
      const cat = cats.find((c) => c.name === category) || cats[0], text = `${title}. Bu bir örnek üründür, gerçek satışı yoktur.`;
      const p = await t.one(`INSERT INTO products (store_id, category_id, title, slug, brand, description, price, list_price, flash_price, flash_until, images, specs, ship_days, free_ship, status, search, demo) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, now() + interval '3 days', $10,$11,$12,$13,'approved',$14,true) RETURNING id`,
        [ids[store], cat.id, title, slugify(title), brand, text, Math.round(price * 100), old ? Math.round(old * 100) : null, x.flash ? Math.round(x.flash * 100) : null, JSON.stringify([`demo/${img}.svg`]), JSON.stringify(specs), x.free ? 1 : 2, !!x.free, fold(`${title} ${brand} ${category} ${text}`)]);
      for (const [i, v] of variants.entries()) await t.q('INSERT INTO variants (product_id, name, stock) VALUES ($1,$2,$3)', [p.id, v, i === 2 ? 4 : 25]);
    }
    await t.q("INSERT INTO campaigns (store_id, name, kind, buy, value) SELECT $1, '3 al 2 öde', 'buypay', 3, 2 WHERE NOT EXISTS (SELECT 1 FROM campaigns WHERE store_id = $1)", [ids[M]]);
    await t.q("INSERT INTO coupons (code, store_id, kind, value, min_total) VALUES ('ORNEK50',$1,'amount',5000,40000) ON CONFLICT (code) DO UPDATE SET active = true", [ids[H]]);
  });
}
// Siparisi olan ornek urun silinmez, yayindan kalkar
export const removeDemo = () => tx(async (t) => {
  await t.q('DELETE FROM products p WHERE demo AND NOT EXISTS (SELECT 1 FROM order_items i WHERE i.product_id = p.id)');
  await t.q("UPDATE products SET status = 'archived', demo = false WHERE demo");
  await t.q('UPDATE coupons SET active = false WHERE store_id IN (SELECT id FROM stores WHERE demo)');
  await t.q("UPDATE stores SET status = 'suspended' WHERE demo");
});
