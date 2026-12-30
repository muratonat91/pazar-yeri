import { Component, Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { ADMIN_HOST, api, go, guest, onLogout, setCurrency, store } from './api.js';
import { lang, loadLang } from './tr/index.js';
import { A, App, Empty, Form, Icon, Loading, Modal, useApp } from './ui.jsx';
import { Collection, Home, Listing, PageView, Product, StorePage } from './shop.jsx';
import { Cart, Checkout, Order } from './cart.jsx';
import { Account, Forgot, Login, Register } from './account.jsx';

const Seller = lazy(() => import('./seller.jsx')), Admin = lazy(() => import('./admin.jsx'));
const parse = () => { let [path, qs] = location.hash.replace(/^#/, '').split('?'); if (ADMIN_HOST && !/^\/yonetim(\/|$)/.test(path)) { path = '/yonetim'; qs = ''; } return { path: path || '/', seg: path.split('/').filter(Boolean).map((x) => { try { return decodeURIComponent(x); } catch { return x; } }), q: Object.fromEntries(new URLSearchParams(qs)) }; };

function Search() {
  const [v, setV] = useState(''), [s, setS] = useState(null), [open, setOpen] = useState(false), box = useRef();
  useEffect(() => { if (v.trim().length < 2) { setS(null); return undefined; } const t = setTimeout(() => api(`suggest?q=${encodeURIComponent(v)}`).then(setS, () => {}), 220); return () => clearTimeout(t); }, [v]);
  const list = s ? [...s.categories.map((c) => [`/ara?kategori=${c.slug}`, c.name, 'Kategori']), ...s.stores.map((c) => [`/magaza/${c.slug}`, c.name, 'Mağaza']), ...s.products.map((p) => [`/urun/${p.id}/${p.slug}`, p.title, ''])] : [];
  return <form role="search" ref={box} className="relative min-w-0 grow" onSubmit={(e) => { e.preventDefault(); setOpen(false); e.target.querySelector('input').blur(); go(`/ara${v.trim() ? `?q=${encodeURIComponent(v.trim())}` : ''}`); }} onBlur={(e) => !box.current.contains(e.relatedTarget) && setOpen(false)} onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}>
    <input type="search" aria-label="Ürün, kategori veya mağaza ara" placeholder="Ürün, kategori veya mağaza ara" className="inp border-transparent bg-white pr-12" value={v} onFocus={() => setOpen(true)} onChange={(e) => { setV(e.target.value); setOpen(true); }} /><button aria-label="Ara" className="absolute top-0 right-0 grid size-11 place-items-center text-pri"><Icon n="search" /></button>
    {open && list.length > 0 && <ul className="absolute z-30 mt-1 w-full overflow-hidden rounded-xl border border-line bg-white text-ink shadow-lg">{list.map(([to, l, k]) => <li key={to}><A to={to} onClick={() => setOpen(false)} className="flex min-h-11 items-center justify-between gap-3 px-4 hover:bg-pale"><span className="truncate">{l}</span><span className="text-sm text-soft">{k}</span></A></li>)}</ul>}</form>;
}
function Header() {
  const { me, cfg, cart } = useApp(), [menu, setMenu] = useState(false), tops = cfg.categories.filter((c) => !c.parent_id);
  useEffect(() => { const f = () => setMenu(false); addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);
  const Ic = ({ to, n, label, count, wide }) => <A to={to} aria-label={count ? `${label} (${count})` : label} className={`relative h-11 min-w-11 items-center justify-center gap-2 rounded-lg px-2 text-[15px] font-semibold hover:bg-prid ${wide ? 'hidden sm:inline-flex' : 'inline-flex'}`}><Icon n={n} className="size-6" /><span className="hidden xl:inline">{label}</span>{count > 0 && <span className="num absolute top-0 left-6 grid h-5 min-w-5 place-items-center rounded-full bg-sun px-1 text-xs font-bold text-ink">{count}</span>}</A>;
  return <header className="sticky top-0 z-20 bg-pri text-white"><div className="mx-auto max-w-[1320px] px-4 py-2.5"><div className="flex flex-wrap items-center gap-x-3 gap-y-2 md:flex-nowrap">
    <button className="-ml-2 grid size-11 place-items-center rounded-lg hover:bg-prid" aria-label="Kategoriler" aria-expanded={menu} onClick={() => setMenu(!menu)}><Icon n={menu ? 'x' : 'menu'} className="size-6" /></button>
    <A to="/" className="min-w-0 flex-1 truncate text-xl font-extrabold tracking-tight md:mr-4 md:max-w-72 md:flex-none">{cfg.look.logo ? <img src={cfg.look.logo} alt={cfg.name} className="h-9 max-w-full rounded object-contain object-left" /> : cfg.name}</A><div className="order-last w-full md:order-none md:w-auto md:grow"><Search /></div>
    <nav aria-label="Hesap" className="flex">{me && <Ic to="/bildirimler" n="bell" label="Bildirimler" count={me.unread} />}{cfg.features.favori && <Ic to="/favoriler" n="heart" label="Favoriler" wide />}<Ic to={me ? '/hesap' : '/giris'} n="user" label={me ? 'Hesabım' : 'Giriş yap'} /><Ic to="/sepet" n="cart" label="Sepetim" count={cart} /></nav></div></div>
    {menu && <div className="absolute inset-x-0 max-h-[75dvh] overflow-y-auto border-b border-line bg-white text-ink shadow-lg"><nav aria-label="Kategoriler" className="mx-auto grid max-w-[1320px] gap-x-6 gap-y-5 p-5 sm:grid-cols-3 lg:grid-cols-5">{tops.map((c) => <div key={c.id}><A to={`/ara?kategori=${c.slug}`} className="block py-1 font-bold hover:text-pri">{c.name}</A>{cfg.categories.filter((k) => k.parent_id === c.id).map((k) => <A key={k.id} to={`/ara?kategori=${k.slug}`} className="block py-1.5 text-[15px] hover:text-pri">{k.name}</A>)}</div>)}</nav></div>}</header>;
}
const LANGS = { tr: 'Türkçe', en: 'English', de: 'Deutsch', ar: 'العربية', ru: 'Русский', fr: 'Français', es: 'Español', nl: 'Nederlands', fa: 'فارسی', uk: 'Українська', az: 'Azərbaycanca' };
function Prefs() {
  const { cfg, loadCfg } = useApp(), cur = Object.keys(cfg.currencies), set = (k, v) => { store.set(k, v || null); loadCfg(); }, [ask, setAsk] = useState(window.pzInstall || null);
  useEffect(() => { const f = (e) => { e.preventDefault(); window.pzInstall = e; setAsk(e); }; addEventListener('beforeinstallprompt', f); return () => removeEventListener('beforeinstallprompt', f); }, []);
  return <div className="mt-3 flex flex-wrap gap-2">{cfg.langs.length > 0 && <select aria-label="Dil" className="inp w-auto" value={lang()} onChange={(e) => set('pz_lang', e.target.value === 'tr' ? '' : e.target.value)}>{['tr', ...cfg.langs].map((l) => <option key={l} value={l}>{LANGS[l] || l}</option>)}</select>}{cur.length > 0 && <select aria-label="Para birimi" className="inp w-auto" value={store.get('pz_cur') || ''} onChange={(e) => set('pz_cur', e.target.value)}><option value="">TL</option>{cur.map((c) => <option key={c}>{c}</option>)}</select>}{cfg.features.mobil && ask && <button className="btn2" onClick={async () => { ask.prompt(); await ask.userChoice; window.pzInstall = null; setAsk(null); }}>Uygulamayı telefona kur</button>}</div>;
}
const SOC = { instagram: 'Instagram', facebook: 'Facebook', x: 'X', youtube: 'YouTube', tiktok: 'TikTok', whatsapp: 'WhatsApp' };
function Footer() {
  const { cfg, me } = useApp();
  return <footer className="mt-12 border-t border-line bg-white"><div className="mx-auto grid max-w-[1320px] gap-6 px-4 py-8 text-[15px] sm:grid-cols-3"><div><p className="text-lg font-extrabold">{cfg.name}</p><p className="text-soft">{cfg.slogan}</p>{cfg.email && <a className="lnk block py-1" href={`mailto:${cfg.email}`}>{cfg.email}</a>}{cfg.phone && <a className="lnk block py-1" href={`tel:${cfg.phone.replace(/\s/g, '')}`}>{cfg.phone}</a>}{Object.keys(cfg.look.socials).length > 0 && <p className="mt-2 flex flex-wrap gap-x-4">{Object.entries(cfg.look.socials).map(([k, u]) => <A key={k} to={u} className="lnk inline-flex min-h-9 items-center">{SOC[k]}</A>)}</p>}<Prefs /></div>
    <nav aria-label="Bilgi">{cfg.pages.map((p) => <A key={p.slug} to={`/sayfa/${p.slug}`} className="block py-1 hover:underline">{p.title}</A>)}</nav><nav aria-label="Bağlantılar"><A to="/siparislerim" className="block py-1 hover:underline">Siparişlerim</A>{cfg.features.destek && <A to="/destek" className="block py-1 hover:underline">Yardım ve destek</A>}<A to="/satici" className="block py-1 hover:underline">{me?.store ? 'Satıcı paneli' : 'Satıcı ol'}</A>{me?.role === 'admin' && <A to="/yonetim" className="block py-1 hover:underline">Yönetim paneli</A>}</nav>{cfg.look.footer && <p className="text-sm whitespace-pre-line text-soft sm:col-span-3">{cfg.look.footer}</p>}</div></footer>;
}
function Routes({ r }) {
  const { me } = useApp(), [a, b] = r.seg, acc = { siparislerim: 'siparisler', favoriler: 'favoriler', bildirimler: 'bildirimler', destek: 'destek', mesajlar: 'mesajlar', hesap: b || 'bilgiler' };
  if (!a) return <Home />;
  if (a === 'ara') return <Listing q={r.q} />; if (a === 'urun') return <Product key={b} id={b} />; if (a === 'magaza') return <StorePage slug={b} q={r.q} />; if (a === 'sayfa') return <PageView slug={b} />; if (a === 'koleksiyon') return <Collection id={b} />;
  if (a === 'sepet') return <Cart />; if (a === 'giris') return <Login key={r.q.sso || ''} back={r.q.don} sso={r.q.sso} bad={r.q.hata} />; if (a === 'kayit') return <Register back={r.q.don} />; if (a === 'sifremi-unuttum') return <Forgot />;
  if (['odeme', 'siparis', 'satici'].includes(a) || acc[a]) {
    if (!me) return <Empty title="Devam etmek için giriş yapın" to={`/giris?don=${encodeURIComponent(r.path)}`} action="Giriş yap" />;
    if (a === 'odeme') return <Checkout />; if (a === 'siparis') return <Order key={b} no={b} back={r.q.odeme} />; if (a === 'satici') return <Seller tab={b || ''} id={r.seg[2]} />;
    return <Account tab={acc[a]} id={b} />;
  }
  return <Empty title="Sayfa bulunamadı" to="/" action="Ana sayfa" />;
}
class Guard extends Component { state = {}; static getDerivedStateFromError() { return { bad: true }; } render() { return this.state.bad ? <Empty title="Bu sayfada bir sorun oluştu"><button className="btn" onClick={() => location.reload()}>Sayfayı yenile</button></Empty> : this.props.children; } }

function Root() {
  const [cfg, setCfg] = useState(null), [me, setMe] = useState(undefined), [cart, setCart] = useState(guest.count()), [favs, setFavs] = useState(new Set()), [toast, setToast] = useState(null), [dlg, setDlg] = useState(null), [r, setR] = useState(parse()), [err, setErr] = useState(''), timer = useRef();
  const say = useCallback((text, bad, to) => { clearTimeout(timer.current); setToast({ text, bad, to }); timer.current = setTimeout(() => setToast(null), bad ? 7000 : 3500); }, []);
  const fail = useCallback((e) => say(e.message, true), [say]);
  const act = useCallback(async (f) => { try { return await f(); } catch (e) { fail(e); return undefined; } }, [fail]);
  const ask = useCallback((o) => new Promise((done) => setDlg({ ...o, done: (v) => { setDlg(null); done(v); } })), []);
  const refresh = useCallback(async () => { const m = store.get('pz_token') ? await api('auth/me').catch(() => null) : null; setMe(m); setCart(m ? m.cart : guest.count()); if (m) api('account/favorites').then((f) => setFavs(new Set(f.items.map((x) => x.id))), () => {}); else setFavs(new Set()); return m; }, []);
  const loadCfg = useCallback(() => api('config').then(async (c) => {
    const l = store.get('pz_lang'), m = store.get('pz_cur'); await loadLang(l && c.langs.includes(l) ? l : 'tr').catch(() => {}); setCurrency(m, c.currencies[m]);
    if (c.features.mobil) { if (!document.querySelector('link[rel=manifest]')) document.head.append(Object.assign(document.createElement('link'), { rel: 'manifest', href: 'api/manifest.webmanifest' })); try { navigator.serviceWorker?.register('sw.js').catch(() => {}); } catch { /* onizleme cercevesi izin vermez */ } }
    setCfg(c); document.title = ADMIN_HOST || /^#\/yonetim/.test(location.hash) ? `Yönetim, ${c.name}` : c.look.title || c.name;
    for (const [k, x] of [['pri', c.look.color], ['prid', c.look.dark], ['pale', c.look.pale]]) document.documentElement.style.setProperty(`--color-${k}`, x);
  }), []);
  useEffect(() => { onLogout(() => { setMe(null); setCart(guest.count()); }); refresh(); loadCfg().catch((e) => setErr(e.message)); const f = () => { setR((o) => { const n = parse(); if (n.path !== o.path) scrollTo(0, 0); return n; }); }; addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);
  const v = useMemo(() => ({ cfg, me, cart, setCart, favs, setFavs, say, fail, act, ask, refresh, loadCfg,
    signIn: async (d, back) => { store.set('pz_token', d.token); const g = guest.get(); if (g.length) { await api('cart/merge', 'POST', { items: g }).catch(() => {}); store.set('pz_cart', null); } await refresh(); go(/^\/[\w/-]*$/.test(back || '') ? back : '/'); },
    signOut: async () => { await api('auth/logout', 'POST', {}).catch(() => {}); store.set('pz_token', null); setMe(null); setCart(0); setFavs(new Set()); go('/'); },
    addCart: async (variant_id, qty, stock) => { if (me) setCart((await api('cart', 'PUT', { variant_id, qty, add: true })).cart); else { const n = (guest.get().find((x) => x.variant_id === variant_id)?.qty || 0) + qty; if (n > Math.min(stock, 20)) throw new Error(`En çok ${Math.min(stock, 20)} adet ekleyebilirsiniz`); setCart(guest.put(variant_id, n)); } } }), [cfg, me, cart, favs]);
  if (err) return <div className="p-6"><Empty title={err}><button className="btn" onClick={() => location.reload()}>Tekrar dene</button></Empty></div>;
  if (!cfg || me === undefined) return <Loading />;
  const panel = r.seg[0] === 'yonetim';
  return <App.Provider value={v}><a href="#icerik" onClick={(e) => { e.preventDefault(); document.getElementById('icerik').focus(); }} className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-white focus:p-3">İçeriğe geç</a>{panel ? <Guard key={r.path}><Suspense fallback={<Loading />}><Admin tab={r.seg[1] || ''} id={r.seg[2]} q={r.q} /></Suspense></Guard> : <>{cfg.look.notice && <p className="bg-ink px-4 py-2 text-center text-sm font-semibold text-white">{cfg.look.notice_link ? <A to={cfg.look.notice_link} className="hover:underline">{cfg.look.notice}</A> : cfg.look.notice}</p>}<Header />
    {cfg.providers.some((p) => p.test) && <p className="bg-[#fdf1cc] px-4 py-1.5 text-center text-sm text-[#5c4300]">Bu site deneme aşamasında, ödemeler gerçek değildir.</p>}
    <main id="icerik" tabIndex={-1} className="mx-auto min-h-[60dvh] w-full max-w-[1320px] px-4 py-5 outline-none sm:py-7"><Guard key={r.path}><Suspense fallback={<Loading />}><Routes r={r} /></Suspense></Guard></main><Footer /></>}
    {dlg && <Modal title={dlg.title} wide={dlg.wide} onClose={() => dlg.done(null)}>{dlg.text && <p className="mb-4 whitespace-pre-line">{dlg.text}</p>}<Form fields={dlg.fields || []} value={dlg.value} ok={dlg.ok || 'Tamam'} danger={dlg.danger} onCancel={() => dlg.done(null)} onSubmit={async (x) => dlg.done(x)} /></Modal>}
    {toast && <div role={toast.bad ? 'alert' : 'status'} popover="manual" ref={(e) => { if (e && !e.matches(':popover-open')) e.showPopover(); }} className={`inset-x-0 top-auto bottom-4 mx-auto w-max max-w-[calc(100%-2rem)] rounded-xl px-5 py-3 text-[15px] font-semibold text-white shadow-lg ${toast.bad ? 'bg-bad' : 'bg-ink'}`}>{toast.text}{toast.to && <A to={toast.to} className="ml-3 text-sun underline">Sepete git</A>}</div>}</App.Provider>;
}
createRoot(document.getElementById('root')).render(<Root />);
