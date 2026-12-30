import { readFileSync } from 'node:fs';
import pg from 'pg';

pg.types.setTypeParser(20, Number); // COUNT/SUM sonuclari sayi olsun
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 8, statement_timeout: 60000 });
pool.on('error', (e) => console.error('pg', e.message));
// extended: tek cagrida ikinci bir SQL komutu calisamaz
const run = (c, text, values) => c.query({ text, values, queryMode: 'extended' });
const api = (c) => ({
  q: async (sql, p = []) => (await run(c, sql, p)).rows,
  one: async (sql, p = []) => (await run(c, sql, p)).rows[0],
});
export const db = api(pool);
export async function tx(fn) {
  const c = await pool.connect();
  try { await c.query('BEGIN'); const r = await fn(api(c)); await c.query('COMMIT'); return r; }
  catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; }
  finally { c.release(); }
}
export const migrate = () => pool.query(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
