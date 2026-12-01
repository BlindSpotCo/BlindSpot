'use client';
// lib/track.js
//
// Counts real use: one row in Supabase `report_events` per report someone
// actually sees (SUPABASE_SETUP.md section 8). Answers "how many different
// people made a report this week, and how many came back for another".
//
// - visitor_id: a random id kept in this browser's localStorage, so we can
//   count people, not just reports. No name, email or IP is stored.
// - De-duplicated per tab session: moving the pin a few metres or
//   re-scoring the same flat does not log again.
// - Your own testing: open the site once with ?bs_internal=1 on any page
//   and that browser is marked internal from then on (filter it out in
//   the queries). ?bs_internal=0 undoes it. Localhost never logs.
// - Never throws and never blocks the page.

const VID_KEY = 'bs_vid';
const INTERNAL_KEY = 'bs_internal';
const SEEN_KEY = 'bs_tracked';

function safe(fn, fallback) {
  try { return fn(); } catch { return fallback; }
}

export function getVisitorId() {
  return safe(() => {
    let id = localStorage.getItem(VID_KEY);
    if (!id) {
      id = (crypto.randomUUID && crypto.randomUUID()) || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      localStorage.setItem(VID_KEY, id);
    }
    return id;
  }, null);
}

function isInternal() {
  return safe(() => {
    const flag = new URLSearchParams(window.location.search).get('bs_internal');
    if (flag === '1') localStorage.setItem(INTERNAL_KEY, '1');
    if (flag === '0') localStorage.removeItem(INTERNAL_KEY);
    return localStorage.getItem(INTERNAL_KEY) === '1';
  }, false);
}

function alreadyLogged(key) {
  return safe(() => {
    const seen = JSON.parse(sessionStorage.getItem(SEEN_KEY) || '[]');
    if (seen.includes(key)) return true;
    seen.push(key);
    sessionStorage.setItem(SEEN_KEY, JSON.stringify(seen.slice(-200)));
    return false;
  }, false);
}

// event: 'score_viewed' | 'full_report' | 'neighbourhood_report'
// details: { reportType, pinCode, lat, lon, floor, facing }
export function trackReport(event, details = {}) {
  if (typeof window === 'undefined') return;
  const host = window.location.hostname;
  if (host === 'localhost' || host === '127.0.0.1') return;

  const r = (n) => (typeof n === 'number' && Number.isFinite(n) ? Math.round(n * 1000) / 1000 : null);
  const lat = r(details.lat);
  const lon = r(details.lon);
  const key = [event, details.reportType || '', details.pinCode || '', lat, lon, details.floor ?? '', details.facing ?? ''].join('|');
  if (alreadyLogged(key)) return;

  const body = {
    event,
    visitorId: getVisitorId(),
    internal: isInternal(),
    reportType: details.reportType || null,
    pinCode: details.pinCode || null,
    lat, lon,
    floor: details.floor ?? null,
    facing: details.facing ?? null,
    page: window.location.pathname,
  };
  safe(() => {
    fetch('/api/track', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      keepalive: true,
    }).catch(() => {});
  });
}
