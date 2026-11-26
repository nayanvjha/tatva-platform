import type { CanvasElement } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import {
  beginSave,
  change,
  conflicted,
  fromServer,
  keepMine,
  keepTheirs,
  redoStep,
  retryDelay,
  saved,
  saveFailed,
  undoStep,
} from './doc-state';
import { clampZoom, commandFor, SHORTCUT_ROWS, ZOOM_MAX, ZOOM_MIN } from './keyboard';

/** G-13: the canvas keyboard map (every row of the prompt's table), the document state and the menu. */
const k = (key: string, o: { mod?: boolean; shift?: boolean; code?: string } = {}) =>
  commandFor(
    { key, code: o.code, metaKey: o.mod, shiftKey: o.shift },
    { mac: true, typing: false },
  );

describe('keyboard map', () => {
  it.each([
    ['v', {}, { kind: 'tool', tool: 'select' }],
    ['h', {}, { kind: 'tool', tool: 'hand' }],
    ['f', {}, { kind: 'tool', tool: 'frame' }],
    ['t', {}, { kind: 'tool', tool: 'text' }],
    ['n', {}, { kind: 'tool', tool: 'sticky' }],
    ['c', {}, { kind: 'tool', tool: 'comment' }],
    ['r', {}, { kind: 'tool', tool: 'rectangle' }],
    ['o', {}, { kind: 'tool', tool: 'ellipse' }],
    ['l', {}, { kind: 'tool', tool: 'line' }],
    ['L', { shift: true }, { kind: 'tool', tool: 'arrow' }],
    ['z', { mod: true }, { kind: 'undo' }],
    ['z', { mod: true, shift: true }, { kind: 'redo' }],
    ['c', { mod: true }, { kind: 'copy' }],
    ['v', { mod: true }, { kind: 'paste' }],
    ['x', { mod: true }, { kind: 'cut' }],
    ['d', { mod: true }, { kind: 'duplicate' }],
    ['Delete', {}, { kind: 'delete' }],
    ['Backspace', {}, { kind: 'delete' }],
    ['g', { mod: true }, { kind: 'group' }],
    ['g', { mod: true, shift: true }, { kind: 'ungroup' }],
    [']', { mod: true }, { kind: 'arrange', move: 'forward' }],
    ['[', { mod: true }, { kind: 'arrange', move: 'backward' }],
    ['}', { mod: true, shift: true, code: 'BracketRight' }, { kind: 'arrange', move: 'front' }],
    ['{', { mod: true, shift: true, code: 'BracketLeft' }, { kind: 'arrange', move: 'back' }],
    ['k', { mod: true, shift: true }, { kind: 'lock' }],
    ['=', { mod: true }, { kind: 'zoom', to: 'in' }],
    ['-', { mod: true }, { kind: 'zoom', to: 'out' }],
    ['!', { shift: true, code: 'Digit1' }, { kind: 'zoom', to: 'fit' }],
    ['@', { shift: true, code: 'Digit2' }, { kind: 'zoom', to: 'selection' }],
    [')', { shift: true, code: 'Digit0' }, { kind: 'zoom', to: '100' }],
    ['a', { mod: true }, { kind: 'select_all' }],
    ['ArrowLeft', {}, { kind: 'nudge', dx: -1, dy: 0 }],
    ['ArrowDown', { shift: true }, { kind: 'nudge', dx: 0, dy: 10 }],
    ["'", { mod: true }, { kind: 'grid' }],
    ["'", { mod: true, shift: true }, { kind: 'snap' }],
    ['?', {}, { kind: 'shortcuts' }],
    ['Escape', {}, { kind: 'escape' }],
  ] as const)('%s %o', (key, o, want) => {
    expect(k(key, o)).toEqual(want);
  });

  it('suspends shortcuts while typing (Escape still leaves the field); Ctrl on other systems', () => {
    expect(commandFor({ key: 'r' }, { mac: true, typing: true })).toBeNull();
    expect(commandFor({ key: 'Escape' }, { mac: true, typing: true })).toEqual({ kind: 'escape' });
    expect(commandFor({ key: 'z', ctrlKey: true }, { mac: false, typing: false })).toEqual({
      kind: 'undo',
    });
    expect(commandFor({ key: 'z', ctrlKey: true }, { mac: true, typing: false })).toBeNull();
  });

  it('the sheet lists every G-13 row with a non-keyboard way; zoom stays within 5 to 800 per cent', () => {
    // Hide and show waits for the layers panel (G-14); it is absent, not a placeholder.
    expect(SHORTCUT_ROWS).toHaveLength(25);
    expect(SHORTCUT_ROWS.some((r) => /Hide/.test(r.action))).toBe(false);
    expect(SHORTCUT_ROWS.every((r) => r.other.length > 0)).toBe(true);
    expect(SHORTCUT_ROWS.some((r) => /Comment/.test(r.action))).toBe(true);
    expect(clampZoom(100)).toBe(ZOOM_MAX);
    expect(clampZoom(0)).toBe(ZOOM_MIN);
  });
});

const el = (id: string, o: Partial<CanvasElement> = {}): CanvasElement => ({
  id,
  type: 'shape',
  parent_id: null,
  z: 1,
  x: 0,
  y: 0,
  w: 10,
  h: 10,
  rotation: 0,
  props: { shape: 'rectangle' },
  locked: false,
  version: 1,
  file_id: null,
  ...o,
});

describe('document state', () => {
  it('a change applies at once, queues ops and records undo; undo queues the inverse; save carries the batch', () => {
    let s = fromServer(3, [el('a')]);
    s = change(s, [{ op: 'update', id: 'a', fields: { x: 50 } }]);
    expect(s.scene.get('a')!.x).toBe(50);
    expect(s.status).toBe('unsaved');
    const { state, batch } = beginSave(s);
    expect(batch).toEqual({ base_version: 3, ops: [{ op: 'update', id: 'a', fields: { x: 50 } }] });
    s = saved(state, 4);
    expect(s).toMatchObject({ version: 4, status: 'saved', pending: [] });
    s = undoStep(s);
    expect(s.scene.get('a')!.x).toBe(0);
    expect(s.pending).toEqual([{ op: 'update', id: 'a', fields: { x: 0 } }]);
    s = redoStep(s);
    expect(s.scene.get('a')!.x).toBe(50);
  });

  it('retries after 2, 5 and 15 seconds, then says "Saved on this device"', () => {
    let s = change(fromServer(1, [el('a')]), [{ op: 'update', id: 'a', fields: { y: 1 } }]);
    const delays: (number | null)[] = [];
    for (let i = 0; i < 4; i++) {
      s = saveFailed(beginSave(s).state);
      delays.push(retryDelay(s));
    }
    expect(delays).toEqual([2000, 5000, 15000, null]);
    expect(s.status).toBe('offline');
    expect(s.pending).toHaveLength(1);
  });

  it('a conflict keeps local ops; keep mine resends on their version; keep theirs takes their row', () => {
    let s = change(fromServer(1, [el('a')]), [{ op: 'update', id: 'a', fields: { x: 9 } }]);
    s = conflicted(beginSave(s).state, {
      version: 5,
      conflicts: [{ id: 'a', field: 'x' }],
      elements: [el('a', { x: 77, version: 4 })],
    });
    expect(s.status).toBe('conflict');
    expect(beginSave(s).batch).toBeNull();
    expect(keepMine(s)).toMatchObject({
      version: 5,
      status: 'unsaved',
      pending: [{ op: 'update', id: 'a', fields: { x: 9 } }],
    });
    const theirs = keepTheirs(s);
    expect(theirs.scene.get('a')!.x).toBe(77);
    expect(theirs).toMatchObject({ version: 5, pending: [], status: 'saved' });
  });
});

describe('context menu items', async () => {
  const { menuItems } = await import('./CanvasEditor');
  it('by target: empty canvas, one item, several; viewers only copy; unbuilt items absent', () => {
    expect(menuItems([], true).map((m) => m.label)).toEqual(['Paste', 'Select all', 'Zoom to fit']);
    expect(menuItems(['a'], true).map((m) => m.label)).toContain('Ungroup');
    expect(menuItems(['a', 'b'], true).map((m) => m.label)).toContain('Group');
    expect(menuItems(['a'], false).map((m) => m.label)).toEqual(['Copy']);
    const all = [...menuItems([], true), ...menuItems(['a'], true)].map((m) => m.label).join(' ');
    expect(all).not.toMatch(/Edit in Studio|Animate|Find similar|Export frame|Comment/);
  });
});
