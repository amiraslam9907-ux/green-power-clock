// "History": shows data/history.json, which the daily job writes (see pipeline/).
'use strict';
(() => {
  const $ = s => document.querySelector(s);
  let data = null, picked = null, loading = false;
  const node = (tag, text, cls) => { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (cls) e.className = cls; return e; };
  const date = (d, opts) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...opts }).format(Date.parse(d));
  const long = d => date(d, { weekday: 'long', day: 'numeric', month: 'long' });
  const slot = h => `${String(h).padStart(2, '0')}:00 – ${String(h + 3).padStart(2, '0')}:00`;
  const pct = v => Math.round(Math.min(100, v)) + '%';

  function render() {
    const { total, days, months } = data;
    const week = days.slice(-7), right = days.filter(d => d.right_pick).length;
    const best = week.reduce((a, b) => b.share > a.share ? b : a);
    $('#histTop').replaceChildren(
      node('p', `Right on ${right} of the last ${days.length} days`, 'big'),
      node('p', `“Right” means the 3 hours picked from the forecast were the greenest of the day, or within 3 points of them.`),
      node('p', `Over ${total.days} days, it was right on ${total.right_picks}. Always starting at 12:00 would have been right on ${total.noon_right}.`));
    $('#histWeek').textContent = `In the last 7 days shown, ${pct(week.reduce((s, d) => s + d.share, 0) / week.length)} of Germany's electricity use was covered by renewables on average. The greenest day was ${long(best.day)}, with ${pct(best.share)}.`;

    $('#histBars').replaceChildren(...days.map(d => {
      const b = node('button', undefined, Power.level(d.share)), bar = node('span');
      b.type = 'button'; b.dataset.day = d.day; b.setAttribute('aria-pressed', d.day === picked);
      b.setAttribute('aria-label', `${long(d.day)}: ${pct(d.share)}${d.right_pick ? '' : ', app picked the wrong time'}`);
      bar.style.height = Math.max(2, Math.min(100, d.share)) + '%';
      if (!d.right_pick) b.classList.add('miss');
      b.append(bar); return b;
    }));
    $('#histFrom').textContent = date(days[0].day, { day: 'numeric', month: 'short' });
    $('#histTo').textContent = date(days[days.length - 1].day, { day: 'numeric', month: 'short' });
    const d = days.find(x => x.day === picked) || days[days.length - 1];
    $('#histDay').replaceChildren(node('b', long(d.day)),
      node('p', `${pct(d.share)} green over the whole day (wind ${pct(d.wind)}, sun ${pct(d.solar)}).`),
      node('p', d.pick_hour === d.best_hour ? `The forecast picked ${slot(d.pick_hour)}, which really was the best time: ${pct(d.pick_share)} green.`
        : `The forecast picked ${slot(d.pick_hour)}: ${pct(d.pick_share)} green. The best time was ${slot(d.best_hour)}: ${pct(d.best_share)}.`));

    $('#histMonths').replaceChildren(...months.map(m => {
      const tr = node('tr');
      tr.append(node('th', date(m.month + '-01', { month: 'short', year: 'numeric' })), node('td', pct(m.share)), node('td', `${m.right_picks} of ${m.days}`));
      tr.firstChild.scope = 'row'; return tr;
    }));
    $('#histNote').textContent = `Measured data up to ${date(total.last, { day: 'numeric', month: 'long', year: 'numeric' })}. Wind and sun are usually measured about two days late.`
      + (total.skipped ? ` ${total.skipped} incomplete day${total.skipped === 1 ? ' was' : 's were'} left out.` : '');
  }

  async function open() {
    if (loading) return;
    loading = true;
    if (!data) $('#histWait').textContent = 'Loading the history…';
    try {
      const r = await fetch('./data/history.json', { cache: 'no-cache', signal: AbortSignal.timeout(15000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const fresh = await r.json();
      if (!fresh.days?.length) throw new Error('empty');
      data = fresh; render();
    } catch (err) {
      console.warn('History not loaded:', err.message);
      if (!data) $('#histWait').textContent = "The history couldn't be loaded. Check your internet connection, then open this page again.";
    }
    loading = false;
    $('#histWait').hidden = !!data; $('#histMain').hidden = !data;
  }

  $('#histBars').addEventListener('click', e => {
    const b = e.target.closest('[data-day]');
    if (!b) return;
    picked = b.dataset.day; render();
    $(`[data-day="${picked}"]`).focus();
  });
  document.addEventListener('pagechange', e => { if (e.detail === 'history') open(); });
})();
