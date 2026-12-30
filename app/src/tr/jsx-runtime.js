// React'in JSX islevi; ekrana yazilan metinleri once ceviriden gecirir
import { Fragment, jsx as j, jsxs as js } from 'react/jsx-runtime';
import { find, lang, t } from './index.js';
const ATTR = ['placeholder', 'aria-label', 'title', 'alt'];
// Parcali metin ("Toplam " + 3 + " ürün") once butun olarak aranir, boylece sozcuk sirasi dile uyar
const kids = (c) => {
  if (!Array.isArray(c)) return t(c);
  if (c.length > 1 && c.every((x) => x == null || typeof x !== 'object') && c.some((x) => typeof x === 'string')) { const s = c.map((x) => (x == null || typeof x === 'boolean' ? '' : x)).join(''), v = find(s.trim()); if (v !== undefined) return [s.replace(s.trim(), () => v)]; }
  return c.map(t);
};
function fix(type, p) {
  if (lang() === 'tr' || (typeof type !== 'string' && type !== Fragment)) return p;
  const o = { ...p }; for (const a of ATTR) if (typeof o[a] === 'string') o[a] = t(o[a]);
  if (type !== 'textarea') o.children = kids(p.children); if (o.children === undefined) delete o.children;
  return o;
}
export { Fragment };
export const jsx = (type, p, k) => j(type, fix(type, p), k);
export const jsxs = (type, p, k) => js(type, fix(type, p), k);
