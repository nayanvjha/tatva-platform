import { describe, expect, it } from 'vitest';
import { ERROR_WORDS, exportBody, STAGE_WORDS } from './ExportDialog';
import { ROLE_WORDS } from './ShareDialog';
import { RESTORE_WORDS } from './VersionsPanel';
import { commandFor } from './keyboard';

/** G-15: the export body by scope, the plain words for stages and failures, the share roles, restore copy and the C key. */
describe('export dialog', () => {
  const base = {
    selection: ['a'],
    frames: ['f1', 'f2'],
    format: 'pdf' as const,
    scale: 1 as const,
    save: false,
  };
  it('builds the request for each scope, or nothing when the scope is empty', () => {
    expect(exportBody({ ...base, scope: 'board' })).toEqual({
      format: 'pdf',
      scope: { kind: 'board' },
      scale: 1,
      save_to_project: false,
    });
    expect(exportBody({ ...base, scope: 'frames' })?.scope).toEqual({
      kind: 'frames',
      ids: ['f1', 'f2'],
    });
    expect(exportBody({ ...base, scope: 'selection', save: true })).toMatchObject({
      scope: { kind: 'selection', ids: ['a'] },
      save_to_project: true,
    });
    expect(exportBody({ ...base, scope: 'frames', frames: [] })).toBeNull();
    expect(exportBody({ ...base, scope: 'selection', selection: [] })).toBeNull();
  });
  it('says every stage and failure in plain words', () => {
    for (const k of ['queued', 'preparing', 'pictures', 'drawing', 'writing'])
      expect(STAGE_WORDS[k]).toBeTruthy();
    for (const k of ['too_large', 'file_too_large', 'empty']) expect(ERROR_WORDS[k]).toMatch(/\.$/);
  });
});

describe('share and versions', () => {
  it('names the two link roles; restore says a new version is made', () => {
    expect(ROLE_WORDS).toEqual({ viewer: 'Can view', commenter: 'Can view and comment' });
    expect(RESTORE_WORDS).toMatch(/new version/);
  });
  it('C picks the comment tool', () => {
    expect(commandFor({ key: 'c' }, { mac: true, typing: false })).toEqual({
      kind: 'tool',
      tool: 'comment',
    });
  });
});
