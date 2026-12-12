import * as THREE from 'three';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import type { GizmoMode } from './gizmo-map';

/**
 * AHS-P05.3 (doc 23 sections 4.1 and 4.3): the move, turn and size handles for one piece, a thin
 * wrapper round three.js `TransformControls`. The handles sit on a pivot at the piece's centre on
 * the floor, never on the piece's meshes (those are drawn in plan coordinates). While a handle is
 * dragged, the pivot's change from where it started is copied onto the piece's own objects (its
 * box, loaded model, part pick boxes and outline), so the preview moves only that piece and the
 * scene is not rebuilt. On release the caller turns the change into plan commands; the scene then
 * rebuilds once from the applied plan, or `restore()` puts the objects back.
 *
 * Pointer events are routed in by `View3D` (no listeners of its own), so a press on a handle takes
 * the drag and the camera never sees it (pointer arbitration, doc 23 section 4.1). Movement is on
 * the floor only (plan x and y), turning about the vertical axis in quarter turns, sizing in width
 * and depth only. No easing: the preview follows the pointer, so reduced motion needs nothing more.
 */

export interface GizmoColours {
  /** Plan x handles. */
  x: string;
  /** Plan y handles (scene z). */
  y: string;
  /** The turning ring. */
  ring: string;
  /** A handle under the pointer or being dragged. */
  active: string;
}

/** The handle being dragged, in plan words: one plan axis, or the floor plane. */
export type GizmoAxis = 'x' | 'y' | 'plane' | null;

/** NDC pointer for `TransformControls` (button 0 for press and release, -1 while moving). */
interface Ptr {
  x: number;
  y: number;
  button: number;
}

/** `TransformControls` reads only x, y and button from what its typings call a PointerEvent. */
const ev = (p: Ptr) => p as unknown as PointerEvent;

const TC_MODE = { move: 'translate', turn: 'rotate', size: 'scale' } as const;

export class PieceGizmo {
  readonly tc: TransformControls;
  readonly pivot = new THREE.Object3D();
  private readonly helper: THREE.Object3D;
  private objectsOf: () => THREE.Object3D[] = () => [];
  private objects: THREE.Object3D[] = [];
  private started: { inv: THREE.Matrix4; mats: THREE.Matrix4[] } | null = null;
  private mode: GizmoMode = 'select';
  /** Called once a handle press starts a drag. */
  onStart: () => void = () => undefined;
  /** Called on every drag move, after the pivot moved; may adjust the pivot (snapping). */
  onChange: () => void = () => undefined;
  /** Called when a drag ends with the pointer released. */
  onRelease: () => void = () => undefined;

  constructor(camera: THREE.Camera, scene: THREE.Scene, colours: GizmoColours) {
    // No DOM element: View3D routes the pointer (see the class comment).
    this.tc = new TransformControls(camera);
    this.tc.setSpace('world');
    this.tc.setRotationSnap(Math.PI / 2);
    this.tc.setColors(colours.x, colours.ring, colours.y, colours.active);
    this.tc.showY = false;
    this.tc.showXYZE = false;
    this.tc.addEventListener('mouseDown', () => {
      this.begin();
      this.onStart();
    });
    this.tc.addEventListener('objectChange', () => {
      if (!this.started) return;
      this.onChange();
      this.preview();
    });
    this.tc.addEventListener('mouseUp', () => this.onRelease());
    this.helper = this.tc.getHelper();
    this.helper.visible = false;
    scene.add(this.pivot, this.helper);
  }

  /** Puts the handles on one piece (centre of its top, scene metres), or takes them off (null). */
  attach(
    target: { x: number; y: number; z: number; objects: () => THREE.Object3D[] } | null,
    mode: GizmoMode,
  ) {
    if (this.started) this.restore();
    this.mode = mode;
    if (!target || mode === 'select') {
      this.tc.detach();
      this.helper.visible = false;
      this.objectsOf = () => [];
      return;
    }
    this.objectsOf = target.objects;
    this.pivot.position.set(target.x, target.y, target.z);
    this.pivot.rotation.set(0, 0, 0);
    this.pivot.scale.set(1, 1, 1);
    this.pivot.updateMatrix();
    this.tc.setMode(TC_MODE[mode]);
    // Turning shows only the vertical ring; moving and sizing only the floor handles.
    this.tc.showX = mode !== 'turn';
    this.tc.showZ = mode !== 'turn';
    this.tc.showY = mode === 'turn';
    this.tc.attach(this.pivot);
    this.helper.visible = true;
  }

  get active(): GizmoMode {
    return this.mode;
  }

  get dragging(): boolean {
    return this.tc.dragging;
  }

  /** The handle under the pointer or being dragged, in plan words. */
  get axis(): GizmoAxis {
    const a = this.tc.axis;
    if (a === 'X') return 'x';
    if (a === 'Z') return 'y';
    if (a === 'XZ' || a === 'Y' || a === 'XYZ') return 'plane';
    return null;
  }

  /** The pivot's move from the start (scene metres), turn (radians) and scale. */
  delta() {
    const s = this.started ? new THREE.Vector3().setFromMatrixPosition(this.startMatrix()) : null;
    return {
      sx: s ? this.pivot.position.x - s.x : 0,
      sz: s ? this.pivot.position.z - s.z : 0,
      // From the quaternion: the Euler y angle folds a half turn into (pi, 0, pi).
      yaw: 2 * Math.atan2(this.pivot.quaternion.y, this.pivot.quaternion.w),
      scaleX: this.pivot.scale.x,
      scaleZ: this.pivot.scale.z,
    };
  }

  /** The pivot where the drag started. */
  startMatrix(): THREE.Matrix4 {
    return this.started ? this.started.inv.clone().invert() : this.pivot.matrix.clone();
  }

  /** Mouse hover (highlights the handle under the pointer). */
  hover(p: { x: number; y: number }) {
    if (this.helper.visible) this.tc.pointerHover(ev({ ...p, button: -1 }));
  }

  /** A press: true when it landed on a handle (the drag is the gizmo's, not the camera's). */
  down(p: { x: number; y: number }): boolean {
    if (!this.helper.visible) return false;
    const ptr: Ptr = { ...p, button: 0 };
    this.tc.pointerHover(ev(ptr));
    this.tc.pointerDown(ev(ptr));
    return this.tc.dragging;
  }

  move(p: { x: number; y: number }) {
    if (this.tc.dragging) this.tc.pointerMove(ev({ ...p, button: -1 }));
  }

  up(p: { x: number; y: number }) {
    this.tc.pointerUp(ev({ ...p, button: 0 }));
  }

  /** Ends a drag without applying it (Escape, a lost pointer). */
  cancel() {
    this.tc.dragging = false;
    this.tc.axis = null;
    this.restore();
  }

  private begin() {
    this.pivot.updateMatrix();
    // Read now, so a real model that loaded after the handles appeared moves too.
    this.objects = this.objectsOf();
    this.started = {
      inv: this.pivot.matrix.clone().invert(),
      mats: this.objects.map((o) => {
        o.updateMatrix();
        o.matrixAutoUpdate = false;
        return o.matrix.clone();
      }),
    };
  }

  /** Copies the pivot's change onto the piece's objects (their parents sit at the origin). */
  private preview() {
    if (!this.started) return;
    this.pivot.updateMatrix();
    const d = new THREE.Matrix4().multiplyMatrices(this.pivot.matrix, this.started.inv);
    this.objects.forEach((o, i) => {
      o.matrix.multiplyMatrices(d, this.started!.mats[i]!);
      o.matrixWorldNeedsUpdate = true;
    });
  }

  /** Keeps the preview until the rebuild from the applied plan replaces it. */
  keep() {
    this.started = null;
  }

  /** Puts the piece and the pivot back where the drag started. */
  restore() {
    if (this.started) {
      const start = this.startMatrix();
      start.decompose(this.pivot.position, this.pivot.quaternion, this.pivot.scale);
      this.pivot.updateMatrix();
      this.objects.forEach((o, i) => {
        o.matrix.copy(this.started!.mats[i]!);
        o.matrixAutoUpdate = true;
        o.updateMatrix();
      });
    }
    this.started = null;
  }

  /** The screen-independent world point of a handle (for the read-only test hook). */
  handlePoint(name: 'X' | 'Z' | 'XZ' | 'Y', local: [number, number, number]): THREE.Vector3 | null {
    // The helper's first child is the handle set; its `picker` holds the hit shapes by mode.
    const picker = Reflect.get(this.helper.children[0] ?? {}, 'picker') as
      Record<string, THREE.Object3D> | undefined;
    const group = picker?.[this.tc.mode];
    const handle = group?.children.find((c) => c.name === name);
    if (!handle) return null;
    handle.updateWorldMatrix(true, false);
    return new THREE.Vector3(...local).applyMatrix4(handle.matrixWorld);
  }

  dispose() {
    this.tc.detach();
    // Not `tc.dispose()`: it disconnects DOM listeners this wrapper never connected (and throws
    // with no element). The handle meshes are freed by the helper's own dispose.
    (this.helper as THREE.Object3D & { dispose?: () => void }).dispose?.();
    this.helper.removeFromParent();
    this.pivot.removeFromParent();
  }
}
