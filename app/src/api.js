// Sunucu ile konusma, para/tarih yazimi, misafir sepeti
import { locale } from './tr/index.js';
const mem = {};
export const store = {
  get(k) { try { return localStorage.getItem(k) ?? mem[k] ?? null; } catch { return mem[k] ?? null; } },
  set(k, v) { mem[k] = v; try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* gizli pencere */ } if (v === null) delete mem[k]; },
};
let onOut = () => {};
export const onLogout = (f) => { onOut = f; };
export async function api(path, method = 'GET', body) {
  const token = store.get('pz_token');
  let r;
  try { r = await fetch(`api/${path}`, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined }); }
  catch { throw new Error('Bağlantı kurulamadı, internetinizi kontrol edin'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { if (r.status === 401 && token) { store.set('pz_token', null); onOut(); } const e = new Error(j.error || 'Bir sorun oluştu'); e.status = r.status; throw e; }
  return j;
}
export const tl = (k) => (k / 100).toLocaleString('tr-TR', { minimumFractionDigits: k % 100 ? 2 : 0, maximumFractionDigits: 2 }) + ' TL';
// Doviz gosterimi yalnizca bilgi icindir, odeme TL alinir
let cur = null; export const setCurrency = (code, rate) => { cur = rate ? { code, rate } : null; };
export const pr = (k) => (cur ? new Intl.NumberFormat(locale(), { style: 'currency', currency: cur.code }).format(k / 100 / cur.rate) : tl(k));
export const toMoney = (k) => (k == null || k === '' ? '' : (k / 100).toLocaleString('tr-TR', { useGrouping: false, maximumFractionDigits: 2 }));
export const fromMoney = (v) => { let s = String(v ?? '').replace(/[^\d.,-]/g, ''); if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.'); const n = Math.round(parseFloat(s) * 100); return Number.isFinite(n) ? n : null; };
export const day = (d) => (d ? new Date(d).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' }) : '');
export const when = (d) => (d ? new Date(d).toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
export const guest = {
  get() { try { return JSON.parse(store.get('pz_cart')) || []; } catch { return []; } },
  put(variant_id, qty) { const a = guest.get().filter((x) => x.variant_id !== variant_id); if (qty > 0) a.push({ variant_id, qty: Math.min(qty, 20) }); store.set('pz_cart', JSON.stringify(a)); return a.reduce((n, x) => n + x.qty, 0); },
  count: () => guest.get().reduce((n, x) => n + x.qty, 0),
};
// Resim tarayicida kucultulup yuklenir
export async function upload(file) {
  const img = await createImageBitmap(file).catch(() => { throw new Error('Bu dosya resim olarak açılamadı'); });
  const k = Math.min(1, 1400 / Math.max(img.width, img.height)), c = document.createElement('canvas');
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
  return (await api('upload', 'POST', { data: c.toDataURL('image/jpeg', 0.86) })).url;
}
export const go = (p) => { location.hash = p; };
// admin.<site> adresinde yalnizca yonetim paneli acilir; vitrin baglantilari ana adrese gider
export const ADMIN_HOST = location.hostname.startsWith('admin.');
const SHOP = ADMIN_HOST ? `${location.protocol}//${location.host.slice(6)}/` : '';
export const href = (p) => (/^https?:/.test(p) ? p : SHOP && !/^\/yonetim/.test(p) ? `${SHOP}#${p}` : `#${p}`);
// Fatura gibi giris isteyen dosyalar
export async function openPdf(path, name = 'fatura.pdf') {
  const r = await fetch(`api/${path}`, { headers: { Authorization: `Bearer ${store.get('pz_token')}` } });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Dosya açılamadı');
  const a = document.createElement('a'); a.href = URL.createObjectURL(await r.blob()); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 20000);
}
