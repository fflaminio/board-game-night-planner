// Game Grid: the page. Players see the agenda, #admin opens the control room.
const $ = (s, r = document) => r.querySelector(s);
const app = $('#app'), dlg = $('#dlg'), toastBox = $('#toast');
const h = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const icon = (n) => `<svg class="i" aria-hidden="true"><use href="#i-${n}"/></svg>`;

const store = {
  get(k) { try { return localStorage.getItem(`gg-${k}`); } catch { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem(`gg-${k}`) : localStorage.setItem(`gg-${k}`, v); } catch { /* private mode */ } },
};

// ---------- dates ----------
const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const date = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const plus = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const fmt = (d, o) => new Intl.DateTimeFormat('it-IT', o).format(d);
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const longDay = (s) => cap(fmt(date(s), { weekday: 'long', day: 'numeric', month: 'long' }));
const mins = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const today = () => iso(new Date());

// ---------- server ----------
const words = {
  wrong_password: 'Password sbagliata.', locked: 'Troppi tentativi: riprova tra 15 minuti.',
  name_taken: 'Questo nick è già preso. Se sei tu, entra con la tua password.', full: 'Non ci sono più posti: avvisa chi organizza.',
  already_confirmed: 'Questa sessione è già confermata.', no_event: 'Questo incontro non c’è più.', not_going: 'Per votare un gioco devi prima dire che ci sei.',
  no_game: 'Questo gioco non è più nel Board Game Wall.', wall_down: 'Il Board Game Wall non risponde. Riprova tra poco.', not_configured: 'Manca la password admin nelle impostazioni di Cloudflare.',
  unknown_name: 'Questo giocatore non c’è più: registrati di nuovo.', bad_link: 'Questo link è scaduto o è già stato usato: chiedine uno nuovo con «Password dimenticata?».',
  bad_email: 'Controlla la mail: non sembra un indirizzo valido.', mail_down: 'Non riusciamo a mandarti la mail: riprova più tardi o scrivi a chi organizza.',
  bad_request: 'Controlla i dati inseriti.', offline: 'Connessione assente: riprova.',
};
const say = (e) => words[e.message] || 'Qualcosa è andato storto. Riprova.';

async function api(path, data, token) {
  let r;
  try {
    r = await fetch(`/api/${path}`, {
      method: data ? 'POST' : 'GET',
      headers: { ...(data && { 'content-type': 'application/json' }), ...(token && { authorization: `Bearer ${token}` }) },
      body: data && JSON.stringify(data),
    });
  } catch { throw new Error('offline'); }
  const out = await r.json().catch(() => ({ error: 'server_error' }));
  if (!r.ok) throw Object.assign(new Error(out.error), { status: r.status });
  return out;
}

// The password stays here: the server only gets this slow-to-guess key.
async function stretch(name, password) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  const salt = `game-grid:${name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()}`;
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(salt), iterations: 300000 }, key, 256);
  return [...new Uint8Array(bits)].map((b) => pad(b.toString(16))).join('');
}

let toastTimer;
function toast(text) {
  toastBox.textContent = text;
  // Above an open dialog too.
  if (toastBox.showPopover) { toastBox.popover = 'manual'; if (toastBox.matches(':popover-open')) toastBox.hidePopover(); toastBox.showPopover(); }
  toastBox.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastBox.classList.remove('on'), 4000);
}

// ---------- shared pieces ----------
let S = null; // last state from the server
let mode = '';
const event = (id) => S.events.find((e) => e.id === Number(id));
const hoursOf = (e) => `${e.start}–${e.end}`;
const ranking = (e) => Object.entries(e.votes)
  .map(([id, who]) => ({ game: S.games.find((g) => g.id === Number(id)), who }))
  .filter((r) => r.game).sort((a, b) => b.who.length - a.who.length || a.game.title.localeCompare(b.game.title));

let redraw = null; // refreshes the open dialog after a change
function openDialog(draw, small = false) {
  redraw = () => {
    const y = $('.db', dlg)?.scrollTop, id = dlg.contains(document.activeElement) ? document.activeElement.dataset.k : null;
    dlg.innerHTML = draw();
    filterCovers($('.db', dlg), G.q);
    if (y) $('.db', dlg).scrollTop = y;
    if (id) dlg.querySelector(`[data-k="${CSS.escape(id)}"]`)?.focus();
  };
  redraw();
  dlg.classList.toggle('small', small);
  if (!dlg.open) dlg.showModal();
}
dlg.addEventListener('close', () => { if (dlg.open) return; redraw = null; dlg.innerHTML = ''; });
dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
const head = (title, sub) => `<div class="dh"><div><h2 id="dlg-t">${h(title)}</h2><p>${h(sub)}</p></div><button data-do="close" data-k="close" aria-label="Chiudi">${icon('no')}</button></div>`;
const about = (e) => `${longDay(e.date)}, ${hoursOf(e)}`;
const fixedLine = (e) => (e.confirmed ? `<span class="spot"><b>Confermata</b>${e.place ? `${icon('pin')}${h(e.place)}` : 'Luogo da definire'}</span>` : '');
const nameOf = (e) => e.title || 'Incontro di gioco';

function people(id) {
  openDialog(() => {
    const e = event(id);
    if (!e) return head('Incontro annullato', 'Non è più in calendario');
    return `${head(count(e.yes.length, 'persona ci sarà', 'persone ci saranno'), `${nameOf(e)} · ${about(e)}`)}<div class="db">${fixedLine(e)}
      ${e.yes.length ? `<ul class="people">${e.yes.map((n) => `<li>${h(n)}</li>`).join('')}</ul>` : '<p>Ancora nessuno. Qualcuno deve pur entrare per primo nella griglia.</p>'}
      ${e.no.length ? `<p>Non ci saranno</p><ul class="people no">${e.no.map((n) => `<li>${h(n)}</li>`).join('')}</ul>` : ''}</div>`;
  }, true);
}

function race(id) {
  openDialog(() => {
    const e = event(id);
    if (!e) return head('Incontro annullato', 'Non è più in calendario');
    const list = ranking(e), max = list[0]?.who.length || 1;
    return `${head('Giochi in gara', `${nameOf(e)} · ${about(e)}`)}<div class="db">
      ${list.length ? `<ol class="race">${list.map(({ game: g, who }) => `<li><img src="${h(g.thumb)}" alt="">
        <div><p class="n"><b>${h(g.title)}</b><span>${count(who.length, 'voto', 'voti')}</span></p>
        <div class="track"><i style="width:calc(${who.length / max} * (100% - 50px))"></i><svg aria-hidden="true"><use href="#i-cycle"/></svg></div></div>
        <small>${h(who.join(', '))}<br>${more(g)}</small></li>`).join('')}</ol>` : '<p>La pista è vuota: nessun gioco votato finora.</p>'}
      ${mode === 'user' && e.mine ? `<button class="btn hot" data-do="suggest" data-id="${e.id}" data-k="sg">${icon('game')}Vota un gioco</button>` : ''}</div>`;
  });
}

const listed = () => S.games.filter((g) => g.listed);
const G = { tab: 'listed', q: '', wall: null }; // what the player is browsing
const filterCovers = (box, q) => { for (const c of box?.querySelectorAll('.cover') ?? []) c.hidden = !fits(c.dataset.title, q); };
const fromWall = (w) => w.games.map((g) => ({ ...g, thumb: `${w.wall}/${g.thumb}`, url: `${w.wall}/#game-${g.id}` })).sort((a, b) => a.title.localeCompare(b.title));
async function browseAll() {
  if (G.busy || Date.now() - G.at < 60000) return;
  G.busy = true;
  try { G.wall = fromWall(await api('wall', null, store.get('user'))); G.at = Date.now(); } catch (e) { G.tab = 'listed'; failed(e); } finally { G.busy = false; }
  if (redraw) redraw();
}
const fits = (text, q) => text.toLowerCase().includes(q.trim().toLowerCase());
const more = (g) => `<a href="${h(g.url)}" target="_blank" rel="noopener" aria-label="Approfondisci ${h(g.title)} sul Board Game Wall">Approfondisci</a>`;
function coverCard(g, on, act, extra) {
  return `<div class="cover" data-title="${h(g.title)}"><button data-do="${act}" data-id="${g.id}" data-k="c${g.id}" aria-pressed="${on}"><img src="${h(g.thumb)}" alt="" loading="lazy"><span>${g.fav ? `<span class="fav">${icon('star')}</span>` : ''}${h(g.title)}</span></button>
    <small>${h(extra)}</small>${more(g)}${on ? `<span class="tick">${icon('yes')}</span>` : ''}</div>`;
}

let suggestFor = 0;
function suggest(id) {
  suggestFor = Number(id);
  G.q = '';
  G.tab = ranking(event(id)).length ? 'voted' : listed().length ? 'listed' : 'all';
  if (G.tab === 'all') browseAll();
  openDialog(() => {
    const e = event(suggestFor);
    if (!e) return head('Incontro annullato', 'Non è più in calendario');
    const voted = ranking(e).map((r) => r.game);
    if (G.tab === 'voted' && !voted.length) G.tab = 'listed';
    const all = G.tab === 'all', tab = (id, t) => `<button role="tab" aria-selected="${G.tab === id}" data-do="browse" data-id="${id}" data-k="b${id}">${t}</button>`;
    return `${head('Suggerisci un gioco', `Tocca quelli che vorresti giocare · ${longDay(e.date)}`)}<div class="tabs seg" role="tablist">${voted.length ? tab('voted', `Già suggeriti (${voted.length})`) : ''}${listed().length ? tab('listed', `Proposti (${listed().length})`) : ''}${tab('all', `Tutti${G.wall ? ` (${G.wall.length})` : ''}`)}</div>
      ${all ? `<div class="seek"><input id="s-q" data-k="sq" type="search" placeholder="Cerca un gioco" aria-label="Cerca un gioco" value="${h(G.q)}"></div>` : ''}<div class="db">${all && !G.wall ? '<p>Carico tutti i giochi…</p>' : ''}<div class="covers">
      ${(all ? G.wall ?? [] : G.tab === 'voted' ? voted : listed()).map((g) => { const who = e.votes[g.id] || []; return coverCard(g, who.includes(S.me), 'vote', who.length ? count(who.length, 'voto', 'voti') : ''); }).join('')}
    </div><button class="btn main" data-do="close" data-k="ok">Fatto</button></div>`;
  });
}

// ---------- agenda ----------
const noteOf = (day) => S.notes.find((n) => n.date === day)?.text ?? '';
function agenda(events, notes) {
  const phone = innerWidth < 700;
  const dates = [...events, ...notes].map((x) => x.date).sort(), first = date(dates[0]), last = date(dates.at(-1));
  const memo = notes.length ? 66 : 0;
  const monday = plus(first, -((first.getDay() + 6) % 7)), now = date(today()), from = monday < now ? now : monday, to = plus(last, (7 - last.getDay()) % 7);
  const span = events.map((e) => { const a = mins(e.start), b = mins(e.end); return { e, a, b: b > a ? b : b + 1440 }; });
  const h0 = span.length ? Math.floor(Math.min(...span.map((s) => s.a)) / 60) : 18;
  let h1 = span.length ? Math.ceil(Math.max(...span.map((s) => s.b)) / 60) : 24;
  h1 = Math.max(h1, h0 + 3);
  // The whole agenda fits the screen: hours shrink, and late short evenings slide up enough to stay readable.
  const tall = 146, perDay = Math.max(1, ...events.map((e) => events.filter((x) => x.date === e.date).length));
  const height = Math.max(tall * Math.min(perDay, 4), Math.round(Math.min(560, Math.max(330, innerHeight - (phone ? 380 : 330) - memo)))), px = height / (h1 - h0);
  const step = Math.ceil(24 / px);
  let least = 34;

  const cols = [], days = [];
  for (let d = from, prev = -1; d <= to; d = plus(d, 1)) {
    const key = iso(d), mine = span.filter((s) => s.e.date === key).sort((x, y) => x.a - y.a);
    const lanes = [];
    for (const s of mine) {
      s.size = Math.max(s.e.confirmed ? 172 : tall, ((s.b - s.a) / 60) * px);
      s.lane = lanes.findIndex((l) => l.length < 4 && l.at(-1).b <= s.a);
      if (s.lane < 0) s.lane = lanes.push([]) - 1;
      lanes[s.lane].push(s);
    }
    for (const lane of lanes) {
      let room = lane.reduce((n, s) => n + s.size, 0), end = 0;
      if (room > height) { for (const s of lane) s.size = height / lane.length; room = height; }
      for (const s of lane) {
        s.top = Math.max(end, Math.min((s.a / 60 - h0) * px, height - room));
        room -= s.size;
        end = s.top + s.size;
      }
    }
    const note = noteOf(key), wide = mine.length || note, n = Math.max(1, lanes.length);
    const w = wide ? (phone ? 128 : 96) * n : phone ? 28 : 21;
    least += w;
    cols.push(wide ? `minmax(${w}px, ${4 * n}fr)` : `minmax(${w}px, 1fr)`);
    const month = d.getMonth() !== prev ? `<span class="month">${cap(fmt(d, { month: phone || wide ? 'long' : 'short' }))}</span>` : '';
    prev = d.getMonth();
    days.push(`<div class="day ${wide ? 'on' : 'off'}${d.getDay() === 1 ? ' mon' : ''}">${month}
      <header>${fmt(d, { weekday: wide ? 'short' : 'narrow' })}<b>${d.getDate()}</b></header>
      ${memo ? `<div class="memo">${note ? `<button data-do="memo" data-id="${key}" data-k="n${key}" title="${h(note)}"><span>${h(note)}</span></button>` : ''}</div>` : ''}
      <div class="lane" style="height:${height}px;--h:${px}px">${mine.map((s) => block(s, lanes.length)).join('')}</div></div>`);
  }
  const ticks = Array.from({ length: Math.floor((h1 - h0) / step) + 1 }, (_, n) => n * step).map((i) => `<span style="top:${62 + memo + i * px}px">${pad((h0 + i) % 24)}</span>`).join('');
  return `<div class="rail"><div class="agenda" tabindex="0" role="region" aria-label="Calendario degli incontri"><div class="days" style="min-width:${least}px;grid-template-columns:34px ${cols.join(' ')}"><div class="hours">${ticks}</div>${days.join('')}</div></div><button class="ahead" data-do="ahead" data-k="ahead" hidden>Altre date${icon('next')}</button></div>`;
}
// The arrow stays as long as there are days past the right edge.
function edge() {
  const a = $('.agenda');
  if (a) $('.ahead').hidden = a.scrollWidth - a.clientWidth - a.scrollLeft < 8;
}

function block({ e, top, size, lane }, lanes) {
  const cls = `${e.mine === true ? 'yes' : e.mine === false ? 'no' : ''}${e.confirmed ? ' fixed' : ''}`;
  // Free lines go to the place first, then to the title.
  const free = Math.max(1, Math.floor((size - (e.confirmed ? 142 : 118)) / 18)), where = e.place ? Math.min(free, e.title && free > 1 ? Math.ceil(free / 2) : free) : 0, name = e.title ? free - where : 0;
  const status = e.mine === true ? `${icon('yes')}Ci sono` : e.mine === false ? `${icon('no')}Passo` : 'Ci sei?';
  const v = ranking(e).length;
  return `<div class="ev ${cls}" style="top:${top}px;height:${size}px;left:${(lane / lanes) * 100}%;width:${100 / lanes}%"><div>
    <button class="tap" data-do="attend" data-id="${e.id}" data-k="a${e.id}" aria-pressed="${e.mine === true}">${e.confirmed ? '<span class="ok">Confermata</span>' : ''}<b>${h(e.start)}</b><span>alle ${h(e.end)}</span>${where ? `<span class="t at" style="-webkit-line-clamp:${where}">${icon('pin')}${h(e.place)}</span>` : ''}${name ? `<span class="t" style="-webkit-line-clamp:${name}">${h(e.title)}</span>` : ''}<span class="s">${status}</span></button>
    <div class="foot"><button data-do="people" data-id="${e.id}" data-k="p${e.id}" aria-label="${count(e.yes.length, 'partecipante', 'partecipanti')}: chi c’è">${e.yes.length}${icon('info')}</button>
    ${v ? `<button class="g" data-do="race" data-id="${e.id}" data-k="r${e.id}" aria-label="${count(v, 'gioco suggerito', 'giochi suggeriti')}: classifica">${v}${icon('game')}</button>` : ''}</div></div></div>`;
}

// ---------- player view ----------
function paint(html) {
  const x = $('.agenda')?.scrollLeft, k = app.contains(document.activeElement) ? document.activeElement.dataset.k : null;
  app.innerHTML = html;
  if (x != null && $('.agenda')) $('.agenda').scrollLeft = x;
  edge();
  spy();
  if (k) app.querySelector(`[data-k="${CSS.escape(k)}"]`)?.focus({ preventScroll: true });
  if (redraw) redraw();
}

// The two phases of the page. The bar marks the one on screen; a phase lights up once done.
let phase = 'dates';
const steps = (done) => `<nav class="steps" aria-label="Fasi">${[['dates', 'Scegli le date'], ['games', 'Suggerisci un gioco']].map(([id, t]) => `<button data-do="phase" data-id="${id}" data-k="ph${id}" class="${done[id] ? 'done' : ''}"><i>${done[id] ? icon('yes') : ''}</i>${t}<span class="sr">${done[id] ? ', fatto' : ', da fare'}</span></button>`).join('')}<b></b></nav>`;
function spy() {
  const bar = $('.steps');
  if (!bar) return;
  const max = document.documentElement.scrollHeight - innerHeight;
  if (max >= 8) phase = scrollY < 8 ? 'dates' : scrollY > max - 8 || $('#games').getBoundingClientRect().top < innerHeight * 0.45 ? 'games' : 'dates';
  bar.dataset.at = phase;
  for (const b of bar.querySelectorAll('button')) b.setAttribute('aria-current', b.dataset.id === phase);
}

function userView() {
  const events = S.events.filter((e) => e.date >= today());
  const notes = S.notes.filter((n) => n.date >= today());
  const yes = events.filter((e) => e.mine === true), no = events.filter((e) => e.mine === false), open = events.filter((e) => e.mine === null);
  const done = { dates: yes.length > 0, games: yes.some((e) => Object.values(e.votes).some((who) => who.includes(S.me))) };
  const top = `<header class="top play"><h1>Game Grid</h1>${events.length ? steps(done) : ''}<span class="hi">Ciao, ${h(S.me)}</span><button class="link" data-do="logout">Esci</button></header>`;
  if (!events.length && !notes.length) return paint(`${top}<main class="wrap"><div class="lead"><div><h2>La griglia è ancora spenta</h2><p>I prossimi incontri non sono stati pubblicati. Ripassa tra un po’.</p></div></div></main>`);
  const info = (e) => `<div><strong>${h(longDay(e.date))}</strong><span class="when">${h(hoursOf(e))}${e.title ? ` · ${h(e.title)}` : ''}</span>${fixedLine(e)}${noteOf(e.date) ? `<span class="note">${h(noteOf(e.date))}</span>` : ''}`;
  const who = (e) => `<button data-do="people" data-id="${e.id}" data-k="sp${e.id}">${icon('info')}${count(e.yes.length, 'partecipante', 'partecipanti')}</button>`;
  const rank = (e) => (ranking(e).length ? `<button data-do="race" data-id="${e.id}" data-k="sr${e.id}">${icon('game')}Classifica giochi</button>` : '');
  // Games already suggested for a date, most voted first.
  const strip = (e) => {
    const list = ranking(e);
    if (!list.length) return e.mine ? '<p class="none-yet">Ancora nessun gioco suggerito: proponi il primo.</p>' : '';
    return `<div class="sug"><p>${count(list.length, 'gioco suggerito', 'giochi suggeriti')}</p><ul>${list.map(({ game: g, who }) => `<li class="${who.includes(S.me) ? 'mine' : ''}"><img src="${h(g.thumb)}" alt="" loading="lazy"><div><strong>${h(g.title)}</strong><small>${count(who.length, 'voto', 'voti')}${who.includes(S.me) ? ', anche il tuo' : ''}</small>${more(g)}</div></li>`).join('')}</ul></div>`;
  };
  paint(`${top}<main class="wrap">
    <section class="phase" id="dates"><div class="lead"><div><h2>Scegli le date</h2>${events.length ? `<p class="ask">Metti tutte le date in cui sei disponibile.</p>` : ''}</div><p>${open.length ? `Tocca un incontro per dire che ci sei, ritocca per dire di no. ${count(open.length, 'aspetta', 'aspettano')} una risposta.` : !events.length ? 'Gli incontri non sono ancora stati pubblicati.' : 'Hai risposto a tutti. Puoi cambiare idea toccando un incontro.'}${events.length ? ' <span class="note">Le sessioni confermate appariranno in arancione.</span>' : ''}</p></div>
    ${agenda(events, notes)}</section>
    <section class="phase" id="games"><div class="lead"><div><h2>Suggerisci un gioco</h2><p class="ask">Per ciascuna data in cui partecipi suggerisci un gioco.</p></div></div>
    <div class="sum">
      <section><h3>Parteciperò</h3>${yes.length ? yes.map((e) => {
        const mine = Object.values(e.votes).some((who) => who.includes(S.me));
        return `<div class="row">${info(e)}<div class="acts">${who(e)}${rank(e)}</div></div>
          <div class="pick"><button class="btn hot" data-do="suggest" data-id="${e.id}" data-k="s${e.id}">${icon('game')}${mine ? 'Cambia voti' : 'Suggerisci un gioco'}</button></div>${strip(e)}</div>`;
      }).join('') : '<p class="none">Ancora nessun incontro. Accendine uno nel calendario.</p>'}</section>
      <section><h3>Non parteciperò</h3>${no.length ? no.map((e) => `<div class="row dim">${info(e)}<div class="acts">${who(e)}${rank(e)}</div></div>${strip(e)}</div>`).join('') : '<p class="none">Nessuno, ottimo segno.</p>'}</section>
    </div></section></main>`);
}

const linkToken = () => location.hash.match(/^#reset=([0-9a-f]{64})$/)?.[1];
let names = []; // for the login menu
const nameOptions = (picked) => `<option value="">Scegli il tuo nick</option>${names.map((n) => `<option ${n === picked ? 'selected' : ''}>${h(n)}</option>`).join('')}`;
async function loadNames() {
  try { ({ names } = await api('names')); } catch (e) { if ($('#g-err')) $('#g-err').textContent = say(e); return; }
  const box = $('select#g-name');
  if (box) box.innerHTML = nameOptions(box.value || store.get('name'));
}
// kind: user (login), signup, reset, admin
function gate(kind, resetName = '') {
  const isAdmin = kind === 'admin', isReset = kind === 'reset', isNew = kind === 'signup', isLogin = kind === 'user';
  const lines = Array.from({ length: 25 }, (_, i) => `<path d="M${800 + (i - 12) * 22} 520L${800 + (i - 12) * 240} 1000"/>`).join('')
    + [528, 540, 558, 584, 620, 670, 738, 830, 950].map((y) => `<path d="M0 ${y}H1600"/>`).join('');
  app.innerHTML = `<main class="gate"><svg class="scene" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
    <defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="#04090f"/><stop offset="1" stop-color="#0b3a4c"/></linearGradient>
    <linearGradient id="floor" x2="0" y2="1"><stop stop-color="#0a2c3a"/><stop offset=".6" stop-color="#04090f"/></linearGradient>
    <linearGradient id="t-blue"><stop stop-color="#7df0ff" stop-opacity="0"/><stop offset="1" stop-color="#7df0ff" stop-opacity=".85"/></linearGradient>
    <linearGradient id="t-orange"><stop stop-color="#ff9a3d" stop-opacity="0"/><stop offset="1" stop-color="#ff9a3d" stop-opacity=".85"/></linearGradient></defs>
    <path fill="url(#sky)" d="M0 0h1600v520H0z"/><path fill="url(#floor)" d="M0 520h1600v480H0z"/>
    <g fill="#071a25" stroke="#1b6378" stroke-width="2"><path d="M60 520V330h90v-60h70v250zM240 520V400h120v120zM390 520V290l50-50 50 50v230zM1110 520V300h70v-70h60v290zM1260 520V390h110v130zM1390 520V340l60-60 60 60v180z"/></g>
    <g stroke="#7df0ff" stroke-width="3" opacity=".7"><path d="M185 290v200M440 270v220M1210 250v240M1450 310v180M280 430h50M1290 420h50"/></g>
    <g stroke="#3fb4cc" stroke-width="1.6" opacity=".55" fill="none">${lines}</g><path d="M0 520h1600" stroke="#c9f8ff" stroke-width="3"/>
    ${['blue', 'orange'].map((c) => `<g class="track-${c}"><g class="ride"><path fill="url(#t-${c})" d="M-700 34H40V88H-700z"/><use href="#i-cycle" width="230" height="101" color="${c === 'blue' ? '#7df0ff' : '#ff9a3d'}"/></g></g>`).join('')}</svg>
    <header><h1>Game Grid</h1><p>${isAdmin ? 'Area di chi organizza' : isReset ? 'Scegli la nuova password' : 'Entra nella griglia, scegli le date, proponi un gioco: che la sfida abbia inizio!'}</p></header>
    <form id="gate" novalidate>${isLogin || isNew ? `<div class="tabs"><button type="button" aria-pressed="${isLogin}" data-do="signin">Entra</button><button type="button" aria-pressed="${isNew}" data-do="signup">Registrati</button></div>` : ''}
      ${isAdmin ? '' : `<label>Nick${isLogin ? `<select id="g-name" autocomplete="username">${nameOptions(store.get('name'))}</select>` : `<input id="g-name" autocomplete="username" maxlength="24" value="${h(resetName)}" ${isReset ? 'readonly' : ''}>`}</label>`}
      ${isNew ? '<label>Email<input id="g-email" type="email" maxlength="254" autocomplete="email"><small>Ti mandiamo un link per confermarla.</small></label>' : ''}
      <label>${isReset ? 'Nuova password' : 'Password'}<input id="g-pass" type="password" maxlength="100" autocomplete="${isReset || isNew ? 'new' : 'current'}-password">${isReset || isNew ? '<small>Almeno 6 caratteri.</small>' : ''}</label>
      ${isReset || isNew ? '<label>Ripeti la password<input id="g-again" type="password" maxlength="100" autocomplete="new-password"></label>' : ''}
      ${isLogin ? '<button type="button" class="link" data-do="forgot">Password dimenticata?</button>' : ''}
      <p class="err" id="g-err" role="alert"></p><button class="btn main" id="g-go">${isReset ? 'Salva ed entra' : isNew ? 'Registrati' : 'Entra nella griglia'}</button>
      <button type="button" class="link" data-do="${isAdmin || isReset ? 'to-user' : 'to-admin'}">${isAdmin || isReset ? 'Torna al calendario' : 'Area admin'}</button></form></main>`;
  if (isLogin) loadNames();
  const err = $('#g-err'), go = $('#g-go'), name = $('#g-name'), mail = $('#g-email'), pass = $('#g-pass'), again = $('#g-again');
  const wrong = (text, box) => { err.textContent = text; box.focus(); };
  $('#gate').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    err.textContent = '';
    const n = name?.value.trim() ?? '', p = pass.value;
    if (isLogin && !n) return wrong('Scegli il tuo nick. Se non c’è, registrati.', name);
    if (!isAdmin && n.length < 2) return wrong('Scrivi il tuo nick, almeno 2 lettere.', name);
    if (mail && (!mail.value.trim() || !mail.checkValidity())) return wrong(words.bad_email, mail);
    if (!isAdmin && p.length < 6) return wrong('La password deve avere almeno 6 caratteri.', pass);
    if (again && again.value !== p) return wrong('Le due password non coincidono.', again);
    go.disabled = true;
    try {
      if (isAdmin) store.set('admin', (await api('admin/login', { password: p })).token);
      else {
        const key = await stretch(n, p);
        if (isNew) {
          const email = mail.value.trim();
          await api('register', { name: n, email, key });
          $('#gate').innerHTML = `<h2>Controlla la mail</h2><p>Abbiamo mandato un link a <strong>${h(email)}</strong>. Aprilo per confermare la mail ed entrare nella griglia.</p><p>Vale 24 ore. Se non lo trovi, guarda nello spam.</p><button type="button" class="btn" data-do="signin">Torna all’accesso</button>`;
          return;
        }
        const r = isReset ? await api('reset', { token: linkToken(), key }) : await api('enter', { name: n, key });
        store.set('user', r.token); store.set('name', r.name);
        if (isReset) history.replaceState(null, '', location.pathname);
      }
      await start();
    } catch (e) { go.disabled = false; err.textContent = say(e); }
  });
}

const waText = encodeURIComponent('Ciao, ho dimenticato la password di Game Grid. Mi mandi il link per il reset?');
function forgotBox(name) {
  openDialog(() => `${head('Password dimenticata?', 'Ti mandiamo un link per sceglierne una nuova')}<form class="db" id="forgot" novalidate>
    <label>Nick<select id="f-name">${nameOptions(name)}</select></label>
    <button class="btn main">Mandami il link</button></form>`, true);
  redraw = null;
}
// Without a mail the request goes to the organizer, who already sees it in the admin area.
function forgotDone(name, sent) {
  openDialog(() => (sent ? `${head('Controlla la mail', name)}<div class="db"><p class="big">Ti abbiamo mandato un link per scegliere la nuova password.</p>
    <p>Vale 24 ore. Se non lo trovi, guarda nello spam.</p><button class="btn main" data-do="close">Ho capito</button></div>`
    : `${head('Scrivi a chi organizza', name)}<div class="db"><p class="big">Manda un WhatsApp a chi organizza per il reset della password.</p>
    <a class="btn main" href="https://wa.me/?text=${waText}" target="_blank" rel="noopener">Apri WhatsApp</a>
    <p>Non possiamo mandarti il link per mail. Il messaggio è già scritto: scegli il contatto di chi organizza e invialo.</p></div>`), true);
}

// ---------- admin view ----------
const A = { tab: 'dates', month: null, picked: new Map(), notes: new Map(), last: ['sera'], start: '20:30', end: '23:30', title: '', wall: null, q: '', only: false, fav: false, base: true };
const slots = { mattino: ['Mattino', '08:30', '12:00'], pomeriggio: ['Pomeriggio', '15:00', '19:00'], sera: ['Sera', '20:30', '23:30'], giornata: ['Giornata', '10:00', '18:00'], altro: ['Altro orario'] };
const slotTimes = (id) => (id === 'altro' ? [A.start, A.end] : slots[id].slice(1));
const taken = (day, id) => id !== 'altro' && S.events.some((e) => e.date === day && e.start === slots[id][1] && e.end === slots[id][2]);
// picked: day -> set of slots. Every tapped day has its own.
// notes: text being typed, until it is saved
const typed = (day) => A.notes.get(day) ?? noteOf(day);
const unsaved = () => [...A.picked.keys()].filter((k) => typed(k).trim() !== noteOf(k));
const chosen = () => [...A.picked].flatMap(([date, set]) => [...set].filter((id) => !taken(date, id)).map((id) => ({ date, start: slotTimes(id)[0], end: slotTimes(id)[1] })));

function adminView() {
  const drafts = S.events.filter((e) => !e.published && e.date >= today()).length;
  const tab = (id, t) => `<button role="tab" aria-selected="${A.tab === id}" data-do="tab" data-id="${id}" data-k="t${id}">${t}</button>`;
  paint(`<header class="top"><h1>Game Grid</h1><button class="link" data-do="to-user">Vai al calendario</button><button class="link" data-do="logout">Esci</button></header>
    <main class="wrap"><div class="tabs" role="tablist">${tab('dates', 'Incontri')}${tab('games', `Giochi (${listed().length})`)}${tab('users', `Giocatori (${S.users.length})${S.users.some((u) => u.asked) ? ' <span class="dot" title="Qualcuno ha dimenticato la password">!</span>' : ''}`)}</div>
    ${drafts ? `<div class="bar"><span>${count(drafts, 'incontro in bozza: lo vedi solo tu.', 'incontri in bozza: li vedi solo tu.')}</span><button class="btn main" data-do="publish" data-k="pub">Pubblica il calendario</button></div>` : ''}
    ${{ dates: datesTab, games: gamesTab, users: usersTab }[A.tab]()}</main>`);
}

function datesTab() {
  const m = A.month ??= new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  const now = today(), has = new Set(S.events.map((e) => e.date).filter((d) => d >= now)), fixed = new Set(S.events.filter((e) => e.confirmed).map((e) => e.date));
  const cells = Array.from({ length: (m.getDay() + 6) % 7 }, () => '<i></i>');
  for (let d = m; d.getMonth() === m.getMonth(); d = plus(d, 1)) {
    const k = iso(d);
    cells.push(`<button class="${has.has(k) ? 'has' : ''}${fixed.has(k) && k >= now ? ' fixed' : ''}" data-do="day" data-id="${k}" data-k="d${k}" aria-pressed="${A.picked.has(k)}" aria-label="${h(longDay(k))}${has.has(k) ? ', già in calendario' : ''}${fixed.has(k) ? ', sessione confermata' : ''}" ${k < now ? 'disabled' : ''}>${d.getDate()}</button>`);
  }
  const n = chosen().length, custom = [...A.picked.values()].some((s) => s.has('altro')), future = S.events.filter((e) => e.date >= now);
  return `<div class="plan"><section><div class="mon-h"><button class="btn" data-do="month" data-id="-1" data-k="m-" aria-label="Mese precedente">‹</button><h2>${cap(fmt(m, { month: 'long', year: 'numeric' }))}</h2><button class="btn" data-do="month" data-id="1" data-k="m+" aria-label="Mese successivo">›</button></div>
      <div class="cal">${['lun', 'mar', 'mer', 'gio', 'ven', 'sab', 'dom'].map((d) => `<span>${d}</span>`).join('')}${cells.join('')}</div>
      ${A.picked.size ? `<ul class="slots">${[...A.picked].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, set]) => `<li><p><strong>${h(longDay(k))}</strong><button class="link" data-do="day" data-id="${k}" data-k="x${k}" aria-label="Togli ${h(longDay(k))}">Togli</button></p>
        <div class="chips" role="group" aria-label="Fasce di ${h(longDay(k))}">${Object.entries(slots).map(([id, [t, a, b]]) => `<button data-do="slot" data-id="${k}|${id}" data-k="sl${k}${id}" aria-pressed="${set.has(id) || taken(k, id)}" ${taken(k, id) ? 'disabled' : ''}>${t}${a ? `<small>${taken(k, id) ? 'già in calendario' : `${a}–${b}`}</small>` : `<small>lo scegli tu</small>`}</button>`).join('')}</div>
        <div class="write"><input data-note="${k}" data-k="w${k}" id="note-${k}" maxlength="120" aria-label="Nota di ${h(longDay(k))}" placeholder="Nota del giorno, es. Uscita all’eremo" value="${h(typed(k))}"><button class="btn" data-do="note" data-id="${k}" data-k="nb${k}">Salva nota</button></div></li>`).join('')}</ul>` : '<p>Tocca i giorni nel calendario: per ognuno scegli una o più fasce.</p>'}
      <div class="two" ${custom ? '' : 'hidden'}><label>Inizio<input type="time" id="a-start" value="${h(A.start)}"></label><label>Fine<input type="time" id="a-end" value="${h(A.end)}"></label></div>
      <label>Titolo, se vuoi<input id="a-title" maxlength="60" value="${h(A.title)}"></label>
      <button class="btn main" data-do="add" data-k="add" ${n ? '' : 'disabled'}>${n ? `Aggiungi ${count(n, 'incontro', 'incontri')}` : A.picked.size ? 'Scegli almeno una fascia' : 'Tocca uno o più giorni'}</button></section>
    <section><div class="mon-h"><h2>In calendario</h2><button class="btn shot" data-do="picture" data-k="pic" ${future.some((e) => e.published) ? '' : 'disabled'}>Scarica immagine</button></div><ul class="list">${future.map((e) => `<li class="${e.confirmed ? 'fixed' : ''}"><div><strong>${h(longDay(e.date))}</strong><br><span class="when">${h(hoursOf(e))}${e.title ? ` · ${h(e.title)}` : ''}</span>${e.published ? '' : ' <span class="draft">bozza</span>'}${fixedLine(e)}</div>
      ${e.published ? `<button class="link go" data-do="confirm" data-id="${e.id}" data-k="c${e.id}">${e.confirmed ? 'Luogo' : 'Conferma'}</button>` : ''}
      <button class="link" data-do="people" data-id="${e.id}" data-k="ap${e.id}">${e.yes.length} sì</button>${ranking(e).length ? `<button class="link" data-do="race" data-id="${e.id}" data-k="ar${e.id}">Giochi</button>` : ''}
      <button class="link" data-do="edit" data-id="${e.id}" data-k="e${e.id}">Modifica</button></li>`).join('') || '<li>Ancora nessun incontro.</li>'}</ul>
      <h2>Note del calendario</h2><ul class="list">${S.notes.filter((x) => x.date >= now).map((x) => `<li><div><strong>${h(longDay(x.date))}</strong><br><span class="note">${h(x.text)}</span></div><button class="link" data-do="note-edit" data-id="${x.date}" data-k="ne${x.date}">Modifica</button><button class="link" data-do="note-off" data-id="${x.date}" data-k="no${x.date}">Togli</button></li>`).join('') || '<li>Nessuna nota. Tocca un giorno e scrivila: gli amici la vedono subito.</li>'}</ul></section></div>`;
}

// A picture of the published calendar: week by week, who is coming, the games and what is confirmed.
async function picture() {
  const events = S.events.filter((e) => e.published && e.date >= today()), notes = S.notes.filter((n) => n.date >= today());
  const title = 'Michroma, Saira, sans-serif', font = (size, weight = 400) => `${weight} ${size}px Saira, "Segoe UI", sans-serif`;
  await Promise.all([`40px ${title}`, font(20), font(20, 600)].map((f) => document.fonts.load(f).catch(() => {}))); // offline fonts fall back
  const W = 1720, edge = 44, col = (W - edge * 2) / 7, pad = 12, c = document.createElement('canvas').getContext('2d');
  const wrap = (text, f, room) => {
    c.font = f;
    const out = [''];
    for (const word of text.split(' ')) {
      const next = out.at(-1) ? `${out.at(-1)} ${word}` : word;
      if (c.measureText(next).width <= room) { out[out.length - 1] = next; continue; }
      if (out.at(-1)) out.push('');
      for (const ch of word) { if (c.measureText(out.at(-1) + ch).width > room) out.push(''); out[out.length - 1] += ch; }
    }
    return out;
  };
  // A card is a list of lines: [text, font, color, line height]
  const card = (e) => {
    const ink = e.confirmed ? '#241000' : '#eaf8fd', soft = e.confirmed ? '#4a2400' : '#b4d0dc', lines = [];
    const add = (text, f, color, high, max = 9) => {
      const all = wrap(text, f, col - 12 - pad * 2);
      if (all.length > max) { all.length = max; all[max - 1] += '…'; }
      for (const t of all) lines.push([t, f, color, high]);
    };
    add(hoursOf(e), font(23, 600), ink, 29);
    add(e.confirmed ? 'Confermata' : 'Da confermare', font(19, 600), e.confirmed ? ink : '#7df0ff', 25);
    if (e.confirmed) add(e.place || 'Luogo da definire', font(19), ink, 24, 3);
    if (e.title) add(e.title, font(19), soft, 24, 3);
    lines.push(['', font(19), ink, 7]);
    add(count(e.yes.length, 'partecipante', 'partecipanti'), font(19, 600), ink, 25);
    if (e.yes.length) add(e.yes.map((n) => n.replaceAll(' ', '\u00a0')).join(', '), font(18), soft, 23);
    const games = ranking(e);
    if (games.length) {
      lines.push(['', font(19), ink, 7]);
      add(count(games.length, 'gioco suggerito', 'giochi suggeriti'), font(19, 600), ink, 25);
      for (const { game, who } of games.slice(0, 3)) add(`${who.length} × ${game.title}`, font(18), soft, 23, 2);
      if (games.length > 3) add(`e altri ${games.length - 3}`, font(18), soft, 23);
    }
    return { on: e.confirmed, lines, high: lines.reduce((n, l) => n + l[3], pad * 2) };
  };
  const dates = [...events, ...notes].map((x) => x.date).sort(), first = date(dates[0]), last = date(dates.at(-1)), weeks = [];
  for (let d = plus(first, -((first.getDay() + 6) % 7)); d <= last; d = plus(d, 7)) {
    const days = Array.from({ length: 7 }, (_, i) => {
      const day = plus(d, i), key = iso(day), note = noteOf(key);
      const memo = note && key >= today() ? wrap(note, font(18, 600), col - 24) : [], cards = events.filter((e) => e.date === key).map(card);
      return { day, key, memo, cards, high: 52 + memo.length * 23 + cards.reduce((n, x) => n + x.high + 8, 0) + 6 };
    });
    weeks.push({ days, high: Math.max(84, ...days.map((x) => x.high)) });
  }
  const top = 176;
  c.canvas.width = W; c.canvas.height = top + weeks.reduce((n, w) => n + w.high, 0) + edge;
  const text = (t, x, y, f, color, align = 'left') => { c.font = f; c.fillStyle = color; c.textAlign = align; c.fillText(t, x, y); };
  const box = (x, y, w, high, fill, line) => { c.beginPath(); c.roundRect(x, y, w, high, 10); c.fillStyle = fill; c.fill(); c.strokeStyle = line; c.lineWidth = 2; c.stroke(); };
  c.fillStyle = '#04090f'; c.fillRect(0, 0, W, c.canvas.height);
  text('Game Grid', edge, 74, `40px ${title}`, '#eaf8fd');
  text(`A che punto siamo, ${fmt(new Date(), { day: 'numeric', month: 'long', year: 'numeric' })}`, edge, 110, font(24), '#9fbfce');
  let x = W - edge;
  for (const [t, fill, line] of [['Da confermare', '#102837', '#7df0ff'], ['Confermata', '#ff9a3d', '#ffd9b3']]) {
    text(t, x, 72, font(22, 600), '#eaf8fd', 'right');
    x -= c.measureText(t).width + 36;
    box(x, 54, 24, 22, fill, line);
    x -= 34;
  }
  ['lun', 'mar', 'mer', 'gio', 'ven', 'sab', 'dom'].forEach((t, i) => text(t, edge + col * (i + 0.5), 160, font(21, 600), '#7df0ff', 'center'));
  let y = top;
  for (const [n, week] of weeks.entries()) {
    week.days.forEach(({ day, key, memo, cards }, i) => {
      const left = edge + col * i, busy = cards.length || memo.length;
      c.fillStyle = busy ? '#0a1520' : '#060d15'; c.fillRect(left, y, col, week.high);
      c.strokeStyle = '#1d3a4d'; c.lineWidth = 1; c.strokeRect(left + 0.5, y + 0.5, col, week.high);
      const label = day.getDate() === 1 || (!n && !i) ? `${day.getDate()} ${fmt(day, { month: 'short' })}` : String(day.getDate());
      text(label, left + 12, y + 34, font(busy ? 26 : 21, busy ? 600 : 400), key < today() ? '#40596a' : busy ? '#eaf8fd' : '#7d9dac');
      let at = y + 52;
      for (const t of memo) { text(t, left + 12, at + 14, font(18, 600), '#ffc48f'); at += 23; }
      for (const { on, lines, high } of cards) {
        box(left + 6, at, col - 12, high, on ? '#ff9a3d' : '#102837', on ? '#ffd9b3' : '#7df0ff');
        let line = at + pad;
        for (const [t, f, color, tall] of lines) { text(t, left + 6 + pad, line + tall * 0.76, f, color); line += tall; }
        at += high + 8;
      }
    });
    y += week.high;
  }
  const blob = await new Promise((done) => { c.canvas.toBlob(done, 'image/png'); });
  if (!blob) return toast('Non riesco a creare l’immagine. Riprova.');
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `game-grid-${today()}.png` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  toast('Immagine del calendario scaricata.');
}

function gamesTab() {
  if (!A.wall) {
    loadWall();
    return '<p>Carico i giochi dal Board Game Wall…</p>';
  }
  const on = new Set(listed().map((g) => g.id));
  const list = A.wall.filter((g) => (!A.base || g.kind === 'base' || on.has(g.id) || A.fav) && (!A.only || on.has(g.id)) && (!A.fav || g.fav));
  const favs = A.wall.filter((g) => g.fav).length;
  return `<section class="wall wrap" style="padding:0"><div class="find"><input id="a-q" type="search" placeholder="Cerca un gioco" aria-label="Cerca un gioco" value="${h(A.q)}">
    <button class="btn" data-do="fav" data-k="fav" aria-pressed="${A.fav}">${icon('star')}Preferiti (${favs})</button><button class="btn" data-do="only" data-k="only" aria-pressed="${A.only}">Già scelti</button><button class="btn" data-do="base" data-k="base" aria-pressed="${!A.base}">Con espansioni</button></div>
    <p>Tocca le copertine da proporre agli amici. Si salvano subito. Loro vedono prima queste e, se vogliono, tutta la collezione.</p>
    <div class="covers">${list.map((g) => coverCard(g, on.has(g.id), 'game', g.info)).join('') || `<p style="grid-column:1/-1">${A.fav && !favs ? 'Non trovo preferiti: segnali sul Board Game Wall, poi ricarica questa pagina.' : 'Nessun gioco con questi filtri.'}</p>`}</div></section>`;
}
async function loadWall() {
  if (loadWall.busy || Date.now() - loadWall.at < 60000) return;
  loadWall.busy = true;
  try {
    const w = await api('admin/wall', null, store.get('admin'));
    A.wall = fromWall(w);
    loadWall.at = Date.now();
    if (mode === 'admin' && A.tab === 'games') { adminView(); filterWall(); }
  } catch (e) { failed(e); } finally { loadWall.busy = false; }
}
function filterWall() {
  for (const c of app.querySelectorAll('.wall .cover')) c.hidden = !fits(c.dataset.title, A.q);
}

function usersTab() {
  if (!S.users.length) return '<p>Nessuno è ancora entrato. Manda il link agli amici.</p>';
  const events = S.events.filter((e) => e.date >= today());
  const none = (t) => `<span class="nil">${t}</span>`;
  const rows = S.users.map((u) => {
    const going = events.filter((e) => e.yes.includes(u.name));
    const games = S.games.map((g) => ({ g, n: events.filter((e) => e.votes[g.id]?.includes(u.name)).length })).filter((x) => x.n);
    return `<tr><th scope="row">${h(u.name)}${u.asked ? '<span class="note">Ha dimenticato la password</span>' : ''}</th>
      <td data-label="Email">${u.email ? h(u.email) : none('Manca')}<br><button class="link" data-do="mail" data-id="${u.id}" data-k="um${u.id}" aria-label="${u.email ? 'Modifica' : 'Aggiungi'} la mail di ${h(u.name)}">${u.email ? 'Modifica' : 'Aggiungi'}</button></td>
      <td data-label="Date">${going.length ? `<ul>${going.map((e) => `<li class="${e.confirmed ? 'fixed' : ''}"><b>${h(fmt(date(e.date), { weekday: 'short', day: 'numeric', month: 'short' }))}</b> <span>${h(hoursOf(e))}</span>${e.confirmed ? ' · Confermata' : ''}</li>`).join('')}</ul>` : none('Nessuna')}</td>
      <td data-label="Giochi votati">${games.length ? `<ul>${games.map(({ g, n }) => `<li>${h(g.title)}${n > 1 ? ` <small>in ${n} incontri</small>` : ''}</li>`).join('')}</ul>` : none('Nessuno')}</td>
      <td><button class="link" data-do="link" data-id="${u.id}" data-k="ur${u.id}">Link nuova password</button><button class="link" data-do="kick" data-id="${u.id}" data-k="uk${u.id}">Rimuovi</button></td></tr>`;
  });
  return `<table class="users"><thead><tr><th scope="col">Giocatore</th><th scope="col">Email</th><th scope="col">Date</th><th scope="col">Giochi votati</th><td></td></tr></thead><tbody>${rows.join('')}</tbody></table>`;
}

function mailBox(id) {
  const u = S.users.find((x) => x.id === Number(id));
  openDialog(() => `${head(`Email di ${u.name}`, 'Serve per il recupero della password')}<form class="db" id="mail" data-id="${u.id}" novalidate>
    <label>Email<input type="email" id="m-email" maxlength="254" autocomplete="off" value="${h(u.email)}"><small>Lascia vuoto per toglierla.</small></label>
    <button class="btn main">Salva</button></form>`, true);
  redraw = null;
}
function editEvent(id) {
  const e = event(id);
  openDialog(() => `${head('Modifica incontro', longDay(e.date))}<form class="db" id="edit" data-id="${e.id}" novalidate>
    <label>Giorno<input type="date" id="e-date" value="${h(e.date)}"></label><div class="two"><label>Inizio<input type="time" id="e-start" value="${h(e.start)}"></label><label>Fine<input type="time" id="e-end" value="${h(e.end)}"></label></div>
    <label>Titolo, se vuoi<input id="e-title" maxlength="60" value="${h(e.title)}"></label>
    <button class="btn main">Salva</button><button type="button" class="btn hot" data-do="remove" data-id="${e.id}">Elimina l’incontro</button></form>`, true);
  redraw = null; // a background refresh must not wipe what is being typed
}
// One dialog to confirm a session and, later, to change the place.
function placeBox(id) {
  const e = event(id), others = S.events.filter((x) => x.date === e.date && x.id !== e.id);
  openDialog(() => `${head(e.confirmed ? 'Sessione confermata' : 'Confermare la sessione?', about(e))}<form class="db" id="place" data-id="${e.id}" novalidate>
    ${e.confirmed ? '' : `<p>${count(e.yes.length, 'persona ci sarà', 'persone ci saranno')}. La sessione diventa arancione per tutti.</p>
      ${others.length ? `<p class="big">${others.length === 1 ? 'L’altra sessione' : `Le altre ${others.length} sessioni`} di quel giorno ${others.length === 1 ? 'viene eliminata' : 'vengono eliminate'}, con risposte e voti. Non si torna indietro.</p>
      <ul class="gone">${others.map((x) => `<li>${h(hoursOf(x))}${x.title ? ` · ${h(x.title)}` : ''} (${x.yes.length} sì)</li>`).join('')}</ul>` : ''}`}
    <label>Dove ci si trova<input id="p-place" maxlength="120" placeholder="Es. a casa di Anna" value="${h(e.place)}"><small>${e.confirmed ? 'I giocatori vedono subito la modifica.' : 'Puoi anche lasciarlo vuoto e aggiungerlo dopo.'}</small></label>
    <button class="btn main">${e.confirmed ? 'Salva il luogo' : 'Conferma la sessione'}</button>
    ${e.confirmed ? `<button type="button" class="btn hot" data-do="unconfirm" data-id="${e.id}">Annulla la conferma</button>` : '<button type="button" class="btn" data-do="close">Annulla</button>'}</form>`, true);
  redraw = null;
}
function confirmBox(title, text, act, id, label) {
  openDialog(() => `${head(title, text)}<div class="db"><button class="btn hot" data-do="${act}" data-id="${id}">${label}</button><button class="btn" data-do="close">Annulla</button></div>`, true);
  redraw = null;
}

// ---------- actions ----------
let queue = Promise.resolve(), waiting = 0;
let shownDay = today();
const draw = () => {
  shownDay = today();
  if (mode !== 'admin') return userView();
  for (const d of A.picked.keys()) if (d < shownDay) A.picked.delete(d);
  adminView();
};

function failed(e) {
  if (e.status === 401 || e.status === 403) {
    store.set(mode, null);
    if (dlg.open) dlg.close();
    gate(mode);
  }
  toast(e.status === 401 ? 'Accesso scaduto: entra di nuovo.' : say(e));
}
// Changes run one at a time. The screen follows the server once the last one is done.
function send(path, data) {
  waiting++;
  const m = mode;
  queue = queue.then(async () => {
    try {
      const next = await api(path, data, store.get(m));
      waiting--;
      if (mode === m && !waiting) { S = next; draw(); if (m === 'admin' && A.tab === 'games') filterWall(); }
      return true;
    } catch (e) {
      waiting--;
      if (mode === m) { failed(e); if (e.status !== 401 && e.status !== 403) await refresh(); }
      return false;
    }
  });
  return queue;
}
async function refresh() {
  const m = mode;
  if (waiting || !store.get(m)) return;
  try {
    const next = await api(m === 'admin' ? 'admin/state' : 'state', null, store.get(m));
    if (mode !== m || waiting) return;
    const changed = shownDay !== today() || JSON.stringify(next) !== JSON.stringify(S); // at midnight the past day goes away
    S = next;
    if (changed) { draw(); if (m === 'admin' && A.tab === 'games') filterWall(); }
  } catch (e) { if (e.status === 401) failed(e); }
}

const act = {
  close: () => dlg.close(),
  people, race, suggest,
  attend(id) {
    const e = event(id), going = e.mine !== true;
    e.mine = going;
    e.yes = e.yes.filter((n) => n !== S.me); e.no = e.no.filter((n) => n !== S.me);
    (going ? e.yes : e.no).push(S.me);
    if (!going) for (const g of Object.keys(e.votes)) if (!(e.votes[g] = e.votes[g].filter((n) => n !== S.me)).length) delete e.votes[g];
    draw();
    send('attend', { event: e.id, going });
  },
  ahead() { const a = $('.agenda'); a.scrollBy({ left: a.clientWidth * 0.75, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); },
  phase(id) {
    phase = id;
    scrollTo({ top: id === 'dates' ? 0 : $('#games').getBoundingClientRect().top + scrollY - $('.top').offsetHeight - 16, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    spy();
  },
  browse(v) { G.tab = v; G.q = ''; if (v === 'all') browseAll(); redraw(); $('.db', dlg).scrollTop = 0; },
  vote(id) {
    const e = event(suggestFor), who = e.votes[id] || [], on = !who.includes(S.me);
    e.votes[id] = on ? [...who, S.me] : who.filter((n) => n !== S.me);
    if (!e.votes[id].length) delete e.votes[id];
    if (on && !S.games.some((g) => g.id === Number(id))) S.games.push({ ...G.wall.find((g) => g.id === Number(id)), listed: false });
    draw();
    send('vote', { event: e.id, game: Number(id), on });
  },
  logout() { store.set(mode, null); start(); },
  'to-admin': () => { location.hash = 'admin'; },
  'to-user': () => { location.hash = ''; },
  tab(id) { A.tab = id; adminView(); if (id === 'games') { filterWall(); loadWall(); } },
  month(n) { A.month = new Date(A.month.getFullYear(), A.month.getMonth() + Number(n), 1); adminView(); },
  day(k) { if (!A.picked.delete(k)) A.picked.set(k, new Set(A.last.filter((id) => !taken(k, id)))); adminView(); },
  memo(k) { openDialog(() => `${head(noteOf(k) || 'Nota tolta', longDay(k))}`, true); },
  async note(k) {
    const text = typed(k).trim();
    if (await send('admin/note', { date: k, text })) { A.notes.delete(k); if (mode === 'admin') adminView(); toast(text ? 'Nota salvata: è già visibile a tutti.' : 'Nota tolta.'); }
  },
  'note-edit'(k) {
    if (!A.picked.has(k)) A.picked.set(k, new Set());
    A.month = new Date(date(k).getFullYear(), date(k).getMonth(), 1);
    adminView();
    $(`#note-${k}`).focus();
  },
  'note-off'(k) { A.notes.delete(k); send('admin/note', { date: k, text: '' }); },
  slot(v) {
    const [k, id] = v.split('|'), set = A.picked.get(k);
    if (!set.delete(id)) set.add(id);
    if (set.size) A.last = [...set]; // the next day starts from the same slots
    adminView();
  },
  async add() {
    const items = chosen(), before = A.picked, pending = unsaved();
    if (items.some((i) => !i.start || !i.end || i.start === i.end)) return toast('Scegli un orario di inizio e uno di fine diversi.');
    for (const k of pending) if (!(await send('admin/note', { date: k, text: typed(k).trim() }))) return;
    A.notes.clear();
    A.picked = new Map();
    if (!(await send('admin/add', { items, title: A.title }))) { A.picked = before; if (mode === 'admin' && store.get('admin')) adminView(); }
  },
  async publish() { if (await send('admin/publish', {})) toast('Calendario pubblicato.'); },
  edit: editEvent,
  confirm: placeBox,
  async unconfirm(id) { dlg.close(); if (await send('admin/unconfirm', { id: Number(id) })) toast('Conferma annullata: la sessione torna tra le proposte.'); },
  remove(id) { const e = event(id); confirmBox('Eliminare l’incontro?', `${longDay(e.date)}. Si perdono anche risposte e voti, e non si torna indietro.`, 'remove-yes', id, 'Elimina'); },
  'remove-yes': (id) => { dlg.close(); send('admin/remove', { id: Number(id) }); },
  game(id) {
    const on = !listed().some((g) => g.id === Number(id));
    S.games = [...S.games.filter((g) => g.id !== Number(id)), { ...A.wall.find((g) => g.id === Number(id)), listed: on }];
    adminView(); filterWall();
    send('admin/game', { id: Number(id), on });
  },
  fav() { A.fav = !A.fav; adminView(); filterWall(); },
  only() { A.only = !A.only; adminView(); filterWall(); },
  base() { A.base = !A.base; adminView(); filterWall(); },
  forgot() { forgotBox($('#g-name').value); },
  signup: () => gate('signup'),
  signin: () => gate('user'),
  mail: mailBox,
  picture,
  async link(id) {
    let r;
    try { r = await api('admin/link', { id: Number(id) }, store.get('admin')); } catch (e) { return failed(e); }
    const url = `${location.origin}/#reset=${r.token}`;
    openDialog(() => `${head(`Link per ${r.name}`, 'Vale 24 ore e una volta sola')}<div class="db">
      <p>Mandalo solo nella chat privata di ${h(r.name)}: chi lo apre può scegliere la nuova password. Un nuovo link annulla il precedente.</p>
      <label>Link<input id="l-url" readonly value="${h(url)}"></label>
      <button class="btn main" data-do="copy" data-k="copy">Copia il link</button></div>`, true);
  },
  async copy() {
    const box = $('#l-url');
    try { await navigator.clipboard.writeText(box.value); toast('Link copiato: incollalo in chat.'); } catch { box.select(); toast('Copia il link selezionato.'); }
  },
  kick(id) { const u = S.users.find((x) => x.id === Number(id)); confirmBox(`Rimuovere ${u.name}?`, 'Si cancellano anche le sue risposte e i suoi voti, e non si torna indietro.', 'kick-yes', id, 'Rimuovi'); },
  'kick-yes': (id) => { dlg.close(); send('admin/kick', { id: Number(id) }); },
};
document.addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-do]');
  if (b && !b.disabled) act[b.dataset.do]?.(b.dataset.id, ev);
});
document.addEventListener('input', ({ target: t }) => {
  if (t.dataset.note) A.notes.set(t.dataset.note, t.value);
  if (t.id === 'a-start') A.start = t.value;
  if (t.id === 'a-end') A.end = t.value;
  if (t.id === 'a-title') A.title = t.value;
  if (t.id === 's-q') { G.q = t.value; filterCovers(dlg, G.q); }
  if (t.id === 'a-q') { A.q = t.value; filterWall(); }
});
document.addEventListener('submit', async (ev) => {
  if (ev.target.id === 'place') {
    ev.preventDefault();
    const id = Number(ev.target.dataset.id), was = event(id)?.confirmed, place = $('#p-place').value;
    dlg.close();
    if (await send(was ? 'admin/place' : 'admin/confirm', { id, place })) toast(was ? 'Luogo salvato.' : 'Sessione confermata: i giocatori la vedono in arancione.');
    return;
  }
  if (ev.target.id === 'mail') {
    ev.preventDefault();
    const box = $('#m-email'), email = box.value.trim();
    if (email && !box.checkValidity()) { toast(words.bad_email); return box.focus(); }
    if (await send('admin/email', { id: Number(ev.target.dataset.id), email })) { dlg.close(); toast(email ? 'Email salvata.' : 'Email tolta.'); }
    return;
  }
  if (ev.target.id === 'forgot') {
    ev.preventDefault();
    const name = $('#f-name').value, go = $('button.main', ev.target);
    if (!name) { $('#f-name').focus(); return toast('Scegli il tuo nick.'); }
    go.disabled = true;
    try { forgotDone(name, (await api('forgot', { name })).sent); } catch (e) { go.disabled = false; toast(say(e)); }
    return;
  }
  if (ev.target.id !== 'edit') return;
  ev.preventDefault();
  const v = (id) => $(`#e-${id}`).value;
  if (!v('date') || !v('start') || !v('end') || v('start') === v('end')) return toast('Controlla giorno e orari.');
  const data = { id: Number(ev.target.dataset.id), date: v('date'), start: v('start'), end: v('end'), title: v('title') };
  if (await send('admin/edit', data)) dlg.close();
});

async function start() {
  mode = location.hash === '#admin' ? 'admin' : 'user';
  if (dlg.open) dlg.close();
  if (location.hash.startsWith('#reset=')) {
    mode = 'reset'; S = null;
    try { gate('reset', (await api('reset', { token: linkToken() })).name); } catch (e) {
      history.replaceState(null, '', location.pathname);
      mode = 'user';
      gate('user');
      $('#g-err').textContent = e.message === 'bad_request' ? words.bad_link : say(e);
    }
    return;
  }
  const fresh = location.hash.match(/^#verify=([0-9a-f]{64})$/)?.[1];
  if (fresh) {
    history.replaceState(null, '', location.pathname);
    try {
      const r = await api('verify', { token: fresh });
      store.set('user', r.token); store.set('name', r.name);
      toast(`Mail confermata: benvenuto nella griglia, ${r.name}!`);
    } catch (e) { toast(e.message === 'bad_link' ? 'Link scaduto o già usato. Se hai già confermato, entra con la tua password.' : say(e)); }
  }
  const token = store.get(mode), m = mode;
  if (!token) return gate(mode);
  try {
    const next = await api(mode === 'admin' ? 'admin/state' : 'state', null, token);
    if (mode !== m) return;
    S = next;
    draw();
  } catch (e) {
    if (e.status === 401 || e.status === 403) { store.set(m, null); return gate(m); }
    app.innerHTML = `<main class="wrap"><h2>La griglia non risponde</h2><p>${h(say(e))}</p><button class="btn main" data-do="retry">Riprova</button></main>`;
  }
}
act.retry = start;
addEventListener('hashchange', start);
document.addEventListener('visibilitychange', () => { if (!document.hidden && S) refresh(); });
// Typing in the admin form keeps the page still.
setInterval(() => { if (!document.hidden && S && !(mode === 'admin' && document.activeElement?.matches('input'))) refresh(); }, 60000);
document.addEventListener('scroll', edge, true);
addEventListener('resize', edge);
addEventListener('scroll', spy, { passive: true });
addEventListener('resize', spy);
let wide = innerWidth < 700;
addEventListener('resize', () => { if ((innerWidth < 700) !== wide) { wide = !wide; if (S && mode === 'user' && store.get('user')) draw(); } });
start();
