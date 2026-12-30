# Pazar Yeri

Farklı mağazaların ürünlerini tek sepette birleştiren, satıcı ve yönetici panelli alışveriş sitesi.

![Ana sayfa](ekran.png)

| | |
| --- | --- |
| Canlı adres | https://pazar-yeri.87-192-37-55.sslip.io/ |
| Tür | Uygulama (üyelik ve veritabanı var) |
| Kod | PRJ-008 |

## Neler var

- **Alışveriş:** kategoriler, arama, sepet, kupon ve kampanyalar, favoriler, ürün yorumları, satıcıya soru
- **Ödeme ve kargo:** iyzico, cüzdan ve hediye kartı, kargo takibi, iade, e-Fatura
- **Satıcı paneli:** ürün ve stok, toplu fiyat güncelleme, XML ile ürün aktarma, mağaza ekibi
- **Yönetici paneli:** siparişler, mağazalar, ürün onayı, raporlar, ayarlar
- **Telefon:** ana ekrana uygulama gibi eklenir; mağaza sürümü için `app/mobil/BENI-OKU.md`

## Klasörler

- `app/src`: arayüz (React, Tailwind)
- `app/src/yonetim`: yönetici ekranları
- `app/server`: sunucu (Express, PostgreSQL)
- `app/server/routes`: alışveriş, satıcı ve yönetici uçları
- `app/mobil`: Android ve iPhone uygulama projesi (Capacitor)

## Bilgisayarda çalıştırma

```
cd app
npm install
npm run build
npm start
```

PostgreSQL şarttır. Çalıştırmadan önce `DATABASE_URL` değişkenine veritabanı adresini yazın.

## Notlar

- Deneme aşamasındadır: ürün ve mağazalar örnektir, ödemeler gerçek değildir.
- Ödeme, kargo, e-posta ve e-Fatura için hesap bilgileri yönetici panelindeki ayarlardan girilir.
