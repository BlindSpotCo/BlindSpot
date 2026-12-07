'use client';
// components/flat-sun/FlatSun.js
//
// "Your flat in 3D" -- opened in a new tab from the flat section of the
// report, after the person has picked their building and seen its shadows.
// The report hands over lat/lon, floor, facing, the address and the tapped
// building's id in the URL. Here they upload the floor plan; we read the
// rooms and windows from it, place the flat at its floor on its building,
// bring in the neighbouring buildings, and show:
//   - the flat in 3D with real sun and shadows for any month and time
//   - hours of direct sun per room (morning / afternoon), month by month
//   - what we read from the plan, drawn over it, so it can be checked.

import { useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { useSearchParams } from 'next/navigation';
import {
  planToMetres, sunInPlan, sunPatches, blockedRoomsAt, daySunSteps,
  roomSunHours, clockLabel, guessUpBearing, FLOOR_TO_FLOOR_M,
} from '@/lib/floorplan/roomSun';
import { LAYOUT_CHOICES, layoutGeometry } from '@/lib/floorplan/layouts';

const FlatScene = dynamic(() => import('./FlatScene'), {
  ssr: false,
  loading: () => <div className="fs-loading">Building your flat in 3D…</div>,
});

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const FACING_BEARING = {
  n: 0, north: 0, ne: 45, 'north-east': 45, e: 90, east: 90, se: 135, 'south-east': 135,
  s: 180, south: 180, sw: 225, 'south-west': 225, w: 270, west: 270, nw: 315, 'north-west': 315,
};
const DIR_NAMES = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
const dirName = (b) => DIR_NAMES[Math.round((((b % 360) + 360) % 360) / 45) % 8];
const SIDE_WORD = { top: 'top', right: 'right', bottom: 'bottom', left: 'left' };
const OPENING_COLOR = { window: '#2F7DB5', balcony_door: '#AF5F30', opening: '#3E9B5F' };

const CSS = `
.fs { font-family: 'Geist', sans-serif; max-width: 1320px; margin: 0 auto; padding: 28px 22px 60px; color: var(--text); }
.fs .kick { font-family: 'Geist Mono', monospace; font-size: 11px; text-transform: uppercase; letter-spacing: .14em; font-weight: 600; color: var(--sun); margin: 0 0 8px; }
.fs h1 { font-size: 30px; font-weight: 700; margin: 0 0 6px; letter-spacing: -.01em; }
.fs .sub { color: var(--text-mute); font-size: 14.5px; margin: 0 0 22px; line-height: 1.5; max-width: 760px; }
.fs-card { border: 1px solid var(--line); background: var(--paper); border-radius: 10px; }
.fs-drop { border: 2px dashed color-mix(in srgb, var(--sun) 55%, transparent); border-radius: 10px; padding: 56px 24px; text-align: center; cursor: pointer; background: var(--paper); transition: background .15s; }
.fs-drop:hover, .fs-drop.drag { background: color-mix(in srgb, var(--sun) 7%, var(--paper)); }
.fs-btn { font: inherit; font-size: 13px; font-weight: 700; border-radius: 8px; padding: 9px 14px; cursor: pointer; border: 1px solid var(--sun); background: var(--sun); color: #fff; }
.fs-btn.ghost { background: var(--paper); color: var(--text); border-color: var(--line); }
.fs-btn.on { background: var(--text); border-color: var(--text); color: #fff; }
.fs-in { font: inherit; font-size: 13px; padding: 8px 10px; border: 1px solid var(--line); border-radius: 8px; background: var(--paper); color: var(--text); width: 100%; }
.fs-lbl { font-size: 10.5px; font-weight: 700; text-transform: uppercase; letter-spacing: .07em; color: var(--text-dim); margin-bottom: 5px; display: block; }
.fs-pill { font: inherit; font-size: 12px; font-weight: 600; padding: 6px 10px; border-radius: 999px; cursor: pointer; border: 1px solid var(--line); background: var(--paper); color: var(--text-mute); }
.fs-pill.on { background: var(--sun); border-color: var(--sun); color: #fff; }
.fs-grid { display: grid; grid-template-columns: minmax(0, 1.75fr) minmax(320px, 1fr); gap: 20px; align-items: start; }
.fs-scene { position: relative; overflow: hidden; border-radius: 10px; border: 1px solid var(--line); background: linear-gradient(#F7F3EC, #EFE9DF); }
.fs-hud { position: absolute; top: 12px; left: 12px; display: flex; gap: 6px; flex-wrap: wrap; }
.fs-clock { position: absolute; top: 12px; right: 12px; background: rgba(255,253,248,.95); border: 1px solid var(--line); border-radius: 10px; padding: 8px 12px; text-align: right; }
.fs-clock b { font-family: 'Geist Mono', monospace; font-size: 18px; display: block; }
.fs-clock span { font-size: 11.5px; color: var(--text-mute); }
.fs-verdict { display: inline-flex; align-items: center; gap: 8px; margin-top: 18px; padding: 12px 18px; border-radius: 10px; background: var(--brand, #3D4116); color: #FFFDF8; font-weight: 700; font-size: 14px; text-decoration: none; box-shadow: 0 6px 18px rgba(28,24,18,.16); }
.fs-verdict:hover { filter: brightness(1.08); }
.fs-loading { height: 560px; display: flex; align-items: center; justify-content: center; color: var(--text-dim); font-size: 14px; }
.fs-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.fs-table th { text-align: left; font-size: 10px; text-transform: uppercase; letter-spacing: .06em; color: var(--text-dim); font-weight: 700; padding: 6px 6px; border-bottom: 1px solid var(--line); white-space: nowrap; }
.fs-table td { padding: 9px 6px; border-bottom: 1px solid var(--line-soft); vertical-align: middle; }
.fs-table tbody tr { cursor: pointer; }
.fs-table tbody tr:hover td { background: var(--bg); }
.fs-table tr.on td { background: color-mix(in srgb, var(--sun) 11%, transparent); }
.fs-dot { display: inline-block; width: 9px; height: 9px; border-radius: 50%; margin-right: 7px; vertical-align: 1px; }
.fs-note { font-size: 12px; color: var(--text-dim); line-height: 1.55; margin: 0; }
.fs-sugg { position: absolute; left: 0; right: 0; top: 100%; z-index: 30; background: var(--paper); border: 1px solid var(--line); border-radius: 8px; box-shadow: 0 10px 24px rgba(0,0,0,.08); max-height: 240px; overflow: auto; }
.fs-sugg button { display: block; width: 100%; text-align: left; padding: 9px 11px; font: inherit; font-size: 12.5px; border: 0; background: transparent; cursor: pointer; color: var(--text); }
.fs-sugg button:hover { background: var(--bg-2); }
@media (max-width: 980px) { .fs-grid { grid-template-columns: 1fr; } }
`;

function MonthBars({ months, active }) {
  return (
    <svg width="84" height="24" viewBox="0 0 84 24" aria-label="Hours of direct sun in each month">
      {MONTHS.map((_, m) => {
        const h = months?.[m]?.hours || 0;
        const bh = Math.max(1, Math.min(22, (h / 12) * 22));
        return <rect key={m} x={m * 7} y={24 - bh} width="5" height={bh} rx="1" fill={m === active ? '#AF5F30' : 'var(--sun)'} opacity={m === active ? 1 : 0.5} />;
      })}
    </svg>
  );
}

function AddressSearch({ onPick }) {
  const [q, setQ] = useState('');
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
        const data = await (await fetch(`/api/sunscout/geocode-suggest?q=${encodeURIComponent(v)}`)).json();
        setItems(Array.isArray(data.results) ? data.results : []); setOpen(true);
      } catch { setItems([]); }
    }, 300);
  };
  return (
    <div style={{ position: 'relative' }}>
      <input className="fs-in" value={q} onChange={(e) => onChange(e.target.value)} placeholder="Society or street, city" aria-label="Flat address" />
      {open && items.length > 0 && (
        <div className="fs-sugg">
          {items.map((it, i) => (
            <button key={i} type="button" onClick={() => { setQ(it.displayName); setOpen(false); onPick({ lat: it.lat, lon: it.lon, label: it.displayName }); }}>{it.displayName}</button>
          ))}
        </div>
      )}
    </div>
  );
}

// The plan image with what we read drawn over it: room boxes and
// openings coloured by kind. The quickest way to spot a misread.
function PlanCheck({ geo, imageDataUrl, activeRoom, onPick }) {
  return (
    <div style={{ position: 'relative', border: '1px solid var(--line)', borderRadius: 8, overflow: 'hidden', background: '#fff' }}>
      {imageDataUrl
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={imageDataUrl} alt="Your floor plan" style={{ width: '100%', display: 'block', opacity: 0.55 }} />
        : <div style={{ paddingTop: `${(geo.aspect || 1) * 100}%` }} />}
      <svg viewBox="0 0 1 1" preserveAspectRatio="none" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}>
        {geo.rooms.map((r, i) => (
          <g key={i} onClick={() => onPick(i)} style={{ cursor: 'pointer' }}>
            <rect x={r.x0} y={r.y0} width={r.x1 - r.x0} height={r.y1 - r.y0}
              fill={i === activeRoom ? 'rgba(175,95,48,.18)' : 'rgba(245,195,67,.10)'} stroke="#AF5F30" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
            {r.openings.map((o, j) => {
              const horiz = o.side === 'top' || o.side === 'bottom';
              const c = o.side === 'top' ? r.y0 : o.side === 'bottom' ? r.y1 : o.side === 'left' ? r.x0 : r.x1;
              return horiz
                ? <line key={j} x1={o.from} x2={o.to} y1={c} y2={c} stroke={OPENING_COLOR[o.kind]} strokeWidth="4" vectorEffect="non-scaling-stroke" />
                : <line key={j} y1={o.from} y2={o.to} x1={c} x2={c} stroke={OPENING_COLOR[o.kind]} strokeWidth="4" vectorEffect="non-scaling-stroke" />;
            })}
          </g>
        ))}
      </svg>
      {geo.rooms.map((r, i) => (
        <span key={i} style={{ position: 'absolute', left: `${((r.x0 + r.x1) / 2) * 100}%`, top: `${((r.y0 + r.y1) / 2) * 100}%`, transform: 'translate(-50%, -50%)', fontSize: 10.5, fontWeight: 600, color: '#5A4A36', background: 'rgba(255,253,248,.85)', padding: '1px 5px', borderRadius: 6, pointerEvents: 'none', whiteSpace: 'nowrap' }}>{r.name}</span>
      ))}
    </div>
  );
}

export default function FlatSun() {
  const params = useSearchParams();
  const initial = useMemo(() => {
    const lat = parseFloat(params.get('lat')), lon = parseFloat(params.get('lon'));
    const f = parseInt(params.get('floor'), 10);
    const facing = (params.get('facing') || '').toLowerCase().trim();
    return {
      loc: Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon, label: params.get('label') || `${lat.toFixed(4)}, ${lon.toFixed(4)}` } : null,
      floor: Number.isFinite(f) && f >= 0 ? f : null,
      facing: params.get('facing') || null,
      facingBearing: FACING_BEARING[facing] ?? null,
      building: params.get('building') || '',
      pinCode: params.get('pin_code') || '',
      layout: params.get('layout') || '',
    };
  }, [params]);

  const [loc, setLoc] = useState(initial.loc);
  const [floor, setFloor] = useState(initial.floor ?? 3);
  const [geo, setGeo] = useState(null);
  const [status, setStatus] = useState('idle'); // idle | loading | error | done
  const [err, setErr] = useState(null);
  const [drag, setDrag] = useState(false);
  const fileRef = useRef(null);
  const [imgAspect, setImgAspect] = useState(1);
  const [upBearing, setUpBearing] = useState(0);
  const [upWhy, setUpWhy] = useState('');
  const [planWidth, setPlanWidth] = useState(12);
  const [widthFromPlan, setWidthFromPlan] = useState(false);
  const [month, setMonth] = useState(() => new Date().getMonth());
  const [stepIdx, setStepIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [view, setView] = useState('3d');
  const [walls, setWalls] = useState('low');
  const [activeRoom, setActiveRoom] = useState(null);
  const [nbFor, setNbFor] = useState({ key: null, data: null });

  // ── Use a read plan or a typical layout ──
  const applyGeometry = (data, aspect) => {
    setImgAspect(aspect);
    if (data.north_deg != null) {
      setUpBearing(Math.round((360 - data.north_deg) % 360));
      setUpWhy('Turned using the north arrow on your plan.');
    } else {
      const g = guessUpBearing(data, initial.facingBearing);
      if (g) {
        setUpBearing(Math.round(g.upBearing));
        setUpWhy(data.typical
          ? `Turned so the balcony faces ${dirName(initial.facingBearing)}, as set in your report.`
          : `Your plan has no north arrow, so we turned it so the ${SIDE_WORD[g.side]} side (balcony / biggest windows) faces ${dirName(initial.facingBearing)}, as set in your report. Turn it if that's wrong.`);
      } else {
        setUpBearing(0);
        setUpWhy(data.typical ? 'Turn the layout until the balcony faces the way yours does.' : 'Your plan has no north arrow. Turn the plan until it matches how your flat sits.');
      }
    }
    if (data.plan_width_m) { setPlanWidth(Math.round(data.plan_width_m * 10) / 10); setWidthFromPlan(true); }
    else { setPlanWidth(12); setWidthFromPlan(false); }
    setGeo(data);
    setActiveRoom(null);
    setStatus('done');
  };

  const handleFile = async (file) => {
    if (!file) return;
    setStatus('loading'); setErr(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch('/api/floor-plan/geometry', { method: 'POST', body: fd });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || 'Could not read this plan.');
      if (!data.rooms?.length) throw new Error(data.note || 'No rooms could be read from this plan. Try a clearer image.');
      const aspect = await new Promise((resolve) => {
        const img = new Image();
        img.onload = () => resolve(img.naturalHeight / Math.max(1, img.naturalWidth));
        img.onerror = () => resolve(1);
        img.src = data.imageDataUrl;
      });
      applyGeometry(data, aspect);
    } catch (e) {
      setErr(e.message || 'Could not read this plan.');
      setStatus('error');
    }
  };

  const pickLayout = (id) => {
    const g = layoutGeometry(id);
    if (g) applyGeometry(g, g.aspect);
  };

  // Opened from the report's popup with a flat type picked (?layout=2bhk):
  // start straight on that typical layout.
  const [layoutFromUrl, setLayoutFromUrl] = useState(false);
  if (!layoutFromUrl && initial.layout && layoutGeometry(initial.layout)) {
    setLayoutFromUrl(true);
    pickLayout(initial.layout);
  }

  // ── Neighbouring buildings ──
  const locKey = loc ? `${loc.lat},${loc.lon}` : null;
  useEffect(() => {
    if (!loc) return undefined;
    let alive = true;
    const key = `${loc.lat},${loc.lon}`;
    const q = new URLSearchParams({ lat: loc.lat, lon: loc.lon });
    if (initial.building) q.set('building', initial.building);
    fetch(`/api/floor-plan/neighbours?${q}`)
      .then((r) => r.json()).then((d) => { if (alive) setNbFor({ key, data: d }); })
      .catch(() => { if (alive) setNbFor({ key, data: { buildings: [], error: 'Could not load nearby buildings.' } }); });
    return () => { alive = false; };
  }, [loc, initial.building]);
  const nb = locKey && nbFor.key === locKey ? nbFor.data : null;
  const buildings = useMemo(() => nb?.buildings || [], [nb]);

  // ── Model ──
  const plan = useMemo(() => (geo ? planToMetres(geo, { planWidthM: Math.max(3, Number(planWidth) || 12), imgAspect }) : null), [geo, planWidth, imgAspect]);
  const year = new Date().getFullYear();
  const windowH = floor * FLOOR_TO_FLOOR_M + 1.5;
  const steps = useMemo(() => (loc ? daySunSteps(loc.lat, loc.lon, year, month, 15, 10) : []), [loc, year, month]);
  // Open on the moment the most floor area is in sun, so the first thing
  // you see is light in the rooms, not a flat in shade at 7 am.
  const bestIdx = useMemo(() => {
    if (!plan || !steps.length) return Math.round(steps.length * 0.3);
    let best = 0, bestLit = -1;
    for (let i = 0; i < steps.length; i += 2) {
      const sn = sunInPlan(steps[i].az, steps[i].el, upBearing);
      const blockedNow = blockedRoomsAt(plan, sn, buildings, windowH, upBearing);
      let lit = 0;
      for (const cells of Object.values(sunPatches(plan, sn, { n: 6, blockedRooms: blockedNow }))) for (const c of cells) lit += c;
      if (lit > bestLit) { bestLit = lit; best = i; }
    }
    return best;
  }, [plan, steps, upBearing, buildings, windowH]);
  const [autoFor, setAutoFor] = useState(null);
  if (autoFor?.steps !== steps || autoFor?.plan !== plan) {
    setAutoFor({ steps, plan });
    if (steps.length) setStepIdx(Math.min(steps.length - 1, bestIdx));
  }
  const step = steps[Math.min(stepIdx, Math.max(0, steps.length - 1))];
  const sun = useMemo(() => (step ? { ...sunInPlan(step.az, step.el, upBearing), upBearing } : null), [step, upBearing]);
  const blocked = useMemo(() => (plan && sun ? blockedRoomsAt(plan, sun, buildings, windowH, upBearing) : new Set()), [plan, sun, buildings, windowH, upBearing]);
  const litNow = useMemo(() => {
    if (!plan || !sun) return {};
    const p = sunPatches(plan, sun, { n: 10, blockedRooms: blocked });
    const out = {};
    for (const [id, cells] of Object.entries(p)) out[id] = cells.some(Boolean);
    return out;
  }, [plan, sun, blocked]);
  const hours = useMemo(() => {
    if (!plan || !loc || !nb) return null;
    return roomSunHours(plan, { lat: loc.lat, lon: loc.lon, year, upBearing, buildings, floor });
  }, [plan, loc, nb, year, upBearing, buildings, floor]);

  useEffect(() => {
    if (!playing || !steps.length) return undefined;
    const id = setInterval(() => setStepIdx((i) => (i + 1 >= steps.length ? 0 : i + 1)), 120);
    return () => clearInterval(id);
  }, [playing, steps]);

  const sorted = hours ? [...hours].sort((a, b) => (b.months[month]?.hours || 0) - (a.months[month]?.hours || 0)) : [];
  const best = sorted[0];
  // "Gets the least" only for rooms people live in, not baths or passages.
  const darkest = sorted.filter((r) => !r.outdoor && !/bath|toilet|wc|passage|corridor|foyer|utility|store/i.test(r.name)).slice(-1)[0];
  const facingText = initial.facing ? `faces ${initial.facing}` : null;
  // Back into the main flow: the verdict for this same flat (same place,
  // floor and facing, pin marked as placed when a building was tapped).
  const verdictHref = (() => {
    if (!loc) return null;
    const q = new URLSearchParams({ lat: String(loc.lat), lon: String(loc.lon) });
    if (initial.pinCode) q.set('pin_code', initial.pinCode);
    if (loc.label) q.set('address', loc.label);
    q.set('floor', String(floor));
    if (initial.facing) q.set('facing', initial.facing);
    if (initial.building) q.set('pin', '1');
    return `/report?${q.toString()}`;
  })();

  return (
    <div className="fs">
      <style>{CSS}</style>
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' }}>
        <div>
          <p className="kick">Your flat in 3D</p>
          <h1>See the sun inside your flat</h1>
        </div>
        {verdictHref && (
          <a className="fs-verdict" href={verdictHref}>See the full verdict for this flat <span aria-hidden="true">→</span></a>
        )}
      </div>
      <p className="sub">
        {loc ? <>{loc.label.split(',').slice(0, 3).join(',')}{` · floor ${floor}`}{facingText ? ` · ${facingText}` : ''}. </> : null}
        Upload the floor plan and we build the flat at its real height, with the buildings around it, and show where direct sun falls in every room through the year.
      </p>

      {status !== 'done' && (
        <>
          {!loc && (
            <div className="fs-card" style={{ padding: 16, marginBottom: 16, maxWidth: 640 }}>
              <span className="fs-lbl">Where is the flat?</span>
              <AddressSearch onPick={setLoc} />
            </div>
          )}
          <div className={`fs-drop${drag ? ' drag' : ''}`}
            onClick={() => fileRef.current?.click()}
            onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => { e.preventDefault(); setDrag(false); handleFile(e.dataTransfer.files?.[0]); }}>
            <input ref={fileRef} type="file" accept=".pdf,.jpg,.jpeg,.png,image/jpeg,image/png,application/pdf" style={{ display: 'none' }} onChange={(e) => handleFile(e.target.files?.[0])} />
            {status === 'loading'
              ? <p style={{ fontSize: 19, fontWeight: 600, color: 'var(--sun)', margin: 0 }}>Reading rooms and windows from your plan…</p>
              : <>
                <p style={{ fontSize: 21, fontWeight: 650, margin: '0 0 6px' }}>Drop your floor plan here, or click to choose</p>
                <p style={{ fontSize: 13, color: 'var(--text-dim)', margin: 0 }}>The builder&apos;s brochure plan works best. PDF, JPG or PNG, up to 4 MB.</p>
              </>}
          </div>
          {status === 'error' && <p style={{ color: 'var(--danger)', fontSize: 13.5, marginTop: 12 }}>{err}</p>}
          <div className="fs-card" style={{ padding: '16px 18px', marginTop: 16, display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <div style={{ flex: '1 1 260px' }}>
              <strong style={{ fontSize: 14.5 }}>No floor plan?</strong>
              <p className="fs-note" style={{ marginTop: 2 }}>Start from a typical flat of your type. It shows how sun moves through a flat like yours at this address, floor and facing.</p>
            </div>
            {LAYOUT_CHOICES.map((l) => (
              <button key={l.id} type="button" className="fs-btn ghost" onClick={() => pickLayout(l.id)}>{l.label}</button>
            ))}
          </div>
        </>
      )}

      {status === 'done' && plan && (
        <div className="fs-grid">
          <div>
            {geo.typical && (
              <div className="fs-card" style={{ padding: '10px 14px', marginBottom: 10, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', background: '#FFF7E8' }}>
                <span style={{ fontSize: 13.5 }}><strong>Typical {geo.typical} layout</strong>, not your actual flat. Switch type:</span>
                {LAYOUT_CHOICES.map((l) => (
                  <button key={l.id} type="button" className={`fs-pill${geo.typical === l.label ? ' on' : ''}`} onClick={() => pickLayout(l.id)}>{l.label}</button>
                ))}
              </div>
            )}
            <div className="fs-scene">
              <FlatScene plan={plan} upBearing={upBearing} floor={floor} buildings={buildings} sun={sun} daySteps={steps}
                activeRoom={activeRoom} onPickRoom={setActiveRoom} view={view} walls={walls} />
              <div className="fs-hud">
                <button type="button" className={`fs-btn ghost${view === '3d' ? ' on' : ''}`} onClick={() => setView('3d')}>3D</button>
                <button type="button" className={`fs-btn ghost${view === 'top' ? ' on' : ''}`} onClick={() => setView('top')}>Top</button>
                <button type="button" className="fs-btn ghost" onClick={() => setWalls((w) => (w === 'low' ? 'full' : 'low'))} title="Walls cut low to see inside, or full height">{walls === 'low' ? 'Full walls' : 'Low walls'}</button>
                <button type="button" className="fs-btn ghost" onClick={() => setUpBearing((b) => (b + 315) % 360)} title="Turn plan left 45°">⟲ Turn</button>
                <button type="button" className="fs-btn ghost" onClick={() => setUpBearing((b) => (b + 45) % 360)} title="Turn plan right 45°">Turn ⟳</button>
              </div>
              {step && (
                <div className="fs-clock">
                  <b>{clockLabel(step.ms, nb?.timeZone)}</b>
                  <span>15 {MONTHS[month]} · sun {Math.round(sun.el)}° from the {dirName(sun.az)}</span>
                </div>
              )}
              {!loc && (
                <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(255,253,248,.85)' }}>
                  <div style={{ width: 'min(460px, 90%)' }}>
                    <span className="fs-lbl">Add the flat&apos;s address to place the sun</span>
                    <AddressSearch onPick={setLoc} />
                  </div>
                </div>
              )}
            </div>

            {loc && (
              <div className="fs-card" style={{ padding: '14px 16px', marginTop: 12 }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
                  {MONTHS.map((m, i) => <button key={m} type="button" className={`fs-pill${i === month ? ' on' : ''}`} onClick={() => setMonth(i)}>{m}</button>)}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <button type="button" className="fs-btn" onClick={() => setPlaying((p) => !p)} style={{ minWidth: 92 }}>{playing ? 'Pause' : '▶ Play day'}</button>
                  <input type="range" min={0} max={Math.max(0, steps.length - 1)} value={Math.min(stepIdx, Math.max(0, steps.length - 1))}
                    onChange={(e) => { setPlaying(false); setStepIdx(Number(e.target.value)); }} style={{ flex: 1, accentColor: 'var(--sun)' }} aria-label="Time of day" />
                  <span style={{ fontSize: 12, color: 'var(--text-dim)', whiteSpace: 'nowrap' }}>
                    {steps.length ? `${clockLabel(steps[0].ms, nb?.timeZone)} – ${clockLabel(steps[steps.length - 1].ms, nb?.timeZone)}` : ''}
                  </span>
                </div>
              </div>
            )}

            <div className="fs-card" style={{ padding: '14px 16px', marginTop: 12, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12 }}>
              <div>
                <span className="fs-lbl">Floor</span>
                <input className="fs-in" type="number" min={0} max={80} value={floor} onChange={(e) => setFloor(Math.max(0, Math.min(80, parseInt(e.target.value, 10) || 0)))} />
              </div>
              <div>
                <span className="fs-lbl">Top of plan faces</span>
                <input className="fs-in" readOnly value={`${dirName(upBearing)} (${Math.round(upBearing)}°)`} />
              </div>
              <div>
                <span className="fs-lbl">Plan width (m)</span>
                <input className="fs-in" type="number" min={3} max={80} step={0.5} value={planWidth} onChange={(e) => { setPlanWidth(e.target.value); setWidthFromPlan(false); }} />
              </div>
              <div style={{ alignSelf: 'end' }}>
                <button type="button" className="fs-btn ghost" style={{ width: '100%' }} onClick={() => { setStatus('idle'); setGeo(null); }}>{geo.typical ? 'Use my floor plan' : 'Upload another plan'}</button>
              </div>
              <p className="fs-note" style={{ gridColumn: '1 / -1' }}>
                {upWhy} {geo.typical ? `A typical ${geo.typical} is about ${planWidth} m wide; change it if yours is bigger or smaller.` : widthFromPlan ? 'Size read from the dimensions on your plan.' : 'Your plan shows no dimensions, so we assumed it is 12 m wide. Change it if you know the size: it decides how deep sun reaches.'}
              </p>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="fs-card" style={{ padding: '16px 16px 10px' }}>
              {!loc && <p className="fs-note">Add the address to see sun hours for each room.</p>}
              {loc && !hours && <p className="fs-note">Loading the buildings around you…</p>}
              {hours && (
                <>
                  {best && (best.months[month]?.hours || 0) > 0 && (
                    <p style={{ fontSize: 15, fontWeight: 650, margin: '0 0 4px', lineHeight: 1.4 }}>
                      In {MONTHS[month]}, {best.name} gets the most direct sun: about {best.months[month].hours} h a day.
                    </p>
                  )}
                  {darkest && darkest !== best && (
                    <p style={{ fontSize: 13, color: 'var(--text-mute)', margin: '0 0 12px' }}>
                      {darkest.name} gets the least: {darkest.months[month]?.hours || 0} h.
                    </p>
                  )}
                  <table className="fs-table">
                    <thead>
                      <tr><th>Room</th><th>Sun · {MONTHS[month]}</th><th>AM / PM</th><th>Floor lit</th><th>Year</th></tr>
                    </thead>
                    <tbody>
                      {hours.map((r) => {
                        const m = r.months[month] || {};
                        return (
                          <tr key={r.id} className={r.id === activeRoom ? 'on' : ''} onClick={() => setActiveRoom(r.id === activeRoom ? null : r.id)}>
                            <td style={{ fontWeight: 600 }}>
                              <span className="fs-dot" title={litNow[r.id] ? 'In sun right now' : 'No direct sun right now'} style={{ background: litNow[r.id] ? '#F5B83D' : 'var(--line)' }} />
                              {r.name}
                            </td>
                            <td style={{ fontWeight: 600 }}>{m.hours ?? 0} h</td>
                            <td style={{ color: 'var(--text-mute)' }}>{m.morning ?? 0} / {m.afternoon ?? 0}</td>
                            <td style={{ color: 'var(--text-mute)' }}>{m.share ?? 0}%</td>
                            <td><MonthBars months={r.months} active={month} /></td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  <p className="fs-note" style={{ marginTop: 10 }}>
                    Sun = hours on the 15th with direct sun anywhere on the room&apos;s floor. AM / PM = before / after midday. Floor lit = average share of the floor in sun while the sun is up. The dot shows sun right now.
                  </p>
                </>
              )}
            </div>

            <div className="fs-card" style={{ padding: 16 }}>
              <span className="fs-lbl">{geo.typical ? `The ${geo.typical} layout` : 'What we read from your plan'}</span>
              <PlanCheck geo={geo} imageDataUrl={geo.imageDataUrl} activeRoom={activeRoom} onPick={(i) => setActiveRoom(i === activeRoom ? null : i)} />
              <p className="fs-note" style={{ marginTop: 8 }}>
                <span style={{ color: OPENING_COLOR.window, fontWeight: 700 }}>■</span> window{'  '}
                <span style={{ color: OPENING_COLOR.balcony_door, fontWeight: 700 }}>■</span> balcony door{'  '}
                <span style={{ color: OPENING_COLOR.opening, fontWeight: 700 }}>■</span> open side.{' '}
                Walls between a room and its balcony are treated as full glass, and the balcony&apos;s outer sides as open with a railing, even where the plan draws only a door.{' '}
                {geo.note} {geo.typical ? 'Your own plan will give your real numbers.' : 'If a window is missing or in the wrong place, the sun hours for that room will be off.'}
              </p>
            </div>

            {verdictHref && (
              <a className="fs-card" href={verdictHref} style={{ padding: '14px 16px', display: 'flex', alignItems: 'center', gap: 12, textDecoration: 'none', color: 'var(--text)', background: '#F4F2E8' }}>
                <span style={{ flex: 1 }}>
                  <strong style={{ fontSize: 14.5, display: 'block' }}>Continue to the verdict</strong>
                  <span className="fs-note">Area + this flat, scored together for this exact spot, floor {floor}{initial.facing ? `, facing ${initial.facing}` : ''}.</span>
                </span>
                <span style={{ fontWeight: 700, color: 'var(--brand, #3D4116)', fontSize: 18 }} aria-hidden="true">→</span>
              </a>
            )}

            <div className="fs-card" style={{ padding: 16 }}>
              <span className="fs-lbl">How this is worked out</span>
              <p className="fs-note">
                Sun position: NOAA solar maths for your exact location and date. Light enters through the windows on your plan and through balcony glass (floor to 2.4 m), below a 2.8 m ceiling, with the slab above casting shade. Neighbouring buildings come from OpenStreetMap
                {nb && !nb.error ? ` (${nb.buildings.length} nearby${nb.assumedCount ? `; ${nb.assumedCount} had no height, so we assumed ${nb.assumedHeightM} m` : ''})` : ''}
                {nb?.error ? ' (could not be loaded this time, so shade from neighbours is not counted)' : ''}.
                The flat is placed at the centre of the building you picked. Not counted: trees, curtains, the side walls of balconies above you.
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
