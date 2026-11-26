import { scene } from '@tatva/core';

/**
 * G-13 gap close: the Layers panel model, kept apart from React and Konva so it is tested alone.
 * Rows list elements top to bottom (what is drawn last comes first), each container followed by its
 * children. Moving up and down uses the same fractional `z` reorder ops as Bring forward and Send
 * backward, so it saves and undoes like any other change.
 *
 * Hide and show: the element model has no hidden field and the API checks props strictly, so a hidden
 * mark cannot travel in the document without a contracts change. Hidden is kept on this device, per
 * canvas (`localStorage`); a hidden element is not drawn and not hit, but it stays in the document,
 * and exports and the shared viewer still draw it.
 */
export interface LayerRow {
  id: string;
  depth: number;
  label: string;
  type: scene.ElementType;
  locked: boolean;
  hidden: boolean;
  ai: boolean;
  /** Whether Move up and Move down can act (not already at the top or bottom of its siblings). */
  canUp: boolean;
  canDown: boolean;
}

export function elementLabel(e: scene.SceneElement): string {
  const raw =
    typeof e.props.name === 'string' && e.props.name
      ? e.props.name
      : typeof e.props.text === 'string' && e.props.text
        ? e.props.text
        : e.type;
  return raw.slice(0, 40) || e.type;
}

export function layerRows(sc: scene.Scene, hidden: ReadonlySet<string>): LayerRow[] {
  const out: LayerRow[] = [];
  const walk = (parent: string | null, depth: number, parentHidden: boolean) => {
    const sib = scene.childrenOf(sc, parent);
    for (let i = sib.length - 1; i >= 0; i--) {
      const e = sib[i]!;
      const isHidden = parentHidden || hidden.has(e.id);
      out.push({
        id: e.id,
        depth,
        label: elementLabel(e),
        type: e.type,
        locked: e.locked,
        hidden: isHidden,
        ai: !!e.props.made_with_ai,
        canUp: i < sib.length - 1,
        canDown: i > 0,
      });
      walk(e.id, depth + 1, isHidden);
    }
  };
  walk(null, 0, false);
  return out;
}

/** The hidden ids and everything inside them. */
export function hiddenClosure(sc: scene.Scene, hidden: ReadonlySet<string>): Set<string> {
  const out = new Set<string>();
  for (const id of hidden)
    if (sc.has(id)) for (const x of [id, ...scene.descendantsOf(sc, id)]) out.add(x);
  return out;
}

/** The scene without hidden elements (what is drawn and hit). */
export function withoutHidden(
  sc: scene.Scene,
  hidden: ReadonlySet<string>,
): Map<string, scene.SceneElement> {
  if (!hidden.size) return new Map(sc);
  const gone = hiddenClosure(sc, hidden);
  return new Map([...sc].filter(([id]) => !gone.has(id)));
}

/** Ops to move a layer one step up (drawn later) or down among its siblings; empty at the ends. */
export function moveLayer(sc: scene.Scene, id: string, dir: 'up' | 'down'): scene.SceneOp[] {
  const move = dir === 'up' ? 'forward' : 'backward';
  const z = scene.zFor(sc, id, move);
  if (z === null) return [];
  const el = sc.get(id)!;
  const sib = scene.childrenOf(sc, el.parent_id).filter((e) => e.id !== id);
  // Neighbours so close a midpoint would collide: renumber the siblings first, then move.
  if (sib.some((e) => Math.abs(e.z - z) < scene.Z_EPSILON)) {
    const renum = scene.renumber(sc, el.parent_id);
    const after = scene.applyOps(sc, renum);
    const z2 = scene.zFor(after, id, move);
    return z2 === null ? renum : [...renum, { op: 'reorder', id, z: z2 }];
  }
  return [{ op: 'reorder', id, z }];
}

/** Toggles one id in the hidden set (a new set). */
export function toggleHidden(hidden: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(hidden);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const hiddenKey = (docId: string) => `tatva.canvas.hidden.${docId}`;
const storage = (): StorageLike | null => {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
};

/** The hidden set kept on this device for one canvas; empty when storage is off or unreadable. */
export function loadHidden(docId: string, s: StorageLike | null = storage()): Set<string> {
  try {
    const raw = s?.getItem(hiddenKey(docId));
    const v: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

export function saveHidden(
  docId: string,
  hidden: ReadonlySet<string>,
  s: StorageLike | null = storage(),
): void {
  try {
    if (!hidden.size) s?.removeItem(hiddenKey(docId));
    else s?.setItem(hiddenKey(docId), JSON.stringify([...hidden]));
  } catch {
    // Storage full or blocked: hidden lasts while the tab is open.
  }
}
