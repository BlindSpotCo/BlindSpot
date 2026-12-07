'use client';
// components/floor-plan/RoomSun3D.js
//
// The floor plan as a cut-away 3D model (no ceilings, so you look down into
// every room), with the real sun patch drawn on each floor. The patches are
// NOT a lighting effect: they are painted from lib/floorplan/roomSun.js,
// the same trace that produces the hours table, so the picture and the
// numbers can never disagree. The directional light only shades the walls
// so the model reads as 3D.
//
// Loaded with next/dynamic (ssr: false) by RoomSunPanel -- three.js needs
// the browser.

import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CEILING_M } from '@/lib/floorplan/roomSun';

const WALL_T = 0.12;
const OPENING_Z = { window: [0.9, 2.1], balcony_door: [0, 2.2], opening: [0, 2.6] };
const COLORS = {
  floor: '#EFE6D6',
  outdoor: '#E3D8C3',
  active: '#F3DDB9',
  patch: [245, 195, 67],
  wall: '#FFFDF8',
  glass: '#9CC3DA',
  ground: '#F3EFE7',
  sun: '#F5C343',
};

// Openings on a wall, including ones listed only on the neighbouring
// room's copy of the same wall -- the trace treats them as shared, so the
// drawing must too.
function openingsFor(edge, edges) {
  const list = [...edge.openings];
  for (const e of edges) {
    if (e === edge || e.dir !== edge.dir || Math.abs(e.c - edge.c) > 0.08) continue;
    for (const o of e.openings) if (o.b > edge.a && o.a < edge.b) list.push({ ...o, a: Math.max(o.a, edge.a), b: Math.min(o.b, edge.b) });
  }
  return list.sort((p, q) => p.a - q.a);
}

function box(w, h, d, mat) {
  return new THREE.Mesh(new THREE.BoxGeometry(Math.max(w, 0.001), Math.max(h, 0.001), Math.max(d, 0.001)), mat);
}

function labelSprite(text) {
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d');
  const font = '600 44px Geist, system-ui, sans-serif';
  ctx.font = font;
  const w = Math.ceil(ctx.measureText(text).width) + 40;
  c.width = w; c.height = 72;
  ctx.font = font;
  ctx.fillStyle = 'rgba(255,253,248,0.92)';
  ctx.beginPath();
  ctx.roundRect(0, 0, w, 72, 36);
  ctx.fill();
  ctx.fillStyle = '#3B3326';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 20, 38);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false }));
  s.scale.set((w / 72) * 0.42, 0.42, 1);
  s.renderOrder = 10;
  return s;
}

export default function RoomSun3D({ plan, patches, n, sun, activeRoom, onPickRoom, height = 460 }) {
  const mountRef = useRef(null);
  const stateRef = useRef(null);
  const pickRef = useRef(onPickRoom);
  useEffect(() => { pickRef.current = onPickRoom; }, [onPickRoom]);

  // Build the scene once per plan.
  useEffect(() => {
    const mount = mountRef.current;
    if (!mount || !plan?.rooms?.length) return undefined;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, mount.clientWidth / height, 0.1, 500);
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(mount.clientWidth, height);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    mount.appendChild(renderer.domElement);

    const cx = plan.width / 2, cz = plan.depth / 2;
    const span = Math.max(plan.width, plan.depth, 4);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(cx, 0, cz);
    controls.enableDamping = true;
    controls.maxPolarAngle = Math.PI * 0.47;
    controls.minDistance = span * 0.4;
    controls.maxDistance = span * 3;
    camera.position.set(cx - span * 0.35, span * 1.05, cz + span * 0.95);
    controls.update();

    scene.add(new THREE.HemisphereLight('#FFF8EC', '#B9AE98', 1.6));
    const sunLight = new THREE.DirectionalLight('#FFE7B0', 1.4);
    sunLight.target.position.set(cx, 0, cz);
    scene.add(sunLight, sunLight.target);

    const ground = new THREE.Mesh(new THREE.PlaneGeometry(span * 6, span * 6), new THREE.MeshBasicMaterial({ color: COLORS.ground }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(cx, -0.02, cz);
    scene.add(ground);

    const wallMat = new THREE.MeshLambertMaterial({ color: COLORS.wall });
    const glassMat = new THREE.MeshLambertMaterial({ color: COLORS.glass, transparent: true, opacity: 0.35 });

    // Floors: one canvas texture per room, repainted when the patches move.
    const floors = {};
    for (const r of plan.rooms) {
      const canvas = document.createElement('canvas');
      canvas.width = 128; canvas.height = 128;
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.magFilter = THREE.LinearFilter;
      // Basic, not lit: the floor shows the traced sun patch, not a light effect.
      const mat = new THREE.MeshBasicMaterial({ map: tex });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(r.x1 - r.x0, r.y1 - r.y0), mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set((r.x0 + r.x1) / 2, 0.005, (r.y0 + r.y1) / 2);
      mesh.userData.roomId = r.id;
      scene.add(mesh);
      floors[r.id] = { canvas, tex, mesh, room: r };
      const lbl = labelSprite(r.name);
      lbl.position.set((r.x0 + r.x1) / 2, 0.35, (r.y0 + r.y1) / 2);
      scene.add(lbl);
    }

    // Walls: each room draws its own half of a wall, set just inside the
    // room, with gaps for openings (solid below the sill, above the head,
    // glass in windows).
    for (const e of plan.edges) {
      const inward = (e.side === 'top' || e.side === 'left') ? 1 : -1;
      const off = e.c + inward * (WALL_T / 4);
      const ops = openingsFor(e, plan.edges);
      let cursor = e.a;
      const piece = (a, b, z0, z1, mat) => {
        if (b - a < 0.01 || z1 - z0 < 0.01) return;
        const len = b - a, mid = (a + b) / 2, h = z1 - z0;
        const m = e.dir === 'h' ? box(len, h, WALL_T / 2, mat) : box(WALL_T / 2, h, len, mat);
        if (e.dir === 'h') m.position.set(mid, z0 + h / 2, off); else m.position.set(off, z0 + h / 2, mid);
        scene.add(m);
      };
      for (const o of ops) {
        const a = Math.max(o.a, cursor), b = Math.min(o.b, e.b);
        if (b <= a) continue;
        piece(cursor, a, 0, CEILING_M, wallMat);
        const [lo, hi] = OPENING_Z[o.kind] || OPENING_Z.window;
        piece(a, b, 0, lo, wallMat);
        piece(a, b, hi, CEILING_M, wallMat);
        if (o.kind === 'window') piece(a, b, lo, hi, glassMat);
        cursor = b;
      }
      piece(cursor, e.b, 0, CEILING_M, wallMat);
    }

    // Sun marker: a ball out in the sky along the sun's direction.
    const sunBall = new THREE.Mesh(new THREE.SphereGeometry(span * 0.05, 24, 16), new THREE.MeshBasicMaterial({ color: COLORS.sun }));
    const rayGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
    const ray = new THREE.Line(rayGeo, new THREE.LineDashedMaterial({ color: COLORS.sun, dashSize: 0.4, gapSize: 0.3 }));
    scene.add(sunBall, ray);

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
      if (hit) pickRef.current?.(hit.object.userData.roomId);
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

    stateRef.current = { floors, sunLight, sunBall, ray, rayGeo, cx, cz, span };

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
      stateRef.current = null;
    };
  }, [plan, height]);

  // Repaint floors when the sun patches or the picked room change.
  useEffect(() => {
    const st = stateRef.current;
    if (!st || !patches) return;
    const [pr, pg, pb] = COLORS.patch;
    for (const f of Object.values(st.floors)) {
      const ctx = f.canvas.getContext('2d');
      const W = f.canvas.width, H = f.canvas.height;
      ctx.fillStyle = f.room.id === activeRoom ? COLORS.active : (f.room.outdoor ? COLORS.outdoor : COLORS.floor);
      ctx.fillRect(0, 0, W, H);
      const cells = patches[f.room.id];
      if (cells) {
        const cw = W / n, ch = H / n;
        ctx.fillStyle = `rgba(${pr},${pg},${pb},0.85)`;
        for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
          if (cells[j * n + i]) ctx.fillRect(Math.floor(i * cw), Math.floor(j * ch), Math.ceil(cw) + 1, Math.ceil(ch) + 1);
        }
      }
      if (f.room.id === activeRoom) {
        ctx.strokeStyle = '#AF5F30'; ctx.lineWidth = 6; ctx.strokeRect(3, 3, W - 6, H - 6);
      }
      f.tex.needsUpdate = true;
    }
  }, [plan, patches, n, activeRoom]);

  // Move the sun marker and the light.
  useEffect(() => {
    const st = stateRef.current;
    if (!st || !sun) return;
    const up = sun.el > 0;
    const dist = st.span * 0.9;
    const ce = Math.cos(Math.max(sun.el, 0) * Math.PI / 180);
    const se = Math.sin(Math.max(sun.el, 2) * Math.PI / 180);
    const pos = new THREE.Vector3(st.cx + sun.dx * dist * ce, dist * se, st.cz + sun.dy * dist * ce);
    st.sunBall.position.copy(pos);
    st.sunBall.visible = up;
    st.rayGeo.setFromPoints([pos, new THREE.Vector3(st.cx, 0, st.cz)]);
    st.ray.computeLineDistances();
    st.ray.visible = up;
    st.sunLight.position.copy(pos);
    st.sunLight.intensity = up && !sun.blocked ? 1.4 : 0.2;
  }, [plan, sun]);

  return <div ref={mountRef} style={{ width: '100%', height, touchAction: 'none', cursor: 'grab' }} />;
}
