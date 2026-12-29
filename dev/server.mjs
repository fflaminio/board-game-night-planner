// Local copy of the site: same worker code, with SQLite in place of D1. Needs Node 22.5 or later.
// The database is in memory, so every start is clean. Local admin password: "griglia".
import { createServer } from 'node:http';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import worker from '../src/worker.js';
import { wallFile } from './wall.mjs';

const root = new URL('..', import.meta.url);
const db = new DatabaseSync(':memory:');
for (const f of readdirSync(new URL('migrations/', root)).sort()) db.exec(readFileSync(new URL(`migrations/${f}`, root), 'utf8'));
const stmt = (sql, args = []) => ({
  bind: (...a) => stmt(sql, a),
  async all() { return { results: db.prepare(sql).all(...args).map((r) => ({ ...r })) }; },
  async first() { return (await this.all()).results[0] ?? null; },
  async run() { return this.all(); },
});
const DB = {
  prepare: (sql) => stmt(sql),
  async batch(list) { const out = []; for (const s of list) out.push(await s.all()); return out; },
};
const port = Number(process.env.PORT ?? 8791);
export const mails = []; // what the Gmail script would send
export const env = { DB, MAIL_URL: `http://127.0.0.1:${port}/mail`, MAIL_KEY: 'locale', ORGANIZER_EMAIL: 'organizer@example.com', ADMIN_PASSWORD: 'griglia', WALL_URL: `http://127.0.0.1:${port}/wall` };
const types = { html: 'text/html; charset=utf-8', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', png: 'image/png' };

export const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);
  const chunks = [];
  for await (const c of req) chunks.push(c);
  if (url.pathname === '/mail') {
    const m = JSON.parse(Buffer.concat(chunks)), ok = m.key === 'locale';
    if (ok) { mails.push(m); console.log(`Mail a ${m.to}: ${m.text}\n`); }
    return res.end(JSON.stringify({ ok }));
  }
  if (url.pathname.startsWith('/wall/')) {
    const f = wallFile(url.pathname.slice(5));
    res.writeHead(f ? 200 : 404, f ? { 'content-type': f[0] } : {});
    return res.end(f?.[1]);
  }
  if (url.pathname.startsWith('/api/')) {
    const r = await worker.fetch(new Request(url, { method: req.method, headers: req.headers, body: chunks.length ? Buffer.concat(chunks) : undefined }), env, { waitUntil() {} });
    res.writeHead(r.status, Object.fromEntries(r.headers));
    return res.end(await r.text());
  }
  const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
  const file = new URL(`public/${name}`, root);
  if (!/^[\w.-]+$/.test(name) || !existsSync(file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': types[name.split('.').pop()] || 'text/plain', 'cache-control': 'no-store' });
  res.end(readFileSync(file));
});
server.listen(port, '127.0.0.1');
