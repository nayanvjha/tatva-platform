import type { PlanCommand } from '@tatva/design';
import type { GizmoMode } from './gizmo-map';

/**
 * AHS-P05.3: the words of the 3D viewport toolbar and the move, turn and size handles. Plain
 * words, no colour alone: every status has words (doc 23 section 4.2).
 */
export const EDIT3D_COPY = {
  toolbar: '3D tools',
  tools: 'Change the selected piece',
  view: 'View',
  viewMenu: 'View options',
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  locked: (label: string) => `${label} is locked. Unlock it to move it.`,
  lockedChip: 'Locked',
  refused: 'Cannot apply this change.',
  pickFirst: 'Select one piece to move, turn or size it.',
  // AHS-P05.5: the 3D toolbar's Undo and Redo (the shortcut words as the 2D toolbar's).
  history: 'Undo and redo',
  undo: 'Undo',
  redo: 'Redo',
  undoHint: 'Undo (Ctrl or Cmd + Z)',
  redoHint: 'Redo (Shift + Ctrl or Cmd + Z)',
} as const;

/** The gizmo actions on the toolbar, with their keys (R and S stay unbound in 3D). */
export const GIZMO_TOOLS: readonly {
  id: GizmoMode;
  label: string;
  key?: string;
  hint: string;
}[] = [
  { id: 'select', label: 'Select', hint: 'Select pieces; no handles.' },
  {
    id: 'move',
    label: 'Move',
    key: 'G',
    hint: 'Move the selected piece on the floor. Hold Alt to turn snapping off.',
  },
  { id: 'turn', label: 'Turn', key: 'E', hint: 'Turn the selected piece a quarter at a time.' },
  {
    id: 'size',
    label: 'Size',
    hint: 'Change the width and depth of the selected piece. Hold Alt to turn snapping off.',
  },
];

/** The words after an applied change ("Sofa moved 500 mm right."). */
export function editWords(label: string, cmds: readonly PlanCommand[]): string {
  const c = cmds[0];
  if (!c) return '';
  if (c.type === 'move_furniture' && c.by) {
    const parts: string[] = [];
    const { dx_mm: dx, dy_mm: dy } = c.by;
    if (dx) parts.push(`${Math.abs(dx)} mm ${dx > 0 ? 'right' : 'left'}`);
    if (dy) parts.push(`${Math.abs(dy)} mm ${dy > 0 ? 'down the plan' : 'up the plan'}`);
    return `${label} moved ${parts.join(' and ')}.`;
  }
  if (c.type === 'rotate_furniture') return `${label} turned to ${c.rotation_deg} degrees.`;
  if (c.type === 'resize_furniture')
    return `${label} is now ${c.width_mm} by ${c.depth_mm} millimetres.`;
  return `${label} changed.`;
}

/** The words while a typed value is in progress after G or E. */
export function typingWords(t: { kind: 'move' | 'turn'; axis: 'x' | 'y'; text: string }): string {
  const n = t.text || '0';
  return t.kind === 'move'
    ? `Move along plan ${t.axis.toUpperCase()}: ${n} mm. Type a number, X or Y for the direction, Enter applies, Escape cancels.`
    : `Turn by ${n} degrees. Type 90, 180 or 270, Enter applies, Escape cancels.`;
}
