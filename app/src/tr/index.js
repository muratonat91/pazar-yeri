// Ceviri: Turkce metin anahtardir. {} degisen metin, {#} degisen sayidir. Cevirisi olmayan metin Turkce kalir.
let now = 'tr', dict = {}, pats = [];
export const lang = () => now;
export const locale = () => ({ tr: 'tr-TR', en: 'en-GB', de: 'de-DE' }[now] || now);
export async function loadLang(l) {
  now = l; document.documentElement.lang = l; document.documentElement.dir = ['ar', 'fa', 'he'].includes(l) ? 'rtl' : 'ltr'; if (l === 'tr') return;
  const i = { en: 1, de: 2 }[l], rows = i ? (await import('./dict.js')).default : [], own = await fetch(`api/i18n/${l}`).then((r) => r.json()).catch(() => ({}));
  dict = Object.assign(Object.create(null), Object.fromEntries(rows.map((r) => [r[0], r[i]])), own);
  const esc = (x) => x.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&');
  pats = Object.entries(dict).filter(([k]) => /\{#?\}/.test(k)).sort((a, b) => b[0].length - a[0].length).map(([k, v]) => [new RegExp(`^${k.split(/(\{#?\})/).map((x) => (x === '{#}' ? '(\\d[\\d.,]*)' : x === '{}' ? '([\\s\\S]+?)' : esc(x))).join('')}$`), v]);
}
export function find(k) {
  if (!/\p{L}/u.test(k) || /^#\/(satici|yonetim)/.test(location.hash) || location.hostname.startsWith('admin.')) return undefined; // paneller Turkce kalir
  if (dict[k] !== undefined) return dict[k];
  for (const [re, out] of pats) { const m = re.exec(k); if (m) { let n = 0; return out.replace(/\{(\d?)\}/g, (_, i) => { const x = m[i ? Number(i) : ++n]; return dict[x] ?? x; }); } }
  return undefined;
}
export function t(s) {
  if (now === 'tr' || typeof s !== 'string') return s;
  const k = s.trim(), v = find(k);
  return v === undefined ? s : s.replace(k, () => v);
}
