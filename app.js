'use strict';
const KEY = 'habit-v1';
const TABS = { home: 'Home', oggi: 'Check-in', altro: 'Abitudini', riepiloghi: 'Riepiloghi' };

/* ---------- dati ---------- */
const empty = () => ({ v: 1, habits: [], log: {}, closed: {}, months: {}, lastBackup: null });

function valid(d) {
  const obj = o => o && typeof o === 'object' && !Array.isArray(o);
  const habits = list => Array.isArray(list) && list.every(h => obj(h) && typeof h.id === 'string' && typeof h.name === 'string' && h.name &&
    (h.type === 'daily' || h.type === 'weekly') && (h.target === null || (Number.isInteger(h.target) && h.target > 0)));
  return obj(d) && d.v === 1 && habits(d.habits) && obj(d.log) && obj(d.closed) &&
    (d.months === undefined || (obj(d.months) && Object.values(d.months).every(habits))) && Object.values(d.log).every(obj);
}

let loadError = false;
function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return empty();
    const d = JSON.parse(raw);
    if (!valid(d)) throw new Error('formato');
    return d;
  } catch (e) { loadError = true; return empty(); }
}
let db = load();
// Una tantum: aggiorna le icone delle voci iniziali già salvate (non tocca quelle scelte da te).
if (!loadError && db.habits && !db.ico2) {
  const fix = [[/^fioretto/i,'🎯','📿'],[/^pianifica/i,'🗓️','📅'],[/^app\b/i,'📱','🧑‍💻'],[/^es\.\s*roberto/i,'💪','🏋️']];
  for (const h of db.habits) for (const [r, old, nu] of fix) if (r.test(h.name) && h.icon === old) h.icon = nu;
  db.ico2 = 1; try { localStorage.setItem('habit-v1', JSON.stringify(db)); } catch (e) {}
}

function save() {
  // Non sovrascrivere mai dati esistenti che non si riescono a leggere.
  if (loadError) return;
  try { localStorage.setItem(KEY, JSON.stringify(db)); toast(); }
  catch (e) { alert('Salvataggio fallito: esporta subito un backup.'); }
}

/* ---------- date ---------- */
const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d, 12); };
const add = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };
// Prima delle 4:00 il check-in vale ancora per il giorno precedente.
const today = () => iso(new Date(Date.now() - 4 * 3600e3));
const monday = s => add(s, -((parse(s).getDay() + 6) % 7));
const daysIn = ym => { const [y, m] = ym.split('-').map(Number); return new Date(y, m, 0).getDate(); };
const monthDays = ym => Array.from({ length: daysIn(ym) }, (_, i) => `${ym}-${pad(i + 1)}`);
// Una settimana (lun-dom) appartiene al mese in cui cade il suo giovedì.
const monthWeeks = ym => [...new Set(monthDays(ym).map(monday))].filter(w => add(w, 3).startsWith(ym));
const fmt = (s, o) => parse(s).toLocaleDateString('it-IT', o);

/* ---------- calcoli ---------- */
const keyFor = (h, date) => h.type === 'daily' ? date : 'W' + monday(date);
const isDone = (h, key) => !!(db.log[key] && db.log[key][h.id]);
function toggle(h, key) {
  const e = db.log[key] || (db.log[key] = {});
  if (e[h.id]) delete e[h.id]; else e[h.id] = 1;
  if (!Object.keys(e).length) delete db.log[key];
  save();
}
function stats(h, ym) {
  const keys = h.type === 'daily' ? monthDays(ym) : monthWeeks(ym).map(w => 'W' + w);
  const max = keys.length;
  const target = Math.min(h.target || max, max);
  const done = keys.filter(k => isDone(h, k)).length;
  return { keys, done, target, counted: Math.min(done, target) };
}
// La serie resta viva se il periodo in corso non è ancora spuntato.
function streak(h) {
  const step = h.type === 'daily' ? 1 : 7;
  let d = today(), n = 0;
  if (!isDone(h, keyFor(h, d))) d = add(d, -step);
  while (isDone(h, keyFor(h, d))) { n++; d = add(d, -step); }
  return n;
}

/* ---------- settimana da compilare ---------- */
// Domenica: la settimana che si chiude. Lunedì: quella appena conclusa.
function dueWeek() {
  const t = today(), dow = parse(t).getDay();
  if (!db.habits.some(h => h.type === 'weekly')) return null;
  const w = dow === 0 ? monday(t) : dow === 1 ? add(t, -7) : null;
  return w && !db.closed['W' + w] ? w : null;
}
// Recupero: settimana scorsa saltata, solo se l'app era già in uso.
function missedWeek() {
  const t = today(), prev = add(monday(t), -7);
  if (dueWeek() || db.closed['W' + prev] || !db.habits.some(h => h.type === 'weekly')) return null;
  const used = [...Object.keys(db.log), ...Object.keys(db.closed)].some(k => k.replace('W', '') <= add(prev, 6));
  return used ? prev : null;
}
const range = w => `${fmt(w, { day: 'numeric', month: 'short' })} – ${fmt(add(w, 6), { day: 'numeric', month: 'short' })}`;

/* ---------- mesi chiusi ---------- */
const monthOfKey = k => k.startsWith('W') ? add(k.slice(1), 3).slice(0, 7) : k.slice(0, 7);
const dataMonths = () => [...new Set([...Object.keys(db.log), ...Object.keys(db.closed)].map(monthOfKey))];
// Abitudini valide per un mese: quelle congelate se chiuso, altrimenti le attuali.
const defs = ym => (ym < today().slice(0, 7) && db.months && db.months[ym]) || db.habits;
// A mese concluso salva una copia delle voci: modifiche successive non toccano lo storico.
function freeze() {
  const cur = today().slice(0, 7);
  db.months = db.months || {};
  const fresh = dataMonths().filter(m => m < cur && !db.months[m]);
  fresh.forEach(m => { db.months[m] = db.habits.map(h => ({ ...h })); });
  if (fresh.length) save();
}
function summary(ym) {
  const rows = sorted(defs(ym)).map(h => { const s = stats(h, ym); return { h, done: s.done, target: s.target, counted: s.counted }; });
  const done = rows.reduce((a, r) => a + r.counted, 0), target = rows.reduce((a, r) => a + r.target, 0);
  return { rows, done, target, p: target ? done / target : 0, days: daysIn(ym), checkins: monthDays(ym).filter(d => db.closed[d]).length };
}

/* ---------- ordine: calcio ed esercizio fisico in alto ---------- */
// Scelta esplicita (h.top); altrimenti si deduce dal nome.
const SPORT = /\b(gol|assist|partit[ae]|calcio|allenament\w*|palestra|corsa|sport|fisic\w*)\b|\bes\.(?!\s*occhi)/i;
const isTop = h => typeof h.top === 'boolean' ? h.top : SPORT.test(h.name);
const sorted = list => [...list].sort((a, b) => isTop(b) - isTop(a));

/* ---------- interfaccia ---------- */
let tab = 'home', day = today(), month = day.slice(0, 7), week = monday(day), lastToday = day,
  detail = null, report = null, year = Number(day.slice(0, 4)), from = 'home', mode = 'mensili', dmonth = month, shown = null, popped = null, toastTimer;


const scroller = () => document.getElementById('scroll');
// Ogni pagina ricorda la propria altezza di scorrimento.
const pos = {}, openCards = new Set();
const pageId = () => tab + (tab === 'dettaglio' ? ':' + detail : tab === 'riepiloghi' ? ':' + mode : '');
function toast() {
  const t = document.getElementById('toast');
  if (!t) return;
  t.classList.add('show'); clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 1100);
}
function el(tag, props = {}, ...kids) {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids.filter(k => k !== null && k !== false && k !== undefined));
  return n;
}
function svg(tag, attrs = {}, ...kids) {
  const n = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  n.append(...kids);
  return n;
}
const btn = (text, onclick, className = '') => el('button', { type: 'button', textContent: text, onclick, className });
const text = (t, className = '', tag = 'p') => el(tag, { textContent: t, className });
const pct = p => Math.round(p * 100) + '%';
function bar(p) {
  const i = el('i'); i.style.width = pct(p);
  return el('div', { className: 'bar' }, i);
}
function ring(p, size, stroke, label) {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r, mid = size / 2;
  const base = { cx: mid, cy: mid, r, 'stroke-width': stroke };
  const s = svg('svg', { class: 'ring', width: size, height: size, viewBox: `0 0 ${size} ${size}`, role: 'img', 'aria-label': 'Completamento ' + pct(p) },
    svg('circle', { ...base, stroke: 'var(--track)' }));
  if (p > 0) s.append(svg('circle', { ...base, stroke: 'var(--ac)', 'stroke-dasharray': c, 'stroke-dashoffset': c * (1 - p), transform: `rotate(-90 ${mid} ${mid})` }));
  if (label) s.append(svg('text', { x: mid, y: mid, 'font-size': size * .23 }, label));
  return s;
}
// Completamenti cumulati (linea) contro il ritmo necessario per l'obiettivo (tratteggio).
function habitChart(h, s) {
  const W = 320, H = 118, L = 22, R = 6, top = 8, base = 96, n = s.keys.length, now = keyFor(h, today());
  const yMax = Math.max(s.target, s.done), x = i => L + i * (W - L - R) / n, y = v => base - v / yMax * (base - top);
  const sum = [0];
  s.keys.forEach(k => { if ((h.type === 'daily' ? k : k.slice(1)) <= today()) sum.push(sum[sum.length - 1] + (isDone(h, k) ? 1 : 0)); });
  const last = sum.length - 1;
  const c = svg('svg', { class: 'chart', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `${h.name}: ${s.done} su ${s.target}` });
  for (const v of [0, yMax]) c.append(svg('line', { x1: L, x2: W - R, y1: y(v), y2: y(v) }), svg('text', { x: 0, y: y(v) + 3 }, String(v)));
  for (let i = 1; i <= n; i += h.type === 'daily' ? 5 : 1) {
    c.append(svg('text', { x: x(i), y: H - 6, 'text-anchor': 'middle' }, (h.type === 'daily' ? '' : 'S') + i));
  }
  c.append(svg('path', { class: 'pace', d: `M${x(0)} ${y(0)}L${x(n)} ${y(s.target)}` }));
  if (last) {
    const line = sum.map((v, i) => `${i ? 'L' : 'M'}${x(i)} ${y(v)}`).join('');
    c.append(svg('path', { class: 'area', d: `${line}V${base}H${x(0)}z` }), svg('path', { class: 'real', d: line }));
  }
  const cross = svg('line', { class: 'cross', x1: x(last), x2: x(last), y1: top, y2: base });
  const dot = svg('circle', { class: 'dot', cx: x(last), cy: y(sum[last]), r: 4.5 });
  c.append(cross, dot);
  // Ritardo calcolato solo sui periodi già conclusi (o già spuntati).
  const elapsed = s.keys.filter(k => k < now || (k === now && isDone(h, k))).length;
  const behind = Math.floor(s.target * elapsed / n) - s.done;
  const status = s.done >= s.target ? '🏁 Obiettivo raggiunto' : behind > 0 ? `▼ Sotto ritmo di ${behind}` : '✓ In linea';
  const info = text(status, 'mut');
  c.addEventListener('click', e => {
    const box = c.getBoundingClientRect(), px = (e.clientX - box.left) / box.width * W;
    const i = Math.max(1, Math.min(last, Math.round((px - L) / (W - L - R) * n)));
    if (!last) return;
    const k = s.keys[i - 1];
    info.textContent = `${h.type === 'daily' ? fmt(k, { day: 'numeric', month: 'short' }) : range(k.slice(1))}: ${isDone(h, k) ? 'fatto' : 'non fatto'} · totale ${sum[i]}`;
    cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i));
    dot.setAttribute('cx', x(i)); dot.setAttribute('cy', y(sum[i]));
  });
  return [info, c];
}
const head = (...kids) => el('div', { className: 'head' }, ...kids);
function pager(title, prev, next, nextOff) {
  const n = btn('›', next); n.disabled = nextOff; n.ariaLabel = 'Successivo';
  const p = btn('‹', prev); p.ariaLabel = 'Precedente';
  return el('div', { className: 'row' }, p, text(title, 'grow', 'h1'), n);
}
const AUTO = [[/occhi/i,'👁️'],[/lettur|libro|leggi/i,'📖'],[/\bes\.|esercizi|allenam|palestra|pesi/i,'🏋️'],[/\bapp\b|pc\b|computer|lavor/i,'🧑‍💻'],
  [/medita|visualizz/i,'🧘'],[/calcio|gol|assist|partita/i,'⚽'],[/fioretto/i,'📿'],[/portafoglio|azion|invest|rendiment/i,'📈'],[/vittori/i,'🏆'],[/nonn/i,'👵'],[/piani/i,'📅'],[/aiut/i,'🤝'],
  [/principess/i,'👑'],[/stare bene/i,'😊'],[/acqua|bere/i,'💧'],[/dorm|sonno/i,'😴'],[/corsa|corri/i,'🏃'],[/studi/i,'🎓']];
const iconOf = h => h.icon || (AUTO.find(([r]) => r.test(h.name)) || [])[1] || [...h.name.trim()][0].toUpperCase();
function habitButton(h, date) {
  const key = keyFor(h, date), on = isDone(h, key), s = streak(h);
  const unit = h.type === 'daily' ? ['giorno', 'giorni'] : ['settimana', 'settimane'];
  return el('button', { type: 'button', ariaPressed: String(on),
    className: 'habit' + (on ? ' on' : '') + (popped === h.id ? ' pop' : ''),
    onclick: () => { popped = h.id; toggle(h, key); render(); popped = null; } },
    el('span', { className: 'icon', textContent: iconOf(h) }),
    el('span', { className: 'grow' }, text(h.name.replaceAll('/', '/\u200b'), 'name', 'div'),
      text(s ? `🔥 ${s} ${unit[s === 1 ? 0 : 1]} di fila` : 'Inizia la serie', 'mut', 'div')),
    el('span', { className: 'check', textContent: on ? '✓' : '' }));
}
const emptyCard = () => el('div', { className: 'card' }, text('Nessuna abitudine. Importa il file iniziale o creane una in "Altro".'),
  btn('Importa file', pickFile, 'primary'));
const ratio = (list, key) => list.length ? list.filter(h => isDone(h, key)).length / list.length : 0;

function weekBanner() {
  const due = dueWeek(), w = due || missedWeek();
  if (!w) return null;
  return el('div', { className: 'card banner' },
    text(due ? 'È ora del check-in settimanale' : 'Settimana scorsa non compilata', 'big'),
    text(range(w), 'mut'),
    btn(due ? 'Compila la settimana →' : 'Recupera →', () => { if (w !== week) delete pos.settimana;
      from = tab; week = w; tab = 'settimana'; render(); }, 'primary'));
}

const monthPager = (ym, set) => pager(fmt(ym + '-01', { month: 'long', year: 'numeric' }),
  () => { set(add(ym + '-01', -1).slice(0, 7)); render(); },
  () => { set(add(ym + '-01', 32).slice(0, 7)); render(); }, ym >= today().slice(0, 7));

function viewHome() {
  const out = [head(monthPager(month, v => { month = v; }), btn('📊 Riepiloghi', () => { year = Number(month.slice(0, 4)); tab = 'riepiloghi'; render(); }, 'wide')), weekBanner()];
  if (!defs(month).length) return [...out, emptyCard()];
  const days = monthDays(month);
  const row = (icon, label, done, target, onclick) => {
    const p = Math.min(done / target, 1);
    const props = onclick ? { type: 'button', onclick, className: 'sumrow habitrow' } : { className: 'sumrow checkins' };
    return el(onclick ? 'button' : 'div', { ...props, ariaLabel: `${label}: ${done} su ${target}` },
      el('span', { className: 'row' }, el('span', { textContent: icon }), el('span', { className: 'grow', textContent: label.replaceAll('/', '/​') }),
        el('span', { className: 'mut', textContent: `${done}/${target} · ${pct(p)}` }),
        onclick && el('span', { className: 'chev', textContent: '›', ariaHidden: 'true' })), bar(p));
  };
  out.push(el('div', { className: 'card summary' }, text('Completamento del mese', '', 'h2'),
    text('Tocca una voce per grafico e calendario', 'mut'),
    ...sorted(defs(month)).map(h => {
      const s = stats(h, month);
      return row(iconOf(h), h.name, s.done, s.target, () => { dmonth = month; detail = h.id; tab = 'dettaglio'; render(); });
    }),
    row('🌙', 'Check-in serali', days.filter(d => db.closed[d]).length, days.length)));
  return out;
}

function goHome() { tab = 'home'; render(); }

function viewDettaglio() {
  const h = defs(dmonth).find(x => x.id === detail);
  if (!h) return viewHome();
  const s = stats(h, dmonth), daily = h.type === 'daily';
  const grid = el('div', { className: 'grid' });
  if (daily) for (let i = (parse(dmonth + '-01').getDay() + 6) % 7; i > 0; i--) grid.append(el('span', { className: 'off' }));
  s.keys.forEach((k, i) => grid.append(el('span', { className: isDone(h, k) ? 'on' : '', textContent: daily ? String(i + 1) : 'S' + (i + 1) })));
  return [head(btn('‹ Home', goHome, 'back'), monthPager(dmonth, v => { dmonth = v; })),
    el('div', { className: 'card habitchart' },
      el('div', { className: 'row' }, el('span', { className: 'icon', textContent: iconOf(h) }),
        el('div', { className: 'grow' }, text(h.name.replaceAll('/', '/​'), 'name', 'div'), text(`${s.done} su ${s.target}`, 'mut', 'div')),
        ring(s.counted / s.target, 54, 6, pct(s.counted / s.target))),
      ...habitChart(h, s),
      el('div', { className: 'legend mut' }, el('span', { textContent: 'Fatti (cumulato)' }), el('span', { textContent: 'Ritmo obiettivo' }))),
    el('div', { className: 'card' }, text('Calendario', 'name'), grid)];
}

function viewOggi() {
  const t = today(), daily = sorted(defs(day.slice(0, 7)).filter(h => h.type === 'daily'));
  const out = [head(text('Check-in giornaliero', '', 'h1'),
    text(fmt(day, { weekday: 'long', day: 'numeric', month: 'long' }), 'mut')), weekBanner()];
  if (!db.habits.length) return [...out, emptyCard()];
  const strip = el('div', { className: 'strip' });
  for (let i = 6; i >= 0; i--) {
    const d = add(t, -i);
    strip.append(el('button', { type: 'button', className: d === day ? 'sel' : '', ariaLabel: fmt(d, { day: 'numeric', month: 'long' }),
      onclick: () => { day = d; render(); } },
      el('span', { textContent: fmt(d, { weekday: 'narrow' }) }), ring(ratio(daily, d), 28, 4), el('span', { textContent: parse(d).getDate() })));
  }
  const n = daily.filter(h => isDone(h, day)).length, p = ratio(daily, day);
  const msg = !n ? 'Si parte da qui.' : p === 1 ? 'Giornata completa! 🎉' : `Ne mancano ${daily.length - n}.`;
  out.push(strip, el('div', { className: 'card hero' }, ring(p, 104, 12, `${n}/${daily.length}`),
    el('div', {}, text(msg, 'big'), text('Tocca ciò che hai fatto', 'mut'))), el('p', { textContent: ' ' }),
    ...daily.map(h => habitButton(h, day)));
  const closed = db.closed[day];
  out.push(btn(closed ? '✓ Giornata chiusa (annulla)' : 'Chiudi la giornata 🌙', () => {
    if (closed) delete db.closed[day]; else db.closed[day] = new Date().toISOString();
    save(); render();
  }, closed ? 'primary done' : 'primary'));
  return out;
}

function viewSettimana() {
  const weekly = sorted(defs(monthOfKey('W' + week)).filter(h => h.type === 'weekly')), key = 'W' + week;
  const n = weekly.filter(h => isDone(h, key)).length, closed = db.closed[key];
  return [head(btn('‹ Indietro', () => { tab = from; render(); }, 'back'),
    pager('Settimana', () => { week = add(week, -7); render(); }, () => { week = add(week, 7); render(); }, week >= monday(today()))),
    el('div', { className: 'card hero' }, ring(ratio(weekly, key), 104, 12, `${n}/${weekly.length}`),
      el('div', {}, text(range(week), 'big'), text('Cosa hai fatto in questa settimana?', 'mut'))),
    el('p', { textContent: ' ' }),
    ...weekly.map(h => habitButton(h, week)),
    btn(closed ? '✓ Settimana salvata (riapri)' : 'Conferma settimana', () => {
      if (closed) delete db.closed[key];
      else { db.closed[key] = new Date().toISOString(); tab = from; }
      save(); render();
    }, closed ? 'primary done' : 'primary')];
}

// Aggiunta rapida: nome e un tocco. Icona e obiettivo si regolano dopo.
function quickAdd() {
  const name = el('input', { placeholder: 'Nuova abitudine…', maxLength: 80, ariaLabel: 'Nuova abitudine', enterKeyHint: 'done' });
  const create = type => {
    const n = name.value.trim();
    if (!n) return name.focus();
    db.habits.push({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), type, name: n, target: null, icon: '' });
    save(); render();
  };
  name.addEventListener('keydown', e => { if (e.key === 'Enter') create('daily'); });
  return el('div', { className: 'card' }, name, el('div', { className: 'row' },
    btn('＋ Giornaliera', () => create('daily'), 'primary'), btn('＋ Settimanale', () => create('weekly'), 'primary')));
}

function habitItem(h) {
  const icon = el('input', { value: h.icon || '', placeholder: 'Icona (emoji)', maxLength: 8, ariaLabel: 'Icona' });
  const name = el('input', { value: h.name, maxLength: 80, ariaLabel: 'Nome' });
  const target = el('input', { type: 'number', min: 1, max: 31, inputMode: 'numeric', ariaLabel: 'Obiettivo mensile',
    value: h.target || '', placeholder: 'Obiettivo mensile (vuoto = sempre)' });
  const top = el('input', { type: 'checkbox', checked: isTop(h) });
  const title = el('summary', { textContent: `${iconOf(h)}  ${h.name}` });
  // Modifiche salvate subito, senza ridisegnare: la scheda resta aperta.
  const apply = () => {
    const n = name.value.trim(), t = target.value === '' ? null : Number(target.value);
    if (!n || (t !== null && !(Number.isInteger(t) && t >= 1 && t <= 31))) {
      name.value = h.name; target.value = h.target || '';
      return alert('Nome obbligatorio; obiettivo tra 1 e 31.');
    }
    Object.assign(h, { name: n, target: t, icon: icon.value.trim(), top: top.checked });
    save(); title.textContent = `${iconOf(h)}  ${h.name}`;
  };
  for (const field of [icon, name, target, top]) field.addEventListener('change', apply);
  const del = btn('🗑', () => {
    if (confirm(`Eliminare "${h.name}"? Sparisce dal mese in corso. I mesi chiusi restano nei riepiloghi.`)) {
      db.habits = db.habits.filter(x => x !== h); save(); render();
    }
  }, 'del');
  del.ariaLabel = 'Elimina ' + h.name;
  const card = el('details', { className: 'card grow', open: openCards.has(h.id) }, title,
    text(h.type === 'daily' ? 'Giornaliera' : 'Settimanale', 'mut'), icon, name, target,
    el('label', { className: 'tick' }, top, el('span', { textContent: 'Calcio / esercizio fisico (in alto)' })));
  card.addEventListener('toggle', () => card.open ? openCards.add(h.id) : openCards.delete(h.id));
  return el('div', { className: 'item' }, card, del);
}

/* ---------- riepiloghi ---------- */
const monthName = (ym, o = { month: 'long', year: 'numeric' }) => { const s = fmt(ym + '-01', o); return s[0].toUpperCase() + s.slice(1); };
function viewRiepiloghi() {
  const cur = today().slice(0, 7), months = [...new Set([...dataMonths(), cur])].filter(m => m <= cur);
  const first = Math.min(...months.map(m => Number(m.slice(0, 4))));
  const pg = pager(String(year), () => { year--; render(); }, () => { year++; render(); }, year >= Number(cur.slice(0, 4)));
  pg.firstChild.disabled = year <= first;
  const mine = months.filter(m => m.startsWith(year + '-')).sort().reverse();
  const closed = mine.filter(m => m < cur).map(summary);
  const target = closed.reduce((a, s) => a + s.target, 0), done = closed.reduce((a, s) => a + s.done, 0);
  const W = 320, base = 100, c = svg('svg', { class: 'year', viewBox: `0 0 ${W} 130` });
  for (let i = 0; i < 12; i++) {
    const m = `${year}-${pad(i + 1)}`, has = mine.includes(m), x = i * W / 12 + 4, w = W / 12 - 8;
    const p = has ? summary(m).p : 0, hgt = p * 80;
    const g = svg('g', { class: m === cur ? 'now' : '' }, svg('rect', { class: 'track', x, y: base - 80, width: w, height: 80, rx: 4 }));
    if (hgt) g.append(svg('rect', { class: 'fill', x, y: base - hgt, width: w, height: hgt, rx: Math.min(4, hgt / 2) }));
    if (has) g.append(svg('text', { x: x + w / 2, y: base - hgt - 5, 'text-anchor': 'middle' }, Math.round(p * 100) + ''));
    g.append(svg('text', { x: x + w / 2, y: 120, 'text-anchor': 'middle' }, 'GFMAMGLASOND'[i]));
    if (has) g.addEventListener('click', () => { report = m; render(); });
    c.append(g);
  }
  const switcher = el('div', { className: 'seg' }, ...[['mensili', 'Mensili'], ['annuale', 'Annuale']].map(([k, label]) => {
    const b = btn(label, () => { mode = k; render(); }, k === mode ? 'on' : '');
    b.setAttribute('aria-pressed', String(k === mode));
    return b;
  }));
  const top = head(text('Riepiloghi', '', 'h1'), switcher, pg);
  if (mode === 'annuale') return [top,
    el('div', { className: 'card annual' }, text('Riepilogo annuale', 'name'),
      text(target ? pct(done / target) : '—', 'huge'),
      text(target ? `${done}/${target} obiettivi · ${closed.length} ${closed.length === 1 ? 'mese concluso' : 'mesi conclusi'}` : 'Nessun mese ancora concluso', 'mut'),
      c, text('Valori in %. La colonna sfumata è il mese in corso, escluso dal totale. Tocca una colonna per il mese.', 'mut'))];
  return [top,
    ...(mine.length ? mine.map(m => {
      const s = summary(m);
      return el('button', { type: 'button', className: 'card month', onclick: () => { report = m; render(); } },
        el('span', { className: 'row' }, el('span', { className: 'grow' },
          el('span', { className: 'name', textContent: monthName(m, { month: 'long' }) }),
          el('span', { className: 'mut', textContent: m === cur ? '  · in corso' : '' })),
          el('span', { className: 'big', textContent: pct(s.p) }), el('span', { className: 'chev', textContent: '⛶' })), bar(s.p));
    }) : [text('Nessun dato per quest\'anno.', 'mut')])];
}

// Report a schermo intero: tutte le voci in un solo diagramma.
function reportView(ym) {
  const s = summary(ym), cur = today().slice(0, 7), W = 360, rowH = 34, startY = 138;
  const H = startY + (s.rows.length + 1) * rowH + 12;
  const c = svg('svg', { class: 'report', viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'xMidYMin meet', role: 'img', 'aria-label': `${monthName(ym)}: ${pct(s.p)}` });
  const t = (x, y, str, cls = '', anchor = 'start') => c.append(svg('text', { x, y, class: cls, 'text-anchor': anchor }, str));
  const short = (str, n) => str.length > n ? str.slice(0, n - 1) + '…' : str;
  t(0, 50, pct(s.p), 'total');
  t(W, 24, 'completamento totale', 'sub', 'end');
  t(W, 43, `${s.done} su ${s.target} obiettivi`, '', 'end');
  const prev = add(ym + '-01', -1).slice(0, 7);
  if (dataMonths().includes(prev)) {
    const diff = Math.round(s.p * 100) - Math.round(summary(prev).p * 100);
    t(0, 72, `${diff > 0 ? '▲ +' : diff < 0 ? '▼ ' : '= '}${diff} punti su ${monthName(prev, { month: 'long' }).toLowerCase()}`, 'sub');
  } else t(0, 72, 'Nessun mese precedente da confrontare', 'sub');
  if (s.rows.length) {
    const rank = [...s.rows].sort((a, b) => b.counted / b.target - a.counted / a.target);
    const line = (r, y, label) => t(0, y, `${label}: ${short(r.h.name, 32)} (${pct(r.counted / r.target)})`);
    line(rank[0], 96, 'Meglio');
    line(rank[rank.length - 1], 116, 'Peggio');
  }
  const lines = [...s.rows.map(r => ({ label: `${iconOf(r.h)} ${short(r.h.name, 30)}`, done: r.done, target: r.target })),
    { label: '🌙 Check-in serali', done: s.checkins, target: s.days }];
  lines.forEach((r, i) => {
    const y = startY + i * rowH, p = Math.min(r.done / r.target, 1);
    t(0, y + 12, r.label);
    t(W, y + 12, `${r.done}/${r.target} · ${pct(p)}`, 'sub', 'end');
    c.append(svg('rect', { class: 'track', x: 0, y: y + 19, width: W, height: 7, rx: 3.5 }));
    if (p) c.append(svg('rect', { class: 'fill', x: 0, y: y + 19, width: Math.max(7, p * W), height: 7, rx: 3.5 }));
    // Tacca: dove si colloca il totale del mese rispetto a ogni voce.
    if (i < s.rows.length) c.append(svg('rect', { class: 'mark', x: Math.min(W - 2, s.p * W), y: y + 16, width: 2, height: 13 }));
  });
  const close = btn('✕', () => { report = null; render(); });
  close.ariaLabel = 'Chiudi';
  return [el('div', { className: 'rhead' }, el('div', { className: 'grow' }, text(monthName(ym), '', 'h1'),
    text((ym === cur ? 'In corso: dati parziali' : 'Mese concluso') + ' · tacca bianca = totale', 'mut')), close),
    el('div', { className: 'rbody' }, c)];
}

/* ---------- backup ---------- */
async function exportData() {
  const name = `habit-backup-${iso(new Date())}.json`;
  const body = JSON.stringify({ ...db, lastBackup: new Date().toISOString() });
  const file = new File([body], name, { type: 'application/json' });
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) await navigator.share({ files: [file] });
    else el('a', { href: URL.createObjectURL(file), download: name }).click();
  } catch (e) { return; } // condivisione annullata
  db.lastBackup = new Date().toISOString(); save(); render();
}

function importText(raw) {
  let d;
  try { d = JSON.parse(raw); } catch (e) { return alert('File non valido.'); }
  if (!valid(d)) return alert('File non valido.');
  if (db.habits.length && !confirm('Sostituire TUTTI i dati attuali con quelli del file?')) return;
  db = d; loadError = false; save(); tab = 'home'; render();
}

function pickFile() {
  const i = el('input', { type: 'file', accept: '.json,application/json', id: 'file' });
  i.style.display = 'none';
  i.onchange = async () => { if (i.files[0]) importText(await i.files[0].text()); i.remove(); };
  document.body.append(i);
  i.click();
}

function viewAltro() {
  const group = (type, label) => {
    const list = sorted(db.habits.filter(h => h.type === type)), k = 'g-' + type;
    const g = el('details', { className: 'grp', open: openCards.has(k) },
      el('summary', { textContent: `${label} (${list.length})` }), ...list.map(habitItem));
    g.addEventListener('toggle', () => g.open ? openCards.add(k) : openCards.delete(k));
    return g;
  };
  return [head(text('Abitudini', '', 'h1')), quickAdd(), group('daily', 'Giornaliere'), group('weekly', 'Settimanali'),
    text('Dati', '', 'h2'),
    el('div', { className: 'card' },
      text('Salvataggio automatico su questo iPhone a ogni tocco. Se elimini l\'icona o i dati del sito, li perdi: serve il backup.'),
      text(db.lastBackup ? 'Ultimo backup: ' + new Date(db.lastBackup).toLocaleDateString('it-IT') : 'Nessun backup eseguito', 'mut'),
      btn('Esporta backup', exportData, 'primary'), btn('Importa file', pickFile, 'primary done'))];
}

function render() {
  freeze();
  const views = { riepiloghi: viewRiepiloghi, dettaglio: viewDettaglio, home: viewHome, oggi: viewOggi, settimana: viewSettimana, altro: viewAltro };
  const warn = loadError ? text('Dati salvati illeggibili: non verranno sovrascritti. Importa un backup.', 'card warn') : null;
  const full = document.getElementById('report');
  full.hidden = !report;
  full.replaceChildren(...(report ? reportView(report) : []));
  // Stessa pagina: resta dove sei. Altra pagina: torna dov'eri lì (la prima volta in cima).
  const here = scroller().scrollTop;
  if (shown) pos[shown] = here;
  const nodes = [warn, ...views[tab]()].filter(Boolean);
  const isHead = n => n.classList.contains('head');
  document.getElementById('top').replaceChildren(...nodes.filter(isHead));
  document.getElementById('view').replaceChildren(...nodes.filter(n => !isHead(n)));
  const next = pageId();
  scroller().scrollTop = next === shown ? here : pos[next] || 0;
  shown = next;
  document.getElementById('nav').replaceChildren(...Object.entries(TABS).map(([k, v]) =>
    btn(v, () => { tab = k; render(); }, k === (tab === 'dettaglio' ? 'home' : tab === 'settimana' ? from : tab) ? 'on' : '')));
}

// Riaprendo nello stesso giorno resti dov'eri; in un nuovo giorno si riparte dalla Home.
document.addEventListener('visibilitychange', () => {
  if (document.hidden || today() === lastToday) return;
  lastToday = day = today(); month = day.slice(0, 7); week = monday(day); year = Number(day.slice(0, 4));
  for (const k in pos) delete pos[k];
  tab = 'home'; report = null; shown = null; render(); scroller().scrollTop = 0;
});

render();
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

// Niente zoom (pizzico, doppio tocco, gesti Safari): l'app ha dimensioni fisse.
for (const t of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(t, e => e.preventDefault());
document.addEventListener('touchmove', e => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
let lastTap = 0;
document.addEventListener('touchend', e => { const n = Date.now(); if (n - lastTap < 350 && e.target.closest('button, nav, #top')) e.preventDefault(); lastTap = n; }, { passive: false });
// La pagina non deve mai scorrere fuori dal contenitore (né di lato).
addEventListener('scroll', () => scrollTo(0, 0));
scroller().addEventListener('scroll', () => { if (scroller().scrollLeft) scroller().scrollLeft = 0; });
