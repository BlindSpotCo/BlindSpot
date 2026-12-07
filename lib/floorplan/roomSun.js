// lib/floorplan/roomSun.js
// Where direct sun lands inside each room of a floor plan.
//
// Input is the room shapes read from the plan (/api/floor-plan/geometry):
// rectangles in image fractions, with windows and balcony doors on their
// walls. This file turns them into metres, then for any sun position
// traces a line from a spot on the floor towards the sun. The spot is
// sunlit only if that line
//   1. leaves through a window / door / open side, at a height that opening
//      actually covers (a window from 0.9m to 2.1m, a door from the floor),
//   2. does not hit the ceiling first (the slab above stops high sun),
//   3. once outside, clears every nearby building (OSM footprints and
//      heights, from /api/floor-plan/neighbours) at this flat's floor height.
// It may pass through an inner opening on the way (living room -> balcony
// door -> balcony -> open side), up to a few hops.
//
// Everything is plain maths on plain objects so the 3D view and the
// numbers table use exactly the same answer -- what you see lit in 3D is
// what gets counted in the hours.

import { computeSolarElevation, computeSolarAzimuth } from '../sunscout/solarCore';

export const CEILING_M = 2.8;
export const FLOOR_TO_FLOOR_M = 3.1;
const OPENING_Z = {
  window: [0.9, 2.1],
  balcony_door: [0, 2.4],
  opening: [0, 2.6],
};
const DEG = Math.PI / 180;
const EPS = 1e-6;

// ── Balconies are glass ─────────────────────────────────────────────────
// A balcony is the reason a room gets light: the wall between a room and
// its balcony is, in almost every Indian flat, floor-to-ceiling sliding
// glass across nearly its whole width, and the balcony's outer sides are
// open, with a railing. Plans (and the AI reading them) usually mark only
// a door-sized gap, which would leave most of that wall solid. So for
// every outdoor room:
//   - each stretch of its wall shared with an indoor room becomes glass
//     (balcony_door), floor to 2.4 m, minus a 15 cm frame at each end;
//   - each stretch shared with nothing (the outside) becomes open
//     (opening), floor to the slab above.
// Openings already read from the plan stay as they are.
const SIDES = ['top', 'bottom', 'left', 'right'];
function edgeOf(r, side) {
  if (side === 'top') return { dir: 'h', c: r.y0, a: r.x0, b: r.x1 };
  if (side === 'bottom') return { dir: 'h', c: r.y1, a: r.x0, b: r.x1 };
  if (side === 'left') return { dir: 'v', c: r.x0, a: r.y0, b: r.y1 };
  return { dir: 'v', c: r.x1, a: r.y0, b: r.y1 };
}
function balconyGlass(rooms) {
  const TOL = 0.25, FRAME = 0.15;
  for (const r of rooms) {
    if (!r.outdoor) continue;
    for (const side of SIDES) {
      const e = edgeOf(r, side);
      const shared = []; // [a, b, indoor?]
      for (const o of rooms) {
        if (o === r) continue;
        for (const os of SIDES) {
          const f = edgeOf(o, os);
          if (f.dir !== e.dir || Math.abs(f.c - e.c) > TOL) continue;
          const a = Math.max(e.a, f.a), b = Math.min(e.b, f.b);
          if (b - a < 0.3) continue;
          shared.push([a, b, !o.outdoor, o, os]);
        }
      }
      // Glass to each indoor room it touches (on both rooms' copy of the wall).
      for (const [a, b, indoor, o, os] of shared) {
        if (!indoor) continue;
        const ga = a + FRAME, gb = b - FRAME;
        if (gb - ga < 0.3) continue;
        r.openings.push({ side, kind: 'balcony_door', a: ga, b: gb });
        o.openings.push({ side: os, kind: 'balcony_door', a: ga, b: gb });
      }
      // Whatever is not shared with any room is open to the outside.
      const cut = shared.map(([a, b]) => [a, b]).sort((p, q) => p[0] - q[0]);
      let cursor = e.a;
      for (const [a, b] of cut) {
        if (a - cursor > 0.3) r.openings.push({ side, kind: 'opening', a: cursor, b: a });
        cursor = Math.max(cursor, b);
      }
      if (e.b - cursor > 0.3) r.openings.push({ side, kind: 'opening', a: cursor, b: e.b });
    }
  }
}

// ── Plan → metres ───────────────────────────────────────────────────────
// Plan frame: X to the right of the image, Y down the image, in metres.
// planWidthM is the real width of the rooms' left-to-right span;
// imgAspect = image height / image width (fractions in y are of height).
export function planToMetres(geometry, { planWidthM, imgAspect }) {
  const rooms = geometry?.rooms || [];
  if (!rooms.length) return { rooms: [], edges: [], width: 0, depth: 0 };
  const minX = Math.min(...rooms.map((r) => r.x0));
  const maxX = Math.max(...rooms.map((r) => r.x1));
  const minY = Math.min(...rooms.map((r) => r.y0));
  const sx = planWidthM / Math.max(0.01, maxX - minX); // metres per x-fraction
  const sy = sx * imgAspect;                            // metres per y-fraction
  const X = (fx) => (fx - minX) * sx;
  const Y = (fy) => (fy - minY) * sy;

  const out = rooms.map((r, i) => ({
    id: i,
    name: r.name,
    outdoor: !!r.outdoor,
    x0: X(r.x0), y0: Y(r.y0), x1: X(r.x1), y1: Y(r.y1),
    openings: (r.openings || []).map((o) => {
      const horiz = o.side === 'top' || o.side === 'bottom';
      return { side: o.side, kind: o.kind, a: horiz ? X(o.from) : Y(o.from), b: horiz ? X(o.to) : Y(o.to) };
    }),
  }));

  balconyGlass(out);

  // Every room wall as an axis-aligned segment carrying its own openings.
  // 'h' walls run along X at fixed y; 'v' walls run along Y at fixed x.
  const edges = [];
  for (const r of out) {
    const ops = (side) => r.openings.filter((o) => o.side === side);
    edges.push({ room: r.id, side: 'top', dir: 'h', c: r.y0, a: r.x0, b: r.x1, openings: ops('top') });
    edges.push({ room: r.id, side: 'bottom', dir: 'h', c: r.y1, a: r.x0, b: r.x1, openings: ops('bottom') });
    edges.push({ room: r.id, side: 'left', dir: 'v', c: r.x0, a: r.y0, b: r.y1, openings: ops('left') });
    edges.push({ room: r.id, side: 'right', dir: 'v', c: r.x1, a: r.y0, b: r.y1, openings: ops('right') });
  }
  const width = Math.max(...out.map((r) => r.x1));
  const depth = Math.max(...out.map((r) => r.y1));
  return { rooms: out, edges, width, depth };
}

function insideAnyRoom(rooms, x, y) {
  for (const r of rooms) if (x > r.x0 + EPS && x < r.x1 - EPS && y > r.y0 + EPS && y < r.y1 - EPS) return true;
  return false;
}

// ── Sun direction ───────────────────────────────────────────────────────
// upBearing: compass bearing the TOP of the plan image faces (0 = north).
// Returns the horizontal unit vector towards the sun in the plan frame,
// tan(elevation), and the same direction in world east/north for the
// neighbour check.
export function sunInPlan(azDeg, elDeg, upBearing) {
  const rel = (azDeg - upBearing) * DEG;
  return {
    dx: Math.sin(rel),
    dy: -Math.cos(rel),
    tanEl: Math.tan(Math.max(0.0001, elDeg) * DEG),
    east: Math.sin(azDeg * DEG),
    north: Math.cos(azDeg * DEG),
    el: elDeg,
    az: azDeg,
  };
}

// ── Inside the flat ─────────────────────────────────────────────────────
// Can a floor spot (x, y) see the sun through the flat's own openings?
export function spotSeesOut(plan, x, y, sun) {
  const { edges, rooms } = plan;
  const { dx, dy, tanEl } = sun;
  let px = x, py = y, travelled = 0;
  for (let hop = 0; hop < 4; hop++) {
    // Nearest wall the line meets, and every wall coinciding at that spot
    // (two rooms sharing a wall both list it; an opening on either counts).
    let best = Infinity;
    const hits = [];
    for (const e of edges) {
      let t, along;
      if (e.dir === 'h') {
        if (Math.abs(dy) < EPS) continue;
        t = (e.c - py) / dy;
        if (t <= 1e-4) continue;
        along = px + dx * t;
      } else {
        if (Math.abs(dx) < EPS) continue;
        t = (e.c - px) / dx;
        if (t <= 1e-4) continue;
        along = py + dy * t;
      }
      if (along < e.a - 1e-3 || along > e.b + 1e-3) continue;
      if (t < best - 1e-3) { best = t; hits.length = 0; hits.push({ e, along }); }
      else if (Math.abs(t - best) <= 1e-3) hits.push({ e, along });
    }
    if (!Number.isFinite(best)) return true; // nothing in the way at all
    const dist = travelled + best;
    const z = dist * tanEl;
    if (z > CEILING_M) return false; // ceiling slab stops it first
    let through = false;
    for (const { e, along } of hits) {
      for (const o of e.openings) {
        if (along < o.a || along > o.b) continue;
        const [lo, hi] = OPENING_Z[o.kind] || OPENING_Z.window;
        if (z >= lo && z <= hi) { through = true; break; }
      }
      if (through) break;
    }
    if (!through) return false;
    travelled = dist;
    px += dx * best; py += dy * best;
    // Stepped just past the opening: outside the flat → it reaches open air.
    if (!insideAnyRoom(rooms, px + dx * 0.05, py + dy * 0.05)) return true;
  }
  return false;
}

// ── Outside the flat ────────────────────────────────────────────────────
// The flat is placed with its plan centre on the map pin (the building the
// person tapped). planToWorld turns a plan point into metres east/north of
// the pin; worldToPlan is the reverse, for drawing neighbours in 3D.
export function planToWorld(plan, upBearing, X, Y) {
  const U = upBearing * DEG;
  const u = X - plan.width / 2, v = Y - plan.depth / 2;
  return [u * Math.cos(U) - v * Math.sin(U), -u * Math.sin(U) - v * Math.cos(U)];
}
export function worldToPlan(plan, upBearing, e, nth) {
  const U = upBearing * DEG;
  return [e * Math.cos(U) - nth * Math.sin(U) + plan.width / 2, -(e * Math.sin(U) + nth * Math.cos(U)) + plan.depth / 2];
}

// Do neighbouring buildings block this sun direction, seen from a point
// (ox, oy metres east/north of the pin) at windowHeightM above ground?
// Blocked if a footprint edge the sight line crosses belongs to a building
// taller there than the line has risen.
export function neighboursBlock(buildings, sun, windowHeightM, ox = 0, oy = 0) {
  if (!buildings?.length) return false;
  const ux = sun.east, uy = sun.north, tanEl = sun.tanEl;
  for (const b of buildings) {
    const p = b.poly;
    for (let i = 0; i < p.length - 1; i++) {
      const x1 = p[i][0] - ox, y1 = p[i][1] - oy, x2 = p[i + 1][0] - ox, y2 = p[i + 1][1] - oy;
      const ex = x2 - x1, ey = y2 - y1;
      const den = ux * ey - uy * ex;
      if (Math.abs(den) < EPS) continue;
      const t = (x1 * ey - y1 * ex) / den;     // distance along the sight line
      const s = (x1 * uy - y1 * ux) / den;     // position along the edge
      if (t <= 0.5 || s < 0 || s > 1) continue;
      if (b.h > windowHeightM + t * tanEl) return true;
    }
  }
  return false;
}

// Best first guess for which way the plan faces, when the plan has no
// north arrow: turn it so the side with the balcony (or, failing that, the
// most window area) points the way the person said the flat faces.
// Returns { upBearing, side } -- side is the plan side used ('bottom', ...).
const SIDE_ANGLE = { top: 0, right: 90, bottom: 180, left: 270 };
export function guessUpBearing(geometry, facingBearing) {
  const rooms = geometry?.rooms || [];
  if (!rooms.length || !Number.isFinite(facingBearing)) return null;
  const minX = Math.min(...rooms.map((r) => r.x0)), maxX = Math.max(...rooms.map((r) => r.x1));
  const minY = Math.min(...rooms.map((r) => r.y0)), maxY = Math.max(...rooms.map((r) => r.y1));
  const score = { top: 0, right: 0, bottom: 0, left: 0 };
  const near = (a, b) => Math.abs(a - b) < 0.04;
  for (const r of rooms) {
    for (const o of r.openings || []) {
      const outer = (o.side === 'top' && near(r.y0, minY)) || (o.side === 'bottom' && near(r.y1, maxY))
        || (o.side === 'left' && near(r.x0, minX)) || (o.side === 'right' && near(r.x1, maxX));
      if (!outer) continue;
      const len = o.to - o.from;
      score[o.side] += len * (r.outdoor ? 6 : o.kind === 'balcony_door' ? 3 : 1);
    }
  }
  const side = Object.keys(score).sort((a, b) => score[b] - score[a])[0];
  if (!score[side]) return null;
  return { upBearing: (((facingBearing - SIDE_ANGLE[side]) % 360) + 360) % 360, side };
}

// ── Sun patches and hours ───────────────────────────────────────────────
// Floor sample points for one room (an n×n grid, inset from the walls).
function samplesFor(r, n) {
  const pts = [];
  const w = r.x1 - r.x0, h = r.y1 - r.y0;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    pts.push([r.x0 + w * ((i + 0.5) / n), r.y0 + h * ((j + 0.5) / n)]);
  }
  return pts;
}

// Lit cells of every room at one sun position: { [roomId]: Uint8Array n*n }.
// blockedRooms: ids of rooms a neighbouring building shades right now.
export function sunPatches(plan, sun, { n = 24, blockedRooms = null } = {}) {
  const out = {};
  for (const r of plan.rooms) {
    const cells = new Uint8Array(n * n);
    if (sun.el > 0 && !blockedRooms?.has(r.id)) {
      const w = r.x1 - r.x0, h = r.y1 - r.y0;
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
        const x = r.x0 + w * ((i + 0.5) / n), y = r.y0 + h * ((j + 0.5) / n);
        cells[j * n + i] = spotSeesOut(plan, x, y, sun) ? 1 : 0;
      }
    }
    out[r.id] = cells;
  }
  return out;
}

// Day steps for one date at the pin: every `stepMin` minutes the sun is up.
// Searches a ±12h window around solar noon in UTC, so no time-zone data is
// needed for the maths itself (only for the clock labels).
export function daySunSteps(lat, lon, y, m, d, stepMin = 15) {
  const noonUtcMs = Date.UTC(y, m, d, 12, 0, 0) - (lon / 15) * 3600000;
  const steps = [];
  for (let k = -12 * 60; k <= 12 * 60; k += stepMin) {
    const date = new Date(noonUtcMs + k * 60000);
    const el = computeSolarElevation(lat, lon, date);
    if (el <= 0) continue;
    steps.push({ ms: date.getTime(), el, az: computeSolarAzimuth(lat, lon, date) });
  }
  return steps;
}

export function sunAt(lat, lon, ms) {
  const date = new Date(ms);
  return { el: computeSolarElevation(lat, lon, date), az: computeSolarAzimuth(lat, lon, date) };
}

// Hours of direct sun per room on the 15th of each month (or one month).
// "Hours" = time with a sun patch somewhere on the room's floor; "share"
// = average share of the floor lit while the sun is up, for how big the
// patch is. Neighbours are checked from each room's centre at window
// height -- the honest limit of a footprint-and-height map.
export function roomSunHours(plan, { lat, lon, year, upBearing, buildings, floor, months = [0,1,2,3,4,5,6,7,8,9,10,11], stepMin = 20, n = 7 }) {
  const windowH = floor * FLOOR_TO_FLOOR_M + 1.5;
  const result = plan.rooms.map((r) => ({ id: r.id, name: r.name, outdoor: r.outdoor, months: {} }));
  const samples = plan.rooms.map((r) => samplesFor(r, n));
  const origins = plan.rooms.map((r) => planToWorld(plan, upBearing, (r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2));
  for (const m of months) {
    const steps = daySunSteps(lat, lon, year, m, 15, stepMin);
    const lit = plan.rooms.map(() => 0);
    const litAm = plan.rooms.map(() => 0);
    const share = plan.rooms.map(() => 0);
    let shadedOutside = 0;
    for (const st of steps) {
      const sun = sunInPlan(st.az, st.el, upBearing);
      let anyBlocked = false;
      plan.rooms.forEach((r, idx) => {
        // Neighbours are checked from each room's own spot in the building.
        if (neighboursBlock(buildings, sun, windowH, origins[idx][0], origins[idx][1])) { anyBlocked = true; return; }
        let c = 0;
        for (const [x, y] of samples[idx]) if (spotSeesOut(plan, x, y, sun)) c++;
        if (c > 0) { lit[idx]++; if (st.az < 180) litAm[idx]++; }
        share[idx] += c / samples[idx].length;
      });
      if (anyBlocked) shadedOutside++;
    }
    plan.rooms.forEach((r, idx) => {
      result[idx].months[m] = {
        hours: Math.round((lit[idx] * stepMin / 60) * 10) / 10,
        // Sun in the east (before solar noon) vs the west (after).
        morning: Math.round((litAm[idx] * stepMin / 60) * 10) / 10,
        afternoon: Math.round(((lit[idx] - litAm[idx]) * stepMin / 60) * 10) / 10,
        share: steps.length ? Math.round((share[idx] / steps.length) * 100) : 0,
      };
    });
    result.forEach((r) => { r.months[m].daylightHours = Math.round((steps.length * stepMin / 60) * 10) / 10; r.months[m].neighbourShadedHours = Math.round((shadedOutside * stepMin / 60) * 10) / 10; });
  }
  return result;
}

// Local clock label for an instant in an IANA zone, browser-side via Intl.
export function clockLabel(ms, timeZone) {
  try {
    return new Intl.DateTimeFormat('en-IN', { timeZone: timeZone || undefined, hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(ms));
  } catch {
    return new Date(ms).toISOString().slice(11, 16) + ' UTC';
  }
}

// Rooms a neighbouring building shades at this sun position.
export function blockedRoomsAt(plan, sun, buildings, windowHeightM, upBearing) {
  const out = new Set();
  if (!buildings?.length || sun.el <= 0) return out;
  for (const r of plan.rooms) {
    const [ox, oy] = planToWorld(plan, upBearing, (r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2);
    if (neighboursBlock(buildings, sun, windowHeightM, ox, oy)) out.add(r.id);
  }
  return out;
}
