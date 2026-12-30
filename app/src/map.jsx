import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Icon, useApp } from './ui.jsx';

const TR = [[35.8, 25.6], [42.2, 44.9]];
const pin = (on) => L.divIcon({ className: `pz-pin ${on ? 'on' : ''}`, iconSize: [36, 36], iconAnchor: [18, 34], html: '<svg viewBox="0 0 24 24" width="36" height="36" fill="currentColor" stroke="#fff" stroke-width="1.2"><path d="M12 22s-7.500-6.500-7.500-12a7.500 7.500 0 0 1 15 0c0 5.500-7.500 12-7.500 12z"/><circle cx="12" cy="10" r="2.600" fill="#fff" stroke="none"/></svg>' });
function useMap() {
  const { cfg } = useApp(), el = useRef(), map = useRef(), [ready, setReady] = useState(false);
  useEffect(() => { const m = L.map(el.current, { scrollWheelZoom: false }).fitBounds(TR), by = document.createElement('span'); by.textContent = cfg.map.by; L.tileLayer(cfg.map.url, { maxZoom: 19, attribution: by.innerHTML }).addTo(m); m.attributionControl.setPrefix(false); map.current = m; setReady(true); const o = new ResizeObserver(() => m.invalidateSize()); o.observe(el.current); return () => { o.disconnect(); m.remove(); }; }, []);
  return [el, map, ready];
}
// Tek nokta isaretleme (adres, teslimat noktasi)
export function MapPick({ value, onChange }) {
  const { say } = useApp(), [el, map, ready] = useMap(), mark = useRef(), cb = useRef(onChange); cb.current = onChange;
  useEffect(() => { if (!ready) return; map.current.on('click', (e) => { cb.current({ lat: e.latlng.lat, lng: e.latlng.wrap().lng }); const z = map.current.getZoom(); if (z < 14) map.current.setView(e.latlng, Math.min(16, z + 5)); }); if (value) map.current.setView(value, 16); }, [ready]);
  useEffect(() => { if (!ready) return; if (!value) { mark.current?.remove(); mark.current = null; return; } if (!mark.current) { mark.current = L.marker(value, { icon: pin(true), draggable: true, keyboard: false }).addTo(map.current); mark.current.on('dragend', () => { const p = mark.current.getLatLng(); cb.current({ lat: p.lat, lng: p.lng }); }); } else mark.current.setLatLng(value); }, [ready, value?.lat, value?.lng]);
  const locate = () => { if (!navigator.geolocation) return say('Tarayıcınız konum vermiyor', true); return navigator.geolocation.getCurrentPosition((p) => { const v = { lat: p.coords.latitude, lng: p.coords.longitude }; onChange(v); map.current.setView(v, 17); }, () => say('Konum alınamadı, haritadan işaretleyin', true), { timeout: 10000, enableHighAccuracy: true }); };
  return <div><div ref={el} role="application" aria-label="Harita, işaretlemek için dokunun" className="h-64 w-full rounded-lg border border-line" /><div className="mt-2 flex flex-wrap items-center gap-2"><button type="button" className="btn2 sm" onClick={locate}><Icon n="pin" className="size-4" />Konumumu kullan</button>{value && <button type="button" className="btn2 sm" onClick={() => onChange(null)}>İşareti kaldır</button>}<span className="text-sm text-soft">{value ? 'İşaretlendi, sürükleyerek düzeltebilirsiniz' : 'Yakınlaştırıp yere dokunun'}</span></div></div>;
}
const far = (a, b) => { const r = Math.PI / 180, x = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lng - a.lng) * r) / 2) ** 2; return 12742 * Math.asin(Math.sqrt(x)); };
// Teslimat noktasi secimi: harita ve ayni bilginin listesi
export function MapPoints({ points, value, onPick, near }) {
  const [el, map, ready] = useMap(), marks = useRef({}), cb = useRef(onPick); cb.current = onPick;
  const here = near?.lat ? near : null, list = [...points].sort((a, b) => (here ? far(here, a) - far(here, b) : (b.city === near?.city) - (a.city === near?.city))).slice(0, 60);
  useEffect(() => { if (!ready) return; for (const p of points) { const m = L.marker(p, { icon: pin(false), title: p.name, alt: p.name }).addTo(map.current); m.on('click', () => cb.current(p.id)); marks.current[p.id] = m; } const show = here ? list.slice(0, 5) : points.filter((p) => p.city === near?.city); map.current.fitBounds((show.length ? show : points).map((p) => [p.lat, p.lng]), { padding: [40, 40], maxZoom: 15 }); }, [ready]);
  useEffect(() => { for (const [id, m] of Object.entries(marks.current)) m.setIcon(pin(Number(id) === value)); const p = points.find((x) => x.id === value); if (p && ready) map.current.panTo(p); }, [value, ready]);
  return <div className="grid gap-3 md:grid-cols-2"><div ref={el} role="application" aria-label="Teslimat noktaları haritası" className="h-72 w-full rounded-lg border border-line" /><div className="max-h-72 overflow-y-auto" role="radiogroup" aria-label="Teslimat noktaları">{list.map((p) => <label key={p.id} className={`mb-2 flex cursor-pointer gap-3 rounded-lg border-2 p-3 text-[15px] ${p.id === value ? 'border-pri bg-pale' : 'border-line'}`}><input type="radio" name="nokta" className="mt-1 size-4 accent-pri" checked={p.id === value} onChange={() => onPick(p.id)} /><span><b>{p.name}</b>{here && <span className="num text-soft"> {far(here, p).toFixed(1).replace('.', ',')} km</span>}<br />{p.address}, {p.district}/{p.city}{p.hours && <span className="block text-sm text-soft">{p.hours}</span>}</span></label>)}</div></div>;
}
