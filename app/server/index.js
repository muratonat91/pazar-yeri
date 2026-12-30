import { readFileSync } from 'node:fs';
import express from 'express';
import { db, migrate } from './db.js';
import { Fail, ip, loadUser } from './lib.js';
import { feature, loadSettings, look, mod } from './settings.js';
import { flushOutbox, siteUrl } from './messaging.js';
import { expireOrders, makePayouts, runRefunds, trackPackages } from './orders.js';
import { seedBase } from './seed.js';
import { guvenlik } from './guvenlik/index.js';
import auth from './routes/auth.js';
import shop from './routes/shop.js';
import account from './routes/account.js';
import checkout from './routes/checkout.js';
import seller from './routes/seller.js';
import admin from './routes/admin.js';
import social from './routes/social.js';
import extra from './routes/extra.js';
import { runFeeds } from './feedimport.js';
import { loadRates, runBuybox } from './market.js';

const { PORT = 5100, FACTORY_ANALYTICS_URL, PROJECT_CODE } = process.env;
await migrate(); await loadSettings(); await seedBase();

const app = express();
guvenlik(app, { istek: 1500, yazma: 400, json: { '/api/upload': '3mb' }, formKabul: ['/api/odeme/donus', '/api/auth/apple/donus'] }); // rotalardan once kalmali
app.get('/api/health', async (_req, res) => { await db.one('SELECT 1'); res.json({ ok: true, db: 'postgres' }); });
app.use('/api', loadUser);
app.use('/api/auth', auth);
app.use('/api/auth', social);
app.use('/api/admin', admin);
app.use('/api', (req, _res, next) => next(feature('bakim') && req.user?.role !== 'admin' && !/^\/(config|img|odeme|manifest)/.test(req.path) ? new Fail('Sitemiz kısa süreliğine bakımda', 503) : undefined));
app.use('/api', extra);
app.use('/api/account', account);
app.use('/api/seller', seller);
app.use('/api', checkout);
app.use('/api', shop);
app.use('/api', (_req, _res, next) => next(new Fail('Bulunamadı', 404)));
app.use((req, _res, next) => {
  if (FACTORY_ANALYTICS_URL && req.method === 'GET' && req.path === '/' && !/HealthCheck|HeadlessChrome/.test(req.get('user-agent') || ''))
    fetch(FACTORY_ANALYTICS_URL, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Real-IP': ip(req), 'User-Agent': req.get('user-agent') || '' }, body: JSON.stringify({ project_code: PROJECT_CODE }) }).catch(() => {});
  next();
});
// Baslik, aciklama, simge ve paylasim resmi panelden degisir; arama motorlari icin sayfaya sunucuda yazilir
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
let html = ''; const page = () => { html ||= readFileSync('dist/index.html', 'utf8');
  const l = look(), title = esc(l.title || mod('genel').ad), text = esc(l.description || mod('genel').slogan);
  return html.replace(/<title>.*?<\/title>/, () => `<title>${title}</title><meta property="og:title" content="${title}" /><meta property="og:description" content="${text}" />${l.share && siteUrl() ? `<meta property="og:image" content="${esc(siteUrl() + l.share)}" />` : ''}`)
    .replace(/(<meta name="description" content=")[^"]*/, (_, a) => a + text).replace(/(<meta name="theme-color" content=")[^"]*/, (_, a) => a + l.color).replace(/<link rel="icon"[^>]*>/, (x) => (l.icon ? `<link rel="icon" href="${esc(l.icon)}" />` : x)); };
app.use(express.static('dist', { index: false }));
app.use((req, res) => { if (/^admin\./.test(req.hostname)) res.set({ 'X-Robots-Tag': 'noindex', 'X-Frame-Options': 'DENY' }); res.set('Cache-Control', 'no-cache').type('html').send(page()); });
app.use((err, _req, res, _next) => {
  if (!(err instanceof Fail) && !(err.status < 500)) console.error(err);
  res.status(err.status || 500).json({ error: err instanceof Fail ? err.message : err.status < 500 ? 'Geçersiz istek' : 'Sunucu hatası' });
});
app.listen(Number(PORT), '127.0.0.1', () => console.log(`dinleniyor 127.0.0.1:${PORT}`));

const every = (sec, fn) => { let busy = false; setInterval(async () => { if (busy) return; busy = true; try { await fn(); } catch (e) { console.error(fn.name, e.message); } busy = false; }, sec * 1000); };
every(10, flushOutbox); every(20, runRefunds); every(60, expireOrders); every(300, trackPackages); every(3600, makePayouts); every(60, runBuybox); every(60, runFeeds); every(600, loadRates);
loadRates().catch((e) => console.error('kur', e.message)); runBuybox().catch((e) => console.error('buybox', e.message));
every(3600, async function clean() { await db.q('DELETE FROM sessions WHERE expires_at < now()'); await db.q('DELETE FROM tokens WHERE expires_at < now()'); await db.q("DELETE FROM outbox WHERE created_at < now() - interval '60 days'"); await db.q("DELETE FROM logins WHERE created_at < now() - interval '180 days'"); await db.q("DELETE FROM searches WHERE day < now() - interval '400 days'"); await db.q("DELETE FROM visitors WHERE day < now() - interval '800 days'"); });
