// Yonetici panelindeki butun ayarlar buradan tanimlanir. secret alanlar disariya yalnizca son 4 haneyle gider.
import { db } from './db.js';
import { Fail, image, link, seal, unseal, str } from './lib.js';

const T = (key, label, extra = {}) => ({ key, label, ...extra }), S = (key, label, extra) => T(key, label, { secret: true, ...extra });
const carrier = (name, url, fields, help) => ({ title: name, group: 'Kargo', help, fields: [T('link', 'Takip sayfası adresi ({kod} yerine takip no gelir)', { def: url }), ...fields, T('vkn', 'Kargo firmasının vergi no (e-Arşiv faturaya yazılır)', { num: 1 })] });
export const MODULES = {
  genel: { title: 'Genel', group: 'Mağaza', always: true, fields: [T('ad', 'Site adı', { def: 'Pazar Yeri' }), T('slogan', 'Kısa tanıtım', { def: 'Farklı mağazalar, tek sepet' }), T('adres', 'Sitenin tam adresi (e-posta ve ödeme dönüşü için)', { ph: 'https://ornek.com/' }), T('eposta', 'İletişim e-postası'), T('telefon', 'İletişim telefonu')] },
  gorunum: { title: 'Görünüm ve arama motoru', group: 'Mağaza', always: true, help: 'Logo, renk, üst duyuru şeridi, sosyal medya ve Google’da görünen başlık. Boş bıraktığınız alan sitede görünmez.', fields: [T('logo', 'Logo (boşsa site adı yazılır)', { pic: 1 }), T('simge', 'Tarayıcı sekmesi simgesi (kare resim)', { pic: 1 }), T('renk', 'Ana renk (yazı okunmazsa kendiliğinden koyulaştırılır)', { color: 1, def: '#0b5c5e' }), T('duyuru', 'Üst duyuru şeridi', { ph: 'Hafta sonu kargo bedava' }), T('duyuru_link', 'Şeride tıklayınca açılacak yer', { href: 1, ph: '/ara?indirim=1' }),
    T('baslik', 'Arama motoru başlığı', { ph: 'Site adı ve kısa tanım' }), T('aciklama', 'Arama motoru açıklaması (en çok 160 harf iyi görünür)'), T('paylasim', 'Bağlantı paylaşılınca görünen resim', { pic: 1 }), T('alt_yazi', 'Sayfa altındaki yazı', { long: 1 }),
    ...[['instagram', 'Instagram'], ['facebook', 'Facebook'], ['x', 'X (Twitter)'], ['youtube', 'YouTube'], ['tiktok', 'TikTok'], ['whatsapp', 'WhatsApp']].map(([k, l]) => T(k, `${l} adresi`, { href: 1, ph: k === 'whatsapp' ? 'https://wa.me/90…' : 'https://' })),
    ...[['b_flas', 'Flaş ürünler'], ['b_oneri', 'Sizin için seçtiklerimiz'], ['b_populer', 'Öne çıkanlar'], ['b_kupon', 'Kuponlar'], ['b_indirim', 'İndirimdekiler'], ['b_magaza', 'Mağazalar'], ['b_yeni', 'Yeni gelenler']].map(([k, l]) => T(k, `Ana sayfada göster: ${l}`, { bool: 1, def: true }))] },
  satis: { title: 'Komisyon ve kargo ücreti', group: 'Mağaza', always: true, fields: [T('komisyon', 'Varsayılan komisyon (%)', { def: '15', num: 1 }), T('kargo', 'Kargo ücreti (TL, satıcı başına)', { def: '59,90' }), T('bedava', 'Ücretsiz kargo alt sınırı (TL, 0 = yok)', { def: '500' }), T('iade_gun', 'İade süresi (gün)', { def: '14', num: 1 })] },
  deneme: { title: 'Deneme ödemesi', group: 'Ödeme', on: true, help: 'Gerçek para çekilmez. Siteyi gerçek satışa açmadan önce kapatın.', fields: [] },
  iyzico: { title: 'iyzico (kredi kartı)', group: 'Ödeme', test: true, help: 'Deneme için sandbox-merchant.iyzipay.com, gerçek satış için merchant.iyzipay.com üzerinden hesap açıp Ayarlar > API anahtarlarını girin. Pazaryeri modu için iyzico hesabınızın pazaryeri olarak tanımlanması gerekir.', fields: [T('url', 'API adresi', { def: 'https://sandbox-api.iyzipay.com', opts: ['https://sandbox-api.iyzipay.com', 'https://api.iyzipay.com'] }), S('anahtar', 'API anahtarı'), S('gizli', 'Gizli anahtar'), T('pazaryeri', 'Pazaryeri modu: para satıcıya iyzico üzerinden aktarılsın', { bool: 1 }), T('taksit', 'Taksit seçenekleri', { def: '2,3,6,9' })] },
  havale: { title: 'Havale / EFT', group: 'Ödeme', help: 'Sipariş, ödemeyi Siparişler sayfasından onaylayınca hazırlanmaya başlar.', fields: [T('iban', 'IBAN'), T('alici', 'Hesap sahibi'), T('banka', 'Banka')] },
  kapida: { title: 'Kapıda ödeme', group: 'Ödeme', fields: [T('ucret', 'Hizmet bedeli (TL)', { def: '19,90' })] },
  eposta: { title: 'E-posta (SMTP)', group: 'Bildirim', test: true, help: 'Hosting, Brevo, Amazon SES veya Gmail uygulama şifresi gibi her SMTP hesabı olur.', fields: [T('sunucu', 'SMTP sunucusu', { ph: 'smtp.ornek.com' }), T('port', 'Port', { def: '587', num: 1 }), T('kullanici', 'Kullanıcı adı'), S('sifre', 'Şifre'), T('gonderen', 'Gönderen', { ph: 'Site Adı <bilgi@ornek.com>' })] },
  google: { title: 'Google ile giriş', group: 'Giriş', help: 'console.cloud.google.com > API ve Hizmetler > Kimlik bilgileri > OAuth istemcisi (web uygulaması) açın. Yönlendirme adresi olarak {geri} yazın.', fields: [T('id', 'İstemci kimliği (Client ID)', { ph: '….apps.googleusercontent.com' }), S('gizli', 'İstemci gizli anahtarı (Client secret)')] },
  apple: { title: 'Apple ile giriş', group: 'Giriş', help: 'Ücretli Apple Developer hesabı ve https adres gerekir. developer.apple.com > Identifiers > Services ID açın, dönüş adresi olarak {geri} yazın; Keys bölümünden Sign in with Apple anahtarı (.p8) indirin.', fields: [T('id', 'Services ID', { ph: 'com.ornek.site' }), T('ekip', 'Team ID'), T('anahtar_id', 'Key ID'), S('p8', '.p8 dosyasının içeriği', { long: 1 })] },
  harita: { title: 'Harita', group: 'Mağaza', always: true, help: 'Harita OpenStreetMap verisidir ve ücretsizdir. Ziyaretçi çok artarsa kendi harita sağlayıcınızın adresini yazın.', fields: [T('url', 'Harita döşeme adresi', { def: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png' }), T('kaynak', 'Kaynak yazısı', { def: '© OpenStreetMap katkıcıları' })] },
  puan: { title: 'Alışveriş puanı', group: 'Mağaza', always: true, help: 'Puan, teslimattan sonra kazanılır ve iade süresi bitince cüzdana çevrilebilir. Maliyeti site karşılar.', fields: [T('oran', 'Harcamanın yüzde kaçı puan olsun', { def: '1' }), T('alt', 'Çevirmek için en az (TL)', { def: '10' })] },
  hediye: { title: 'Hediye paketi ve hediye kartı', group: 'Mağaza', always: true, fields: [T('ucret', 'Hediye paketi ücreti (TL, satıcı başına)', { def: '29,90' }), T('tutarlar', 'Hediye kartı tutarları (TL)', { def: '100, 250, 500, 1000' })] },
  reklam: { title: 'Satıcı reklamları', group: 'Mağaza', always: true, fields: [T('en_az', 'Tıklama başına en düşük ücret (TL)', { def: '1' }), T('yukleme', 'En az bakiye yükleme (TL)', { def: '100' })] },
  doviz: { title: 'Döviz gösterimi', group: 'Mağaza', always: true, help: 'Kur her gün Merkez Bankası’ndan alınır. Fiyatlar bilgi içindir, ödeme TL olarak alınır.', fields: [T('birimler', 'Para birimleri', { def: 'USD, EUR, GBP' })] },
  diller: { title: 'Yabancı dil', group: 'Mağaza', always: true, help: 'Alıcı sayfaları İngilizce ve Almanca hazırdır. Kendi çevirinizi her satıra şöyle ekleyin: en | Sepetim = My cart', fields: [T('acik', 'Açık diller', { def: 'en, de' }), T('ek', 'Ek çeviriler', { long: 1 })] },
  uyumsoft: { title: 'e-Fatura: Uyumsoft', group: 'Fatura', test: true, help: 'Deneme ortamı Uyumsoft’un herkese açık test hesabıyla hazır gelir; kesilen faturalar geçersizdir. Gerçek satışta her satıcı kendi Uyumsoft hesabını e-Fatura sayfasına girer. Ortak test hesabını herkes görebildiği için oraya alıcı bilgisi yerine örnek bilgi gönderilir. Fatura, alıcının ödediği tutardan kesilir; muhasebecinizle doğrulayın.', fields: [T('url', 'API adresi', { def: 'https://efatura-test.uyumsoft.com.tr/Services/Integration', opts: ['https://efatura-test.uyumsoft.com.tr/Services/Integration', 'https://efatura.uyumsoft.com.tr/Services/Integration'] }), T('kullanici', 'Kullanıcı adı', { def: 'Uyumsoft' }), S('sifre', 'Şifre', { def: 'Uyumsoft' }), T('otomatik', 'Paket kargoya verilince faturayı kendiliğinden kes', { bool: 1, def: true })] },
  nilvera: { title: 'e-Fatura: Nilvera', group: 'Fatura', test: true, help: 'Deneme anahtarı Nilvera’nın test portalından alınır (developer.nilvera.com). Uyumsoft açıksa önce o kullanılır.', fields: [T('url', 'API adresi', { def: 'https://apitest.nilvera.com', opts: ['https://apitest.nilvera.com', 'https://api.nilvera.com'] }), S('sifre', 'API anahtarı', { long: 1 }), T('otomatik', 'Paket kargoya verilince faturayı kendiliğinden kes', { bool: 1, def: true })] },
  netgsm: { title: 'SMS: Netgsm', group: 'Bildirim', test: true, fields: [T('kullanici', 'Kullanıcı kodu'), S('sifre', 'API şifresi'), T('baslik', 'Onaylı mesaj başlığı')] },
  smsapi: { title: 'SMS: başka firma (API adresiyle)', group: 'Bildirim', test: true, help: 'Metinlerde {telefon} ve {mesaj} yazan yerler doldurulur. Netgsm açıksa önce o kullanılır.', fields: [T('url', 'API adresi (https)', { ph: 'https://api.firma.com/send' }), S('baslik', 'Yetki başlığı (Authorization)', { ph: 'Bearer ...' }), T('govde', 'Gönderilecek JSON', { long: 1, def: '{"to":"{telefon}","text":"{mesaj}"}' })] },
  yurtici: carrier('Yurtiçi Kargo', 'https://www.yurticikargo.com/tr/online-servisler/gonderi-sorgula?code={kod}', [T('wsUserName', 'Web servis kullanıcısı'), S('wsPassword', 'Web servis şifresi'), T('taxOfficeId', 'Vergi dairesi no', { num: 1 }), T('ttDocumentId', 'Belge no (ttDocumentId)', { num: 1 }), T('dcSelectedCredit', 'dcSelectedCredit', { num: 1 }), T('dcCreditRule', 'dcCreditRule', { num: 1 }), T('baseUrl', 'API adresi', { def: 'http://testwebservices.yurticikargo.com:9090' })], 'Bilgiler Yurtiçi Kargo ile yapılan sözleşmeyle verilir. Boşsa yalnızca takip bağlantısı çalışır.'),
  mng: carrier('DHL eCommerce (MNG Kargo)', 'https://www.dhlecommerce.com.tr/gonderitakip?gonderino={kod}', [T('clientId', 'Client Id'), S('clientSecret', 'Client Secret'), T('customerNumber', 'Müşteri numarası'), S('password', 'Şifre'), T('baseUrl', 'API adresi', { def: 'https://testapi.mngkargo.com.tr' })]),
  ptt: carrier('PTT Kargo', 'https://gonderitakip.ptt.gov.tr/Track/Verify?q={kod}', [T('musteriId', 'Müşteri no'), T('kullanici', 'Kullanıcı'), S('sifre', 'Şifre')]),
  aras: carrier('Aras Kargo', 'https://kargotakip.araskargo.com.tr/mainpage.aspx?code={kod}', [T('userName', 'Kullanıcı adı'), S('password', 'Şifre'), T('baseUrl', 'API adresi', { def: 'https://customerservicestest.araskargo.com.tr' })], 'API ile gönderi oluşturulur; durum takibi bağlantıyla yapılır.'),
  surat: carrier('Sürat Kargo', 'https://www.suratkargo.com.tr/KargoTakip/?kargotakipno={kod}', [T('kullaniciAdi', 'Kullanıcı adı'), S('sifre', 'Şifre')], 'API ile gönderi oluşturulur; durum takibi bağlantıyla yapılır.'),
  ups: carrier('UPS', 'https://www.ups.com/track?loc=tr_TR&tracknum={kod}', [T('clientId', 'Client Id'), S('clientSecret', 'Client Secret'), T('accountNumber', 'Hesap no'), T('baseUrl', 'API adresi', { def: 'https://wwwcie.ups.com' })]),
  hepsijet: carrier('hepsiJET', 'https://www.hepsijet.com/gonderi-takibi/{kod}', []),
  kolaygelsin: carrier('Kolay Gelsin', 'https://kolaygelsin.com/tracking?code={kod}', []),
  sendeo: carrier('Sendeo', 'https://www.sendeo.com.tr/kargo-takip/{kod}', []),
  kargoapi: { title: 'Başka kargo firması (API adresiyle)', group: 'Kargo', help: 'Durum adresi JSON döndürmelidir. Alan yolu ör. data.status', fields: [T('ad', 'Firma adı'), T('link', 'Takip sayfası adresi ({kod})'), T('url', 'Durum API adresi (https, {kod})'), S('baslik', 'Yetki başlığı (Authorization)'), T('alan', 'Durum alanı', { def: 'status' }), T('teslim', 'Teslim edildi sayılacak metin', { def: 'teslim edildi' })] },
  ozellikler: { title: 'Site özellikleri', group: 'Mağaza', always: true, fields: [['satici_basvuru', 'Yeni satıcı başvurusu'], ['urun_onayi', 'Ürünler yayından önce onaylansın'], ['yorum', 'Değerlendirme ve yorumlar'], ['soru', 'Satıcıya sor'], ['kupon', 'Kuponlar'], ['kampanya', 'Çok al az öde kampanyaları'], ['flas', 'Flaş ürünler'], ['favori', 'Favori, fiyat düşünce haber ver'], ['koleksiyon', 'Koleksiyonlar'], ['takip', 'Mağaza takip etme'], ['cuzdan', 'Cüzdan'], ['destek', 'Destek talepleri'], ['mesaj', 'Satıcıyla mesajlaşma'], ['buybox', 'Aynı üründe en iyi teklifi öne çıkar (buybox)'], ['oneri', 'Kişiye özel öneriler'], ['reklam', 'Satıcı reklamları'], ['puan', 'Alışveriş puanı (cüzdan gerekir)'], ['hediye_karti', 'Hediye kartı (cüzdan gerekir)'], ['hediye_paketi', 'Hediye paketi'], ['kayitli_kart', 'Kartı kaydetme (iyzico)'], ['satici_api', 'Satıcı API’si ve XML ürün aktarımı'], ['toplu_fiyat', 'Toplu fiyat ve stok güncelleme'], ['paket_bol', 'Siparişi birden çok pakete bölme'], ['ekip', 'Mağazaya ekip üyesi ekleme'], ['efatura', 'e-Fatura / e-Arşiv'], ['harita', 'Haritada konum ve teslimat noktaları'], ['diller', 'Yabancı dil'], ['doviz', 'Döviz gösterimi'], ['mobil', 'Telefona uygulama gibi kurulabilsin'], ['sosyal', 'Google ve Apple ile giriş'], ['eposta_onayi', 'Alışveriş için e-posta onayı şart', false], ['sms_onayi', 'Alışveriş için telefon onayı şart', false], ['bakim', 'Bakım modu (yalnızca yönetici görür)', false]].map(([k, l, d = true]) => T(k, l, { bool: 1, def: d })) },
};
// Renk uzerindeki beyaz yazi okunur kalsin (kontrast en az 4.5)
const lum = (h) => { const [r, g, b] = [1, 3, 5].map((i) => { const c = parseInt(h.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const mix = (h, t, k) => `#${[1, 3, 5].map((i) => Math.round(parseInt(h.slice(i, i + 2), 16) * (1 - k) + t * k).toString(16).padStart(2, '0')).join('')}`;
export function look() {
  const g = mod('gorunum'); let c = /^#[0-9a-f]{6}$/i.test(g.renk) ? g.renk.toLowerCase() : '#0b5c5e'; while (1.05 / (lum(c) + 0.05) < 4.5) c = mix(c, 0, 0.08);
  return { logo: g.logo, icon: g.simge, color: c, dark: mix(c, 0, 0.27), pale: mix(c, 255, 0.89), notice: g.duyuru, notice_link: g.duyuru_link, footer: g.alt_yazi, title: g.baslik, description: g.aciklama, share: g.paylasim, socials: Object.fromEntries(['instagram', 'facebook', 'x', 'youtube', 'tiktok', 'whatsapp'].filter((k) => g[k]).map((k) => [k, g[k]])), home: Object.fromEntries(['flas', 'oneri', 'populer', 'kupon', 'indirim', 'magaza', 'yeni'].map((k) => [k, g[`b_${k}`] !== false])) };
}
let cache = {};
export async function loadSettings() { cache = Object.fromEntries((await db.q('SELECT key, value FROM settings')).map((r) => [r.key, r.value])); }
export function mod(name) {
  const m = MODULES[name], v = cache[name] || {}, out = { on: m.always || (v.on ?? !!m.on) };
  for (const f of m.fields) { const x = v[f.key]; out[f.key] = x === undefined || (x === '' && f.opts) ? f.def ?? '' : f.secret ? unseal(x) : x; }
  return out;
}
export const feature = (k) => mod('ozellikler')[k] === true;
export const need = (k) => { if (!feature(k)) throw new Fail('Bu özellik kapalı', 403); };
const LOCAL = /^https?:\/\/(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.|\[)/i;
export function adminView() {
  return Object.entries(MODULES).map(([name, m]) => { const v = mod(name); return { name, title: m.title, group: m.group, help: m.help, always: !!m.always, test: !!m.test, on: v.on, fields: m.fields.map(({ def, ...f }) => (f.secret ? { ...f, value: '', hint: v[f.key] ? `Kayıtlı: ••••${v[f.key].slice(-4)}` : '' } : { ...f, value: v[f.key] })) }; });
}
export async function saveModule(name, body) {
  const m = Object.hasOwn(MODULES, name) && MODULES[name]; if (!m) throw new Fail('Ayar yok', 404);
  const next = { ...(cache[name] || {}) };
  if (!m.always) next.on = body.on === true;
  for (const f of m.fields) {
    if (!(f.key in (body.values || {}))) continue;
    const raw = body.values[f.key];
    if (f.bool) { next[f.key] = raw === true; continue; }
    const v = str(raw, f.long ? (f.key === 'ek' ? 60000 : 5000) : 500);
    if (f.secret) { if (v) next[f.key] = seal(v); continue; } // bos birakilan sifre degismez
    if (f.opts && !f.opts.includes(v)) throw new Fail(`${f.label}: geçersiz seçim`);
    if (f.pic) { next[f.key] = v ? image(v) || '' : ''; continue; }
    if (f.color && v && !/^#[0-9a-f]{6}$/i.test(v)) throw new Fail(`${f.label}: renk seçin`);
    if (f.href && v && !/^\/[\w\-/?=&%.]*$/.test(v) && !link(v)) throw new Fail(`${f.label}: / ile veya https:// ile başlamalı`);
    if (f.num && v && !/^\d+$/.test(v)) throw new Fail(`${f.label}: yalnızca rakam yazın`);
    if (['url', 'link', 'baseUrl', 'adres'].includes(f.key) && v && (!/^https?:\/\/[^\s"<>]+$/i.test(v) || (f.key !== 'adres' && LOCAL.test(v)))) throw new Fail(`${f.label}: geçerli bir internet adresi yazın`);
    next[f.key] = v;
  }
  if (name === 'genel' && next.adres && !next.adres.endsWith('/')) next.adres += '/';
  await db.q('INSERT INTO settings VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value = excluded.value', [name, next]);
  cache[name] = next;
}
