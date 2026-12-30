import { useEffect, useRef, useState } from 'react';
import { api, when } from './api.js';
import { A, Empty, Loading, Wait, useApp, useGet } from './ui.jsx';

export function Talks({ path, to, empty }) {
  const q = useGet(path);
  return <Wait q={q}>{(d) => (d.length ? <div className="box p-0 sm:p-0">{d.map((x, i) => <A key={x.id} to={`${to}/${x.id}`} className={`flex items-center justify-between gap-3 px-4 py-3 hover:bg-pale ${i ? 'border-t border-line' : ''}`}><span className="min-w-0"><b className="block">{x.name}</b><span className="block truncate text-[15px] text-soft">{x.last}</span></span><span className="flex shrink-0 flex-col items-end gap-1 text-sm text-soft">{when(x.last_at)}{x.unread > 0 && <span className="num rounded-full bg-sun px-2 text-[13px] font-bold text-ink" aria-label={`${x.unread} okunmamış`}>{x.unread}</span>}</span></A>)}</div> : <Empty title="Henüz mesaj yok">{empty}</Empty>)}</Wait>;
}
// Acik konusma birkac saniyede bir yeni mesajlari sorar; sayfa arka plandayken sormaz
export function Chat({ path, back, staff = false }) {
  const { act, refresh } = useApp(), [d, setD] = useState(null), [err, setErr] = useState(''), [v, setV] = useState(''), [busy, setBusy] = useState(false), last = useRef(0), box = useRef();
  const add = (list) => { const fresh = list.filter((m) => m.id > last.current); if (!fresh.length) return; last.current = fresh.at(-1).id; setD((o) => ({ ...o, messages: [...o.messages, ...fresh] })); };
  useEffect(() => { let live = true, t; const loop = async (first) => { try { if (first || !document.hidden) { const r = await api(`${path}?after=${last.current}`); if (!live) return; if (first) { last.current = r.messages.at(-1)?.id || 0; setD(r); refresh(); } else add(r.messages); } } catch (e) { if (first) { setErr(e.message); return; } } if (live) t = setTimeout(loop, 4000); }; loop(true); return () => { live = false; clearTimeout(t); }; }, [path]);
  useEffect(() => { box.current?.scrollTo(0, box.current.scrollHeight); }, [d?.messages.length]);
  if (err) return <Empty title={err} to={back} action="Mesajlara dön" />; if (!d) return <Loading />;
  const send = async (e) => { e.preventDefault(); if (!v.trim() || busy) return; setBusy(true); await act(async () => { add([await api(path, 'POST', { text: v })]); setV(''); }); setBusy(false); };
  return <><A to={back} className="lnk">Mesajlar</A><div className="box flex flex-col gap-3"><div className="border-b border-line pb-3"><h1 className="h2">{d.who.slug ? <A to={`/magaza/${d.who.slug}`}>{d.who.name}</A> : d.who.name}</h1>{d.orders?.length > 0 && <p className="num text-sm text-soft">Siparişleri: {d.orders.map((o) => o.no).join(', ')}</p>}</div>
    <ul ref={box} aria-live="polite" tabIndex={0} aria-label="Konuşma" className="flex h-[46dvh] min-h-52 flex-col gap-2 overflow-y-auto">{d.messages.length ? d.messages.map((m) => <li key={m.id} className={`max-w-[85%] rounded-xl px-4 py-2 text-[15px] ${m.staff === staff ? 'self-end bg-pale' : 'self-start bg-bg'}`}><p className="break-words whitespace-pre-line">{m.text}</p><p className="text-xs text-soft">{when(m.at)}</p></li>) : <li className="m-auto text-soft">İlk mesajı siz yazın.</li>}</ul>
    <form onSubmit={send} className="flex items-end gap-2"><textarea aria-label="Mesajınız" placeholder="Mesajınız" rows={2} maxLength={2000} className="inp" value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && matchMedia('(pointer: fine)').matches) send(e); }} /><button className="btn" disabled={busy || !v.trim()}>Gönder</button></form><p className="text-sm text-soft">Kart bilgisi veya şifre paylaşmayın, ödemeyi site dışında yapmayın.</p></div></>;
}
