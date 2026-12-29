// "My refund": estimates the yearly bill from meter readings. Everything stays on this device.
'use strict';
const Bill = (() => {
  const DAY = 86400000, MIN_DAYS = 14, ROUGH_DAYS = 60;
  const ms = d => Date.parse(d + 'T00:00:00Z');
  const iso = t => new Date(t).toISOString().slice(0, 10);
  const yearLater = d => { const x = new Date(ms(d)); x.setUTCFullYear(x.getUTCFullYear() + 1); return iso(x); };

  // Standard household pattern (BDEW H0): how much a typical home uses on this day of the year, 1 = average.
  function factor(t) {
    const n = Math.floor((t - Date.UTC(new Date(t).getUTCFullYear(), 0, 1)) / DAY) + 1;
    return -3.92e-10 * n ** 4 + 3.2e-7 * n ** 3 - 7.02e-5 * n ** 2 + 2.1e-3 * n + 1.24;
  }
  function weight(from, to) { let s = 0; for (let t = ms(from); t < ms(to); t += DAY) s += factor(t); return s; }

  // "12.345,6" and "12345.6" both work. In a meter reading, one separator before exactly 3 digits marks thousands.
  function number(text, isReading) {
    let s = String(text).replace(/[\s€]/g, '');
    if (!/^\d[\d.,]*$/.test(s)) return null;
    const marks = s.match(/[.,]/g) || [];
    if (marks.length > 1 && new Set(marks).size === 1) s = s.replace(/[.,]/g, '');
    else if (marks.length > 1) { const i = Math.max(s.lastIndexOf('.'), s.lastIndexOf(',')); s = s.slice(0, i).replace(/[.,]/g, '') + '.' + s.slice(i + 1); }
    else s = isReading && /[.,]\d{3}$/.test(s) ? s.replace(/[.,]/, '') : s.replace(',', '.');
    const v = Number(s);
    return Number.isFinite(v) ? v : null;
  }

  function estimate(c, readings, today) {
    const end = yearLater(c.start);
    const list = readings.filter(r => r.date > c.start && r.date <= end).sort((a, b) => a.date < b.date ? -1 : 1);
    const last = list[list.length - 1];
    const base = { end, over: today >= end };
    if (!last) return { ...base, state: 'none' };
    const days = (ms(last.date) - ms(c.start)) / DAY, used = last.value - c.reading;
    if (days < MIN_DAYS) return { ...base, state: 'early', from: iso(ms(c.start) + MIN_DAYS * DAY) };
    const kwh = used * weight(c.start, end) / weight(c.start, last.date);
    const paid = c.payment * c.payments, fixed = c.base * 12, cost = kwh * c.price / 100 + fixed;
    const daysLeft = (ms(end) - ms(last.date)) / DAY;
    return { ...base, state: 'ok', rough: days < ROUGH_DAYS, last, used, kwh, paid, cost, refund: paid - cost,
      // what may still be used per month without paying extra
      room: daysLeft >= 28 ? Math.max(0, ((paid - fixed) / (c.price / 100) - used) / (daysLeft / 30.44)) : null,
      pace: used / (days / 30.44) };
  }
  return { number, estimate, yearLater, factor };
})();

(() => {
  const KEY = 'greenpower-bill-v1';
  const $ = s => document.querySelector(s);
  const FIELDS = ['start', 'reading', 'payment', 'payments', 'price', 'base'];
  let data = { contract: null, readings: [] }, editing = false;
  try {
    const d = JSON.parse(localStorage.getItem(KEY));
    if (d && Array.isArray(d.readings)) data = d;
  } catch { /* start fresh */ }

  const today = () => Power.local(Date.now()).day;
  const euro = v => new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(Math.abs(v));
  const num = (v, digits = 0) => new Intl.NumberFormat('en-GB', { maximumFractionDigits: digits }).format(v);
  const day = d => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }).format(Date.parse(d));
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(data)); return true; } catch { return false; }
  }
  function say(id, text) { $(id).textContent = text; $(id).hidden = !text; }
  const node = (tag, text) => { const e = document.createElement(tag); e.textContent = text; return e; };

  function result() {
    const box = $('#billResult'), e = Bill.estimate(data.contract, data.readings, today());
    const out = [];
    const big = text => { const p = node('p', text); p.className = 'big'; out.push(p); };
    if (e.state === 'none') { big('Add your first reading'); out.push(node('p', `Read your meter at least two weeks after ${day(data.contract.start)} and enter the number below.`)); }
    else if (e.state === 'early') { big('Too early to tell'); out.push(node('p', `Add another reading on or after ${day(e.from)}.`)); }
    else {
      const even = Math.abs(e.refund) < 10;
      big(even ? 'About even' : e.refund > 0 ? `About ${euro(e.refund)} back` : `About ${euro(e.refund)} extra to pay`);
      out[0].classList.add(even ? 'mid' : e.refund > 0 ? 'high' : 'low');
      out.push(node('p', `You pay ${euro(e.paid)} in the year to ${day(e.end)}. At this pace, you'd use about ${num(e.kwh)} kWh, costing ${euro(e.cost)}.`));
      if (e.room !== null) out.push(node('p', e.room > 0 ? `To avoid paying extra, stay under ${num(e.room)} kWh a month from now on. So far you've used ${num(e.pace)} a month.`
        : "You've already used more than your payments cover, so expect to pay extra."));
      const h = node('p', (e.rough ? 'This is a rough estimate because you have less than two months of readings. ' : '') + 'It assumes you keep your habits and that your price stays the same.'); h.className = 'hint'; out.push(h);
    }
    if (e.over) { const p = node('p', `This billing year ended on ${day(e.end)}. Tap “Change my details” and enter the new start date and reading from your bill.`); p.className = 'note'; out.push(p); }
    box.replaceChildren(...out);
  }

  function render() {
    const form = !data.contract || editing;
    $('#billSetup').hidden = !form; $('#billMain').hidden = form;
    $('#billCancel').hidden = !data.contract; $('#billWipe').hidden = !data.contract;
    if (form) return;
    result();
    $('#readDate').max = today(); $('#readDate').min = data.contract.start;
    const rows = [...data.readings].sort((a, b) => a.date < b.date ? 1 : -1).map(r => {
      const li = document.createElement('li'), b = node('button', 'Delete');
      b.type = 'button'; b.className = 'link'; b.dataset.del = r.date; b.setAttribute('aria-label', `Delete reading from ${day(r.date)}`);
      li.append(node('span', day(r.date)), node('b', num(r.value, 1) + ' kWh'), b); return li;
    });
    const first = document.createElement('li');
    first.append(node('span', day(data.contract.start)), node('b', num(data.contract.reading, 1) + ' kWh'), node('span', 'Start'));
    $('#readList').replaceChildren(...rows, first);
  }

  function openForm() {
    const c = data.contract || { payments: 12 };
    for (const f of FIELDS) $('#c-' + f).value = c[f] ?? '';
    $('#c-start').max = today(); say('#billError', ''); resetWipe();
  }
  function resetWipe() { const b = $('#billWipe'); b.textContent = 'Delete all my refund data'; delete b.dataset.sure; }

  $('#billSetup').addEventListener('submit', e => {
    e.preventDefault();
    const start = $('#c-start').value, v = {};
    for (const f of FIELDS.slice(1)) v[f] = Bill.number($('#c-' + f).value, f === 'reading');
    const err = !/^\d{4}-\d\d-\d\d$/.test(start) || start > today() ? 'Enter the start date of your billing year. It can\'t be in the future.'
      : v.reading === null ? 'Enter the meter reading at the start as a number, for example 12345.'
      : !(v.payment > 0) ? 'Enter your monthly payment, for example 70.'
      : !Number.isInteger(v.payments) || v.payments < 1 || v.payments > 12 ? 'Payments per year must be a whole number from 1 to 12.'
      : !(v.price >= 1 && v.price <= 200) ? 'Enter the price in cents per kWh, for example 35.5.'
      : v.base === null || v.base > 200 ? 'Enter the base price per month in euros, for example 12.50.'
      : data.readings.some(r => r.date > start && r.date <= Bill.yearLater(start) && r.value < v.reading) ? 'A saved reading in this billing year is lower than this start reading. Check the number and the date.' : '';
    say('#billError', err);
    if (err) return;
    data.contract = { start, ...v }; editing = false;
    data.readings = data.readings.filter(r => r.date > start); // older readings belong to the previous bill
    const kept = save(); render();
    say('#readError', kept ? '' : "This browser can't save your data, so it will be lost when you close the app.");
    scrollTo(0, 0);
  });

  $('#readForm').addEventListener('submit', e => {
    e.preventDefault();
    const date = $('#readDate').value, value = Bill.number($('#readValue').value, true), c = data.contract;
    const others = [{ date: c.start, value: c.reading }, ...data.readings.filter(r => r.date !== date)];
    const before = others.filter(r => r.date < date).reduce((m, r) => Math.max(m, r.value), 0);
    const after = others.filter(r => r.date > date).reduce((m, r) => Math.min(m, r.value), Infinity);
    const err = !date || date <= c.start || date > today() ? `Choose a date after ${day(c.start)}, up to today.`
      : value === null ? 'Enter the reading as a number, for example 12345.'
      : value < before ? `This is lower than an earlier reading (${num(before, 1)} kWh). Check the number.`
      : value > after ? `This is higher than a later reading (${num(after, 1)} kWh). Check the number.` : '';
    say('#readError', err);
    if (err) return;
    data.readings = [...data.readings.filter(r => r.date !== date), { date, value }];
    if (!save()) say('#readError', "This browser can't save your data, so it will be lost when you close the app.");
    $('#readValue').value = ''; render();
  });

  $('#readList').addEventListener('click', e => {
    const b = e.target.closest('[data-del]');
    if (!b) return;
    if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'Sure?'; return; }
    data.readings = data.readings.filter(r => r.date !== b.dataset.del); save(); say('#readError', ''); render();
  });
  $('#billEdit').addEventListener('click', () => { editing = true; openForm(); render(); scrollTo(0, 0); });
  $('#billCancel').addEventListener('click', () => { editing = false; render(); });
  $('#billWipe').addEventListener('click', e => {
    if (!e.target.dataset.sure) { e.target.dataset.sure = '1'; e.target.textContent = 'Tap again to delete everything'; return; }
    data = { contract: null, readings: [] }; editing = false;
    try { localStorage.removeItem(KEY); } catch { /* nothing saved */ }
    openForm(); render();
  });

  document.addEventListener('pagechange', e => {
    if (e.detail !== 'bill') return;
    if (!editing) $('#readDate').value = today();
    render();
  });
  openForm(); render();
})();
