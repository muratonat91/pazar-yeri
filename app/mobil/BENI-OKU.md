# Telefon uygulaması

Site, telefona iki yolla uygulama olarak kurulur.

## 1. Mağazasız kurulum (hazır, ek iş yok)

Site https adresinde yayındayken:

- Android: Chrome'da siteyi açın, sayfanın altındaki **Uygulamayı telefona kur** düğmesine basın.
- iPhone: Safari'de Paylaş > Ana Ekrana Ekle.

## 2. Google Play ve App Store uygulaması

Bu klasör, Capacitor ile hazırlanmış uygulama projesidir. Gerekenler: Node.js, Android için Android Studio, iPhone için Mac ve Xcode, Google Play ve Apple Developer hesapları (ikisi de ücretlidir).

```
npm install
npm run ayarla -- https://siteniz.com "Uygulama Adı" com.firmaniz.magaza
npm run android      # oluşan android klasörünü Android Studio ile açın
npm run ios          # yalnızca Mac'te
```

Uygulama siteyi içinde açar; sitede yaptığınız değişiklik uygulamaya kendiliğinden gelir.

## Bilmeniz gerekenler

- Apple, yalnızca bir web sitesini gösteren uygulamaları reddedebilir. Bildirim gibi telefona özgü özellikler eklemek onay şansını artırır.
- Google, uygulama içi pencerede Google ile girişe izin vermez. Mağaza uygulamasında e-posta ile giriş kullanılır veya yerel Google giriş eklentisi eklenir.
- Anlık bildirim (push) için Firebase hesabı gerekir; bu projede hazır gelmez.
- Uygulama simgesi olarak sitenin `public/icons/512.png` dosyasını kullanabilirsiniz.
