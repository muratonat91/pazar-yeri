// Satici/yonetici tarafindan girilen adresleri guvenle indirir: yalnizca https, ic ag yok, boyut ve sure siniri var
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';
import { Fail } from './lib.js';
const block = new net.BlockList();
for (const [a, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]]) block.addSubnet(a, n, 'ipv4');
for (const [a, n] of [['::', 127], ['64:ff9b::', 96], ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]]) block.addSubnet(a, n, 'ipv6');
const inner = (ip) => { const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1]; return v4 ? block.check(v4, 'ipv4') : /^::ffff:/i.test(ip) || block.check(ip, net.isIPv6(ip) ? 'ipv6' : 'ipv4'); };
const lookup = (host, opt, cb) => dns.lookup(host, { ...opt, all: true }, (e, list) => { if (e) return cb(e); if (!list.length || list.some((x) => inner(x.address))) return cb(new Fail('Bu adrese izin verilmiyor')); return opt.all ? cb(null, list) : cb(null, list[0].address, list[0].family); });
export function download(url, { max = 5e6, ms = 30000, hops = 3 } = {}) {
  return new Promise((done, no) => {
    const u = URL.canParse(url) ? new URL(url) : null;
    if (!u || u.protocol !== 'https:' || u.port || u.username || net.isIP(u.hostname.replace(/[[\]]/g, ''))) { no(new Fail('Adres https:// ile başlayan normal bir internet adresi olmalı')); return; }
    const req = https.get(u, { lookup, headers: { 'User-Agent': 'Mozilla/5.0 (compatible; urun-aktarim/1.0)' } }, (r) => {
      if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location) { r.resume(); clearTimeout(timer); if (!hops) no(new Fail('Adres çok fazla yönlendiriyor')); else download(new URL(r.headers.location, u).href, { max, ms, hops: hops - 1 }).then(done, no); return; }
      if (r.statusCode !== 200) { r.resume(); clearTimeout(timer); no(new Fail(`Adres yanıt vermedi (HTTP ${r.statusCode})`)); return; }
      const parts = []; let n = 0;
      r.on('data', (d) => { n += d.length; if (n > max) { req.destroy(new Fail('Dosya çok büyük')); return; } parts.push(d); });
      r.on('end', () => { clearTimeout(timer); done(Buffer.concat(parts)); }); r.on('error', no);
    });
    const timer = setTimeout(() => req.destroy(new Fail('Adres zamanında yanıt vermedi')), ms);
    req.on('error', (e) => { clearTimeout(timer); no(e instanceof Fail ? e : new Fail(`Adrese ulaşılamadı (${e.code || 'hata'})`)); });
  });
}
