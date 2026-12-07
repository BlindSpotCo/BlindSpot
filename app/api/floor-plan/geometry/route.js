// app/api/floor-plan/geometry/route.js
// Reads the SHAPE of a floor plan (not the furnishing advice): each room as
// a rectangle, every window / balcony door / opening on its walls, the
// north arrow if the plan has one, and the plan's real width if dimensions
// are written on it. The room-sun view (components/floor-plan/RoomSun*)
// turns this into simple 3D rooms and traces where sunlight lands.
//
// Separate from /api/floor-plan/analyze on purpose: the furnishing call is
// already long, and only people who open "Sun in each room" pay for this
// one. Takes the imageDataUrl that /analyze already returned, so the file
// is not uploaded twice. Same Gemini helper and model list as /analyze.

import { NextResponse } from 'next/server';
import { GEMINI_MODELS, fetchGemini, deadModels, retryDelayMs } from '@/lib/gemini';
import { fileToImageDataUrl, FloorPlanInputError } from '@/lib/floorplan/toImage';

export const maxDuration = 90;

const PROMPT = `You are reading an architectural floor plan image to build a simple 3D model of it. Do NOT give design advice. Only measure.

Return every room or space as an axis-aligned rectangle in IMAGE coordinates, as fractions of the image width (x) and height (y): x0,y0 = top-left corner, x1,y1 = bottom-right corner, 0 = left/top edge of the image, 1 = right/bottom edge. If a room is L-shaped, split it into two rectangles with the same name. Follow the inside face of the walls as closely as you can; neighbouring rooms should share edges, not overlap. Include corridors, passages and the foyer as rooms too, so the rectangles together cover the whole flat. Measure carefully: windows are usually drawn as thin double or triple lines in the wall, balcony doors as wider openings onto the balcony.

For every room, list the openings in its walls that let daylight in or connect it to another space: windows, balcony / sliding doors, open archways, and doors to the outside. Ignore ordinary doors between two indoor rooms. For each opening give:
- "side": which wall of that room's rectangle it sits on: "top", "right", "bottom" or "left" (as seen in the image).
- "from" and "to": where it starts and ends along that wall, as image fractions on the axis that wall runs along (x for top/bottom walls, y for left/right walls).
- "kind": "window", "balcony_door" (full-height glazed or sliding door), or "opening" (no door at all, e.g. an archway or the open side of a balcony).

Mark a room "outdoor": true if it is a balcony, terrace, sit-out, deck or open utility area (open to the air on at least one side). For an outdoor room, list its open edges as "opening" kind.

If the plan shows a north arrow or compass, give "north_deg": the direction the arrow points, in degrees clockwise from straight up in the image (0 = arrow points to the top of the image, 90 = to the right). If there is no north arrow, give null. Do not guess.

If overall dimensions or room dimensions are written on the plan, estimate the real-world width of the whole image's x-span covered by the rooms: "plan_width_m" = metres from the left edge of the leftmost room to the right edge of the rightmost room. If nothing is written, give null. Do not guess.

Respond with ONLY valid JSON, no markdown fences, exactly this shape:
{
  "north_deg": number or null,
  "plan_width_m": number or null,
  "rooms": [
    { "name": "string", "outdoor": false, "x0": 0.0, "y0": 0.0, "x1": 0.0, "y1": 0.0,
      "openings": [ { "side": "top", "from": 0.0, "to": 0.0, "kind": "window" } ] }
  ],
  "note": "one short honest sentence on how clear the plan was"
}

If the image is not a floor plan, return {"rooms": [], "note": "This does not appear to be a floor plan."}.`;

function extractJson(text) {
  if (!text) return null;
  let cleaned = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end < start) return null;
  try { return JSON.parse(cleaned.slice(start, end + 1)); } catch { return null; }
}

const clamp01 = (v) => Math.min(1, Math.max(0, Number(v)));
const SIDES = new Set(['top', 'right', 'bottom', 'left']);
const KINDS = new Set(['window', 'balcony_door', 'opening']);

// Keep only what the 3D builder can trust: finite, ordered, non-tiny
// rectangles, and openings that actually sit inside their wall.
function clean(parsed) {
  const rooms = [];
  for (const r of Array.isArray(parsed?.rooms) ? parsed.rooms : []) {
    if (!r) continue;
    let x0 = clamp01(r.x0), y0 = clamp01(r.y0), x1 = clamp01(r.x1), y1 = clamp01(r.y1);
    if (![x0, y0, x1, y1].every(Number.isFinite)) continue;
    if (x1 < x0) [x0, x1] = [x1, x0];
    if (y1 < y0) [y0, y1] = [y1, y0];
    if (x1 - x0 < 0.01 || y1 - y0 < 0.01) continue;
    const openings = [];
    for (const o of Array.isArray(r.openings) ? r.openings : []) {
      if (!o || !SIDES.has(o.side)) continue;
      const lo = (o.side === 'top' || o.side === 'bottom') ? x0 : y0;
      const hi = (o.side === 'top' || o.side === 'bottom') ? x1 : y1;
      let a = Math.max(lo, clamp01(o.from)), b = Math.min(hi, clamp01(o.to));
      if (b < a) [a, b] = [b, a];
      if (!Number.isFinite(a) || !Number.isFinite(b) || b - a < 0.004) continue;
      openings.push({ side: o.side, from: a, to: b, kind: KINDS.has(o.kind) ? o.kind : 'window' });
    }
    rooms.push({ name: String(r.name || `Room ${rooms.length + 1}`).slice(0, 40), outdoor: !!r.outdoor, x0, y0, x1, y1, openings });
  }
  const north = Number(parsed?.north_deg);
  const width = Number(parsed?.plan_width_m);
  return {
    north_deg: Number.isFinite(north) ? ((north % 360) + 360) % 360 : null,
    plan_width_m: Number.isFinite(width) && width > 2 && width < 80 ? width : null,
    rooms,
    note: typeof parsed?.note === 'string' ? parsed.note.slice(0, 300) : null,
  };
}

export async function POST(req) {
  if (!process.env.GEMINI_API_KEY) {
    return NextResponse.json({ error: 'Server is missing GEMINI_API_KEY.' }, { status: 500 });
  }
  // Either a fresh upload (multipart, from the flat-sun page) or an image
  // another step already converted (JSON { imageDataUrl }).
  let imageDataUrl;
  try {
    if ((req.headers.get('content-type') || '').includes('multipart/form-data')) {
      const form = await req.formData();
      imageDataUrl = await fileToImageDataUrl(form.get('file'));
    } else {
      ({ imageDataUrl } = await req.json());
    }
  } catch (err) {
    if (err instanceof FloorPlanInputError) return NextResponse.json({ error: err.message }, { status: 400 });
    return NextResponse.json({ error: 'Could not read that file. Please try a clearer PDF, JPG, or PNG.' }, { status: 400 });
  }
  const match = typeof imageDataUrl === 'string' && imageDataUrl.match(/^data:(image\/\w+);base64,(.+)$/);
  if (!match) return NextResponse.json({ error: 'Missing floor plan image.' }, { status: 400 });
  // ~4MB upload cap on /analyze becomes ~5.4MB of base64; leave headroom.
  if (match[2].length > 8_000_000) return NextResponse.json({ error: 'Floor plan image is too large.' }, { status: 413 });

  const contents = [{ role: 'user', parts: [{ text: PROMPT }, { inlineData: { mimeType: match[1], data: match[2] } }] }];

  // Busy models (503 "high demand") are common and short-lived, so each
  // model gets three tries with growing waits before moving on, and the
  // whole list is walked twice. Models the key can't use (404/403) are
  // skipped for the life of the server, same as the report route.
  const busyWaits = [1500, 3500];
  for (let round = 0; round < 2; round++) {
    for (const model of GEMINI_MODELS) {
      if (deadModels.has(model)) continue;
      for (let attempt = 0; attempt <= busyWaits.length; attempt++) {
        let res;
        try {
          res = await fetchGemini(model, { contents, generationConfig: { maxOutputTokens: 8192, temperature: 0.1 } });
        } catch (err) {
          console.error(`[floor-plan/geometry] network error (${model})`, err?.message || err);
          if (attempt < busyWaits.length) { await new Promise((r) => setTimeout(r, busyWaits[attempt])); continue; }
          break;
        }
        if (res.ok) {
          const data = await res.json();
          const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
          const parsed = extractJson(text);
          if (parsed) return NextResponse.json({ ...clean(parsed), imageDataUrl });
          break;
        }
        const errText = await res.text();
        console.error(`[floor-plan/geometry] ${model} failed ${res.status}`);
        if (res.status === 404 || res.status === 403) { deadModels.add(model); break; }
        if (res.status === 429) {
          const wait = retryDelayMs(errText);
          if (wait && wait <= 8000 && attempt < busyWaits.length) { await new Promise((r) => setTimeout(r, wait)); continue; }
          break;
        }
        if (res.status >= 500 && attempt < busyWaits.length) { await new Promise((r) => setTimeout(r, busyWaits[attempt])); continue; }
        break;
      }
    }
  }
  return NextResponse.json({ error: 'Google\'s AI is very busy right now, so we could not read your plan. Please try again in a minute.' }, { status: 502 });
}
