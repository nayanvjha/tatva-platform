/**
 * The plan editor's one list of shortcuts (DS-029). The keyboard handler in `Editor.tsx`, the
 * toolbar tooltips, the context menu hints and the shortcut sheet all read it, so they cannot
 * disagree. The keys of PS-1's tools and DS-028's selection keys are unchanged (D-DS-080).
 *
 * A key combination is written as `Mod+Shift+Z`: `Mod` is Cmd on a Mac and Ctrl elsewhere.
 * Matching ignores Alt (it turns snapping off while dragging). Tool letters, `?` and `/` are
 * `loose`: Shift does not matter, as in PS-1.
 */

export type ShortcutGroup = 'Tools' | 'Edit' | 'Selection' | 'View' | '3D';

/**
 * When a shortcut applies:
 * - `editor`: always in the editor (not while typing in a field or a dialog);
 * - `selection`: in the 2D view with something selected;
 * - `canvas`, `drag`, `measure`, `dimension`, `note`: handled by the canvas or the note field,
 *   listed here so the sheet shows them; the editor's handler skips them.
 * - `view3d` (AHS-P05.3, doc 23 section 4.4): handled by the 3D editor's view while it has focus;
 *   listed under "3D". R and S are not bound there (they are Room box and Stair in 2D).
 */
export type ShortcutWhen =
  'editor' | 'selection' | 'canvas' | 'drag' | 'measure' | 'dimension' | 'note' | 'view3d';

export interface Shortcut {
  id: string;
  /** Alternatives, any of which works. */
  keys: readonly string[];
  label: string;
  group: ShortcutGroup;
  when: ShortcutWhen;
  /** Shift does not matter (tool letters). */
  loose?: boolean;
}

export const SHORTCUTS: readonly Shortcut[] = [
  // Tools (PS-1's keys, then DS-029's).
  { id: 'tool.select', keys: ['V'], label: 'Select', group: 'Tools', when: 'editor', loose: true },
  { id: 'tool.wall', keys: ['W'], label: 'Wall', group: 'Tools', when: 'editor', loose: true },
  { id: 'tool.room', keys: ['R'], label: 'Room box', group: 'Tools', when: 'editor', loose: true },
  { id: 'tool.door', keys: ['D'], label: 'Door', group: 'Tools', when: 'editor', loose: true },
  { id: 'tool.window', keys: ['N'], label: 'Window', group: 'Tools', when: 'editor', loose: true },
  {
    id: 'tool.measure',
    keys: ['M'],
    label: 'Measure',
    group: 'Tools',
    when: 'editor',
    loose: true,
  },
  { id: 'tool.pan', keys: ['H'], label: 'Pan', group: 'Tools', when: 'editor', loose: true },
  {
    id: 'tool.dimension',
    keys: ['L'],
    label: 'Dimension line',
    group: 'Tools',
    when: 'editor',
    loose: true,
  },
  { id: 'tool.note', keys: ['T'], label: 'Note', group: 'Tools', when: 'editor', loose: true },
  // DS-014.
  { id: 'tool.column', keys: ['C'], label: 'Column', group: 'Tools', when: 'editor', loose: true },
  // DS-015.
  { id: 'tool.stair', keys: ['S'], label: 'Stair', group: 'Tools', when: 'editor', loose: true },
  // Edit.
  { id: 'edit.undo', keys: ['Mod+Z'], label: 'Undo', group: 'Edit', when: 'editor' },
  { id: 'edit.redo', keys: ['Mod+Shift+Z', 'Mod+Y'], label: 'Redo', group: 'Edit', when: 'editor' },
  {
    id: 'edit.escape',
    keys: ['Escape'],
    label: 'Finish or cancel; clear the selection; pressed again, back to Select',
    group: 'Edit',
    when: 'editor',
    loose: true,
  },
  {
    id: 'edit.menu',
    keys: ['Shift+F10', 'ContextMenu'],
    label: 'Open the menu for the selection',
    group: 'Edit',
    when: 'editor',
  },
  {
    id: 'note.save',
    keys: ['Enter'],
    label: 'Save the note being typed',
    group: 'Edit',
    when: 'note',
  },
  {
    id: 'note.cancel',
    keys: ['Escape'],
    label: 'Cancel the note being typed',
    group: 'Edit',
    when: 'note',
  },
  // Selection (DS-028's keys).
  {
    id: 'selection.delete',
    keys: ['Delete', 'Backspace'],
    label: 'Delete the selection',
    group: 'Selection',
    when: 'selection',
    loose: true,
  },
  {
    id: 'selection.duplicate',
    keys: ['Mod+D'],
    label: 'Duplicate (lands to the right)',
    group: 'Selection',
    when: 'selection',
  },
  {
    id: 'selection.nudge',
    keys: ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'],
    label: 'Move by one grid step',
    group: 'Selection',
    when: 'selection',
  },
  {
    id: 'selection.nudge10',
    keys: ['Shift+ArrowLeft', 'Shift+ArrowRight', 'Shift+ArrowUp', 'Shift+ArrowDown'],
    label: 'Move by ten grid steps',
    group: 'Selection',
    when: 'selection',
  },
  {
    id: 'selection.rotateLeft',
    keys: ['['],
    label: 'Rotate a quarter turn left',
    group: 'Selection',
    when: 'selection',
  },
  {
    id: 'selection.rotateRight',
    keys: [']'],
    label: 'Rotate a quarter turn right',
    group: 'Selection',
    when: 'selection',
  },
  {
    id: 'selection.add',
    keys: ['Shift+Click', 'Mod+Click'],
    label: 'Add to or take from the selection',
    group: 'Selection',
    when: 'canvas',
  },
  // View.
  // DS-015: switch floors (no other shortcut used these keys).
  {
    id: 'view.levelUp',
    keys: ['PageUp'],
    label: 'Go to the floor above',
    group: 'View',
    when: 'editor',
  },
  {
    id: 'view.levelDown',
    keys: ['PageDown'],
    label: 'Go to the floor below',
    group: 'View',
    when: 'editor',
  },
  {
    id: 'view.shortcuts',
    keys: ['?'],
    label: 'Show this list of shortcuts',
    group: 'View',
    when: 'editor',
    loose: true,
  },
  {
    id: 'view.pan',
    keys: ['Space+Drag'],
    label: 'Pan in any tool (or drag with the middle button)',
    group: 'View',
    when: 'canvas',
  },
  {
    id: 'view.zoom',
    keys: ['Wheel'],
    label: 'Zoom about the pointer',
    group: 'View',
    when: 'canvas',
  },
  {
    id: 'drag.nosnap',
    keys: ['Alt'],
    label: 'Hold while dragging or drawing to turn snapping and guides off',
    group: 'View',
    when: 'drag',
  },
  {
    id: 'measure.add',
    keys: ['Shift+Click'],
    label: 'Measure tool: add a point and keep a running total',
    group: 'Tools',
    when: 'measure',
  },
  {
    id: 'dimension.chain',
    keys: ['Shift+Click'],
    label: 'Dimension tool: place and carry on from the end (a chain)',
    group: 'Tools',
    when: 'dimension',
  },
  // AHS-P05.3: the 3D editor's keys (doc 23 section 4.4), only while the 3D view has focus.
  {
    id: 'view3d.move',
    keys: ['G'],
    label: 'Move the selected piece; then X or Y, a number in millimetres and Enter',
    group: '3D',
    when: 'view3d',
    loose: true,
  },
  {
    id: 'view3d.turn',
    keys: ['E'],
    label: 'Turn the selected piece; then 90, 180 or 270 and Enter',
    group: '3D',
    when: 'view3d',
    loose: true,
  },
  {
    id: 'view3d.quarter',
    keys: ['[', ']'],
    label: 'Turn the selected piece a quarter turn left or right',
    group: '3D',
    when: 'view3d',
  },
  {
    id: 'view3d.box',
    keys: ['B'],
    label: 'Box select (Professional)',
    group: '3D',
    when: 'view3d',
    loose: true,
  },
  // AHS-P05.5: the 2D measure key, in the 3D scope.
  {
    id: 'view3d.measure',
    keys: ['M'],
    label: 'Measure between two points on surfaces; Escape cancels',
    group: '3D',
    when: 'view3d',
    loose: true,
  },
  // AHS-P05.10 (doc 23 section 4.4, Blender "Add"): in the 3D editor, wherever focus is (not while
  // typing); handled by the editor, and off with the other character keys when they are turned off.
  {
    id: 'view3d.library',
    keys: ['Shift+A'],
    label: 'Open the furniture library',
    group: '3D',
    when: 'view3d',
  },
  {
    id: 'view3d.escape',
    keys: ['Escape'],
    label: 'Cancel the move or turn in progress; pressed again, clear the selection',
    group: '3D',
    when: 'view3d',
  },
  {
    id: 'view3d.nosnap',
    keys: ['Alt'],
    label: 'Hold while dragging a handle to turn snapping off',
    group: '3D',
    when: 'view3d',
  },
];

/** The context the editor's keyboard handler is in. */
export interface ShortcutContext {
  /** Something is selected in the 2D view. */
  selection: boolean;
  /**
   * Single character shortcuts (tool letters, ?, [ and ]) are on. WCAG 2.2 SC 2.1.4: they can be
   * turned off in the shortcut sheet (DS-030, D-DS-091). Default on.
   */
  singleKeys?: boolean;
}

interface Combo {
  key: string;
  mod: boolean;
  shift: boolean;
}

function parse(combo: string): Combo {
  // `+` on its own is a key; split on `+` between names only.
  const parts = combo.split(/\+(?=.)/);
  const key = parts[parts.length - 1]!;
  return { key, mod: parts.includes('Mod'), shift: parts.includes('Shift') };
}

const HANDLED: ReadonlySet<ShortcutWhen> = new Set(['editor', 'selection']);

/** A shortcut that is one letter, number, punctuation or symbol with no Ctrl or Cmd (SC 2.1.4). */
export function isCharacterKey(combo: string): boolean {
  const c = parse(combo);
  return !c.mod && c.key.length === 1 && c.key !== ' ';
}

/** The shortcut a key press means here, or null. Modifier-exact, except loose ones ignore Shift. */
export function matchShortcut(
  e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'shiftKey'>,
  ctx: ShortcutContext,
): Shortcut | null {
  const mod = e.metaKey || e.ctrlKey;
  for (const s of SHORTCUTS) {
    if (!HANDLED.has(s.when)) continue;
    if (s.when === 'selection' && !ctx.selection) continue;
    for (const k of s.keys) {
      const c = parse(k);
      if (c.key.toLowerCase() !== e.key.toLowerCase()) continue;
      if (c.mod !== mod) continue;
      if (!s.loose && c.shift !== e.shiftKey) continue;
      if (ctx.singleKeys === false && isCharacterKey(k)) continue;
      return s;
    }
  }
  return null;
}

export function shortcut(id: string): Shortcut {
  const s = SHORTCUTS.find((x) => x.id === id);
  if (!s) throw new Error(`No shortcut ${id}`);
  return s;
}

/** Whether this browser is on a Mac (Cmd instead of Ctrl). */
export function isMac(): boolean {
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  return /mac/i.test(nav.userAgentData?.platform ?? nav.platform ?? nav.userAgent ?? '');
}

const NAMES: Record<string, string> = {
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  Escape: 'Esc',
  ContextMenu: 'Menu key',
  PageUp: 'Page Up',
  PageDown: 'Page Down',
  Backspace: 'Backspace',
};

/** One combination for people: "Ctrl + Shift + Z", or "Cmd + Shift + Z" on a Mac. */
export function formatCombo(combo: string, mac: boolean): string {
  return combo
    .split(/\+(?=.)/)
    .map((p) => (p === 'Mod' ? (mac ? 'Cmd' : 'Ctrl') : (NAMES[p] ?? p)))
    .join(' + ');
}

/** Every alternative of a shortcut: "Delete or Backspace". */
export function formatKeys(s: Shortcut, mac: boolean): string {
  return s.keys.map((k) => formatCombo(k, mac)).join(' or ');
}

export const GROUP_ORDER: readonly ShortcutGroup[] = ['Tools', 'Edit', 'Selection', 'View', '3D'];
