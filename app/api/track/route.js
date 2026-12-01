// app/api/track/route.js
//
// POST /api/track -- one row per report someone actually saw, written by
// lib/track.js. Stored in `report_events` (SUPABASE_SETUP.md section 8).
// Open to signed-out visitors; attaches user_id when there's a session.
// Always answers 200 so a logging problem never shows up for the visitor.

import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

const EVENTS = new Set(['score_viewed', 'full_report', 'neighbourhood_report']);
const WINDOW_MS = 10 * 60 * 1000;
const MAX_PER_WINDOW = 60;
const hits = new Map(); // ip -> [timestamps]

function rateLimited(ip) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < WINDOW_MS);
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 5000) hits.delete(hits.keys().next().value);
  return list.length > MAX_PER_WINDOW;
}

const str = (v, n) => (v == null ? null : String(v).replace(/\u0000/g, '').trim().slice(0, n) || null);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

const BOT_UA = /bot|crawl|spider|slurp|headless|lighthouse|preview/i;

export async function POST(request) {
  const ok = NextResponse.json({ ok: true });
  try {
    const body = await request.json().catch(() => null);
    if (!body || !EVENTS.has(body.event)) return ok;

    const ua = request.headers.get('user-agent') || '';
    if (BOT_UA.test(ua)) return ok;

    const ip = (request.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'unknown';
    if (rateLimited(ip)) return ok;

    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();

    const { error } = await supabase.from('report_events').insert({
      event: body.event,
      visitor_id: str(body.visitorId, 64),
      user_id: user?.id ?? null,
      internal: body.internal === true,
      report_type: str(body.reportType, 40),
      pin_code: str(body.pinCode, 20),
      lat: num(body.lat),
      lon: num(body.lon),
      floor: str(body.floor, 10),
      facing: str(body.facing, 20),
      page: str(body.page, 300),
    });
    if (error) console.error('[track] insert failed:', error.code, error.message);
  } catch (e) {
    console.error('[track] failed:', e?.message || e);
  }
  return ok;
}
