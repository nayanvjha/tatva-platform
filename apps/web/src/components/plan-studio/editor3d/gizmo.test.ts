import type { PlanFurniture } from '@tatva/contracts';
import { applyPlanCommands, furnitureFootprint, type PlanCommand } from '@tatva/design';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { furnishedPlan } from '../fixture';
import { PieceGizmo } from './gizmo';
import { editWords, typingWords } from './gizmo-copy';
import {
  gizmoRefusal,
  moveCommand,
  pieceRect,
  quarterTurnsOfYaw,
  scaleOfSize,
  sceneToPlan,
  sizeCommand,
  sizeOfScale,
  sizeRefusal,
  SNAP_FACE_MM,
  SNAP_STEP_MM,
  snapFaces,
  snapMove,
  turnCommand,
  typedMove,
  typedNext,
  typedTurn,
  typedValue,
} from './gizmo-map';

const plan = furnishedPlan();
const sofa = plan.furniture.find((f) => f.id === 'sofa_1')!;
const table = plan.furniture.find((f) => f.id === 'table_1')!;
const COMMAND_TYPES = new Set(['move_furniture', 'rotate_furniture', 'resize_furniture']);

describe('gizmo to command mapping (AHS-P05.3)', () => {
  it('maps scene metres to plan millimetres: x to x, scene z to plan y (down the sheet)', () => {
    expect(sceneToPlan(0.5, 0)).toEqual({ dx: 500, dy: 0 });
    expect(sceneToPlan(0, -0.25)).toEqual({ dx: 0, dy: -250 });
    // The same sign through the engine: plus x is right, plus y is down the plan.
    const moved = applyPlanCommands(plan, [moveCommand('sofa_1', 0, 300)!]);
    expect(moved.furniture.find((f) => f.id === 'sofa_1')!.y_mm).toBe(sofa.y_mm + 300);
  });

  it('rounds to whole millimetres, never sends -0 or an empty move', () => {
    expect(moveCommand('sofa_1', 499.6, -0.2)).toEqual({
      type: 'move_furniture',
      id: 'sofa_1',
      by: { dx_mm: 500, dy_mm: 0 },
    });
    expect(Object.is((moveCommand('a', 10, -0.3) as { by: { dy_mm: number } }).by.dy_mm, 0)).toBe(
      true,
    );
    expect(moveCommand('sofa_1', 0.4, -0.4)).toBeNull();
  });

  it('snaps to 10 mm in Professional and 50 mm in Simple, whole mm with Alt', () => {
    const rect = { minX: 1000, maxX: 2000, minY: 1000, maxY: 1500 };
    const base = { rect, faces: [], dx: 123.4, dy: -77.7 };
    expect(snapMove({ ...base, step: SNAP_STEP_MM.advanced, snap: true })).toEqual({
      dx: 120,
      dy: -80,
      to: null,
    });
    expect(snapMove({ ...base, step: SNAP_STEP_MM.simple, snap: true })).toEqual({
      dx: 100,
      dy: -100,
      to: null,
    });
    expect(snapMove({ ...base, step: 50, snap: false })).toEqual({ dx: 123, dy: -78, to: null });
  });

  it('snaps a side onto a wall face or another piece within the face distance', () => {
    const rect = { minX: 1000, maxX: 2000, minY: 1000, maxY: 1500 };
    const wall = { axis: 'x' as const, at: 2600, from: 0, to: 3000, kind: 'wall' as const };
    // The right side ends 40 mm short of the wall: it snaps onto it.
    const s = snapMove({ rect, faces: [wall], dx: 560, dy: 0, step: 10, snap: true });
    expect(s).toEqual({ dx: 600, dy: 0, to: 'wall' });
    // Too far from the face: the grid step instead.
    expect(
      snapMove({ rect, faces: [wall], dx: 600 - SNAP_FACE_MM - 30, dy: 0, step: 10, snap: true })
        .to,
    ).toBeNull();
    // A face that does not run beside the piece is ignored.
    const away = { ...wall, from: 5000, to: 6000 };
    expect(snapMove({ rect, faces: [away], dx: 560, dy: 0, step: 10, snap: true }).to).toBeNull();
    // An axis lock keeps the other axis still, even near a face.
    const floor = { axis: 'y' as const, at: 1520, from: 0, to: 3000, kind: 'piece' as const };
    expect(
      snapMove({ rect, faces: [floor], dx: 200, dy: 0, step: 10, snap: true, axis: 'x' }),
    ).toEqual({ dx: 200, dy: 0, to: null });
  });

  it('finds wall faces and other pieces on the same floor', () => {
    const f = snapFaces(plan, 'sofa_1');
    expect(f.some((x) => x.kind === 'wall' && x.axis === 'x')).toBe(true);
    expect(f.some((x) => x.kind === 'wall' && x.axis === 'y')).toBe(true);
    // The table's sides, not the sofa's own.
    const t = pieceRect(table);
    expect(f.filter((x) => x.kind === 'piece').map((x) => x.at)).toContain(t.minX);
    const own = pieceRect(sofa);
    expect(f.some((x) => x.kind === 'piece' && x.at === own.minX && x.axis === 'x')).toBe(false);
  });

  it('turns: a scene turn of minus a quarter is a quarter clockwise on the plan', () => {
    expect(quarterTurnsOfYaw(-Math.PI / 2)).toBe(1);
    expect(quarterTurnsOfYaw(Math.PI)).toBe(-2);
    expect(quarterTurnsOfYaw(0.2)).toBe(0);
    // The sign agrees with the plan's own footprint: turn the 0 degree corners in the scene and
    // they land on the 90 degree footprint.
    const piece = { ...sofa, x_mm: 0, y_mm: 0, rotation_deg: 0 };
    const yaw = -Math.PI / 2;
    const turned = furnitureFootprint(piece).map((p) => {
      const v = new THREE.Vector3(p.x, 0, p.y).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
      return `${Math.round(v.x)},${Math.round(v.z)}`;
    });
    const at90 = furnitureFootprint({
      ...piece,
      rotation_deg: (turnCommand(piece, quarterTurnsOfYaw(yaw)) as { rotation_deg: number })
        .rotation_deg,
    }).map((p) => `${Math.round(p.x)},${Math.round(p.y)}`);
    expect(new Set(turned)).toEqual(new Set(at90));
    expect(turnCommand(sofa, 4)).toBeNull();
    expect(turnCommand({ ...sofa, rotation_deg: 270 }, 1)).toEqual({
      type: 'rotate_furniture',
      id: 'sofa_1',
      rotation_deg: 0,
    });
  });

  it('sizes width and depth only, swapped for a quarter turn, snapped and kept in range', () => {
    expect(sizeOfScale(sofa, 1.1, 1, 10, true)).toEqual({ width_mm: 1980, depth_mm: 800 });
    const turned = { ...sofa, rotation_deg: 90 };
    expect(sizeOfScale(turned, 1.1, 1, 10, true)).toEqual({ width_mm: 1800, depth_mm: 880 });
    expect(scaleOfSize(turned, { width_mm: 1800, depth_mm: 880 })).toEqual({ sx: 1.1, sz: 1 });
    expect(sizeOfScale(sofa, 0.01, 50, 50, true)).toEqual({ width_mm: 100, depth_mm: 6000 });
    expect(sizeOfScale(sofa, 1.0003, 1, 50, false).width_mm).toBe(1801);
    expect(sizeCommand(sofa, { width_mm: 1800, depth_mm: 800 })).toBeNull();
  });

  it('offers no size handles where the engine would refuse, and none on a locked piece', () => {
    expect(sizeRefusal(sofa)).toBeNull();
    expect(sizeRefusal(table)).toMatch(/made of parts/);
    const listed = { ...sofa, size: { ...sofa.size, source: 'catalogue_listed' } } as PlanFurniture;
    expect(sizeRefusal(listed)).toMatch(/listed or measured/);
    expect(gizmoRefusal({ ...sofa, locked: true })).toBe('Sofa is locked. Unlock it to move it.');
    expect(gizmoRefusal(sofa)).toBeNull();
  });

  it('typed values: G 500 Enter, E 90 Enter; quarter turns only', () => {
    let t = '';
    for (const k of ['5', '0', '0']) t = typedNext(t, k)!;
    expect(typedValue(t)).toBe(500);
    expect(typedNext('500', 'Backspace')).toBe('50');
    expect(typedNext('50', '-')).toBe('-50');
    expect(typedNext('50', 'q')).toBeNull();
    expect(typedValue('')).toBeNull();
    expect(typedMove('sofa_1', 'y', -250)).toEqual({
      type: 'move_furniture',
      id: 'sofa_1',
      by: { dx_mm: 0, dy_mm: -250 },
    });
    expect(typedTurn(sofa, 45)).toEqual({
      refused: 'A piece turns in quarter turns only: 90, 180 or 270.',
    });
    expect(typedTurn(sofa, -90)).toEqual({
      cmd: { type: 'rotate_furniture', id: 'sofa_1', rotation_deg: 270 },
    });
    expect(typingWords({ kind: 'move', axis: 'y', text: '500' })).toMatch(
      /^Move along plan Y: 500/,
    );
  });

  it('every command it makes is a plan furniture command the engine accepts', () => {
    const cmds: PlanCommand[] = [
      moveCommand('sofa_1', -500, 0)!,
      turnCommand(sofa, 2)!,
      sizeCommand(sofa, { width_mm: 1600, depth_mm: 800 })!,
    ];
    for (const c of cmds) expect(COMMAND_TYPES.has(c.type)).toBe(true);
    const next = applyPlanCommands(plan, cmds);
    const s = next.furniture.find((f) => f.id === 'sofa_1')!;
    expect([s.x_mm, s.rotation_deg, s.size.width_mm]).toEqual([sofa.x_mm - 500, 180, 1600]);
    expect(editWords('Sofa', [cmds[0]!])).toBe('Sofa moved 500 mm left.');
  });

  it('a refused move is refused by the same dry run the view does (it snaps back)', () => {
    // Far through the living room's wall.
    expect(() => applyPlanCommands(plan, [moveCommand('sofa_1', 9000, 0)!])).toThrow(
      /does not fit there/,
    );
  });
});

describe('PieceGizmo preview and roll back (AHS-P05.3)', () => {
  const setup = () => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, 1, 0.05, 100);
    camera.position.set(5, 8, 5);
    camera.lookAt(0, 0, 0);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
    mesh.position.set(0, 0.75, 0);
    mesh.updateMatrix();
    const outline = new THREE.Group();
    scene.add(mesh, outline);
    const g = new PieceGizmo(camera, scene, {
      x: '#7d5d2e',
      y: '#6f7358',
      ring: '#7d5d2e',
      active: '#7d5d2e',
    });
    g.attach({ x: 2, y: 0.75, z: 1, objects: () => [mesh, outline] }, 'move');
    return { scene, mesh, outline, g };
  };

  it('moves only the piece while dragging, and puts it back on a refusal', () => {
    const { mesh, outline, g } = setup();
    const before = mesh.matrix.clone();
    g.tc.dispatchEvent({ type: 'mouseDown', mode: 'translate' } as never);
    g.pivot.position.set(2.5, 0.75, 0.8);
    g.tc.dispatchEvent({ type: 'objectChange' } as never);
    const p = new THREE.Vector3().setFromMatrixPosition(mesh.matrix);
    expect([p.x, p.z].map((n) => Math.round(n * 1000))).toEqual([500, -200]);
    expect(new THREE.Vector3().setFromMatrixPosition(outline.matrix).x).toBeCloseTo(0.5);
    // The mesh's own position is untouched: nothing but the preview matrix moved.
    expect(mesh.position.toArray()).toEqual([0, 0.75, 0]);
    const d = g.delta();
    expect(moveCommand('p', sceneToPlan(d.sx, d.sz).dx, sceneToPlan(d.sx, d.sz).dy)).toEqual({
      type: 'move_furniture',
      id: 'p',
      by: { dx_mm: 500, dy_mm: -200 },
    });
    g.restore();
    expect(mesh.matrix.equals(before)).toBe(true);
    expect(mesh.matrixAutoUpdate).toBe(true);
    expect(g.pivot.position.toArray()).toEqual([2, 0.75, 1]);
  });

  it('reads a half turn as a half turn (not the folded Euler angle)', () => {
    const { g } = setup();
    g.attach({ x: 0, y: 0, z: 0, objects: () => [] }, 'turn');
    g.tc.dispatchEvent({ type: 'mouseDown', mode: 'rotate' } as never);
    g.pivot.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
    expect(Math.abs(quarterTurnsOfYaw(g.delta().yaw))).toBe(2);
    g.pivot.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.PI / 2);
    expect(quarterTurnsOfYaw(g.delta().yaw)).toBe(1);
  });

  it('shows no handles in Select, and the ring only when turning', () => {
    const { g } = setup();
    g.attach({ x: 0, y: 0, z: 0, objects: () => [] }, 'turn');
    expect([g.tc.showX, g.tc.showY, g.tc.showZ]).toEqual([false, true, false]);
    g.attach({ x: 0, y: 0, z: 0, objects: () => [] }, 'size');
    expect([g.tc.showX, g.tc.showY, g.tc.showZ, g.tc.mode]).toEqual([true, false, true, 'scale']);
    g.attach({ x: 0, y: 0, z: 0, objects: () => [] }, 'select');
    expect(g.tc.object).toBeUndefined();
    g.dispose();
  });
});
