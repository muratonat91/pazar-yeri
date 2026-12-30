// Bildirimler: site ici + e-posta + SMS. Kapali kanala dusen mesaj "skipped" olur, siteyi durdurmaz.
import nodemailer from 'nodemailer';
import { db } from './db.js';
import { mod } from './settings.js';
import { Fail, phone as normPhone } from './lib.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
export const siteUrl = (hash = '') => { const a = mod('genel').adres; return a ? a + (hash ? `#${hash}` : '') : ''; };
const html = (subject, body, href) => `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#17252a"><h2 style="color:#0b5c5e">${esc(mod('genel').ad)}</h2><h3>${esc(subject)}</h3><p style="line-height:1.6;white-space:pre-line">${esc(body)}</p>${href ? `<p><a href="${esc(href)}" style="background:#0b5c5e;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none">Görüntüle</a></p>` : ''}</div>`;
export const smsOn = () => mod('netgsm').on || mod('smsapi').on;

async function sendMail({ recipient, subject, body }) {
  const c = mod('eposta');
  if (!c.sunucu || !c.gonderen) throw new Error('SMTP sunucusu ve gönderen girilmemiş');
  const [text, href] = body.split('\n@@');
  const t = nodemailer.createTransport({ host: c.sunucu, port: Number(c.port) || 587, secure: Number(c.port) === 465, requireTLS: Number(c.port) === 587, auth: c.kullanici ? { user: c.kullanici, pass: c.sifre } : undefined, connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 20000 });
  try { await t.sendMail({ from: c.gonderen, to: recipient, subject, text: href ? `${text}\n\n${href}` : text, html: html(subject, text, href) }); } finally { t.close(); }
}
const fill = (v, vars) => (typeof v === 'string' ? v.replace(/\{(telefon|mesaj)\}/g, (_, k) => vars[k]) : Array.isArray(v) ? v.map((x) => fill(x, vars)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x, vars)])) : v);
async function sendSms({ recipient, body }) {
  const n = mod('netgsm'), g = mod('smsapi'), no = `90${normPhone(recipient)}`;
  if (n.on) {
    const r = await fetch('https://api.netgsm.com.tr/sms/rest/v2/send', { method: 'POST', signal: AbortSignal.timeout(20000), headers: { 'Content-Type': 'application/json', Authorization: `Basic ${Buffer.from(`${n.kullanici}:${n.sifre}`).toString('base64')}` }, body: JSON.stringify({ msgheader: n.baslik, messages: [{ msg: body, no }], encoding: 'TR' }) });
    const j = await r.json().catch(() => ({}));
    if (j.code !== '00') throw new Error(`Netgsm: ${j.description || j.code || r.status}`);
    return;
  }
  if (!/^https:/i.test(g.url)) throw new Error('SMS API adresi https ile başlamalı');
  let tpl; try { tpl = JSON.parse(g.govde); } catch { throw new Error('Gönderilecek JSON hatalı'); }
  const r = await fetch(g.url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20000), headers: { 'Content-Type': 'application/json', ...(g.baslik ? { Authorization: g.baslik } : {}) }, body: JSON.stringify(fill(tpl, { telefon: no, mesaj: body })) });
  if (!r.ok) throw new Error(`SMS API: HTTP ${r.status} ${(await r.text()).slice(0, 150)}`);
}
export const sendNow = (m) => (m.channel === 'email' ? sendMail(m) : sendSms(m));
export const queue = (t, channel, recipient, subject, body, secret = false) => recipient && t.q('INSERT INTO outbox (channel, recipient, subject, body, secret) VALUES ($1,$2,$3,$4,$5)', [channel, recipient, subject, body, secret]);
export async function notify(t, userId, title, body, link = '', { mail = true, sms = false } = {}) {
  await t.q('INSERT INTO notifications (user_id, title, body, link) VALUES ($1,$2,$3,$4)', [userId, title, body, link]);
  if (!mail && !sms) return;
  const u = await t.one('SELECT email, phone FROM users WHERE id = $1', [userId]);
  if (mail) await queue(t, 'email', u.email, title, siteUrl(link) ? `${body}\n@@${siteUrl(link)}` : body);
  if (sms && smsOn()) await queue(t, 'sms', u.phone, title, `${title}. ${body}`.slice(0, 400));
}
export async function flushOutbox() {
  for (const m of await db.q("SELECT * FROM outbox WHERE status = 'queued' AND next_at <= now() ORDER BY id LIMIT 20")) {
    if (m.channel === 'email' ? !mod('eposta').on : !smsOn()) { await db.q("UPDATE outbox SET status = 'skipped', error = 'Kanal kapalı' WHERE id = $1", [m.id]); continue; }
    try { await sendNow(m); await db.q("UPDATE outbox SET status = 'sent', error = NULL, attempts = attempts + 1, body = CASE WHEN secret THEN '' ELSE body END WHERE id = $1", [m.id]); }
    catch (e) { await db.q("UPDATE outbox SET attempts = attempts + 1, error = $2, status = CASE WHEN attempts >= 3 THEN 'failed' ELSE 'queued' END, next_at = now() + interval '5 minutes' * (attempts + 1) WHERE id = $1", [m.id, e.message.slice(0, 300)]); }
  }
}
export async function testMessage(name, to) {
  if (name === 'eposta') return sendMail({ recipient: to, subject: 'Deneme e-postası', body: 'E-posta ayarlarınız çalışıyor.' });
  if (!mod(name).on) throw new Fail('Önce açıp kaydedin');
  return sendSms({ recipient: to, body: `${mod('genel').ad}: SMS ayarlariniz calisiyor.` });
}
