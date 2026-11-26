import type { CanvasElement, CanvasOp } from '@tatva/contracts';
import { scene } from '@tatva/core';
import { tokens } from '@tatva/tokens';
import { IDBFactory } from 'fake-indexeddb';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { beginSave, change, fromServer, saved } from './doc-state';
import {
  clearPending,
  pendingWriter,
  readPending,
  recordFor,
  restore,
  shouldOffer,
  writePending,
} from './pending-store';
import { SHARED_CANVAS_PALETTE, SHARED_CANVAS_PALETTE_DARK } from './shared-canvas';

/** G-13 gap close: unsaved ops kept on the device across a reload; G-15: the dark shared viewer. */
const row = (id: string): CanvasElement => ({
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
});
const move: CanvasOp = { op: 'update', id: 'a', fields: { x: 50 } };

describe('pending ops on the device', () => {
  it('writes, reads and clears one record per canvas', async () => {
    const f = new IDBFactory();
    expect(await readPending('doc1', f)).toBeNull();
    await writePending(
      { doc_id: 'doc1', base_version: 3, ops: [move], saved_at: '2026-11-26T10:00:00.000Z' },
      f,
    );
    expect(await readPending('doc1', f)).toMatchObject({ base_version: 3, ops: [move] });
    expect(await readPending('doc2', f)).toBeNull();
    await clearPending('doc1', f);
    expect(await readPending('doc1', f)).toBeNull();
  });

  it('degrades to nothing when IndexedDB is missing or throws', async () => {
    expect(await readPending('doc1', null)).toBeNull();
    const broken = {
      open: () => {
        throw new Error('blocked');
      },
    } as unknown as IDBFactory;
    expect(await readPending('doc1', broken)).toBeNull();
    const rec = recordFor('d', change(fromServer(1, [row('a')]), [move]))!;
    expect(await writePending(rec, broken)).toBeNull();
    await expect(clearPending('doc1', broken)).resolves.toBeNull();
  });

  it('keeps in-flight and waiting ops in order with their base version, and clears once saved', async () => {
    const f = new IDBFactory();
    const write = pendingWriter('doc1', f);
    let s = fromServer(4, [row('a')]);
    await write(s);
    expect(await readPending('doc1', f)).toBeNull();
    s = change(s, [move]);
    await write(s);
    expect(await readPending('doc1', f)).toMatchObject({ base_version: 4, ops: [move] });
    s = beginSave(s).state;
    const second = { op: 'update', id: 'a', fields: { y: 7 } } as CanvasOp;
    s = change(s, [second]);
    await write(s);
    expect((await readPending('doc1', f))!.ops).toEqual([move, second]);
    s = saved(s, 5);
    await write(s);
    expect(await readPending('doc1', f)).toMatchObject({ base_version: 5, ops: [second] });
    s = saved(beginSave(s).state, 6);
    await write(s);
    expect(await readPending('doc1', f)).toBeNull();
  });

  it('offers a restore only when the server has not moved past the kept base', () => {
    const rec = { doc_id: 'd', base_version: 4, ops: [move], saved_at: '' };
    expect(shouldOffer(rec, 4)).toBe(true);
    expect(shouldOffer(rec, 5)).toBe(false);
    expect(shouldOffer({ ...rec, ops: [] }, 4)).toBe(false);
    expect(shouldOffer(null, 4)).toBe(false);
  });

  it('restores over the loaded scene, or gives up when the ops no longer fit', () => {
    const s = fromServer(4, [row('a')]);
    const back = restore(s, { doc_id: 'd', base_version: 4, ops: [move], saved_at: '' })!;
    expect(back.scene.get('a')!.x).toBe(50);
    expect(back.pending).toEqual([move]);
    expect(back.status).toBe('unsaved');
    const gone = { op: 'delete', id: 'missing' } as CanvasOp;
    expect(restore(s, { doc_id: 'd', base_version: 4, ops: [gone], saved_at: '' })).toBeNull();
    expect(scene.applyOps(s.scene, []).get('a')!.x).toBe(0);
  });
});

describe('shared viewer palettes', () => {
  it('draws the dark theme from the dark tokens, keeping the named fills', () => {
    const D = tokens.theme.dark;
    expect(SHARED_CANVAS_PALETTE_DARK.ink).toBe(D.text.primary);
    expect(SHARED_CANVAS_PALETTE_DARK.paper).toBe(D.bg.page);
    expect(SHARED_CANVAS_PALETTE_DARK.white).toBe(D.surface.card);
    expect(SHARED_CANVAS_PALETTE_DARK.badgeBg).toBe(D.surface.inverse);
    expect(SHARED_CANVAS_PALETTE_DARK.accent).toBe(SHARED_CANVAS_PALETTE.accent);
    expect(SHARED_CANVAS_PALETTE_DARK.ink).not.toBe(SHARED_CANVAS_PALETTE.ink);
    const svg = scene.canvasSvg(
      [{ ...row('a'), type: 'text', props: { text: 'Hello' } }],
      { x: 0, y: 0, w: 100, h: 100 },
      { scale: 1, images: new Map(), palette: SHARED_CANVAS_PALETTE_DARK },
    );
    expect(svg).toContain(D.text.primary);
    expect(svg).toContain(D.bg.page);
  });

  it('shows the dark drawing by the same two rules as the dark tokens, never while pinned light', () => {
    const css = readFileSync(new URL('./canvas.module.css', import.meta.url), 'utf8');
    expect(css).toMatch(/\.sharedDark \{\s*display: none;/);
    expect(css).toContain(":global(:root[data-theme='dark']) .sharedDark");
    expect(css).toMatch(
      /prefers-color-scheme: dark\)[\s\S]*:global\(:root:not\(\[data-theme='light'\]\)\) \.sharedDark/,
    );
  });
});
