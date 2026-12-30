import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useId, useRef, useState } from 'react';
import { api, fromMoney, href, tl, toMoney, upload } from './api.js';

const MapPick = lazy(() => import('./map.jsx').then((m) => ({ default: m.MapPick })));
export const App = createContext(null);
export const useApp = () => useContext(App);

const P = {
  exit: 'M10 4H5v16h5M14 8l4 4-4 4M18 12H9',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4', cart: 'M4 5h2l2 11h10l2-8H7M9 20h.01M17 20h.01', user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 20c1-4 4-6 8-6s7 2 8 6',
  heart: 'M12 20s-7-4.4-8.6-9A4.7 4.7 0 0 1 12 7a4.7 4.7 0 0 1 8.6 4C19 15.6 12 20 12 20z', menu: 'M4 7h16M4 12h16M4 17h16', x: 'M6 6l12 12M18 6L6 18', bell: 'M6 16V11a6 6 0 1 1 12 0v5l2 2H4zM10 21h4', star: 'M12 4l2.500 5.200 5.500.700-4 3.900 1 5.600-5-2.700-5 2.700 1-5.600-4-3.900 5.500-.700z',
  truck: 'M3 6h11v10H3zM14 10h4l3 3v3h-7M7 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM17 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z', store: 'M4 10v10h16V10M3 10l2-6h14l2 6M9 20v-6h6v6', check: 'M5 13l4 4 10-10', plus: 'M12 5v14M5 12h14', minus: 'M5 12h14', left: 'M15 5l-7 7 7 7', right: 'M9 5l7 7-7 7', flash: 'M13 3L5 14h6l-1 7 8-11h-6z', gear: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 3v3M12 18v3M3 12h3M18 12h3M5.600 5.600l2.100 2.100M16.300 16.300l2.100 2.100M18.400 5.600l-2.100 2.100M7.700 16.300l-2.100 2.100', back: 'M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3', pin: 'M12 21s-7-6-7-11a7 7 0 0 1 14 0c0 5-7 11-7 11zM12 7.500a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5z', gift: 'M4 11h16v9H4zM3 7h18v4H3zM12 7v13M12 7S10 3 8 4s0 3 4 3zM12 7s2-4 4-3 0 3-4 3z', chat: 'M4 5h16v11H9l-5 4z', info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5M12 8h.01',
};
export const Icon = ({ n, className = 'size-5', fill }) => <svg viewBox="0 0 24 24" className={`${className} shrink-0`} fill={fill ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={P[n]} /></svg>;
export const A = ({ to, ...p }) => <a href={href(to)} {...(/^https?:/.test(href(to)) ? { target: '_blank', rel: 'noreferrer' } : {})} {...p} />;
export const Img = ({ src, alt = '', className = '' }) => <img src={src || 'demo/kutu.svg'} alt={alt} loading="lazy" className={`bg-pale object-cover ${className}`} />;
export const Stars = ({ v, n, className = '' }) => <span className={`inline-flex items-center gap-1 text-sm ${className}`}><span className="inline-flex text-[#c98f00]" aria-hidden="true">{[1, 2, 3, 4, 5].map((i) => <Icon key={i} n="star" fill={i <= Math.round(v)} className="size-4" />)}</span><span className="num font-semibold">{Number(v).toFixed(1).replace('.', ',')}</span>{n != null && <span className="text-soft">({n})</span>}</span>;

export function useGet(path) {
  const [s, set] = useState({ path: null }), [k, setK] = useState(0);
  useEffect(() => {
    if (!path) return undefined;
    let live = true;
    api(path).then((data) => live && set({ path, data }), (error) => live && set((o) => ({ path, data: o.path === path ? o.data : undefined, error })));
    return () => { live = false; };
  }, [path, k]);
  const fresh = s.path === path ? s : {};
  return { data: fresh.data, error: fresh.error, reload: useCallback(() => setK((x) => x + 1), []) };
}
export const Loading = () => <div role="status" className="py-16 text-center text-soft">Yükleniyor…</div>;
export const Empty = ({ title, children, to, action }) => <div className="box flex flex-col items-center gap-3 py-12 text-center"><p className="text-lg font-bold">{title}</p>{children && <p className="max-w-md text-soft">{children}</p>}{to && <A to={to} className="btn">{action}</A>}</div>;
export const Wait = ({ q, children }) => (q.error && !q.data ? <Empty title={q.error.message}>{q.error.status === 404 ? '' : <button className="btn2" onClick={q.reload}>Tekrar dene</button>}</Empty> : q.data === undefined ? <Loading /> : children(q.data));

const TONE = { ok: 'bg-[#e0f0e5] text-ok', warn: 'bg-[#fdf1cc] text-[#6b4e00]', bad: 'bg-[#fae4e2] text-bad', info: 'bg-pale text-pri', off: 'bg-[#e9edec] text-soft' };
export const Tag = ({ tone = 'info', children }) => <span className={`inline-flex items-center rounded-md px-2 py-0.5 text-[13px] font-semibold whitespace-nowrap ${TONE[tone]}`}>{children}</span>;
export const Note = ({ tone = 'info', children }) => <div className={`rounded-lg px-4 py-3 text-[15px] ${TONE[tone]}`}>{children}</div>;

const Pics = ({ value, onChange, max = 1 }) => {
  const { fail } = useApp(), [busy, setBusy] = useState(false);
  const add = async (e) => { const files = [...e.target.files].slice(0, max - value.length || 1); e.target.value = ''; setBusy(true); try { const out = []; for (const f of files) out.push(await upload(f)); onChange(max === 1 ? out : [...value, ...out].slice(0, max)); } catch (x) { fail(x); } setBusy(false); };
  return <div className="flex flex-wrap gap-2">{value.map((u, i) => <div key={u} className="relative"><Img src={u} className="h-24 w-20 rounded-lg border border-line" /><button type="button" aria-label={`${i + 1}. resmi kaldır`} onClick={() => onChange(value.filter((x) => x !== u))} className="absolute -top-2 -right-2 grid size-7 place-items-center rounded-full border border-line bg-white"><Icon n="x" className="size-4" /></button>{i > 0 && <button type="button" onClick={() => onChange([u, ...value.filter((x) => x !== u)])} className="block w-20 pt-1 text-xs font-semibold text-pri">Kapak yap</button>}</div>)}
    {(value.length < max || max === 1) && <label className="grid h-24 w-24 cursor-pointer place-items-center rounded-lg border-2 border-dashed border-[#b9c5c4] p-1 text-center text-sm font-semibold text-pri focus-within:outline-3 focus-within:outline-sun">{busy ? 'Yükleniyor…' : value.length && max === 1 ? 'Değiştir' : 'Resim ekle'}<input type="file" accept="image/jpeg,image/png,image/webp" multiple={max > 1} className="sr-only" onChange={add} disabled={busy} /></label>}</div>;
};
// Alan: [anahtar, etiket, tur, ek]. Turler: text, area, money, num, date, check, pics, pic, veya secenek dizisi
export function Field({ f: [key, label, type = 'text', x = {}], v, set }) {
  const id = `f-${key}${useId()}`, p = { id, className: 'inp', value: v ?? '', onChange: (e) => set(e.target.value), required: x.req, placeholder: x.ph, autoComplete: x.auto };
  if (type === 'check') return <label className={`flex min-h-11 cursor-pointer items-start gap-3 py-2 ${x.wide === false ? '' : 'sm:col-span-2'}`}><input type="checkbox" checked={v === true} onChange={(e) => set(e.target.checked)} required={x.req} className="mt-0.5 size-5 shrink-0 accent-pri" /><span className="text-[15px]">{label}{x.help && <span className="block text-sm text-soft">{x.help}</span>}</span></label>;
  if (type === 'map') return <div className="sm:col-span-2"><p className="mb-1 text-[15px] font-semibold">{label}{!x.req && <span className="font-normal text-soft"> (isteğe bağlı)</span>}</p><Suspense fallback={<Loading />}><MapPick value={v || null} onChange={set} /></Suspense>{x.help && <p className="mt-1 text-sm text-soft">{x.help}</p>}</div>;
  const pic = type === 'pics' || type === 'pic', L = pic ? 'span' : 'label';
  return <div className={x.wide || type === 'area' || pic ? 'sm:col-span-2' : ''}><L {...(pic ? {} : { htmlFor: id })} className="mb-1 block text-[15px] font-semibold">{label}{!x.req && !x.quiet && <span className="font-normal text-soft"> (isteğe bağlı)</span>}</L>
    {Array.isArray(type) ? <select {...p}>{!x.req && <option value="">Seçin</option>}{x.req && !v && <option value="" disabled>Seçin</option>}{type.map((o) => (Array.isArray(o) ? <option key={o[0]} value={o[0]}>{o[1]}</option> : <option key={o}>{o}</option>))}</select>
      : type === 'area' ? <textarea {...p} rows={x.rows || 4} /> : pic ? <Pics value={type === 'pic' ? (v ? [v] : []) : v || []} max={type === 'pic' ? 1 : x.max || 8} onChange={(a) => set(type === 'pic' ? a[0] || '' : a)} />
        : type === 'money' ? <div className="relative"><input {...p} inputMode="decimal" className="inp num pr-11" /><span className="absolute top-3 right-3 text-sm text-soft">TL</span></div>
          : <input {...p} type={{ num: 'text', date: 'datetime-local' }[type] || type} inputMode={type === 'num' ? 'numeric' : undefined} maxLength={x.max} minLength={x.min} />}
    {x.help && <p className="mt-1 text-sm text-soft">{x.help}</p>}</div>;
}
const local = (d) => { if (!d) return ''; const x = new Date(d); return new Date(x - x.getTimezoneOffset() * 6e4).toISOString().slice(0, 16); };
export function Form({ fields, value = {}, onSubmit, ok = 'Kaydet', onCancel, danger, children }) {
  const { fail } = useApp(), [busy, setBusy] = useState(false), show = (f) => !f[3]?.if || f[3].if(vals);
  const [vals, setVals] = useState(() => Object.fromEntries(fields.map(([k, , t]) => [k, t === 'money' ? toMoney(value[k]) : t === 'date' ? local(value[k]) : value[k] ?? (t === 'check' ? false : t === 'pics' ? [] : '')])));
  const submit = async (e) => {
    e.preventDefault(); if (busy) return; setBusy(true);
    try { await onSubmit(Object.fromEntries(fields.filter(show).map(([k, , t]) => [k, t === 'money' ? (vals[k] === '' ? null : fromMoney(vals[k])) : t === 'date' ? (vals[k] ? new Date(vals[k]).toISOString() : null) : vals[k]]))); } catch (x) { fail(x); }
    setBusy(false);
  };
  return <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">{fields.filter(show).map((f) => <Field key={f[0]} f={f} v={vals[f[0]]} set={(v) => setVals((o) => ({ ...o, [f[0]]: v }))} />)}{children && <div className="sm:col-span-2">{children}</div>}
    <div className="flex flex-wrap justify-end gap-2 sm:col-span-2">{onCancel && <button type="button" className="btn2" onClick={onCancel}>Vazgeç</button>}<button className={`btn ${danger ? 'bg-bad hover:bg-[#8c1d17]' : ''}`} disabled={busy}>{busy ? 'Bekleyin…' : ok}</button></div></form>;
}
export function Modal({ title, onClose, wide, children }) {
  const ref = useRef();
  useEffect(() => { const d = ref.current; if (!d.open) d.showModal(); return () => d.close(); }, []);
  return <dialog ref={ref} onCancel={(e) => { e.preventDefault(); onClose(); }} onMouseDown={(e) => e.target === ref.current && onClose()} aria-label={title} className={`m-auto max-h-[92dvh] w-[calc(100%-1.5rem)] overflow-y-auto rounded-2xl p-0 text-ink ${wide ? 'max-w-3xl' : 'max-w-lg'}`}>
    <div className="p-5"><div className="mb-4 flex items-start justify-between gap-4"><h2 className="h2">{title}</h2><button onClick={onClose} aria-label="Kapat" className="-m-2 grid size-11 place-items-center"><Icon n="x" /></button></div>{children}</div></dialog>;
}
export const Qty = ({ v, max, set, label = 'Adet' }) => <div className="inline-flex items-center rounded-lg border border-line bg-white" role="group" aria-label={label}><button type="button" className="grid size-10 place-items-center" aria-label="Azalt" onClick={() => set(v - 1)}><Icon n="minus" className="size-4" /></button><span className="num min-w-7 text-center font-semibold" aria-live="polite">{v}</span><button type="button" className="grid size-10 place-items-center" aria-label="Artır" disabled={v >= max} onClick={() => set(v + 1)}><Icon n="plus" className="size-4" /></button></div>;
// Telefonda yatay kayan sekmelerde acik olan gorunur kalir
const intoView = (e) => { const n = e?.parentElement; if (n && n.scrollWidth > n.clientWidth) n.scrollLeft = e.offsetLeft - n.offsetLeft - 16; };
export const Tabs = ({ items, at }) => <nav className="scroller -mx-4 flex gap-1 overflow-x-auto px-4 lg:mx-0 lg:flex-col lg:px-0">{items.map(([to, label, n]) => <A key={to} to={to} aria-current={at === to ? 'page' : undefined} ref={at === to ? intoView : undefined} className={`flex min-h-11 items-center justify-between gap-2 rounded-lg px-3 text-[15px] font-semibold whitespace-nowrap ${at === to ? 'bg-pri text-white' : 'hover:bg-pale'}`}>{label}{n > 0 && <span className="num rounded-full bg-sun px-2 text-[13px] text-ink">{n}</span>}</A>)}</nav>;
export const Panel = ({ title, tabs, at, children }) => <div className="grid gap-5 lg:grid-cols-[220px_minmax(0,1fr)]"><aside className="min-w-0"><p className="mb-3 hidden px-3 text-lg font-extrabold lg:block">{title}</p><Tabs items={tabs} at={at} /></aside><section className="flex min-w-0 flex-col gap-4">{children}</section></div>;
export const Stat = ({ label, value, to, tone }) => { const c = <><span className="text-sm text-soft">{label}</span><span className={`num text-xl font-extrabold sm:text-2xl ${tone === 'bad' && value ? 'text-bad' : ''}`}>{value}</span></>; return to ? <A to={to} className="box flex flex-col gap-1 hover:border-pri">{c}</A> : <div className="box flex flex-col gap-1">{c}</div>; };
// Son 14 gun satis cubuklari; deger uzerine gelince/odaklaninca okunur, tablo hali de vardir
export function Bars({ days, title }) {
  const [on, setOn] = useState(null), top = Math.max(...days.map((d) => d.total), 1), d = days[on ?? -1];
  return <div className="box"><div className="mb-3 flex flex-wrap items-baseline justify-between gap-2"><h2 className="h2">{title}</h2><p className="num text-sm text-soft" aria-live="polite">{d ? <>{d.day}: <b className="text-ink">{tl(d.total)}</b></> : <>{days.length} gün toplamı: <b className="text-ink">{tl(days.reduce((a, x) => a + x.total, 0))}</b></>}</p></div>
    <div className="flex h-36 items-stretch border-b border-[#b9c5c4]" onMouseLeave={() => setOn(null)}>{days.map((x, i) => <button key={x.day} type="button" aria-label={`${x.day} ${tl(x.total)}`} onMouseEnter={() => setOn(i)} onFocus={() => setOn(i)} onBlur={() => setOn(null)} className="flex flex-1 items-end justify-center px-px"><span className={`w-full max-w-6 rounded-t-[4px] ${on === i ? 'bg-prid' : 'bg-pri'}`} style={{ height: x.total ? `${Math.max(3, (x.total / top) * 100)}%` : 0 }} /></button>)}</div>
    <div className="num mt-1 flex text-xs text-soft">{days.map((x, i) => <span key={x.day} className="w-0 flex-1 text-center whitespace-nowrap">{i % Math.ceil(days.length / 5) === 1 ? x.day : ''}</span>)}</div>
    <details className="mt-2 text-sm"><summary className="cursor-pointer text-soft">Tablo olarak göster</summary><table className="num mt-2 w-full max-w-xs"><tbody>{days.map((x) => <tr key={x.day} className="border-t border-line"><td className="py-1">{x.day}</td><td className="text-right">{tl(x.total)}</td></tr>)}</tbody></table></details></div>;
}
// Hediye karti ve reklam bakiyesi: gercek odeme aciksa deneme odemesiyle alinamaz
export const extraPays = (cfg) => { const real = cfg.providers.some((p) => !p.test); return cfg.providers.filter((p) => p.key !== 'kapida' && !(real && p.test)); };
export const csv = (name, rows) => { const safe = (v) => { const s = String(v ?? ''); return `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replaceAll('"', '""')}"`; }, a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([`\ufeff${rows.map((r) => r.map(safe).join(';')).join('\r\n')}`], { type: 'text/csv' })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };
