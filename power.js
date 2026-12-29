// Data and calculations: no page code here, so it can be tested on its own.
'use strict';
const Power = (() => {
  const BASE = 'https://www.smard.de/app/chart_data';
  const HOUR = 3600000, TZ = 'Europe/Berlin';
  // SMARD series numbers. "past" series are measured, the others are forecasts.
  const SERIES = { load: 411, windSolar: 5097, solar: 125, price: 4169, hydro: 1226, biomass: 4066, otherRen: 1228 };
  const REQUIRED = ['load', 'windSolar', 'hydro', 'biomass'];
  const STEADY = ['hydro', 'biomass', 'otherRen'];
  const DAY_FROM = 6, DAY_TO = 23; // washing hours when "include night" is off

  const partsFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' });
  function local(t) { // German calendar day and hour, whatever the phone's time zone is
    const p = Object.fromEntries(partsFmt.formatToParts(t).map(x => [x.type, x.value]));
    return { day: `${p.year}-${p.month}-${p.day}`, hour: +p.hour };
  }
  const nextDay = day => new Date(Date.parse(day + 'T12:00:00Z') + 24 * HOUR).toISOString().slice(0, 10);

  async function getJson(url) {
    const r = await fetch(url, { cache: 'no-cache', signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }

  async function series(id) { // the two newest weekly files: a new week starts almost empty
    const weeks = (await getJson(`${BASE}/${id}/DE/index_hour.json`)).timestamps.slice(-2);
    const files = await Promise.all(weeks.map(w => getJson(`${BASE}/${id}/DE/${id}_DE_hour_${w}.json`)));
    const out = new Map();
    for (const f of files) for (const [t, v] of f.series) if (Number.isFinite(v)) out.set(t, v);
    return out;
  }

  async function load() {
    const names = Object.keys(SERIES);
    const got = await Promise.allSettled(names.map(n => series(SERIES[n])));
    const raw = {};
    names.forEach((n, i) => {
      if (got[i].status === 'fulfilled') raw[n] = got[i].value;
      else if (REQUIRED.includes(n)) throw got[i].reason;
      else raw[n] = new Map();
    });
    return combine(raw);
  }

  // Water, biomass etc. have no forecast. They barely change, so take the newest measured value at the same time of day.
  function steady(map, t) {
    for (let d = 0; d <= 7; d++) { const v = map.get(t - d * 24 * HOUR); if (v !== undefined) return v; }
    return null;
  }

  function combine(raw) { // -> [{ t, share, wind, solar, other, price }], shares in % of Germany's electricity use
    const hours = [];
    for (const [t, load] of [...raw.load].sort((a, b) => a[0] - b[0])) {
      const ws = raw.windSolar.get(t);
      if (!(load > 0) || ws === undefined) continue;
      const parts = STEADY.map(n => steady(raw[n], t));
      if (parts[0] === null || parts[1] === null) continue;
      const other = parts.reduce((a, b) => a + (b || 0), 0);
      const sun = raw.solar.get(t);
      hours.push({
        t, share: 100 * (ws + other) / load,
        solar: sun === undefined ? null : 100 * sun / load,
        wind: sun === undefined ? null : 100 * (ws - sun) / load,
        other: 100 * other / load,
        price: raw.price.has(t) ? raw.price.get(t) / 10 : null, // EUR/MWh -> ct/kWh
      });
    }
    return hours;
  }

  function average(byTime, start, length, key = 'share') { // time-weighted, so it may start mid-hour; null if any hour is missing
    let sum = 0;
    const end = start + length * HOUR;
    for (let t = Math.floor(start / HOUR) * HOUR; t < end; t += HOUR) {
      const h = byTime.get(t);
      if (!h || h[key] === null) return null;
      sum += h[key] * (Math.min(end, t + HOUR) - Math.max(start, t)) / HOUR;
    }
    return sum / length;
  }

  // All possible starts on `day` (now, then every full hour), best first; the earlier one wins a tie.
  function windows(hours, day, length, now, night) {
    const byTime = new Map(hours.map(h => [h.t, h]));
    const starts = hours.map(h => h.t).filter(t => t > now && local(t).day === day);
    if (local(now).day === day) starts.unshift(now);
    return starts.map(start => {
      const last = local(start + length * HOUR - 1);
      if (!night && (local(start).hour < DAY_FROM || last.day !== day || last.hour >= DAY_TO)) return null;
      const share = average(byTime, start, length);
      return share === null ? null : { start, end: start + length * HOUR, share, price: average(byTime, start, length, 'price') };
    }).filter(Boolean).sort((a, b) => b.share - a.share || a.start - b.start);
  }

  const level = share => share >= 65 ? 'high' : share >= 45 ? 'mid' : 'low';

  return { HOUR, TZ, local, nextDay, load, combine, windows, average, level };
})();
