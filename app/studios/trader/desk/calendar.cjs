'use strict';
// The economic calendar for the desk: scheduled USD releases from FXMacroData's public calendar (official release
// calendars, no key), plus the user's own events in userData/trader-calendar.json. Code tiers each event and turns
// tiers into blackout windows (RULEBOOK.blackouts). Fails closed: if the calendar cannot be read, the result says so
// and the News Analyst ships risk "high"; nothing here ever reports a quiet day it did not see.

const { RULEBOOK, berlin } = require('./rulebook.cjs');

const URL_USD = 'https://api.fxmacrodata.com/v1/calendar/usd';
const CACHE_MS = 60 * 60 * 1000;

// Our tiers (event-tiers skill): 1 moves everything (blackout 30/30), 2 moves the index (10/10), other is a note.
const TIER1 = /non_farm_payrolls|nonfarm payrolls|payroll|\bcpi\b|inflation|\bpce\b|\bgdp\b|policy_rate|fed funds|federal funds|fomc|press_conference|unemployment|average_hourly_earnings/i;
const TIER2 = /\bpmi\b|\bism\b|retail_sales|retail sales|jobless|initial_jobless_claims|\bppi\b|producer price|consumer_confidence|consumer confidence|michigan|jolts|job_openings/i;
function tierOf(row) {
  const text = `${row.release || ''} ${row.name || ''}`;
  if (/speech|testimony/i.test(`${row.event_type || ''} ${row.name || ''}`)) return /chair|powell|fed chair/i.test(`${row.speaker || ''} ${row.name || ''}`) ? '1' : '2';
  if (/retail_sales|retail sales/i.test(text)) return '2';
  if (TIER1.test(text)) return '1';
  if (TIER2.test(text)) return '2';
  return Number(row.market_tier) === 1 ? '2' : 'other';
}

// A blackout window per tier-1/2 event. The FOMC press conference also blocks the press window after it.
function blackoutFor(ev) {
  const b = RULEBOOK.blackouts[ev.tier];
  if (!b) return null;
  const t = Date.parse(ev.time);
  const after = /press/i.test(ev.name) ? Math.max(b.after, RULEBOOK.blackouts.pressAfter) : b.after;
  return { from: new Date(t - b.before * 60000).toISOString(), to: new Date(t + after * 60000).toISOString(), reason: `${ev.name} (tier ${ev.tier})`, source: 'calendar' };
}

function createCalendar({ fetchJson, readLocal = () => [], now = Date.now }) {
  let cache = null; // { at, day, rows }

  async function remote(day) {
    if (cache && cache.day === day && now() - cache.at < CACHE_MS) return { ok: true, rows: cache.rows };
    let body;
    try { body = await fetchJson(`${URL_USD}?limit=60&start_date=${day}`); } catch (e) { body = null; }
    if (!body || !Array.isArray(body.data)) return { ok: false, error: 'The calendar could not be read.' };
    const rows = body.data.filter((r) => r && Number.isFinite(Number(r.announcement_datetime))).map((r) => {
      const time = new Date(Number(r.announcement_datetime) * 1000).toISOString();
      const ev = { id: String(r.calendar_event_id || `${r.release}_${r.announcement_datetime}`).slice(0, 60), time, name: String(r.name || r.release || 'event').slice(0, 120), currency: 'USD', source: 'fxmacrodata' };
      ev.tier = tierOf(r);
      if (r.reference_period) ev.period = String(r.reference_period).slice(0, 40);
      if (r.time_announced === false) ev.time_unsure = true;
      return ev;
    });
    cache = { at: now(), day, rows };
    return { ok: true, rows, stale: body.data_quality && body.data_quality.is_stale === true };
  }

  function local() {
    let list = [];
    try { list = readLocal() || []; } catch (e) { list = []; }
    return (Array.isArray(list) ? list : []).filter((x) => x && Number.isFinite(Date.parse(x.time))).map((x, i) => ({
      id: String(x.id || `local_${i}`).slice(0, 60), time: new Date(Date.parse(x.time)).toISOString(), name: String(x.name || 'event').slice(0, 120),
      currency: String(x.currency || '').slice(0, 6), tier: ['1', '2', 'other'].includes(String(x.tier)) ? String(x.tier) : '2', source: 'local',
    }));
  }

  // Events of one Berlin day (default today), with Berlin time and the blackout each one causes.
  async function events(day) {
    const d = day || berlin(now()).day;
    const r = await remote(d);
    const all = [...(r.ok ? r.rows : []), ...local()].filter((e) => berlin(Date.parse(e.time)).day === d).sort((a, b) => a.time.localeCompare(b.time));
    const list = all.map((e) => ({ ...e, berlin: berlin(Date.parse(e.time)).hhmm, blackout: blackoutFor(e) }));
    const blackouts = list.map((e) => e.blackout).filter(Boolean);
    if (!r.ok) return { ok: false, day: d, error: r.error, events: list, blackouts, note: 'Calendar unreadable: treat news risk as high.' };
    return { ok: true, day: d, events: list, blackouts, ...(r.stale ? { note: 'The calendar source marks its data as stale.' } : {}) };
  }

  return { events, _clear: () => { cache = null; } };
}

module.exports = { createCalendar, tierOf, blackoutFor, URL_USD };
