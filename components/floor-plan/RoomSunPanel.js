'use client';
// components/floor-plan/RoomSunPanel.js
//
// "Sun in each room": the uploaded floor plan as simple 3D rooms, with the
// real sun patch on each floor for any month and time, and a table of how
// many hours of direct sun each room gets.
//
// Flow: the furnishing analysis already returned the plan as an image ->
// on request, /api/floor-plan/geometry reads room rectangles + windows ->
// the person adds the flat's address and floor (and which way the plan
// faces, pre-filled from the plan's north arrow when it has one) ->
// /api/floor-plan/neighbours brings nearby buildings and heights ->
// lib/floorplan/roomSun.js traces the sun; RoomSun3D draws the result.
//
// The page can be opened with ?lat=..&lon=..&floor=.. (e.g. from a
// property report) to skip typing the address.

import { useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  planToMetres, sunInPlan, sunPatches, neighboursBlock, daySunSteps,
  roomSunHours, clockLabel, FLOOR_TO_FLOOR_M,
} from '@/lib/floorplan/roomSun';

const RoomSun3D = dynamic(() => import('./RoomSun3D'), {
  ssr: false,
  loading: () => <div style={{ height: 460, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-dim)', fontSize: 13 }}>Loading 3D view…</div>,
});

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DIRS = [
  ['North', 0], ['North-east', 45], ['East', 90], ['South-east', 135],
  ['South', 180], ['South-west', 225], ['West', 270], ['North-west', 315],
];
const PATCH_N = 24;

function dirName(bearing) {
  const names = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
  return names[Math.round((((bearing % 360) + 360) % 360) / 45) % 8];
}

const CSS = `
.rs { font-family: 'Geist', sans-serif; }
.rs .kick { font-family: 'Geist Mono', monospace; font-size: 11px; text-transform: uppercase; letter-spacing: .14em; font-weight: 600; color: var(--sun); margin: 0; }
.rs-box { border: 1px solid color-mix(in srgb, var(--sun) 55%, transparent); background: var(--paper); }
.rs-btn { font-size: 13px; font-weight: 700; border-radius: 3px; padding: 10px 16px; cursor: pointer; border: 1px solid var(--sun); background: var(--sun); color: #fff; }
.rs-btn.ghost { background: transparent; color: var(--text-mute); border-color: color-mix(in srgb, var(--sun) 45%, transparent); }
.rs-in { font: inherit; font-size: 13px; padding: 8px 10px; border: 1px solid color-mix(in srgb, var(--sun) 40%, transparent); border-radius: 3px; background: var(--bg); color: var(--text); width: 100%; }
.rs-lbl { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .06em; color: var(--text-dim); margin-bottom: 6px; display: block; }
.rs-pill { font-size: 12px; font-weight: 600; padding: 5px 9px; border-radius: 14px; cursor: pointer; border: 1px solid color-mix(in srgb, var(--sun) 40%, transparent); background: transparent; color: var(--text-mute); }
.rs-pill.on { background: var(--sun); border-color: var(--sun); color: #fff; }
.rs-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.rs-table th { text-align: left; font-size: 10.5px; text-transform: uppercase; letter-spacing: .05em; color: var(--text-dim); font-weight: 700; padding: 6px 8px; border-bottom: 1px solid var(--line); }
.rs-table td { padding: 8px; border-bottom: 1px dashed color-mix(in srgb, var(--sun) 25%, transparent); vertical-align: middle; }
.rs-table tr { cursor: pointer; }
.rs-table tr.on td { background: color-mix(in srgb, var(--sun) 10%, transparent); }
.rs-sugg { position: absolute; left: 0; right: 0; top: 100%; z-index: 20; background: var(--paper); border: 1px solid var(--line); box-shadow: 0 8px 20px rgba(0,0,0,.08); max-height: 240px; overflow: auto; }
.rs-sugg button { display: block; width: 100%; text-align: left; padding: 8px 10px; font-size: 12.5px; border: 0; background: transparent; cursor: pointer; color: var(--text); }
.rs-sugg button:hover { background: var(--bg-2); }
@media (max-width: 900px) { .rs-2col { grid-template-columns: 1fr !important; } .rs-ctrls { grid-template-columns: 1fr 1fr !important; } }
`;

function MonthBars({ months, active }) {
  const max = 13;
  return (
    <svg width="96" height="26" viewBox="0 0 96 26" aria-label="Hours of direct sun in each month">
      {MONTHS.map((_, m) => {
        const h = months?.[m]?.hours || 0;
        const bh = Math.max(1, (h / max) * 24);
        return <rect key={m} x={m * 8} y={26 - bh} width="6" height={bh} rx="1" fill={m === active ? '#AF5F30' : 'var(--sun)'} opacity={m === active ? 1 : 0.55} />;
      })}
    </svg>
  );
}

function AddressSearch({ value, onPick }) {
  const [q, setQ] = useState(value?.label || '');
  const [items, setItems] = useState([]);
  const [open, setOpen] = useState(false);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const onChange = (v) => {
    setQ(v);
    clearTimeout(timer.current);
    if (v.trim().length < 2) { setItems([]); return; }
    timer.current = setTimeout(async () => {
      try {
        const res = await fetch(`/api/sunscout/geocode-suggest?q=${encodeURIComponent(v)}`);
        const data = await res.json();
        setItems(Array.isArray(data.results) ? data.results : []);
        setOpen(true);
      } catch { setItems([]); }
    }, 300);
  };
  return (
    <div style={{ position: 'relative' }}>
      <input className="rs-in" value={q} onChange={(e) => onChange(e.target.value)} onFocus={() => items.length && setOpen(true)}
        placeholder="Society or street, city" aria-label="Flat address" />
      {open && items.length > 0 && (
        <div className="rs-sugg">
          {items.map((it, i) => (
            <button key={i} type="button" onClick={() => { setQ(it.displayName); setOpen(false); onPick({ lat: it.lat, lon: it.lon, label: it.displayName }); }}>
              {it.displayName}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default function RoomSunPanel({ imageDataUrl }) {
  const [geo, setGeo] = useState(null);          // geometry response
  const [geoState, setGeoState] = useState('idle'); // idle | loading | error | done
  const [geoErr, setGeoErr] = useState(null);
  const [imgAspect, setImgAspect] = useState(1);
  // ?lat=&lon=&floor= from a report link. Read once at mount: this panel
  // only appears after a client-side analysis, never in server HTML.
  const [loc, setLoc] = useState(() => {
    if (typeof window === 'undefined') return null;
    const sp = new URLSearchParams(window.location.search);
    const lat = parseFloat(sp.get('lat')), lon = parseFloat(sp.get('lon'));
    return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon, label: sp.get('label') || `${lat.toFixed(4)}, ${lon.toFixed(4)}` } : null;
  });
  const [floor, setFloor] = useState(() => {
    if (typeof window === 'undefined') return 3;
    const f = parseInt(new URLSearchParams(window.location.search).get('floor'), 10);
    return Number.isFinite(f) && f >= 0 ? f : 3;
  });
  const [upBearing, setUpBearing] = useState(0);
  const [upFromArrow, setUpFromArrow] = useState(false);
  const [planWidth, setPlanWidth] = useState(12);
  const [widthFromPlan, setWidthFromPlan] = useState(false);
  const [month, setMonth] = useState(() => new Date().getMonth());
  const [stepIdx, setStepIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [nbFor, setNbFor] = useState({ key: null, data: null });
  const [activeRoom, setActiveRoom] = useState(null);

  // Image aspect: room y-fractions are of the image height.
  useEffect(() => {
    if (!imageDataUrl) return;
    const img = new Image();
    img.onload = () => setImgAspect(img.naturalHeight / Math.max(1, img.naturalWidth));
    img.src = imageDataUrl;
  }, [imageDataUrl]);

  // Nearby buildings for the chosen address.
  useEffect(() => {
    if (!loc) return undefined;
    let alive = true;
    const key = `${loc.lat},${loc.lon}`;
    fetch(`/api/floor-plan/neighbours?lat=${loc.lat}&lon=${loc.lon}`)
      .then((r) => r.json()).then((d) => { if (alive) setNbFor({ key, data: d }); })
      .catch(() => { if (alive) setNbFor({ key, data: { buildings: [], error: 'Could not load nearby buildings.' } }); });
    return () => { alive = false; };
  }, [loc]);

  const readShapes = async () => {
    setGeoState('loading'); setGeoErr(null);
    try {
      const res = await fetch('/api/floor-plan/geometry', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ imageDataUrl }) });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || 'Failed');
      if (!data.rooms?.length) throw new Error(data.note || 'No rooms could be read from this plan.');
      setGeo(data);
      if (data.north_deg != null) { setUpBearing(Math.round((360 - data.north_deg) % 360)); setUpFromArrow(true); }
      if (data.plan_width_m) { setPlanWidth(Math.round(data.plan_width_m * 10) / 10); setWidthFromPlan(true); }
      setGeoState('done');
    } catch (e) {
      setGeoErr(e.message || 'Could not read the room shapes.');
      setGeoState('error');
    }
  };

  const nb = loc && nbFor.key === `${loc.lat},${loc.lon}` ? nbFor.data : null;
  const plan = useMemo(() => (geo ? planToMetres(geo, { planWidthM: Math.max(3, Number(planWidth) || 12), imgAspect }) : null), [geo, planWidth, imgAspect]);
  const year = new Date().getFullYear();
  const buildings = useMemo(() => nb?.buildings || [], [nb]);
  const windowH = floor * FLOOR_TO_FLOOR_M + 1.5;

  // Sun-up moments on the 15th of the chosen month, every 10 minutes.
  const steps = useMemo(() => (loc ? daySunSteps(loc.lat, loc.lon, year, month, 15, 10) : []), [loc, year, month]);
  // New month or place: start mid-morning (derived-state reset, same
  // pattern as Map3DShadow's docOrigin).
  const [stepsFor, setStepsFor] = useState(steps);
  if (stepsFor !== steps) {
    setStepsFor(steps);
    if (steps.length) setStepIdx(Math.min(steps.length - 1, Math.round(steps.length * 0.25)));
  }

  const step = steps[Math.min(stepIdx, Math.max(0, steps.length - 1))];
  const sun = useMemo(() => {
    if (!step) return null;
    const s = sunInPlan(step.az, step.el, upBearing);
    return { ...s, blocked: neighboursBlock(buildings, s, windowH) };
  }, [step, upBearing, buildings, windowH]);

  const patches = useMemo(() => (plan && sun ? sunPatches(plan, sun, { n: PATCH_N, blockedOutside: sun.blocked }) : null), [plan, sun]);

  const hours = useMemo(() => {
    if (!plan || !loc || !nb) return null;
    return roomSunHours(plan, { lat: loc.lat, lon: loc.lon, year, upBearing, buildings, floor });
  }, [plan, loc, nb, year, upBearing, buildings, floor]);

  // Play: walk through the day.
  useEffect(() => {
    if (!playing || !steps.length) return undefined;
    const id = setInterval(() => setStepIdx((i) => (i + 1 >= steps.length ? 0 : i + 1)), 140);
    return () => clearInterval(id);
  }, [playing, steps]);

  const best = hours ? [...hours].sort((a, b) => (b.months[month]?.hours || 0) - (a.months[month]?.hours || 0))[0] : null;

  return (
    <div className="rs" style={{ marginBottom: 28 }}>
      <style>{CSS}</style>
      <p className="kick" style={{ marginBottom: 8 }}>Sun in each room</p>
      <div className="rs-box" style={{ padding: '18px 20px' }}>
        {geoState !== 'done' && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
            <p style={{ fontSize: 14, margin: 0, flex: '1 1 320px', lineHeight: 1.5 }}>
              See your plan as 3D rooms and where direct sun actually falls on each floor, for any month and time, with the buildings around you.
            </p>
            <button className="rs-btn" onClick={readShapes} disabled={geoState === 'loading'}>
              {geoState === 'loading' ? 'Reading room shapes…' : 'Show where the sun lands'}
            </button>
            {geoState === 'error' && <p style={{ fontSize: 13, color: 'var(--danger)', margin: 0, width: '100%' }}>{geoErr}</p>}
          </div>
        )}

        {geoState === 'done' && plan && (
          <>
            <div className="rs-ctrls" style={{ display: 'grid', gridTemplateColumns: '2fr 0.7fr 1.2fr 0.8fr', gap: 12, marginBottom: 16 }}>
              <div>
                <span className="rs-lbl">Flat address</span>
                <AddressSearch value={loc} onPick={setLoc} />
              </div>
              <div>
                <span className="rs-lbl">Floor</span>
                <input className="rs-in" type="number" min={0} max={80} value={floor} onChange={(e) => setFloor(Math.max(0, Math.min(80, parseInt(e.target.value, 10) || 0)))} />
              </div>
              <div>
                <span className="rs-lbl">Top of the plan faces</span>
                <select className="rs-in" value={DIRS.some(([, b]) => b === upBearing) ? upBearing : 'custom'} onChange={(e) => { setUpBearing(Number(e.target.value)); setUpFromArrow(false); }}>
                  {!DIRS.some(([, b]) => b === upBearing) && <option value="custom">{Math.round(upBearing)}° (from north arrow)</option>}
                  {DIRS.map(([name, b]) => <option key={b} value={b}>{name}</option>)}
                </select>
              </div>
              <div>
                <span className="rs-lbl">Plan width (m)</span>
                <input className="rs-in" type="number" min={3} max={80} step={0.5} value={planWidth} onChange={(e) => { setPlanWidth(e.target.value); setWidthFromPlan(false); }} />
              </div>
            </div>
            <p style={{ fontSize: 12, color: 'var(--text-dim)', margin: '-6px 0 14px', lineHeight: 1.5 }}>
              {upFromArrow ? 'Direction read from the north arrow on your plan. ' : 'No north arrow read from the plan: set which way the top of the plan faces. '}
              {widthFromPlan ? 'Width read from the dimensions on your plan.' : 'Width is a guess (12 m): change it if you know the size.'}
            </p>

            <div className="rs-2col" style={{ display: 'grid', gridTemplateColumns: '1.6fr 1fr', gap: 18 }}>
              <div>
                <div style={{ border: '1px solid var(--line)', background: 'var(--bg)', position: 'relative' }}>
                  <RoomSun3D plan={plan} patches={patches} n={PATCH_N} sun={sun} activeRoom={activeRoom} onPickRoom={setActiveRoom} />
                  {!loc && (
                    <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(255,253,248,.7)', fontSize: 14, fontWeight: 600, padding: 20, textAlign: 'center' }}>
                      Add the flat&apos;s address above to place the sun.
                    </div>
                  )}
                </div>
                {loc && (
                  <div style={{ marginTop: 12 }}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
                      {MONTHS.map((m, i) => <button key={m} type="button" className={`rs-pill ${i === month ? 'on' : ''}`} onClick={() => setMonth(i)}>{m}</button>)}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                      <button type="button" className="rs-btn ghost" style={{ padding: '7px 12px' }} onClick={() => setPlaying((p) => !p)} aria-label={playing ? 'Pause' : 'Play the day'}>{playing ? 'Pause' : 'Play day'}</button>
                      <input type="range" min={0} max={Math.max(0, steps.length - 1)} value={Math.min(stepIdx, Math.max(0, steps.length - 1))} onChange={(e) => { setPlaying(false); setStepIdx(Number(e.target.value)); }} style={{ flex: 1, accentColor: 'var(--sun)' }} aria-label="Time of day" />
                      <span style={{ fontFamily: 'Geist Mono, monospace', fontSize: 13, fontWeight: 600, minWidth: 74, textAlign: 'right' }}>{step ? clockLabel(step.ms, nb?.timeZone) : '--'}</span>
                    </div>
                    {sun && (
                      <p style={{ fontSize: 12.5, color: 'var(--text-mute)', margin: '8px 0 0' }}>
                        Sun {Math.round(sun.el)}° up, from the {dirName(sun.az)}.
                        {sun.blocked ? ' A nearby building blocks it from your floor right now.' : ''}
                      </p>
                    )}
                  </div>
                )}
              </div>

              <div>
                {!loc && <p style={{ fontSize: 13, color: 'var(--text-dim)', margin: 0 }}>The sun hours per room show up once the address is set.</p>}
                {loc && !hours && <p style={{ fontSize: 13, color: 'var(--text-dim)', margin: 0 }}>Loading nearby buildings…</p>}
                {hours && (
                  <>
                    {best && (best.months[month]?.hours || 0) > 0 && (
                      <p style={{ fontSize: 14, fontWeight: 600, margin: '0 0 12px', lineHeight: 1.45 }}>
                        In {MONTHS[month]}, {best.name} gets the most direct sun: about {best.months[month].hours} hours a day.
                      </p>
                    )}
                    <table className="rs-table">
                      <thead>
                        <tr><th>Room</th><th>Sun, {MONTHS[month]}</th><th>Floor lit</th><th>Year</th></tr>
                      </thead>
                      <tbody>
                        {hours.map((r) => (
                          <tr key={r.id} className={r.id === activeRoom ? 'on' : ''} onClick={() => setActiveRoom(r.id === activeRoom ? null : r.id)}>
                            <td style={{ fontWeight: 600 }}>{r.name}</td>
                            <td>{r.months[month]?.hours ?? 0} h</td>
                            <td>{r.months[month]?.share ?? 0}%</td>
                            <td><MonthBars months={r.months} active={month} /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <p style={{ fontSize: 11.5, color: 'var(--text-dim)', margin: '10px 0 0', lineHeight: 1.5 }}>
                      Sun = hours on the 15th of the month with a sun patch anywhere on that room&apos;s floor. Floor lit = average share of the floor in direct sun while the sun is up.
                    </p>
                  </>
                )}
              </div>
            </div>

            <div style={{ marginTop: 16, fontSize: 11.5, color: 'var(--text-dim)', lineHeight: 1.55 }}>
              {geo.note && <p style={{ margin: '0 0 4px' }}>Plan reading: {geo.note} Check that the 3D rooms and windows match your plan.</p>}
              {nb && !nb.error && (
                <p style={{ margin: '0 0 4px' }}>
                  {nb.buildings.length} nearby building{nb.buildings.length === 1 ? '' : 's'} from OpenStreetMap{nb.assumedCount ? `; ${nb.assumedCount} had no height on the map, so we assumed ${nb.assumedHeightM} m` : ''}.
                </p>
              )}
              {nb?.error && <p style={{ margin: '0 0 4px' }}>Nearby buildings could not be loaded, so shade from neighbours is not counted.</p>}
              <p style={{ margin: 0 }}>Not counted: trees, curtains, your own balcony&apos;s side walls, and the shape of your own building above you.</p>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
