// Yonetim panelinin ortak parcalari: tarih araligi, grafikler, siralanabilir tablo, suzgec ve sayfalama
import { useRef, useState } from 'react';
import { api, day, go, tl, toMoney, when } from '../api.js';
import { A, Empty, Icon, Loading, csv, useApp, useGet } from '../ui.jsx';

export const num = (n) => Number(n || 0).toLocaleString('tr-TR');
export const Head = ({ title, sub, children }) => <div className="flex flex-wrap items-center justify-between gap-3"><div><h1 className="h1">{title}</h1>{sub && <p className="text-[15px] text-soft">{sub}</p>}</div><div className="flex flex-wrap gap-2">{children}</div></div>;
export const Sec = ({ title, right, children, className = '' }) => <section className={`box min-w-0 ${className}`}><div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h2 className="text-base font-bold">{title}</h2>{right}</div>{children}</section>;
export const useDo = (reload) => { const { act, say, loadCfg } = useApp(); return (path, body, msg = 'Kaydedildi', method = 'POST') => act(async () => { const r = await api(`admin/${path}`, method, method === 'DELETE' ? undefined : body || {}); say(r.warning || msg, !!r.warning); reload?.(); if (/settings|banners|pages|categories/.test(path)) loadCfg(); return r; }); };
// Yeni veri gelene kadar eskisi ekranda kalir
export function useKeep(path) { const q = useGet(path), last = useRef(); if (q.data) last.current = q.data; return { ...q, data: q.data || last.current, busy: !q.data && !q.error }; }

const iso = (d) => d.toLocaleDateString('sv'), ago = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return iso(d); };
const PRE = () => { const n = new Date(); return [['bugun', 'Bugün', ago(0), ago(0)], ['dun', 'Dün', ago(1), ago(1)], ['7', 'Son 7 gün', ago(6), ago(0)], ['30', 'Son 30 gün', ago(29), ago(0)], ['ay', 'Bu ay', iso(new Date(n.getFullYear(), n.getMonth(), 1)), ago(0)], ['90', 'Son 90 gün', ago(89), ago(0)], ['yil', 'Bu yıl', `${n.getFullYear()}-01-01`, ago(0)], ['365', 'Son 1 yıl', ago(364), ago(0)]]; };
export const month = () => ({ bas: ago(29), bit: ago(0) });
export function Range({ v, set }) {
  const list = PRE(), hit = list.find((x) => x[2] === v.bas && x[3] === v.bit), [own, setOwn] = useState(!hit);
  return <div className="flex flex-wrap items-center gap-2"><select aria-label="Tarih aralığı" className="inp sm w-auto" value={own ? 'ozel' : hit?.[0]} onChange={(e) => { const p = list.find((x) => x[0] === e.target.value); setOwn(!p); if (p) set({ bas: p[2], bit: p[3] }); }}>{list.map((x) => <option key={x[0]} value={x[0]}>{x[1]}</option>)}<option value="ozel">Tarih seç</option></select>
    {own && [['bas', 'Başlangıç'], ['bit', 'Bitiş']].map(([k, l]) => <input key={k} type="date" aria-label={l} className="inp w-auto" value={v[k]} max={ago(0)} onChange={(e) => { const n = { ...v, [k]: e.target.value }; if (e.target.value && n.bas <= n.bit) set(n); else if (e.target.value) set({ bas: e.target.value, bit: e.target.value }); }} />)}</div>;
}
// Onceki esit uzunluktaki donemle fark. good: artis iyi mi
export function Kpi({ label, now, prev, show = num, good = true, to, note }) {
  const d = prev ? Math.round(((now - prev) / prev) * 100) : null, up = d > 0, tone = !d ? 'text-soft' : up === good ? 'text-ok' : 'text-bad';
  const c = <><span className="text-sm text-soft">{label}</span><span className="num text-xl font-extrabold sm:text-2xl">{now == null ? 'Yok' : show(now)}</span><span className={`num text-[13px] font-semibold ${tone}`}>{note || (d === null ? 'Önceki dönemde yok' : d === 0 ? 'Önceki dönemle aynı' : `${up ? '▲' : '▼'} %${num(Math.abs(d))} (önceki ${show(prev)})`)}</span></>;
  return to ? <A to={to} className="box flex flex-col gap-0.5 py-3 hover:border-pri sm:py-4">{c}</A> : <div className="box flex flex-col gap-0.5 py-3 sm:py-4">{c}</div>;
}
// Tek olcu, tek eksen: olcu dugmeyle degisir
export function Trend({ rows, measures, title }) {
  const [m, setM] = useState(measures[0][0]), [on, setOn] = useState(null), [, label, show] = measures.find((x) => x[0] === m), top = Math.max(...rows.map((r) => r[m]), 1), sum = rows.reduce((a, r) => a + r[m], 0), at = rows[on ?? -1], step = Math.ceil(rows.length / 8);
  return <Sec title={title} right={measures.length > 1 && <div className="flex flex-wrap gap-1" role="group" aria-label="Ölçü">{measures.map(([k, l]) => <button key={k} aria-pressed={m === k} onClick={() => setM(k)} className={`min-h-9 rounded-lg px-3 text-sm font-semibold ${m === k ? 'bg-pale text-pri' : 'text-soft hover:text-ink'}`}>{l}</button>)}</div>}>
    <p className="num mb-2 text-[15px]" aria-live="polite">{at ? <><span className="text-soft">{at.day}</span> <b>{show(at[m])}</b></> : <><span className="text-soft">{label}, toplam</span> <b>{show(sum)}</b></>}</p>
    <div className="relative h-48"><span className="num absolute top-0.5 left-0 z-10 bg-white/85 pr-1 text-xs text-soft">{rows.some((r) => r[m]) ? show(top) : ''}</span><div className="absolute inset-x-0 top-0 border-t border-line" /><div className="absolute inset-x-0 top-1/2 border-t border-line" />
      <div className="relative flex h-full items-stretch border-b border-[#b9c5c4]" onMouseLeave={() => setOn(null)}>{rows.map((r, i) => <button key={i} type="button" tabIndex={rows.length > 40 ? -1 : 0} aria-label={`${r.day} ${show(r[m])}`} onMouseEnter={() => setOn(i)} onFocus={() => setOn(i)} onClick={() => setOn(i)} onBlur={() => setOn(null)} className={`flex min-w-0 flex-1 items-end justify-center px-px ${on === i ? 'bg-pale' : ''}`}><span className={`w-full max-w-6 rounded-t-[4px] ${on === i ? 'bg-prid' : 'bg-pri'}`} style={{ height: r[m] ? `${Math.max(1.5, (r[m] / top) * 100)}%` : 0 }} /></button>)}</div></div>
    <div className="num mt-1 flex text-xs text-soft">{rows.map((r, i) => <span key={i} className="w-0 flex-1 overflow-visible text-center whitespace-nowrap">{i % step === 0 ? r.day : ''}</span>)}</div>
    <details className="mt-2 text-sm"><summary className="cursor-pointer text-soft">Tablo olarak göster</summary><div className="mt-2 max-h-72 overflow-auto"><table className="num w-full text-left"><thead><tr><th className="py-1">Tarih</th>{measures.map((x) => <th key={x[0]} className="px-2 text-right">{x[1]}</th>)}</tr></thead><tbody>{rows.map((r, i) => <tr key={i} className="border-t border-line"><td className="py-1">{r.day}</td>{measures.map(([k, , f]) => <td key={k} className="px-2 text-right">{f(r[k])}</td>)}</tr>)}</tbody></table></div></details></Sec>;
}
export function Rank({ title, rows, to, val = 'total', show = tl, sub = (r) => `${num(r.orders)} sipariş`, empty = 'Bu dönemde satış yok.' }) {
  const top = Math.max(...rows.map((r) => r[val]), 1);
  return <Sec title={title}>{rows.length ? <ol className="flex flex-col gap-3">{rows.map((r, i) => { const n = <span className="line-clamp-1">{r.name}</span>; return <li key={r.id ?? i} className="text-[15px]"><div className="flex items-baseline justify-between gap-3">{to && r.id ? <A to={to(r)} className="min-w-0 font-semibold hover:text-pri">{n}</A> : <span className="min-w-0 font-semibold">{n}</span>}<span className="num shrink-0 font-semibold">{show(r[val])}</span></div><div className="mt-1 flex items-center gap-2"><span className="h-2 grow"><span className="block h-2 rounded-r-[4px] bg-pri" style={{ width: r[val] ? `${Math.max(1, (r[val] / top) * 100)}%` : 0 }} /></span><span className="num w-24 shrink-0 text-right text-[13px] text-soft">{sub(r)}</span></div></li>; })}</ol> : <p className="text-[15px] text-soft">{empty}</p>}</Sec>;
}
const CELL = { money: (v) => (v == null ? '' : tl(Number(v))), num: (v) => (v == null ? '' : num(v)), date: (v) => (v ? when(v) : ''), gun: (v) => (v ? day(`${v}T12:00:00`) : '') };
export function Table({ cols, rows, file, foot = true }) {
  const [s, setS] = useState([null, 1]), sorted = s[0] ? [...rows].sort((a, b) => { const x = a[s[0]], y = b[s[0]]; return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x ?? '').localeCompare(String(y ?? ''), 'tr')) * s[1]; }) : rows, right = (t) => ['money', 'num'].includes(t);
  if (!rows.length) return <Empty title="Bu aralıkta kayıt yok" />;
  return <div className="box min-w-0 p-0 sm:p-0"><div className="max-h-[70dvh] overflow-auto rounded-xl"><table className="num w-full text-left text-[15px]"><thead className="sticky top-0 bg-white shadow-[inset_0_-1px_0_var(--color-line)]"><tr>{cols.map(([k, l, t]) => <th key={k} aria-sort={s[0] === k ? (s[1] > 0 ? 'ascending' : 'descending') : undefined} className={right(t) ? 'text-right' : ''}><button className="min-h-11 px-3 text-sm font-semibold whitespace-nowrap text-soft hover:text-ink" onClick={() => setS(s[0] === k ? [k, -s[1]] : [k, right(t) ? -1 : 1])}>{l}{s[0] === k ? (s[1] > 0 ? ' ↑' : ' ↓') : ''}</button></th>)}</tr></thead>
    <tbody>{sorted.map((r, i) => <tr key={i} className="border-t border-line hover:bg-bg">{cols.map(([k, , t]) => <td key={k} className={`px-3 py-2 ${right(t) ? 'text-right whitespace-nowrap' : t ? 'whitespace-nowrap' : 'min-w-24'}`}>{(CELL[t] || ((v) => v))(r[k])}</td>)}</tr>)}</tbody>
    {foot && rows.length > 1 && cols.some((c) => c[2] === 'money') && <tfoot className="sticky bottom-0 bg-white font-bold shadow-[inset_0_1px_0_var(--color-line)]"><tr>{cols.map(([k, , t], i) => <td key={k} className={`px-3 py-2 ${right(t) ? 'text-right whitespace-nowrap' : ''}`}>{i === 0 ? 'Toplam' : t === 'money' ? tl(rows.reduce((a, r) => a + Number(r[k] || 0), 0)) : ''}</td>)}</tr></tfoot>}</table></div>
    {file && <div className="border-t border-line p-2"><button className="btn2 sm" onClick={() => csv(file, [cols.map((c) => c[1]), ...sorted.map((r) => cols.map(([k, , t]) => (t === 'money' ? toMoney(Number(r[k])) : (CELL[t] && t !== 'num' ? CELL[t](r[k]) : r[k]))))])}>Excel’e aktar</button></div>}</div>;
}
// Liste sayfalari: suzgecler adres cubugunda durur, geri tusu calisir
export function useList(kind, base, q) {
  const clean = Object.fromEntries(Object.entries(q).filter(([, v]) => v)), qs = new URLSearchParams(clean).toString(), r = useKeep(`admin/${kind}?${qs}${qs ? '&' : ''}sayfa=${q.sayfa || 1}`);
  const set = (ch) => { const n = { ...clean, sayfa: '', ...ch }; for (const k in n) if (!n[k]) delete n[k]; const s = new URLSearchParams(n).toString(); go(`${base}${s ? `?${s}` : ''}`); };
  return { ...r, q, set, all: () => api(`admin/${kind}?${qs}${qs ? '&' : ''}hepsi=1`).then((x) => x.rows) };
}
export function Filters({ l, search, selects = [], range, children }) {
  const on = Object.entries(l.q).some(([k, v]) => v && k !== 'sayfa');
  return <div className="flex flex-wrap items-center gap-2"><form className="flex w-full gap-2 sm:w-72" onSubmit={(e) => { e.preventDefault(); l.set({ q: new FormData(e.target).get('q').trim() }); }}><input key={l.q.q} name="q" type="search" aria-label={search} placeholder={search} defaultValue={l.q.q} className="inp" /><button className="btn2 px-3" aria-label="Ara"><Icon n="search" /></button></form>
    {selects.map(([k, label, opts]) => <select key={k} aria-label={label} value={l.q[k] || ''} onChange={(e) => l.set({ [k]: e.target.value })} className={`inp w-auto max-w-full ${l.q[k] ? 'border-pri font-semibold' : ''}`}><option value="">{label}</option>{opts.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>)}
    {range && [['bas', 'Başlangıç tarihi'], ['bit', 'Bitiş tarihi']].map(([k, t]) => <input key={k} type="date" aria-label={t} title={t} className="inp w-auto" value={l.q[k] || ''} onChange={(e) => l.set({ [k]: e.target.value })} />)}{on && <button className="lnk min-h-11 px-2" onClick={() => go(location.hash.replace(/^#/, '').split('?')[0])}>Temizle</button>}{children}</div>;
}
export function Paged({ l, children, empty = 'Kayıt yok' }) {
  const d = l.data; if (l.error && !d) return <Empty title={l.error.message}><button className="btn2" onClick={l.reload}>Tekrar dene</button></Empty>; if (!d) return <Loading />;
  return <div aria-busy={l.busy} className={`flex min-w-0 flex-col gap-3 transition-opacity ${l.busy ? 'opacity-60' : ''}`}><p className="num text-sm text-soft" aria-live="polite">{num(d.total)} kayıt</p>{d.rows.length ? children(d.rows) : <Empty title={empty} />}
    {d.pages > 1 && <nav aria-label="Sayfalar" className="flex items-center justify-center gap-3"><button className="btn2 sm" disabled={d.page < 2} onClick={() => l.set({ sayfa: String(d.page - 1) })}>Önceki</button><span className="num text-[15px]">{d.page} / {d.pages}</span><button className="btn2 sm" disabled={d.page >= d.pages} onClick={() => l.set({ sayfa: String(d.page + 1) })}>Sonraki</button></nav>}</div>;
}
export const Rows = ({ children }) => <div className="box divide-y divide-line p-0 sm:p-0">{children}</div>;
export const Pair = ({ k, children }) => <div className="flex flex-wrap justify-between gap-x-4 gap-y-0.5 border-t border-line py-2 text-[15px] first:border-0"><dt className="text-soft">{k}</dt><dd className="min-w-0 break-words sm:text-right">{children || 'Yok'}</dd></div>;
export const agent = (a = '') => { const b = /Edg\//.test(a) ? 'Edge' : /OPR\//.test(a) ? 'Opera' : /Chrome\//.test(a) ? 'Chrome' : /Firefox\//.test(a) ? 'Firefox' : /Safari\//.test(a) ? 'Safari' : 'Bilinmeyen tarayıcı', o = /iPhone|iPad/.test(a) ? 'iPhone/iPad' : /Android/.test(a) ? 'Android' : /Windows/.test(a) ? 'Windows' : /Mac OS/.test(a) ? 'Mac' : /Linux/.test(a) ? 'Linux' : ''; return `${b}${o ? `, ${o}` : ''}`; };
