import type { CanvasImportCandidate } from '@tatva/contracts';
import type { scene } from '@tatva/core';
import { describe, expect, it } from 'vitest';
import { importBody, importTabs } from './ImportPanel';
import { snapshotSize } from './plan-snapshot';

/** G-14: the import panel tabs and bodies, Present order, the interior menu items and the snapshot size. */
const el = (id: string, o: Partial<scene.SceneElement> = {}): scene.SceneElement => ({
  id,
  type: 'frame',
  parent_id: null,
  z: 1,
  x: 0,
  y: 0,
  w: 100,
  h: 100,
  rotation: 0,
  props: {},
  locked: false,
  version: 1,
  ...o,
});
const cand = (source: CanvasImportCandidate['source']): CanvasImportCandidate => ({
  source,
  id: '00000000-0000-4000-8000-000000000001',
  title: 'x',
  file_id: null,
  hex: null,
  credit: null,
  made_with_ai: false,
});

describe('import panel', () => {
  it('shows uploads (and project assets in a project) without the interior tools; all seven with them', () => {
    expect(importTabs(false, false)).toEqual(['uploads']);
    expect(importTabs(false, true)).toEqual(['uploads', 'project_assets']);
    expect(importTabs(true, true)).toEqual([
      'collections',
      'studio',
      'uploads',
      'project_assets',
      'catalogue',
      'plans',
      'boards',
    ]);
  });

  it('maps each source to its import body; a plan needs its drawn picture first', () => {
    const at = { x: 1, y: 2 };
    expect(importBody(cand('catalogue_finish'), at)).toMatchObject({
      source: 'catalogue_finish',
      x: 1,
      y: 2,
    });
    expect(importBody(cand('collection_item'), at)).toMatchObject({ source: 'collection_item' });
    expect(importBody(cand('redesign_version'), at)).toMatchObject({ source: 'redesign_version' });
    expect(importBody(cand('plan'), at)).toBeNull();
    expect(importBody(cand('plan'), at, '00000000-0000-4000-8000-000000000002')).toMatchObject({
      source: 'plan_snapshot',
      file_id: '00000000-0000-4000-8000-000000000002',
    });
  });

  it('a plan snapshot is at most 2000 pixels on its long side', () => {
    expect(snapshotSize(16000, 8000)).toEqual({ w: 2000, h: 1000 });
  });
});

describe('editor', async () => {
  const { menuItems, presentFrames } = await import('./CanvasEditor');
  it('presents top-level frames top to bottom, then left to right', () => {
    const sc = new Map([
      ['b', el('b', { x: 900, y: 0 })],
      ['a', el('a', { x: 0, y: 10 })],
      ['c', el('c', { x: 0, y: 800 })],
      ['n', el('n', { parent_id: 'a' })],
      ['s', el('s', { type: 'shape' })],
    ]);
    expect(presentFrames(sc)).toEqual(['a', 'b', 'c']);
  });

  it('frames offer presets and Studio pictures offer Edit in Studio, only with the interior tools', () => {
    const frame = el('f');
    const studio = el('i', {
      type: 'image',
      props: { source: { kind: 'redesign_version', id: 'v', project_id: 'p' } },
    });
    const labels = (ids: string[], edit: boolean, t: scene.SceneElement, interior = true) =>
      menuItems(ids, edit, { interior, target: t }).map((m) => m.label);
    expect(labels(['f'], true, frame)).toEqual(
      expect.arrayContaining([
        'Arrange as grid',
        'Arrange as hero and four',
        'Arrange as three panels',
      ]),
    );
    expect(labels(['f'], false, frame)).not.toContain('Arrange as grid');
    expect(labels(['i'], false, studio)).toContain('Edit in Studio');
    expect(labels(['i'], true, studio, false)).not.toContain('Edit in Studio');
  });
});
