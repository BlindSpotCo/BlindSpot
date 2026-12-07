// app/api/floor-plan/neighbours/route.js
// Nearby building footprints and heights around one address, for the
// room-sun view: a flat on the 3rd floor with a 12-storey tower 20m to its
// west gets no evening sun, whatever its windows look like.
//
// Same source and honesty rule as lib/sunscout/buildingHeights.js
// (OpenStreetMap via Overpass; where a building has no height or levels we
// assume ASSUMED_HEIGHT_M and say how many were assumed). Footprints come
// back in local metres (x = east, y = north) around the pin, so the client
// never touches lat/lon maths. The building the pin sits inside is dropped:
// that is the flat's own building, not a neighbour.

import { NextResponse } from 'next/server';
import '@/lib/sunscout/networkFix';
import { ASSUMED_HEIGHT_M } from '@/lib/sunscout/buildingHeights';
import { timeZoneAt } from '@/lib/tz';

// Public Overpass servers, tried in order: the main one is often busy or
// unreachable from some networks, and the mirrors serve the same data.
const OVERPASS_URLS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];
const RADIUS_M = 200;
const LEVEL_M = 3.2;

function heightOf(tags = {}) {
  const h = parseFloat(String(tags.height || '').replace(/[^0-9.]/g, ''));
  if (Number.isFinite(h) && h > 0) return { h, assumed: false };
  const lv = parseFloat(tags['building:levels']);
  if (Number.isFinite(lv) && lv > 0) return { h: lv * LEVEL_M, assumed: false };
  return { h: ASSUMED_HEIGHT_M, assumed: true };
}

function inside(pt, poly) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

export async function GET(req) {
  const { searchParams } = new URL(req.url);
  const lat = parseFloat(searchParams.get('lat'));
  const lon = parseFloat(searchParams.get('lon'));
  // The tapped building's id from the 3D map, when the flow has one; it is
  // the flat's own building, so it is left out of the neighbours.
  const ownId = (searchParams.get('building') || '').replace(/[^0-9]/g, '');
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 85) {
    return NextResponse.json({ error: 'lat and lon are required.' }, { status: 400 });
  }
  // The pin's IANA zone, so the browser can show local clock times without
  // bundling tz-lookup itself (same split as /api/sunscout/solar).
  const timeZone = timeZoneAt(lat, lon);
  const query = `[out:json][timeout:10];way["building"](around:${RADIUS_M},${lat},${lon});out tags geom;`;
  let data = null;
  let lastErr = null;
  for (const url of OVERPASS_URLS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': 'BlindSpot/1.0 (+https://blindspot.properties; property intelligence platform)',
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) { lastErr = `${new URL(url).host} returned ${res.status}`; continue; }
      data = await res.json();
      break;
    } catch (err) {
      clearTimeout(timer);
      lastErr = `${new URL(url).host}: ${err?.message || err}`;
    }
  }
  if (!data) {
    console.error('[floor-plan/neighbours] every Overpass server failed:', lastErr);
    return NextResponse.json({ buildings: [], timeZone, error: 'Map data could not be reached.' }, { status: 200 });
  }
  try {
    const mPerDegLat = 111320;
    const mPerDegLon = 111320 * Math.cos((lat * Math.PI) / 180);
    const buildings = [];
    let assumedCount = 0;
    let ownHeight = null;
    for (const el of data?.elements || []) {
      if (!Array.isArray(el.geometry) || el.geometry.length < 4) continue;
      const poly = el.geometry.map((g) => [(g.lon - lon) * mPerDegLon, (g.lat - lat) * mPerDegLat]);
      const { h, assumed } = heightOf(el.tags);
      if ((ownId && String(el.id) === ownId) || inside([0, 0], poly)) { ownHeight = assumed ? null : h; continue; }
      if (assumed) assumedCount++;
      buildings.push({ poly: poly.map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10]), h: Math.round(h * 10) / 10, assumed });
    }
    return NextResponse.json({ buildings, timeZone, assumedCount, assumedHeightM: ASSUMED_HEIGHT_M, ownHeight });
  } catch (err) {
    console.error('[floor-plan/neighbours] could not read map data:', err?.message || err);
    return NextResponse.json({ buildings: [], timeZone, error: 'Map data could not be read.' }, { status: 200 });
  }
}
