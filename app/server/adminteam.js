// Yonetim ekibi: perms NULL ise tam yetkili, dizi ise yalnizca o bolumler. Ayar, ekip ve sistem yalnizca tam yetkilinindir.
import { Fail } from './lib.js';
export const SECTIONS = { siparis: 'Siparişler', para: 'İade ve satıcı ödemeleri', urun: 'Ürün ve kategoriler', satici: 'Satıcılar', uye: 'Üyeler', icerik: 'İçerik, kupon ve duyuru', yorum: 'Yorum ve sorular', destek: 'Destek talepleri', rapor: 'Raporlar' };
const MAP = [[/^\/(orders|items|packages|returns)(\/|$)/, 'siparis'], [/^\/(finance|refunds|payouts|gifts)(\/|$)/, 'para'], [/^\/(products|categories)(\/|$)/, 'urun'], [/^\/(stores)(\/|$)/, 'satici'], [/^\/(users)(\/|$)/, 'uye'], [/^\/(content|coupons|banners|pages|announce|points)(\/|$)/, 'icerik'], [/^\/(moderation|reviews|questions)(\/|$)/, 'yorum'], [/^\/(tickets)(\/|$)/, 'destek'], [/^\/(report)(\/|$)/, 'rapor'], [/^\/(dashboard|badges|search|security)(\/|$)/, null]];
export const can = (u, s) => !Array.isArray(u.perms) || u.perms.includes(s);
export function guard(req, _res, next) {
  if (!Array.isArray(req.user.perms)) return next();
  const m = MAP.find(([re]) => re.test(req.path));
  return next(m && (m[1] === null || req.user.perms.includes(m[1])) ? undefined : new Fail('Bu bölüm için yetkiniz yok', 403));
}
export const owner = (req) => { if (Array.isArray(req.user.perms)) throw new Fail('Bunu yalnızca tam yetkili yönetici yapabilir', 403); };
