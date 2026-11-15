'use client';

import type { PlanScene } from '@tatva/contracts';
import {
  analysePlan,
  columnPolygon,
  furnitureBoxes,
  levelView,
  planMaterial,
  SCENE_COLOURS,
  stairSolids,
  WALL_TYPES,
  wallSolids,
} from '@tatva/design';
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { prefersReducedMotion, WALK_STEP_M, WALK_TURN_RAD } from './a11y/motion';
import { useFurnitureOn } from './furniture-flag';
import styles from './studio.module.css';

export type Mode3D = 'orbit' | 'iso' | 'walk';

/**
 * 3D from the same plan (spec §5, D-PS-08): walls with their openings cut, floors per room,
 * glass in windows, the plan's floor and wall styles. Three.js, built when this view opens and
 * disposed when it closes. Orbit: drag to turn, scroll to zoom. Isometric: a fixed 30 degree
 * view, drag turns in quarter steps. Walkthrough: eye height 1,600 mm, arrow keys or W A S D to
 * walk, drag to look. A view of the model, not an AI render.
 */
export function View3D({
  plan,
  mode,
  doc,
  levelId,
}: {
  plan: PlanScene;
  mode: Mode3D;
  /** DS-015: the whole plan, for the stairs going up from the floor shown. */
  doc?: PlanScene;
  levelId?: string;
}) {
  const mount = useRef<HTMLDivElement>(null);
  // BF-090: generic furniture as plain boxes, only while PLAN_STUDIO_FURNITURE is on.
  const furnitureOn = useFurnitureOn();
  const boxes = furnitureOn ? furnitureBoxes(plan) : [];
  const [hoverLabel, setHoverLabel] = useState<string | null>(null);
  const [error] = useState<string | null>(() => {
    try {
      const c = document.createElement('canvas');
      return c.getContext('webgl2') || c.getContext('webgl')
        ? null
        : '3D needs WebGL, which this browser has turned off. The 2D plan still works.';
    } catch {
      return '3D needs WebGL, which this browser has turned off. The 2D plan still works.';
    }
  });

  useEffect(() => {
    const el = mount.current;
    if (!el || error) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    } catch {
      return;
    }
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    renderer.shadowMap.enabled = true;
    const canvas = renderer.domElement;
    canvas.className = styles.webgl ?? '';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute(
      'aria-label',
      mode === 'walk'
        ? 'Walkthrough view. Arrow keys walk, drag to look.'
        : '3D view of the plan. Drag to turn, scroll to zoom.',
    );
    canvas.tabIndex = 0;
    el.appendChild(canvas);

    const scene = new THREE.Scene();
    const bg = getComputedStyle(el).getPropertyValue('--tv-bg-sunken').trim();
    scene.background = new THREE.Color(bg || 'white');
    const an = analysePlan(plan);
    // Plan mm to scene metres; plan y becomes scene z.
    const k = 1 / 1000;
    const wallHex = planMaterial(plan.style.wall)?.hex ?? SCENE_COLOURS.wall;
    const floorHex = planMaterial(plan.style.floor)?.hex ?? SCENE_COLOURS.floor;
    const wallMat = new THREE.MeshStandardMaterial({ color: wallHex, roughness: 0.9 });
    const extMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(wallHex).multiplyScalar(0.92),
      roughness: 0.95,
    });
    const glassMat = new THREE.MeshStandardMaterial({
      color: SCENE_COLOURS.glass,
      transparent: true,
      opacity: 0.35,
      roughness: 0.1,
    });
    const floorMat = new THREE.MeshStandardMaterial({
      color: floorHex,
      roughness: 0.8,
      side: THREE.DoubleSide,
    });
    const disposables: { dispose: () => void }[] = [wallMat, extMat, glassMat, floorMat];

    const group = new THREE.Group();
    // DS-014: walls are the face polygons (joins resolved, openings cut) extruded upwards. The
    // shape is drawn in plan x and y, turned so plan y becomes scene z, and extruded downwards
    // from the top of the piece.
    const extrude = (poly: { x: number; y: number }[], z0: number, z1: number) => {
      const shape = new THREE.Shape(poly.map((p) => new THREE.Vector2(p.x * k, p.y * k)));
      const geo = new THREE.ExtrudeGeometry(shape, { depth: (z1 - z0) * k, bevelEnabled: false });
      disposables.push(geo);
      return geo;
    };
    const partitionMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(wallHex).multiplyScalar(0.97),
      roughness: 0.7,
    });
    disposables.push(partitionMat);
    const materialFor = (s: { kind: string; wall_kind: keyof typeof WALL_TYPES }) => {
      if (s.kind === 'glass') return glassMat;
      const m = WALL_TYPES[s.wall_kind].material;
      if (m === 'glass' && s.kind === 'wall') return glassMat;
      return m === 'exterior' ? extMat : m === 'partition' ? partitionMat : wallMat;
    };
    const addSolid = (mesh: THREE.Mesh, z1: number, shadow: boolean) => {
      mesh.rotation.x = Math.PI / 2;
      mesh.position.y = z1 * k;
      mesh.castShadow = shadow;
      mesh.receiveShadow = true;
      group.add(mesh);
    };
    for (const s of wallSolids(plan, an)) {
      const mat = materialFor(s);
      addSolid(new THREE.Mesh(extrude(s.polygon, s.z0, s.z1), mat), s.z1, mat !== glassMat);
    }
    // Columns: drawn to the clear height with the outer-wall material (drawn only, never sized).
    const H3 = plan.wall_height.value_mm;
    for (const c of levelView(plan).columns) {
      addSolid(new THREE.Mesh(extrude(columnPolygon(c), 0, H3), extMat), H3, true);
    }
    // DS-015: stairs going up from this floor, as simple tread and landing blocks.
    if (doc && levelId)
      for (const st of doc.stairs.filter((x) => x.from_level_id === levelId))
        for (const b of stairSolids(st, doc.levels))
          addSolid(new THREE.Mesh(extrude(b.polygon, b.z0, b.z1), extMat), b.z1, true);
    // BF-090: each piece as a box of its true width, depth and height, in a neutral colour, from
    // the same plan as the 2D view. Its label shows on hover (and on focus in the list below).
    const furnMeshes: THREE.Mesh[] = [];
    if (furnitureOn) {
      const furnMat = new THREE.MeshStandardMaterial({
        color: SCENE_COLOURS.furniture,
        roughness: 0.85,
      });
      disposables.push(furnMat);
      for (const b of furnitureBoxes(plan)) {
        const mesh = new THREE.Mesh(extrude([...b.polygon], b.z0, b.z1), furnMat);
        mesh.userData.label = b.label;
        addSolid(mesh, b.z1, true);
        furnMeshes.push(mesh);
      }
    }
    for (const r of an.rooms) {
      if (!r.polygon) continue;
      const shape = new THREE.Shape(r.polygon.map((p) => new THREE.Vector2(p.x * k, p.y * k)));
      const geo = new THREE.ShapeGeometry(shape);
      disposables.push(geo);
      const mesh = new THREE.Mesh(geo, floorMat);
      mesh.rotation.x = Math.PI / 2;
      mesh.position.y = 0.001;
      mesh.receiveShadow = true;
      group.add(mesh);
    }
    scene.add(group);

    const xs = plan.nodes.map((n) => n.x_mm * k);
    const zs = plan.nodes.map((n) => n.y_mm * k);
    const cx = xs.length ? (Math.min(...xs) + Math.max(...xs)) / 2 : 5;
    const cz = zs.length ? (Math.min(...zs) + Math.max(...zs)) / 2 : 5;
    const span = xs.length
      ? Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs), 4)
      : 10;
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(span * 4, span * 4),
      new THREE.MeshStandardMaterial({ color: SCENE_COLOURS.ground, roughness: 1 }),
    );
    disposables.push(ground.geometry, ground.material);
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(cx, -0.002, cz);
    ground.receiveShadow = true;
    scene.add(ground);

    scene.add(new THREE.HemisphereLight(SCENE_COLOURS.sky, SCENE_COLOURS.skyGround, 1.1));
    const sun = new THREE.DirectionalLight(SCENE_COLOURS.sun, 1.6);
    sun.position.set(cx + span, span * 1.5, cz - span * 0.6);
    sun.target.position.set(cx, 0, cz);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const sc = sun.shadow.camera;
    sc.left = -span;
    sc.right = span;
    sc.top = span;
    sc.bottom = -span;
    scene.add(sun, sun.target);

    const H = plan.wall_height.value_mm * k;
    let camera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
    let yaw = mode === 'walk' ? 0 : Math.PI / 4;
    let pitch = mode === 'iso' ? Math.atan(1 / Math.SQRT2) : mode === 'walk' ? 0 : 0.75;
    let dist = span * 1.5;
    // Walk starts at the main door when there is one, else the middle.
    const entrance = an.openings.find(
      (o) => o.opening.kind === 'door' && o.opening.width_mm >= 1_000 && o.centre,
    );
    const eye = new THREE.Vector3(
      entrance?.centre ? entrance.centre.x * k : cx,
      1.6,
      entrance?.centre ? entrance.centre.y * k + 0.8 : cz,
    );
    if (mode === 'iso') {
      camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 500);
    } else {
      camera = new THREE.PerspectiveCamera(mode === 'walk' ? 70 : 45, 1, 0.05, 500);
    }

    const place = () => {
      if (mode === 'walk') {
        camera.position.copy(eye);
        const dir = new THREE.Vector3(
          Math.sin(yaw) * Math.cos(pitch),
          Math.sin(pitch),
          Math.cos(yaw) * Math.cos(pitch),
        );
        camera.lookAt(eye.clone().add(dir));
        return;
      }
      const target = new THREE.Vector3(cx, H * 0.3, cz);
      camera.position.set(
        cx + dist * Math.cos(pitch) * Math.sin(yaw),
        dist * Math.sin(pitch),
        cz + dist * Math.cos(pitch) * Math.cos(yaw),
      );
      camera.lookAt(target);
      if (camera instanceof THREE.OrthographicCamera) {
        const aspect = el.clientWidth / Math.max(1, el.clientHeight);
        const half = (dist / 1.5) * 0.75;
        camera.left = -half * aspect;
        camera.right = half * aspect;
        camera.top = half;
        camera.bottom = -half;
        camera.updateProjectionMatrix();
      }
    };

    const resize = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      renderer.setSize(w, h, false);
      canvas.width = w * renderer.getPixelRatio();
      canvas.height = h * renderer.getPixelRatio();
      if (camera instanceof THREE.PerspectiveCamera) {
        camera.aspect = w / Math.max(1, h);
        camera.updateProjectionMatrix();
      }
      place();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();

    let dragging: { x: number; y: number; yaw: number; pitch: number } | null = null;
    const down = (e: PointerEvent) => {
      dragging = { x: e.clientX, y: e.clientY, yaw, pitch };
      canvas.setPointerCapture(e.pointerId);
      canvas.focus();
    };
    const ray = new THREE.Raycaster();
    const move = (e: PointerEvent) => {
      if (!dragging) {
        if (!furnMeshes.length) return;
        const r = canvas.getBoundingClientRect();
        const ndc = new THREE.Vector2(
          ((e.clientX - r.left) / Math.max(1, r.width)) * 2 - 1,
          -((e.clientY - r.top) / Math.max(1, r.height)) * 2 + 1,
        );
        ray.setFromCamera(ndc, camera);
        const hit = ray.intersectObjects(furnMeshes, false)[0];
        setHoverLabel(hit ? (hit.object.userData.label as string) : null);
        return;
      }
      const dx = (e.clientX - dragging.x) / 200;
      const dy = (e.clientY - dragging.y) / 200;
      if (mode === 'iso') {
        yaw = dragging.yaw - Math.round(dx * 2) * (Math.PI / 2);
      } else if (mode === 'walk') {
        yaw = dragging.yaw - dx;
        pitch = Math.max(-1.2, Math.min(1.2, dragging.pitch - dy));
      } else {
        yaw = dragging.yaw - dx;
        pitch = Math.max(0.1, Math.min(1.5, dragging.pitch + dy));
      }
      place();
    };
    const up = () => {
      dragging = null;
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      if (mode === 'walk') return;
      dist = Math.max(2, Math.min(span * 6, dist * Math.exp(Math.sign(e.deltaY) * 0.1)));
      place();
    };
    const keys = new Set<string>();
    // DS-030: with "reduce motion" on, each key press jumps one step or a turn of 15 degrees
    // instead of gliding while the key is held. The camera never eases or turns by itself.
    const reduced = prefersReducedMotion();
    const kd = (e: KeyboardEvent) => {
      if (mode !== 'walk') return;
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'w', 'a', 's', 'd'].includes(e.key)) {
        e.preventDefault();
        if (!reduced) {
          keys.add(e.key);
          return;
        }
        const fwd = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
        if (e.key === 'ArrowUp' || e.key === 'w') eye.addScaledVector(fwd, WALK_STEP_M);
        if (e.key === 'ArrowDown' || e.key === 's') eye.addScaledVector(fwd, -WALK_STEP_M);
        if (e.key === 'ArrowLeft' || e.key === 'a') yaw += WALK_TURN_RAD;
        if (e.key === 'ArrowRight' || e.key === 'd') yaw -= WALK_TURN_RAD;
        place();
      }
    };
    const ku = (e: KeyboardEvent) => keys.delete(e.key);
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('wheel', wheel, { passive: false });
    canvas.addEventListener('keydown', kd);
    canvas.addEventListener('keyup', ku);

    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (mode === 'walk' && keys.size) {
        const speed = 1.4 * dt;
        const fwd = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
        if (keys.has('ArrowUp') || keys.has('w')) eye.addScaledVector(fwd, speed);
        if (keys.has('ArrowDown') || keys.has('s')) eye.addScaledVector(fwd, -speed);
        if (keys.has('ArrowLeft') || keys.has('a')) yaw += 1.6 * dt;
        if (keys.has('ArrowRight') || keys.has('d')) yaw -= 1.6 * dt;
        place();
      }
      renderer.render(scene, camera);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    if (mode === 'walk') canvas.focus();

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('wheel', wheel);
      canvas.removeEventListener('keydown', kd);
      canvas.removeEventListener('keyup', ku);
      for (const d of disposables) d.dispose();
      renderer.dispose();
      canvas.remove();
    };
  }, [plan, mode, error, doc, levelId, furnitureOn]);

  return (
    <div ref={mount} className={styles.fill} data-testid="view3d">
      {error ? <p className={styles.hint}>{error}</p> : null}
      {hoverLabel ? (
        <p className={styles.furn3dLabel} role="status" data-testid="furniture-3d-label">
          {hoverLabel}
        </p>
      ) : null}
      {boxes.length ? (
        <ul className={styles.furn3dList} aria-label="Furniture in 3D">
          {boxes.map((b) => (
            <li key={b.id}>
              <button
                type="button"
                className={styles.btn}
                onFocus={() => setHoverLabel(b.label)}
                onBlur={() => setHoverLabel(null)}
                onMouseEnter={() => setHoverLabel(b.label)}
                onMouseLeave={() => setHoverLabel(null)}
              >
                {b.label}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {doc && doc.levels.length > 1 ? (
        <p className={styles.honestNote} role="note">
          {`Showing the ${doc.levels.find((l) => l.id === levelId)?.name ?? 'floor'} only. Whole-house 3D with all floors comes later.`}
        </p>
      ) : null}
    </div>
  );
}
