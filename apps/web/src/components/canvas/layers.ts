import { scene } from '@tatva/core';

/**
 * G-13 gap close: the Layers panel model, kept apart from React and Konva so it is tested alone.
 * Rows list elements top to bottom (what is drawn last comes first), each container followed by its
 * children. Moving up and down uses the same fractional `z` reorder ops as Bring forward and Send
 * backward, so it saves and undoes like any other change.
 *
 * Hide and show: `hidden` is an element field (migration 0086), set by an update op, so it saves,
 * undoes and reaches every viewer. A hidden element, and everything inside a hidden container, is
 * not drawn and not hit, but it stays in the document; exports and the shared viewer leave it out.
 */
export interface LayerRow {
  id: string;
  depth: number;
  label: string;
  type: scene.ElementType;
  locked: boolean;
  /** Hidden itself or inside a hidden container. */
  hidden: boolean;
  /** Hidden itself (what the Hide and Show button toggles). */
  ownHidden: boolean;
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

export function layerRows(sc: scene.Scene): LayerRow[] {
  const out: LayerRow[] = [];
  const walk = (parent: string | null, depth: number, parentHidden: boolean) => {
    const sib = scene.childrenOf(sc, parent);
    for (let i = sib.length - 1; i >= 0; i--) {
      const e = sib[i]!;
      const own = e.hidden === true;
      const isHidden = parentHidden || own;
      out.push({
        id: e.id,
        depth,
        label: elementLabel(e),
        type: e.type,
        locked: e.locked,
        hidden: isHidden,
        ownHidden: own,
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

/** The hidden elements and everything inside them. */
export function hiddenClosure(sc: scene.Scene): Set<string> {
  const out = new Set<string>();
  for (const e of sc.values())
    if (e.hidden === true) for (const x of [e.id, ...scene.descendantsOf(sc, e.id)]) out.add(x);
  return out;
}

/** The scene without hidden elements (what is drawn and hit). */
export function withoutHidden(sc: scene.Scene): Map<string, scene.SceneElement> {
  const gone = hiddenClosure(sc);
  if (!gone.size) return new Map(sc);
  return new Map([...sc].filter(([id]) => !gone.has(id)));
}

/** The op that hides a shown element or shows a hidden one; empty when it is not in the scene. */
export function toggleHiddenOps(sc: scene.Scene, id: string): scene.SceneOp[] {
  const el = sc.get(id);
  if (!el) return [];
  return [{ op: 'update', id, fields: { hidden: el.hidden !== true } }];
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
