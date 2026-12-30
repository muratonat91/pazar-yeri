// Iki adimli dogrulama (RFC 6238). Gizli anahtar veritabaninda sifreli durur; ayni kod ikinci kez kullanilamaz.
import crypto from 'node:crypto';
import { db } from './db.js';
import { seal, str, unseal } from './lib.js';
const AB = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const newSecret = () => [...crypto.randomBytes(32)].map((b) => AB[b & 31]).join('');
const bytes = (s) => { let bits = ''; for (const c of s) bits += AB.indexOf(c).toString(2).padStart(5, '0'); return Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2))); };
export function codeAt(secret, step) {
  const m = Buffer.alloc(8); m.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', bytes(secret)).update(m).digest(), o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1000000).padStart(6, '0');
}
export function match(secret, value) { const v = str(value, 10).replace(/\s/g, ''), now = Math.floor(Date.now() / 30000); for (const s of [now, now - 1, now + 1]) if (v.length === 6 && codeAt(secret, s) === v) return s; return null; }
export const saveSecret = (userId, secret, step) => db.q('UPDATE users SET totp = $2, totp_step = $3 WHERE id = $1', [userId, seal(secret), step]);
export async function checkCode(user, value) {
  const step = match(unseal(user.totp), value); if (step === null) return false;
  return !!(await db.one('UPDATE users SET totp_step = $2 WHERE id = $1 AND totp_step < $2 RETURNING id', [user.id, step]));
}
