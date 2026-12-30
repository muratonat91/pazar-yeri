// Kargo: gonderi olusturma ve takip @voxyfy/anadoluship (MIT) ile; bilgisi girilmeyen firmada takip baglantisi calisir.
import * as ship from '@voxyfy/anadoluship';
import { MODULES, mod } from './settings.js';
import { Fail } from './lib.js';

const DRIVER = { yurtici: ['YurticiProvider', 'wsUserName'], mng: ['MngProvider', 'clientId'], ptt: ['PttProvider', 'kullanici'], aras: ['ArasProvider', 'userName'], surat: ['SuratProvider', 'kullaniciAdi'], ups: ['UpsProvider', 'clientId'] };
const TRACKS = ['yurtici', 'mng', 'ptt', 'ups'], NUM = ['taxOfficeId', 'ttDocumentId', 'dcSelectedCredit', 'dcCreditRule', 'musteriId'];
export const STATUS = { created: 'Kargo kaydı açıldı', in_transit: 'Yolda', out_for_delivery: 'Dağıtımda', delivered: 'Teslim edildi', cancelled: 'İptal', returned: 'Geri dönüyor', exception: 'Teslimat sorunu', unknown: 'Bilgi bekleniyor' };
const names = Object.keys(MODULES).filter((k) => MODULES[k].group === 'Kargo');
const hasApi = (k) => !!DRIVER[k] && !!mod(k)[DRIVER[k][1]];
export const carriers = () => names.filter((k) => mod(k).on).map((k) => ({ key: k, name: k === 'kargoapi' ? mod(k).ad || 'Diğer kargo' : MODULES[k].title, api: hasApi(k) }));
export const carrierName = (k) => (k === 'kargoapi' ? mod(k).ad || 'Diğer kargo' : MODULES[k]?.title || k);
export const trackLink = (k, no) => (no && names.includes(k) && mod(k).link ? mod(k).link.replaceAll('{kod}', encodeURIComponent(no)) : '');
export const canTrack = (k) => (TRACKS.includes(k) && hasApi(k)) || (k === 'kargoapi' && mod(k).on && !!mod(k).url);
const timed = (p) => Promise.race([p, new Promise((_, no) => { setTimeout(() => no(new Error('Kargo firması yanıt vermedi')), 25000).unref(); })]);
function driver(k) {
  if (!hasApi(k)) throw new Fail(`${carrierName(k)} için API bilgisi girilmemiş; takip numarasını elle yazın`);
  const { on, link, vkn, ...c } = mod(k);
  for (const f of Object.keys(c)) if (c[f] === '') delete c[f]; else if (NUM.includes(f)) c[f] = Number(c[f]);
  return new ship[DRIVER[k][0]](c);
}
export async function createShipment(k, { ref, store, address, grams = 1000 }) {
  const A = (name, phone, city, district, line, mail) => new ship.Address(name, `0${phone}`, city, district, line, mail);
  try {
    const r = await timed(driver(k).createShipment(new ship.CreateShipmentData(ref, A(store.name, store.phone, store.city, store.district, store.address, store.email), A(address.name, address.phone, address.city, address.district, address.line), new ship.Parcel(grams, 1))));
    if (!r.trackingNumber) throw new Error('takip numarası gelmedi');
    return String(r.trackingNumber);
  } catch (e) { throw e instanceof Fail ? e : new Fail(`${carrierName(k)}: ${String(e.message).slice(0, 200)}`, 502); }
}
export async function track(k, no) {
  if (k === 'kargoapi') {
    const c = mod(k);
    if (!/^https:/i.test(c.url)) throw new Fail('Durum API adresi https ile başlamalı');
    const r = await fetch(c.url.replaceAll('{kod}', encodeURIComponent(no)), { redirect: 'error', signal: AbortSignal.timeout(20000), headers: c.baslik ? { Authorization: c.baslik } : {} });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const v = String(c.alan).split('.').reduce((o, f) => o?.[f], await r.json()), text = String(v ?? '').slice(0, 200), low = (s) => String(s).toLocaleLowerCase('tr');
    return { status: text && low(text).includes(low(c.teslim)) ? 'delivered' : text ? 'in_transit' : 'unknown', events: text ? [{ at: new Date(), text }] : [] };
  }
  const r = await timed(driver(k).trackShipment(no));
  return { status: r.status, events: (r.events || []).slice(0, 30).map((e) => ({ at: e.occurredAt, text: e.description, place: e.location })) };
}
