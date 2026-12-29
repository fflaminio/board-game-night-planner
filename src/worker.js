// Game Grid: API on Cloudflare Workers. Static files come from ./public, only /api/* reaches this code.
// Bindings: DB (D1), ASSETS, WALL_URL (public Board Game Wall),
// ADMIN_PASSWORD, ORGANIZER_EMAIL (told about new players), MAIL_URL and MAIL_KEY (secrets; the last two reach the script in ./mail that sends from Gmail).
//
// Player passwords never leave the browser: it sends a key stretched with PBKDF2, and only
// a salted hash of that key is stored. The stretching stays off the server because the free
// plan allows 10 ms of CPU per request.

const USER_TTL = 180 * 86400;
const ADMIN_TTL = 12 * 3600;
const MAX_USERS = 200;
const LINK_TTL = 86400;
const MAX_MAILS = 90; // a day: Gmail stops at 100

const enc = new TextEncoder();
const now = () => Math.floor(Date.now() / 1000);
const hex = (bytes) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha = async (text) => hex(await crypto.subtle.digest('SHA-256', enc.encode(text)));

class Fail extends Error {
  constructor(status, code) { super(code); this.status = status; }
}

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});

// Both sides are fixed-length digests, compared without stopping at the first difference.
function same(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

// ---------- tokens ----------

// Changing ADMIN_PASSWORD signs everybody out.
async function sign(env, text) {
  const key = await crypto.subtle.importKey('raw', enc.encode(await sha(`token:${env.ADMIN_PASSWORD}`)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(text)));
}

async function makeToken(env, who, ttl) {
  const text = `${who}.${now() + ttl}`;
  return `${text}.${await sign(env, text)}`;
}

async function whoIs(request, env) {
  const m = (request.headers.get('authorization') || '').match(/^Bearer ((admin|u\d+-[0-9a-f]{8})\.(\d+))\.([0-9a-f]{64})$/);
  if (!m || Number(m[3]) <= now() || !same(await sign(env, m[1]), m[4])) throw new Fail(401, 'login_required');
  return m[2];
}

async function needAdmin(request, env) {
  if ((await whoIs(request, env)) !== 'admin') throw new Fail(403, 'admin_only');
}

// The token carries the start of the salt, so a password reset also ends old sessions.
async function needUser(request, env) {
  const m = (await whoIs(request, env)).match(/^u(\d+)-(\w+)$/);
  const u = m && await env.DB.prepare('SELECT id, name, salt FROM users WHERE id = ? AND hash IS NOT NULL').bind(Number(m[1])).first();
  if (!u || !u.salt.startsWith(m[2])) throw new Fail(401, 'login_required');
  return u;
}

// ---------- attempts ----------

async function guard(env, who, limit, window) {
  const r = await env.DB.prepare('SELECT COUNT(*) AS n FROM attempts WHERE who = ? AND at > ?').bind(who, now() - window).first();
  if (r.n >= limit) throw new Fail(429, 'locked');
}
const note = (env, who) => env.DB.batch([
  env.DB.prepare('DELETE FROM attempts WHERE at < ?').bind(now() - 86400),
  env.DB.prepare('INSERT INTO attempts (who, at) VALUES (?, ?)').bind(who, now()),
]);

// ---------- input ----------

async function body(request) {
  if (!(request.headers.get('content-type') || '').includes('application/json')) throw new Fail(400, 'bad_request');
  const text = await request.text();
  if (text.length > 12000) throw new Fail(413, 'too_large');
  let b = null;
  try { b = JSON.parse(text); } catch { /* handled below */ }
  if (!b || typeof b !== 'object') throw new Fail(400, 'bad_request');
  return b;
}
const need = (ok) => { if (!ok) throw new Fail(400, 'bad_request'); };
const isId = (n) => Number.isInteger(n) && n > 0;

function realDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
const isTime = (s) => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

function slot(b) {
  need(isTime(b.start) && isTime(b.end) && b.start !== b.end);
  const title = String(b.title ?? '').trim().replace(/\s+/g, ' ');
  need(title.length <= 60);
  return [b.start, b.end, title];
}

function emailOf(s) {
  const email = String(s ?? '').trim();
  if (email.length > 254 || !/^[^\s@<>"(),:;\\[\]]+@[^\s@<>"(),:;\\[\]]+\.[^\s@<>"(),:;\\[\].]{2,}$/.test(email)) throw new Fail(400, 'bad_email');
  return email;
}

// ---------- mail ----------

const html = (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// True only when Gmail took the message.
async function sendMail(env, to, subject, text, url, label) {
  if (!env.MAIL_URL || !env.MAIL_KEY) return false;
  try {
    await guard(env, 'mail', MAX_MAILS, 86400);
    const r = await fetch(env.MAIL_URL, {
      method: 'POST',
      signal: AbortSignal.timeout(20000),
      body: JSON.stringify({
        key: env.MAIL_KEY, to, subject, text: `${text}\n\n${label}: ${url}`,
        html: `<p>${html(text).replace(/\n/g, '<br>')}</p><p><a href="${html(url)}" style="display:inline-block;padding:12px 20px;border-radius:8px;background:#0f6f86;color:#ffffff;text-decoration:none;font-weight:bold">${html(label)}</a></p>`,
      }),
    });
    const { ok } = await r.json();
    if (ok) await note(env, 'mail');
    return ok === true;
  } catch (e) { console.error('mail', e.message); return false; }
}

const newLink = async () => { const token = hex(crypto.getRandomValues(new Uint8Array(32))); return { token, hash: await sha(token) }; };

// ---------- players ----------

function playerName(s) {
  const name = String(s ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ');
  need(name.length >= 2 && name.length <= 24 && !/[\u0000-\u001f<>]/.test(name));
  return name;
}

async function enter(request, env) {
  const b = await body(request);
  const name = playerName(b.name);
  need(/^[0-9a-f]{64}$/.test(b.key));
  const nameKey = name.toLowerCase();
  const ip = request.headers.get('cf-connecting-ip') || 'local';
  const u = await env.DB.prepare('SELECT * FROM users WHERE name_key = ?').bind(nameKey).first();

  if (!u) throw new Fail(404, 'unknown_name');
  const who = `u:${ip}:${nameKey}`;
  await guard(env, who, 8, 900);
  if (!same(await sha(`${u.salt}:${b.key}`), u.hash)) {
    await note(env, who);
    throw new Fail(401, 'wrong_password');
  }
  if (u.asked) await env.DB.prepare('UPDATE users SET asked = NULL WHERE id = ?').bind(u.id).run();
  return json({ name: u.name, token: await makeToken(env, `u${u.id}-${u.salt.slice(0, 8)}`, USER_TTL) });
}

// The login menu.
async function names(env) {
  const r = await env.DB.prepare('SELECT name FROM users ORDER BY name_key').all();
  return json({ names: r.results.map((u) => u.name) });
}

// The player exists only once the link sent by mail is opened.
async function register(request, env) {
  const b = await body(request);
  const name = playerName(b.name), nameKey = name.toLowerCase(), email = emailOf(b.email);
  need(/^[0-9a-f]{64}$/.test(b.key));
  const who = [`r:${request.headers.get('cf-connecting-ip') || 'local'}`, `r:${email.toLowerCase()}`];
  await guard(env, who[0], 20, 3600);
  await guard(env, who[1], 5, 3600);
  const [taken, n] = (await env.DB.batch([
    env.DB.prepare('SELECT id FROM users WHERE name_key = ?').bind(nameKey),
    env.DB.prepare('SELECT COUNT(*) AS n FROM users'),
    env.DB.prepare('DELETE FROM signups WHERE exp < ?').bind(now()),
  ])).map((r) => r.results[0]);
  if (taken) throw new Fail(409, 'name_taken');
  if (n.n >= MAX_USERS) throw new Fail(403, 'full');
  for (const w of who) await note(env, w);
  const { token, hash } = await newLink();
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
  await env.DB.prepare('INSERT INTO signups (link, name, name_key, email, salt, hash, exp) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(hash, name, nameKey, email, salt, await sha(`${salt}:${b.key}`), now() + LINK_TTL).run();
  const sent = await sendMail(env, email, 'Game Grid: conferma la tua mail', `Ciao ${name},\nconferma la tua mail per entrare nella griglia dei Board Gamers. Il link vale 24 ore.\nSe non ti sei registrato tu, ignora questo messaggio.`, `${new URL(request.url).origin}/#verify=${token}`, 'Conferma ed entra');
  if (!sent) throw new Fail(502, 'mail_down');
  return json({ ok: true });
}

async function verify(request, env, ctx) {
  const { token } = await body(request);
  need(/^[0-9a-f]{64}$/.test(token));
  const s = await env.DB.prepare('DELETE FROM signups WHERE link = ? AND exp > ? RETURNING *').bind(await sha(token), now()).first();
  if (!s) throw new Fail(410, 'bad_link');
  const u = await env.DB.prepare('INSERT INTO users (name, name_key, salt, hash, email) VALUES (?, ?, ?, ?, ?) ON CONFLICT (name_key) DO NOTHING RETURNING id').bind(s.name, s.name_key, s.salt, s.hash, s.email).first();
  if (!u) throw new Fail(409, 'name_taken');
  if (env.ORGANIZER_EMAIL) ctx.waitUntil(sendMail(env, env.ORGANIZER_EMAIL, `Game Grid: si è registrato ${s.name}`, `Nuovo giocatore: ${s.name}\nMail: ${s.email}`, `${new URL(request.url).origin}/#admin`, 'Apri l’area admin'));
  return json({ name: s.name, token: await makeToken(env, `u${u.id}-${s.salt.slice(0, 8)}`, USER_TTL) });
}

// Sends the link by mail. Without a mail the player is flagged for the admin. The current password keeps working.
async function forgot(request, env) {
  const nameKey = playerName((await body(request)).name).toLowerCase();
  const who = `f:${request.headers.get('cf-connecting-ip') || 'local'}`;
  await guard(env, who, 10, 900);
  await note(env, who);
  const u = await env.DB.prepare('SELECT id, name, email FROM users WHERE name_key = ?').bind(nameKey).first();
  if (!u) throw new Fail(404, 'unknown_name');
  if (u.email) {
    await guard(env, `m:${u.id}`, 4, 3600);
    await note(env, `m:${u.id}`);
    const { token, hash } = await newLink();
    if (await sendMail(env, u.email, 'Game Grid: scegli una nuova password', `Ciao ${u.name},\nda qui scegli la nuova password. Il link vale 24 ore e funziona una volta sola.\nSe non l’hai chiesto tu, ignora questo messaggio: la password attuale resta valida.`, `${new URL(request.url).origin}/#reset=${token}`, 'Scegli la nuova password')) {
      await env.DB.prepare('UPDATE users SET reset_hash = ?, reset_exp = ? WHERE id = ?').bind(hash, now() + LINK_TTL, u.id).run();
      return json({ sent: true });
    }
  }
  await env.DB.prepare('UPDATE users SET asked = ? WHERE id = ?').bind(now(), u.id).run();
  return json({ sent: false });
}

// The one-time link, from the mail or from the admin. Without a key it only tells whose link it is.
async function reset(request, env) {
  const b = await body(request);
  need(/^[0-9a-f]{64}$/.test(b.token) && (b.key === undefined || /^[0-9a-f]{64}$/.test(b.key)));
  const link = await sha(b.token);
  if (b.key === undefined) {
    const u = await env.DB.prepare('SELECT name FROM users WHERE reset_hash = ? AND reset_exp > ?').bind(link, now()).first();
    if (!u) throw new Fail(410, 'bad_link');
    return json({ name: u.name });
  }
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
  const u = await env.DB.prepare('UPDATE users SET salt = ?, hash = ?, asked = NULL, reset_hash = NULL, reset_exp = NULL WHERE reset_hash = ? AND reset_exp > ? RETURNING id, name, name_key')
    .bind(salt, await sha(`${salt}:${b.key}`), link, now()).first();
  if (!u) throw new Fail(410, 'bad_link');
  await env.DB.prepare('DELETE FROM attempts WHERE who = ?').bind(`u:${request.headers.get('cf-connecting-ip') || 'local'}:${u.name_key}`).run();
  return json({ name: u.name, token: await makeToken(env, `u${u.id}-${salt.slice(0, 8)}`, USER_TTL) });
}

async function resetLink(request, env) {
  const { id } = await body(request);
  need(isId(id));
  const { token, hash } = await newLink();
  const u = await env.DB.prepare('UPDATE users SET reset_hash = ?, reset_exp = ? WHERE id = ? RETURNING name').bind(hash, now() + LINK_TTL, id).first();
  if (!u) throw new Fail(404, 'unknown_name');
  return json({ name: u.name, token });
}

async function state(env, me) {
  // One day of margin: the browser hides past days with its own local date.
  const from = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
  const [events, attend, votes, games, notes] = await env.DB.batch([
    me ? env.DB.prepare('SELECT id, date, start, end, title, published, confirmed, place FROM events WHERE published = 1 AND date >= ? ORDER BY date, start').bind(from)
      : env.DB.prepare('SELECT id, date, start, end, title, published, confirmed, place FROM events ORDER BY date, start'),
    env.DB.prepare('SELECT a.event_id AS e, a.user_id AS u, a.going AS g, u.name AS n FROM attend a JOIN users u ON u.id = a.user_id JOIN events e ON e.id = a.event_id WHERE e.date >= ? ORDER BY u.name_key').bind(me ? from : '0'),
    // Only people who are coming count in the ranking.
    env.DB.prepare('SELECT v.event_id AS e, v.game_id AS g, u.id AS u, u.name AS n FROM votes v JOIN attend a ON a.event_id = v.event_id AND a.user_id = v.user_id AND a.going = 1 JOIN users u ON u.id = v.user_id JOIN games g ON g.id = v.game_id JOIN events e ON e.id = v.event_id WHERE e.date >= ? ORDER BY u.name_key').bind(me ? from : '0'),
    env.DB.prepare('SELECT id, title, thumb, info, listed FROM games ORDER BY title COLLATE NOCASE'),
    env.DB.prepare('SELECT date, text FROM notes WHERE date >= ? ORDER BY date').bind(from),
  ]);
  const map = new Map(events.results.map((e) => [e.id, { ...e, published: !!e.published, confirmed: !!e.confirmed, mine: null, yes: [], no: [], votes: {} }]));
  for (const a of attend.results) {
    const e = map.get(a.e);
    if (!e) continue;
    (a.g ? e.yes : e.no).push(a.n);
    if (me && a.u === me.id) e.mine = !!a.g;
  }
  for (const v of votes.results) {
    const e = map.get(v.e);
    if (e) (e.votes[v.g] ??= []).push(v.n);
  }
  return {
    me: me ? me.name : null,
    wall: env.WALL_URL,
    events: [...map.values()],
    notes: notes.results,
    games: games.results.map((g) => ({ ...g, listed: !!g.listed, thumb: `${env.WALL_URL}/${g.thumb}`, url: `${env.WALL_URL}/#game-${g.id}` })),
  };
}

// Any game of the wall can be voted: the ones outside the admin's list are kept with listed = 0.
async function saveGame(env, id, listed) {
  const g = (await wall(env)).find((x) => x.id === id);
  if (!g) throw new Fail(404, 'no_game');
  await env.DB.prepare('INSERT INTO games (id, title, thumb, info, listed) VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET title = excluded.title, thumb = excluded.thumb, info = excluded.info, listed = MAX(listed, excluded.listed)')
    .bind(g.id, g.title, g.thumb, g.info, listed).run();
}

const openEvent = (env, id) => env.DB.prepare('SELECT id FROM events WHERE id = ? AND published = 1').bind(id).first();

async function attend(request, env) {
  const me = await needUser(request, env);
  const b = await body(request);
  need(isId(b.event) && typeof b.going === 'boolean');
  if (!(await openEvent(env, b.event))) throw new Fail(404, 'no_event');
  await env.DB.prepare('INSERT INTO attend (event_id, user_id, going) VALUES (?, ?, ?) ON CONFLICT (event_id, user_id) DO UPDATE SET going = excluded.going')
    .bind(b.event, me.id, b.going ? 1 : 0).run();
  return json(await state(env, me));
}

async function vote(request, env) {
  const me = await needUser(request, env);
  const b = await body(request);
  need(isId(b.event) && isId(b.game) && typeof b.on === 'boolean');
  if (!b.on) {
    await env.DB.prepare('DELETE FROM votes WHERE event_id = ? AND user_id = ? AND game_id = ?').bind(b.event, me.id, b.game).run();
    return json(await state(env, me));
  }
  if (!(await openEvent(env, b.event))) throw new Fail(404, 'no_event');
  const [going, known] = await env.DB.batch([
    env.DB.prepare('SELECT 1 AS ok FROM attend WHERE event_id = ? AND user_id = ? AND going = 1').bind(b.event, me.id),
    env.DB.prepare('SELECT 1 AS ok FROM games WHERE id = ?').bind(b.game),
  ]);
  if (!going.results.length) throw new Fail(409, 'not_going');
  if (!known.results.length) await saveGame(env, b.game, 0);
  await env.DB.prepare('INSERT OR IGNORE INTO votes (event_id, user_id, game_id) VALUES (?, ?, ?)').bind(b.event, me.id, b.game).run();
  return json(await state(env, me));
}

// ---------- admin ----------

async function adminLogin(request, env) {
  const ip = request.headers.get('cf-connecting-ip') || 'local';
  await guard(env, `a:${ip}`, 5, 900);
  const b = await body(request);
  if (typeof b.password !== 'string' || b.password.length > 100 || !same(await sha(b.password), await sha(env.ADMIN_PASSWORD))) {
    await note(env, `a:${ip}`);
    throw new Fail(401, 'wrong_password');
  }
  return json({ token: await makeToken(env, 'admin', ADMIN_TTL) });
}

async function adminState(env) {
  const users = await env.DB.prepare('SELECT u.id, u.name, u.email, u.asked IS NOT NULL AS asked FROM users u ORDER BY u.asked IS NULL, u.name_key').all();
  return { ...(await state(env, null)), users: users.results.map((u) => ({ ...u, asked: !!u.asked })) };
}

// Favorites are marked on the Board Game Wall. Without them the catalog still works.
async function favorites(env) {
  try {
    const r = await fetch(`${env.WALL_URL}/api/state`);
    return new Set(r.ok ? (await r.json()).favorites : []);
  } catch { return new Set(); }
}

// Games kept here follow the wall: new titles, covers and data. A game that left the wall is no longer proposed; its votes stay.
async function sync(env, games) {
  if (!games.length) return;
  const live = new Map(games.map((g) => [g.id, g]));
  const { results } = await env.DB.prepare('SELECT id, title, thumb, info, listed FROM games').all();
  const jobs = results.flatMap((o) => {
    const g = live.get(o.id);
    if (!g) return o.listed ? [env.DB.prepare('UPDATE games SET listed = 0 WHERE id = ?').bind(o.id)] : [];
    return g.title === o.title && g.thumb === o.thumb && g.info === o.info ? [] : [env.DB.prepare('UPDATE games SET title = ?, thumb = ?, info = ? WHERE id = ?').bind(g.title, g.thumb, g.info, o.id)];
  });
  if (jobs.length) await env.DB.batch(jobs);
}

let wallCache = null;
async function wall(env) {
  if (!wallCache || wallCache.until < now()) {
    const [r, fav] = await Promise.all([fetch(`${env.WALL_URL}/catalog.json`), favorites(env)]);
    if (!r.ok) throw new Fail(502, 'wall_down');
    const { games } = await r.json();
    wallCache = {
      until: now() + 60,
      games: games.filter((g) => isId(g.id) && g.title && g.thumb).map((g) => ({
        id: g.id,
        title: g.title,
        thumb: g.thumb,
        info: [g.players && `${g.players.text} giocatori`, g.playingTime && `${g.playingTime.text} min`].filter(Boolean).join(', '),
        kind: g.type === 'base' ? 'base' : 'expansion',
        fav: fav.has(g.id),
      })),
    };
    await sync(env, wallCache.games);
  }
  return wallCache.games;
}

const placeOf = (s) => {
  need(typeof s === 'string');
  const place = s.trim().replace(/\s+/g, ' ');
  need(place.length <= 120);
  return place;
};

const admin = {
  // Confirming a session deletes the others of that day, with their answers and votes.
  async confirm(b, env) {
    need(isId(b.id));
    const place = placeOf(b.place);
    const e = await env.DB.prepare('SELECT date, confirmed FROM events WHERE id = ? AND published = 1').bind(b.id).first();
    if (!e) throw new Fail(404, 'no_event');
    if (e.confirmed) throw new Fail(409, 'already_confirmed');
    await env.DB.batch([
      ...['votes', 'attend'].map((t) => env.DB.prepare(`DELETE FROM ${t} WHERE event_id IN (SELECT id FROM events WHERE date = ? AND id <> ?)`).bind(e.date, b.id)),
      env.DB.prepare('DELETE FROM events WHERE date = ? AND id <> ?').bind(e.date, b.id),
      env.DB.prepare('UPDATE events SET confirmed = 1, place = ? WHERE id = ?').bind(place, b.id),
    ]);
  },
  async place(b, env) {
    need(isId(b.id));
    const r = await env.DB.prepare('UPDATE events SET place = ? WHERE id = ? AND confirmed = 1 RETURNING id').bind(placeOf(b.place), b.id).first();
    if (!r) throw new Fail(404, 'no_event');
  },
  async unconfirm(b, env) {
    need(isId(b.id));
    await env.DB.prepare("UPDATE events SET confirmed = 0, place = '' WHERE id = ?").bind(b.id).run();
  },
  async add(b, env) {
    need(Array.isArray(b.items) && b.items.length > 0 && b.items.length <= 100);
    const rows = new Map();
    for (const it of b.items) {
      need(it && realDate(it.date));
      const row = [it.date, ...slot({ ...it, title: b.title })];
      rows.set(row.slice(0, 3).join(' '), row);
    }
    await env.DB.batch([...rows.values()].map((row) => env.DB.prepare('INSERT INTO events (date, start, end, title) VALUES (?, ?, ?, ?)').bind(...row)));
  },
  async edit(b, env) {
    need(isId(b.id) && realDate(b.date));
    const r = await env.DB.prepare('UPDATE events SET date = ?, start = ?, end = ?, title = ? WHERE id = ? RETURNING id').bind(b.date, ...slot(b), b.id).first();
    if (!r) throw new Fail(404, 'no_event');
  },
  async remove(b, env) {
    need(isId(b.id));
    await env.DB.batch(['votes WHERE event_id', 'attend WHERE event_id', 'events WHERE id'].map((t) => env.DB.prepare(`DELETE FROM ${t} = ?`).bind(b.id)));
  },
  async note(b, env) {
    need(realDate(b.date) && typeof b.text === 'string');
    const text = b.text.trim().replace(/\s+/g, ' ');
    need(text.length <= 120);
    if (!text) return env.DB.prepare('DELETE FROM notes WHERE date = ?').bind(b.date).run();
    return env.DB.prepare('INSERT INTO notes (date, text) VALUES (?, ?) ON CONFLICT (date) DO UPDATE SET text = excluded.text').bind(b.date, text).run();
  },
  async publish(b, env) {
    await env.DB.prepare('UPDATE events SET published = 1 WHERE published = 0').run();
  },
  async game(b, env) {
    need(isId(b.id) && typeof b.on === 'boolean');
    if (b.on) await saveGame(env, b.id, 1);
    else await env.DB.prepare('UPDATE games SET listed = 0 WHERE id = ?').bind(b.id).run(); // votes already given stay
  },
  async email(b, env) {
    need(isId(b.id) && typeof b.email === 'string');
    await env.DB.prepare('UPDATE users SET email = ? WHERE id = ?').bind(b.email.trim() ? emailOf(b.email) : null, b.id).run();
  },
  async kick(b, env) {
    need(isId(b.id));
    await env.DB.batch(['votes WHERE user_id', 'attend WHERE user_id', 'users WHERE id'].map((t) => env.DB.prepare(`DELETE FROM ${t} = ?`).bind(b.id)));
  },
};

export default {
  async fetch(request, bindings, ctx) {
    // The secret works with its name in capitals or in lower case.
    const env = { ...bindings, ADMIN_PASSWORD: bindings.ADMIN_PASSWORD || bindings.admin_password };
    const path = new URL(request.url).pathname;
    const route = `${request.method} ${path}`;
    try {
      if (!env.ADMIN_PASSWORD) throw new Fail(503, 'not_configured');
      if (route === 'POST /api/enter') return await enter(request, env);
      if (route === 'GET /api/names') return await names(env);
      if (route === 'POST /api/register') return await register(request, env);
      if (route === 'POST /api/verify') return await verify(request, env, ctx);
      if (route === 'POST /api/forgot') return await forgot(request, env);
      if (route === 'POST /api/reset') return await reset(request, env);
      if (route === 'GET /api/state' || route === 'GET /api/admin/state') ctx.waitUntil(wall(env).catch((e) => console.error('wall', e.message))); // read again at most once a minute
      if (route === 'GET /api/state') return json(await state(env, await needUser(request, env)));
      if (route === 'GET /api/wall') {
        await needUser(request, env);
        return json({ wall: env.WALL_URL, games: await wall(env) });
      }
      if (route === 'POST /api/attend') return await attend(request, env);
      if (route === 'POST /api/vote') return await vote(request, env);
      if (route === 'POST /api/admin/login') return await adminLogin(request, env);
      if (path.startsWith('/api/admin/')) {
        await needAdmin(request, env);
        if (route === 'POST /api/admin/link') return await resetLink(request, env);
        if (route === 'GET /api/admin/state') return json(await adminState(env));
        if (route === 'GET /api/admin/wall') return json({ wall: env.WALL_URL, games: await wall(env) });
        const name = path.slice('/api/admin/'.length);
        if (request.method === 'POST' && Object.hasOwn(admin, name)) {
          await admin[name](await body(request), env);
          return json(await adminState(env));
        }
      }
      throw new Fail(404, 'not_found');
    } catch (e) {
      if (e instanceof Fail) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: 'server_error' }, 500);
    }
  },
};
