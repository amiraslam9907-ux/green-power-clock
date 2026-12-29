'use strict';
const VERSION = '1.2.0'; // keep in sync with sw.js
const KEY = 'greenpower-v1';
const { HOUR, TZ, local, nextDay, windows, level } = Power;
const $ = s => document.querySelector(s);
const TASKS = { wash: { name: 'Washing machine', hours: 2 }, dish: { name: 'Dishwasher', hours: 3 }, car: { name: 'Charge the car', hours: 4 } };
const WORD = { high: 'Very green', mid: 'Partly green', low: 'Not very green' };
const REFRESH_MS = 15 * 60000;

let saved = {};
try { saved = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { /* start fresh */ }
let task = Object.hasOwn(TASKS, saved.task) ? saved.task : 'wash';
let night = saved.night === true;
let hours = Array.isArray(saved.hours) ? saved.hours : [];
let loadedAt = saved.loadedAt || 0;
let view = 'today', picked = null, busy = false, failed = false;

function persist() {
  try { localStorage.setItem(KEY, JSON.stringify({ task, night, hours, loadedAt })); } catch { /* private mode: works without saving */ }
}

const clockFmt = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
const dayFmt = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' });
const clock = t => clockFmt.format(t);
const pct = v => Math.round(Math.min(100, Math.max(0, v))) + '%'; // over 100% means Germany exports the rest
const points = d => { const n = Math.round(d); return `${n} point${n === 1 ? '' : 's'}`; };

/* ---------- advice ---------- */
function advice(now) {
  const today = local(now).day, tomorrow = nextDay(today), n = TASKS[task].hours;
  const list = windows(hours, today, n, now, night), later = windows(hours, tomorrow, n, now, night);
  return { today, tomorrow, best: list[0] || null, start: list.find(w => w.start === now) || null, next: later[0] || null };
}
const seen = w => Math.min(100, w.share); // compare what people see: above 100% there is nothing left to gain

function renderAdvice(now, a) {
  const box = $('#advice');
  const span = w => `${w.start === now ? 'Now' : clock(w.start)} – ${clock(w.end)}`;
  let head, text;
  if (!a.best) {
    head = a.next ? `Tomorrow ${span(a.next)}` : 'No good slot left today';
    text = a.next ? `About ${pct(a.next.share)} green. There isn't enough time left today.`
      : (night ? '' : 'Turn on “Include night” to see later hours. ') + "Tomorrow's forecast usually comes out in the evening.";
  } else {
    const gain = a.start ? seen(a.best) - seen(a.start) : 0;
    if (a.start && gain < 3) { head = 'Go ahead, start now'; text = `About ${pct(a.start.share)} green. Waiting would hardly make a difference today.`; }
    else { head = span(a.best); text = `About ${pct(a.best.share)} green${a.start ? `, ${points(gain)} more than starting now` : ''}.`; }
    const today = a.start && gain < 3 ? a.start : a.best;
    if (a.next && seen(a.next) - seen(today) >= 5) text += ` Tomorrow ${span(a.next)} is even greener: ${pct(a.next.share)}.`;
  }
  box.innerHTML = '<p class="big"></p><p class="why"></p>';
  box.firstChild.textContent = head; box.lastChild.textContent = text;
}

/* ---------- 24-hour clock ---------- */
const NS = 'http://www.w3.org/2000/svg';
function el(tag, attrs, text) {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (text !== undefined) e.textContent = text;
  return e;
}
const R0 = 74, R1 = 138;
function polar(r, h) { const a = (h / 24) * 2 * Math.PI + Math.PI / 2; return [160 + r * Math.cos(a), 160 + r * Math.sin(a)]; } // midnight below, noon on top
function wedge(r0, r1, from, to) {
  const p = (r, h) => polar(r, h).map(v => v.toFixed(2)).join(' '), big = to - from > 12 ? 1 : 0;
  return `M${p(r0, from)}L${p(r1, from)}A${r1} ${r1} 0 ${big} 1 ${p(r1, to)}L${p(r0, to)}A${r0} ${r0} 0 ${big} 0 ${p(r0, from)}Z`;
}
function renderDial(now, a) {
  const day = view === 'today' ? a.today : a.tomorrow;
  const list = hours.filter(h => local(h.t).day === day);
  const svg = $('#dial'); svg.replaceChildren();
  for (let h = 0; h < 24; h++) svg.append(el('path', { d: wedge(R0, R1, h + .06, h + .94), class: 'slot' }));
  for (const x of list) {
    const h = local(x.t).hour, r = R0 + 6 + (R1 - R0 - 6) * Math.min(100, Math.max(0, x.share)) / 100;
    const past = x.t + HOUR <= now;
    svg.append(el('path', { d: wedge(R0, r, h + .06, h + .94), class: `bar ${level(x.share)}${past ? ' past' : ''}${picked === x.t ? ' picked' : ''}` }));
    const hit = el('path', { d: wedge(R0 - 8, R1 + 6, h, h + 1), class: 'hit', 'data-t': x.t });
    svg.append(hit);
  }
  const w = view === 'today' ? a.best : a.next;
  if (w) {
    const from = local(w.start).hour + (w.start % HOUR) / HOUR, to = from + (w.end - w.start) / HOUR;
    const [x1, y1] = polar(146, from), [x2, y2] = polar(146, to);
    svg.append(el('path', { d: `M${x1} ${y1}A146 146 0 0 1 ${x2} ${y2}`, class: 'best' }));
  }
  if (view === 'today') {
    const t = local(now).hour + (now % HOUR) / HOUR, [x1, y1] = polar(R0 - 4, t), [x2, y2] = polar(R1 + 3, t);
    svg.append(el('line', { x1, y1, x2, y2, class: 'hand' }));
  }
  for (const h of [0, 6, 12, 18]) { const [x, y] = polar(155, h); svg.append(el('text', { x, y: y + 4, class: 'tick' }, String(h))); }
  const cur = list.find(x => x.t === picked) || (view === 'today' ? list.find(x => x.t <= now && now < x.t + HOUR) : null);
  const mid = cur ? pct(cur.share) : view === 'tomorrow' && list.length ? pct(list.reduce((s, x) => s + x.share, 0) / list.length) : '–';
  const label = cur ? (cur.t === picked ? `${clock(cur.t)} – ${clock(cur.t + HOUR)}` : 'green right now') : list.length ? 'average' : 'no forecast yet';
  svg.append(el('text', { x: 160, y: 168, class: 'mid' }, mid), el('text', { x: 160, y: 190, class: 'midsub' }, label));
  svg.setAttribute('aria-label', list.length ? `Renewable share per hour for ${dayFmt.format(list[0].t)}: ` + list.map(x => `${local(x.t).hour}:00 ${pct(x.share)}`).join(', ') : 'No forecast yet');
  renderMix(cur, list.length);
}

function renderMix(h, any) {
  const box = $('#mix'); box.replaceChildren();
  if (!h) { box.textContent = any ? 'Tap an hour on the clock to see its details.' : "Tomorrow's wind and sun forecast usually comes out in the evening."; return; }
  const rows = h.wind === null ? [['Wind and sun', h.share - h.other], ['Water, biomass and others', h.other]]
    : [['Wind', h.wind], ['Sun', h.solar], ['Water, biomass and others', h.other]];
  for (const [name, v] of rows) {
    const row = document.createElement('div'); row.className = 'row';
    const n = document.createElement('span'), m = document.createElement('meter'), p = document.createElement('b');
    n.textContent = name; m.max = 100; m.value = v; m.setAttribute('aria-label', name); p.textContent = pct(v);
    row.append(n, m, p); box.append(row);
  }
  if (h.price !== null) {
    const p = document.createElement('p'); p.className = 'hint';
    p.textContent = `Market price this hour: ${h.price.toFixed(1)} ct/kWh, before taxes and fees. It only matters if your tariff changes by the hour.`;
    box.append(p);
  }
}

/* ---------- page ---------- */
function render() {
  const now = Date.now();
  $('#date').textContent = dayFmt.format(now);
  for (const b of document.querySelectorAll('[data-task]')) b.setAttribute('aria-pressed', b.dataset.task === task);
  for (const b of document.querySelectorAll('[data-view]')) b.setAttribute('aria-pressed', b.dataset.view === view);
  $('#night').checked = night;
  const cur = hours.find(h => h.t <= now && now < h.t + HOUR);
  $('#ready').hidden = !cur; $('#wait').hidden = !!cur;
  if (!cur) {
    $('#waitText').textContent = failed ? "The forecast couldn't be loaded. Check your internet connection and try again."
      : busy ? 'Loading the forecast…' : "There's no forecast for this hour yet. Try again later.";
    $('#retry').hidden = busy;
    $('#status').textContent = '';
    return;
  }
  const l = level(cur.share);
  $('#now').className = 'now ' + l;
  $('#nowWord').textContent = WORD[l];
  $('#nowShare').textContent = pct(cur.share);
  $('#nowText').textContent = `${pct(cur.share)} of Germany's electricity use is covered by renewables this hour${cur.share > 100 ? ', with some left over to export' : ''}.`;
  const a = advice(now);
  renderAdvice(now, a); renderDial(now, a);
  $('#status').textContent = `${failed ? "Couldn't update. " : busy ? 'Updating… ' : ''}Forecast from ${new Date(loadedAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`;
}

async function refresh() {
  if (busy) return;
  busy = true; render();
  try {
    const fresh = await Power.load();
    if (!fresh.length) throw new Error('empty forecast');
    const from = Date.now() - 48 * HOUR; // keep only what the page shows
    hours = fresh.filter(h => h.t > from); loadedAt = Date.now(); failed = false; persist();
  } catch (err) { failed = true; console.warn('Forecast not loaded:', err.message); }
  busy = false; render();
}

document.addEventListener('click', e => {
  const b = e.target.closest('[data-task],[data-view],[data-t],#retry,#reload');
  if (!b) return;
  if (b.dataset.task) { task = b.dataset.task; persist(); }
  else if (b.dataset.view) { view = b.dataset.view; picked = null; }
  else if (b.dataset.t) { const t = +b.dataset.t; picked = picked === t ? null : t; }
  else { refresh(); return; }
  render();
});
const PAGES = { clock: '#pageClock', history: '#pageHistory', bill: '#pageBill' };
document.querySelector('nav').addEventListener('click', e => {
  const b = e.target.closest('[data-page]');
  if (!b) return;
  for (const x of document.querySelectorAll('[data-page]')) {
    x.setAttribute('aria-pressed', x === b);
    $(PAGES[x.dataset.page]).hidden = x !== b;
  }
  document.dispatchEvent(new CustomEvent('pagechange', { detail: b.dataset.page })); // bill.js and history.js listen
  scrollTo(0, 0);
});
$('#night').addEventListener('change', e => { night = e.target.checked; persist(); render(); });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  picked = null; render();
  if (failed || Date.now() - loadedAt > REFRESH_MS) refresh();
});
setInterval(() => {
  if (document.visibilityState !== 'visible') return;
  render();
  if (Date.now() - loadedAt > REFRESH_MS && !failed) refresh();
}, 60000);
$('#version').textContent = VERSION;
render(); refresh();

/* ---------- offline use and updates ---------- */
if ('serviceWorker' in navigator) {
  const had = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('./sw.js').then(reg => {
    const offer = () => { if (reg.waiting && navigator.serviceWorker.controller) $('#update').hidden = false; };
    offer();
    reg.addEventListener('updatefound', () => reg.installing?.addEventListener('statechange', offer));
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
    $('#updateBtn').addEventListener('click', () => reg.waiting?.postMessage('skipWaiting'));
  }).catch(() => {});
  let done = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && !done) { done = true; location.reload(); } });
}
