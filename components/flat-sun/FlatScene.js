'use client';
// components/flat-sun/FlatScene.js
//
// The flat from the uploaded floor plan, modelled in 3D at its real floor
// height on top of its building, with the neighbouring buildings around it
// and the sun at its true position for the chosen date and time.
//
// Light is real: one directional "sun" light with shadow mapping, and every
// wall, the ceiling slab over each room (invisible, but it casts shadow)
// and every neighbouring building cast shadows. So the bright patch on a
// floor is the actual shape of sunlight coming through that window -- not
// painted cells. The hours table on the page comes from
// lib/floorplan/roomSun.js, which traces the same walls, openings and
// ceiling height.
//
// Loaded with next/dynamic (ssr: false) -- three.js needs the browser.

import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CEILING_M, FLOOR_TO_FLOOR_M, worldToPlan } from '@/lib/floorplan/roomSun';

const WALL_T = 0.18;
const OPENING_Z = { window: [0.9, 2.1], balcony_door: [0, 2.4], opening: [0, 2.6] };
const RAIL_H = 1.05;
const NEIGHBOUR_RADIUS_M = 130;
const C = {
  floor: '#F2E6CF',
  outdoor: '#E6D9C1',
  wall: '#FBF7EF',
  glass: '#A9CBE0',
  stack: '#E2DBCE',
  neighbour: '#B9C3CC',
  ground: '#F1ECE3',
  sun: '#F5B83D',
  accent: '#AF5F30',
};

// Openings on a wall, including ones listed only on the neighbouring
// room's copy of the same wall (the trace treats them as shared).
function openingsFor(edge, edges) {
  const list = [...edge.openings];
  for (const e of edges) {
    if (e === edge || e.dir !== edge.dir || Math.abs(e.c - edge.c) > 0.08) continue;
    for (const o of e.openings) if (o.b > edge.a && o.a < edge.b) list.push({ ...o, a: Math.max(o.a, edge.a), b: Math.min(o.b, edge.b) });
  }
  return list.sort((p, q) => p.a - q.a);
}

function textSprite(text, { size = 0.42, bg = 'rgba(255,253,248,0.94)', fg = '#3B3326', weight = 600 } = {}) {
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d');
  const font = `${weight} 44px Geist, system-ui, sans-serif`;
  ctx.font = font;
  const w = Math.ceil(ctx.measureText(text).width) + 40;
  c.width = w; c.height = 72;
  ctx.font = font;
  ctx.fillStyle = bg;
  ctx.beginPath(); ctx.roundRect(0, 0, w, 72, 36); ctx.fill();
  ctx.fillStyle = fg; ctx.textBaseline = 'middle'; ctx.fillText(text, 20, 38);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false }));
  s.scale.set((w / 72) * size, size, 1);
  s.renderOrder = 10;
  return s;
}

// Show each visible wall piece only up to `cut` metres (Infinity = full).
function cutWalls(meshes, cut) {
  for (const m of meshes) {
    const { z0, z1 } = m.userData;
    if (z0 >= cut) { m.visible = false; continue; }
    m.visible = true;
    const top = Math.min(z1, cut);
    m.scale.y = (top - z0) / (z1 - z0);
    m.position.y = z0 + (top - z0) / 2;
  }
}

export default function FlatScene({ plan, upBearing, floor, buildings, sun, daySteps, activeRoom, onPickRoom, view = '3d', walls = 'low', height = 560 }) {
  const mountRef = useRef(null);
  const stRef = useRef(null);
  const pickRef = useRef(onPickRoom);
  useEffect(() => { pickRef.current = onPickRoom; }, [onPickRoom]);

  // ── Build: flat, its building, neighbours ──────────────────────────────
  useEffect(() => {
    const mount = mountRef.current;
    if (!mount || !plan?.rooms?.length) return undefined;

    const floorY = Math.max(0, floor) * FLOOR_TO_FLOOR_M;
    const cx = plan.width / 2, cz = plan.depth / 2;
    const span = Math.max(plan.width, plan.depth, 6);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(38, mount.clientWidth / height, 0.1, 2000);
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(mount.clientWidth, height);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    mount.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(cx, floorY, cz);
    controls.enableDamping = true;
    controls.maxPolarAngle = Math.PI * 0.49;
    controls.minDistance = span * 0.35;
    controls.maxDistance = span * 8;

    // Lights. Low sky fill so sunlit floor reads clearly against shade.
    // Cool, soft sky fill for the shade and a strong warm sun: sunlit floor
    // reads as warm light, shade as cool -- the way a room actually looks.
    const hemi = new THREE.HemisphereLight('#DCE6F5', '#B5AB98', 1.05);
    scene.add(hemi);
    const sunLight = new THREE.DirectionalLight('#FFC768', 4.6);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(4096, 4096);
    const half = span * 0.8;
    Object.assign(sunLight.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: 1, far: 900 });
    sunLight.shadow.camera.updateProjectionMatrix();
    sunLight.shadow.bias = -0.0004;
    sunLight.shadow.normalBias = 0.03;
    sunLight.target.position.set(cx, floorY, cz);
    scene.add(sunLight, sunLight.target);

    const ground = new THREE.Mesh(new THREE.CircleGeometry(NEIGHBOUR_RADIUS_M * 1.6, 64), new THREE.MeshBasicMaterial({ color: C.ground }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(cx, -0.05, cz);
    scene.add(ground);

    const lam = (color, extra = {}) => new THREE.MeshLambertMaterial({ color, ...extra });
    const wallMat = lam(C.wall);
    const glassMat = lam(C.glass, { transparent: true, opacity: 0.28, depthWrite: false });
    const railGlassMat = lam(C.glass, { transparent: true, opacity: 0.18, depthWrite: false });
    const frameMat = lam('#8C8476');
    // Ceiling slabs: never drawn, but they cast shadow -- the slab above is
    // what stops high midday sun from reaching deep into a room.
    const slabMat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });

    const flat = new THREE.Group();
    flat.position.y = floorY;
    scene.add(flat);

    // The building under the flat, so it sits at its real height.
    if (floorY > 0.2) {
      const stack = new THREE.Mesh(new THREE.BoxGeometry(plan.width + 0.4, floorY, plan.depth + 0.4), lam(C.stack, { transparent: true, opacity: 0.55, depthWrite: false }));
      stack.position.set(cx, floorY / 2 - 0.15, cz);
      stack.receiveShadow = true;
      scene.add(stack);
    }

    const floors = {};
    for (const r of plan.rooms) {
      const w = r.x1 - r.x0, d = r.y1 - r.y0;
      const mat = lam(r.outdoor ? C.outdoor : C.floor);
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, 0.12, d), mat);
      mesh.position.set((r.x0 + r.x1) / 2, -0.06, (r.y0 + r.y1) / 2);
      mesh.receiveShadow = true;
      mesh.userData.roomId = r.id;
      flat.add(mesh);

      const slab = new THREE.Mesh(new THREE.BoxGeometry(w + WALL_T, 0.15, d + WALL_T), slabMat);
      slab.position.set((r.x0 + r.x1) / 2, CEILING_M + 0.075, (r.y0 + r.y1) / 2);
      slab.castShadow = true;
      flat.add(slab);

      const outline = new THREE.LineLoop(
        new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(r.x0 + 0.08, 0.02, r.y0 + 0.08), new THREE.Vector3(r.x1 - 0.08, 0.02, r.y0 + 0.08),
          new THREE.Vector3(r.x1 - 0.08, 0.02, r.y1 - 0.08), new THREE.Vector3(r.x0 + 0.08, 0.02, r.y1 - 0.08),
        ]),
        new THREE.LineBasicMaterial({ color: C.accent }),
      );
      outline.visible = false;
      flat.add(outline);

      const lbl = textSprite(r.name);
      lbl.position.set((r.x0 + r.x1) / 2, 0.45, (r.y0 + r.y1) / 2);
      flat.add(lbl);
      floors[r.id] = { mesh, outline };
    }

    // Walls: each room draws its half of a wall just inside the room, with
    // real gaps for openings -- solid below the sill and above the head,
    // glass (which lets light through) in windows.
    // Two copies of every wall: a full-height one that is only a shadow
    // caster (never drawn), and the one you see, which can be cut low so
    // you can look into the rooms. The shadows always come from the full
    // 2.8 m walls, whatever the view shows.
    const shadowWallMat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
    const visibleWalls = [];
    const wallPiece = (e, off, a, b, z0, z1, mat, cast) => {
      if (b - a < 0.01 || z1 - z0 < 0.01) return;
      const len = b - a, mid = (a + b) / 2, h = z1 - z0;
      const geo = e.dir === 'h' ? new THREE.BoxGeometry(len, h, WALL_T / 2) : new THREE.BoxGeometry(WALL_T / 2, h, len);
      const place = (m) => { if (e.dir === 'h') m.position.set(mid, z0 + h / 2, off); else m.position.set(off, z0 + h / 2, mid); };
      if (cast) {
        const caster = new THREE.Mesh(geo, shadowWallMat);
        place(caster); caster.castShadow = true; flat.add(caster);
      }
      const m = new THREE.Mesh(geo.clone(), mat);
      place(m); m.receiveShadow = true;
      m.userData.z0 = z0; m.userData.z1 = z1;
      flat.add(m);
      visibleWalls.push(m);
    };
    for (const e of plan.edges) {
      const inward = (e.side === 'top' || e.side === 'left') ? 1 : -1;
      const off = e.c + inward * (WALL_T / 4);
      let cursor = e.a;
      for (const o of openingsFor(e, plan.edges)) {
        const a = Math.max(o.a, cursor), b = Math.min(o.b, e.b);
        if (b <= a) continue;
        wallPiece(e, off, cursor, a, 0, CEILING_M, wallMat, true);
        const [lo, hi] = OPENING_Z[o.kind] || OPENING_Z.window;
        wallPiece(e, off, a, b, 0, lo, wallMat, true);
        wallPiece(e, off, a, b, hi, CEILING_M, wallMat, true);
        if (o.kind === 'window') wallPiece(e, off, a, b, lo, hi, glassMat, false);
        // Balcony glass: a sliding glass wall, with slim frames every
        // ~1.2 m (the frames cast thin shadows, the glass doesn't).
        if (o.kind === 'balcony_door') {
          wallPiece(e, off, a, b, lo, hi, glassMat, false);
          const n = Math.max(1, Math.round((b - a) / 1.2));
          for (let k = 0; k <= n; k++) {
            const at = a + ((b - a) * k) / n;
            wallPiece(e, off, at - 0.03, at + 0.03, lo, hi, frameMat, true);
          }
        }
        // A balcony's open side: glass railing to 1.05 m with a top rail.
        if (o.kind === 'opening' && plan.rooms[e.room]?.outdoor) {
          wallPiece(e, off, a, b, 0, RAIL_H, railGlassMat, false);
          wallPiece(e, off, a, b, RAIL_H, RAIL_H + 0.05, frameMat, true);
        }
        cursor = b;
      }
      wallPiece(e, off, cursor, e.b, 0, CEILING_M, wallMat, true);
    }

    // Neighbouring buildings, placed around the pin in the plan's frame.
    const nbMat = lam(C.neighbour, { transparent: true, opacity: 0.38, depthWrite: false });
    for (const b of buildings || []) {
      const pts = b.poly.map(([e, n]) => worldToPlan(plan, upBearing, e, n));
      const near = pts.some(([x, z]) => Math.hypot(x - cx, z - cz) < NEIGHBOUR_RADIUS_M);
      if (!near || pts.length < 4) continue;
      const shape = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z)));
      const geo = new THREE.ExtrudeGeometry(shape, { depth: b.h, bevelEnabled: false });
      geo.rotateX(-Math.PI / 2);
      const m = new THREE.Mesh(geo, nbMat);
      m.castShadow = true;
      scene.add(m);
      if (b.h > floorY - 3) {
        const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo, 30), new THREE.LineBasicMaterial({ color: '#A89E8C', transparent: true, opacity: 0.6 }));
        scene.add(edges);
      }
    }

    // North arrow beside the flat.
    const [nx, nz] = (() => { const [x, z] = worldToPlan(plan, upBearing, 0, 1); return [x - cx, z - cz]; })();
    const arrowLen = Math.max(1.6, span * 0.12);
    const arrowAt = new THREE.Vector3(cx + nx * (span * 0.6), floorY + 0.05, cz + nz * (span * 0.6));
    const arrow = new THREE.ArrowHelper(new THREE.Vector3(nx, 0, nz).normalize(), arrowAt, arrowLen, C.accent, arrowLen * 0.35, arrowLen * 0.22);
    scene.add(arrow);
    const nLbl = textSprite('N', { size: 0.6, bg: C.accent, fg: '#fff', weight: 700 });
    nLbl.position.copy(arrowAt.clone().add(new THREE.Vector3(nx, 0, nz).multiplyScalar(arrowLen + 0.6)));
    scene.add(nLbl);

    // Sun: a ball on its real direction, a dashed ray to the flat, and the
    // day's path across the sky.
    const sunR = Math.max(span * 1.25, 16);
    const sunBall = new THREE.Mesh(new THREE.SphereGeometry(Math.max(0.5, span * 0.045), 24, 16), new THREE.MeshBasicMaterial({ color: C.sun }));
    const rayGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
    const ray = new THREE.Line(rayGeo, new THREE.LineDashedMaterial({ color: C.sun, dashSize: 0.5, gapSize: 0.35 }));
    const pathGeo = new THREE.BufferGeometry();
    const path = new THREE.Line(pathGeo, new THREE.LineBasicMaterial({ color: C.sun, transparent: true, opacity: 0.55 }));
    scene.add(sunBall, ray, path);

    // Click a floor to pick that room.
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    let downAt = null;
    const onDown = (ev) => { downAt = [ev.clientX, ev.clientY]; };
    const onUp = (ev) => {
      if (!downAt || Math.hypot(ev.clientX - downAt[0], ev.clientY - downAt[1]) > 5) return;
      const rect = renderer.domElement.getBoundingClientRect();
      ndc.set(((ev.clientX - rect.left) / rect.width) * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1);
      raycaster.setFromCamera(ndc, camera);
      const hit = raycaster.intersectObjects(Object.values(floors).map((f) => f.mesh))[0];
      pickRef.current?.(hit ? hit.object.userData.roomId : null);
    };
    renderer.domElement.addEventListener('pointerdown', onDown);
    renderer.domElement.addEventListener('pointerup', onUp);

    let raf = 0;
    const loop = () => { controls.update(); renderer.render(scene, camera); raf = requestAnimationFrame(loop); };
    loop();

    const ro = new ResizeObserver(() => {
      const w = mount.clientWidth;
      camera.aspect = w / height;
      camera.updateProjectionMatrix();
      renderer.setSize(w, height);
    });
    ro.observe(mount);

    stRef.current = { camera, controls, sunLight, sunBall, ray, rayGeo, path, pathGeo, floors, visibleWalls, cx, cz, floorY, span, sunR };

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onDown);
      renderer.domElement.removeEventListener('pointerup', onUp);
      controls.dispose();
      scene.traverse((o) => {
        o.geometry?.dispose?.();
        const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
        mats.forEach((m) => { m.map?.dispose?.(); m.dispose?.(); });
      });
      renderer.dispose();
      mount.removeChild(renderer.domElement);
      stRef.current = null;
    };
  }, [plan, upBearing, floor, buildings, height]);

  // ── Camera: 3D or straight down ───────────────────────────────────────
  useEffect(() => {
    const st = stRef.current;
    if (!st) return;
    const { camera, controls, cx, cz, floorY, span } = st;
    if (view === 'top') camera.position.set(cx, floorY + span * 1.9, cz + 0.01);
    else camera.position.set(cx - span * 0.45, floorY + span * 1.55, cz + span * 1.2);
    controls.target.set(cx, floorY, cz);
    controls.update();
  }, [view, plan, upBearing, floor, buildings]);

  // ── Sun position, light and path ──────────────────────────────────────
  const dirOf = (dx, dy, el) => {
    const ce = Math.cos(el * Math.PI / 180), se = Math.sin(el * Math.PI / 180);
    return new THREE.Vector3(dx * ce, se, dy * ce);
  };
  useEffect(() => {
    const st = stRef.current;
    if (!st || !sun) return;
    const up = sun.el > 0;
    const centre = new THREE.Vector3(st.cx, st.floorY, st.cz);
    const dir = dirOf(sun.dx, sun.dy, Math.max(sun.el, 0.5));
    st.sunLight.position.copy(centre.clone().add(dir.clone().multiplyScalar(400)));
    st.sunLight.intensity = up ? 4.6 : 0;
    const ballAt = centre.clone().add(dir.clone().multiplyScalar(st.sunR));
    st.sunBall.position.copy(ballAt);
    st.sunBall.visible = up;
    st.rayGeo.setFromPoints([ballAt, centre]);
    st.ray.computeLineDistances();
    st.ray.visible = up;
  }, [sun, plan, upBearing, floor, buildings]);

  useEffect(() => {
    const st = stRef.current;
    if (!st || !daySteps?.length || !sun) return;
    const centre = new THREE.Vector3(st.cx, st.floorY, st.cz);
    const pts = daySteps.map((s) => {
      const rel = (s.az - sun.upBearing) * Math.PI / 180;
      return centre.clone().add(dirOf(Math.sin(rel), -Math.cos(rel), s.el).multiplyScalar(st.sunR));
    });
    st.pathGeo.setFromPoints(pts);
  }, [daySteps, sun, plan, upBearing, floor, buildings]);

  // ── Wall view: cut low (look into the rooms) or full height ─────────────
  useEffect(() => {
    const st = stRef.current;
    if (!st) return;
    cutWalls(st.visibleWalls, walls === 'low' ? 1.2 : Infinity);
  }, [walls, plan, upBearing, floor, buildings]);

  // ── Picked room outline ───────────────────────────────────────────────
  useEffect(() => {
    const st = stRef.current;
    if (!st) return;
    for (const [id, f] of Object.entries(st.floors)) f.outline.visible = Number(id) === activeRoom;
  }, [activeRoom, plan, upBearing, floor, buildings]);

  return <div ref={mountRef} style={{ width: '100%', height, touchAction: 'none', cursor: 'grab' }} />;
}
