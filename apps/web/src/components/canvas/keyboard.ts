/**
 * G-13 task 9 (09_CANVAS section 4): the Creative Canvas keyboard map, one row per line of the prompt's
 * table. Cmd on macOS, Ctrl elsewhere (`mod`). Shortcuts are suspended while a text field has focus
 * (`typing`); browser zoom keys are only taken while the canvas has focus (the caller only listens there).
 */
export type CanvasTool =
  | 'select'
  | 'hand'
  | 'frame'
  | 'text'
  | 'sticky'
  | 'rectangle'
  | 'ellipse'
  | 'line'
  | 'arrow'
  | 'comment';

export type CanvasCommand =
  | { kind: 'tool'; tool: CanvasTool }
  | { kind: 'undo' }
  | { kind: 'redo' }
  | { kind: 'copy' }
  | { kind: 'paste' }
  | { kind: 'cut' }
  | { kind: 'duplicate' }
  | { kind: 'delete' }
  | { kind: 'group' }
  | { kind: 'ungroup' }
  | { kind: 'arrange'; move: 'forward' | 'backward' | 'front' | 'back' }
  | { kind: 'lock' }
  | { kind: 'zoom'; to: 'in' | 'out' | 'fit' | 'selection' | '100' }
  | { kind: 'select_all' }
  | { kind: 'nudge'; dx: number; dy: number }
  | { kind: 'grid' }
  | { kind: 'snap' }
  | { kind: 'shortcuts' }
  | { kind: 'escape' }
  // G-14: menu only (no key of their own).
  | { kind: 'preset'; preset: 'grid' | 'hero_four' | 'triptych' }
  | { kind: 'title_block' }
  | { kind: 'edit_in_studio' }
  | { kind: 'palette' }
  | { kind: 'present' };

export interface KeyLike {
  key: string;
  code?: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
}

export function commandFor(e: KeyLike, o: { mac: boolean; typing: boolean }): CanvasCommand | null {
  if (o.typing) return e.key === 'Escape' ? { kind: 'escape' } : null;
  const mod = o.mac ? !!e.metaKey : !!e.ctrlKey;
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (mod) {
    if (k === 'z') return { kind: e.shiftKey ? 'redo' : 'undo' };
    if (k === 'c') return { kind: 'copy' };
    if (k === 'v') return { kind: 'paste' };
    if (k === 'x') return { kind: 'cut' };
    if (k === 'd') return { kind: 'duplicate' };
    if (k === 'g') return { kind: e.shiftKey ? 'ungroup' : 'group' };
    if (k === ']' || e.code === 'BracketRight')
      return { kind: 'arrange', move: e.shiftKey ? 'front' : 'forward' };
    if (k === '[' || e.code === 'BracketLeft')
      return { kind: 'arrange', move: e.shiftKey ? 'back' : 'backward' };
    if (k === 'k' && e.shiftKey) return { kind: 'lock' };
    if (k === '=' || k === '+') return { kind: 'zoom', to: 'in' };
    if (k === '-') return { kind: 'zoom', to: 'out' };
    if (k === 'a') return { kind: 'select_all' };
    if (k === "'") return { kind: e.shiftKey ? 'snap' : 'grid' };
    if (k === '"') return { kind: 'snap' };
    return null;
  }
  if (e.shiftKey && (e.code === 'Digit1' || k === '1' || k === '!'))
    return { kind: 'zoom', to: 'fit' };
  if (e.shiftKey && (e.code === 'Digit2' || k === '2' || k === '@'))
    return { kind: 'zoom', to: 'selection' };
  if (e.shiftKey && (e.code === 'Digit0' || k === '0' || k === ')'))
    return { kind: 'zoom', to: '100' };
  if (k === 'v') return { kind: 'tool', tool: 'select' };
  if (k === 'h') return { kind: 'tool', tool: 'hand' };
  if (k === 'f') return { kind: 'tool', tool: 'frame' };
  if (k === 't') return { kind: 'tool', tool: 'text' };
  if (k === 'n') return { kind: 'tool', tool: 'sticky' };
  // G-15: the comment pin (the editor ignores it where comments are off).
  if (k === 'c') return { kind: 'tool', tool: 'comment' };
  if (k === 'r') return { kind: 'tool', tool: 'rectangle' };
  if (k === 'o') return { kind: 'tool', tool: 'ellipse' };
  if (k === 'l') return { kind: 'tool', tool: e.shiftKey ? 'arrow' : 'line' };
  if (k === 'Delete' || k === 'Backspace') return { kind: 'delete' };
  if (k === '?') return { kind: 'shortcuts' };
  if (k === 'Escape') return { kind: 'escape' };
  const step = e.shiftKey ? 10 : 1;
  if (k === 'ArrowLeft') return { kind: 'nudge', dx: -step, dy: 0 };
  if (k === 'ArrowRight') return { kind: 'nudge', dx: step, dy: 0 };
  if (k === 'ArrowUp') return { kind: 'nudge', dx: 0, dy: -step };
  if (k === 'ArrowDown') return { kind: 'nudge', dx: 0, dy: step };
  return null;
}

/** The shortcut sheet rows: only what works (G-13 table, the G-15 comment pin, the gap-close drags). */
export const SHORTCUT_ROWS: { action: string; keys: string; other: string }[] = [
  { action: 'Select tool', keys: 'V', other: 'Tool rail' },
  { action: 'Hand (pan)', keys: 'H, or hold Space', other: 'Tool rail' },
  { action: 'Frame', keys: 'F', other: 'Tool rail' },
  { action: 'Text', keys: 'T', other: 'Tool rail' },
  { action: 'Comment (place a pin)', keys: 'C', other: 'Tool rail, or the Comments panel' },
  { action: 'Sticky note', keys: 'N', other: 'Tool rail' },
  { action: 'Rectangle, ellipse, line, arrow', keys: 'R, O, L, Shift+L', other: 'Tool rail' },
  { action: 'Undo, redo', keys: 'Mod+Z, Mod+Shift+Z', other: 'Top bar' },
  { action: 'Copy, paste, cut', keys: 'Mod+C, Mod+V, Mod+X', other: 'Context menu' },
  { action: 'Duplicate', keys: 'Mod+D', other: 'Context menu' },
  { action: 'Delete', keys: 'Delete or Backspace', other: 'Context menu' },
  { action: 'Group, ungroup', keys: 'Mod+G, Mod+Shift+G', other: 'Context menu' },
  { action: 'Bring forward, send backward', keys: 'Mod+], Mod+[', other: 'Context menu' },
  { action: 'To front, to back', keys: 'Mod+Shift+], Mod+Shift+[', other: 'Context menu' },
  { action: 'Lock, unlock', keys: 'Mod+Shift+K', other: 'Context menu' },
  { action: 'Zoom in, out', keys: 'Mod+=, Mod+minus; Mod+wheel', other: 'Zoom buttons' },
  {
    action: 'Zoom to fit, to selection, to 100 per cent',
    keys: 'Shift+1, Shift+2, Shift+0',
    other: 'Zoom buttons',
  },
  { action: 'Select all', keys: 'Mod+A', other: 'Context menu' },
  {
    action: 'Nudge',
    keys: 'Arrows (1), Shift+arrows (10)',
    other: 'Drag with the mouse or a finger',
  },
  {
    action: 'Toggle grid, toggle snap',
    keys: "Mod+', Mod+Shift+'",
    other: 'Grid and Snap buttons; snapping shows guides while you drag',
  },
  {
    action: 'Select several',
    keys: 'Drag on empty canvas; Shift+click adds',
    other: 'Context menu, Select all',
  },
  { action: 'Duplicate while dragging', keys: 'Alt+drag', other: 'Context menu, Duplicate' },
  { action: 'Drag along one axis', keys: 'Shift+drag', other: 'Position fields in the panel' },
  { action: 'Shortcut sheet', keys: '?', other: 'Help button' },
  { action: 'Escape', keys: 'Escape', other: 'Clear selection, leave text, cancel tool' },
];

/** Zoom range 5 to 800 per cent (a target). */
export const ZOOM_MIN = 0.05;
export const ZOOM_MAX = 8;
export const clampZoom = (z: number) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));
