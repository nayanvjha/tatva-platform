import { act, fireEvent, render, renderHook, screen } from '@testing-library/react-native';
import type { RedesignVersion, RedesignVersionList } from '@tatva/contracts';
import { useState } from 'react';
import type * as ApiModule from '@/lib/api';
import { WS_PROJECT, wsId, wsProject, wsVersion } from '@/lib/testing/workspace-fixtures';
import { nextComparePick, versionDisplayName, versionTree } from '@/lib/version-history';
import { useWorkspaceProject, type WsResult } from '@/lib/workspace';
import { UNDO_MS, VersionHistory } from './VersionList';
import { t } from './workspace-copy';

// ARD 10 (prompt 10 I.6, J.5): the phone version history: tree, compare any two, restore with
// Undo for 10 seconds, branch and rename with `label`. Every id and name is a TEST FIXTURE.

type RequestOpts = { method?: string; body?: unknown; signal?: AbortSignal };
const mockRequest = jest.fn<Promise<unknown>, [string, RequestOpts?]>();
jest.mock('@/lib/api', () => {
  const actual = jest.requireActual<typeof ApiModule>('@/lib/api');
  return {
    ...actual,
    api: { request: (path: string, opts?: RequestOpts) => mockRequest(path, opts) },
  };
});
jest.mock('@/lib/offline-cache', () => ({
  readCache: () => Promise.resolve(null),
  writeCache: () => undefined,
  dropCache: () => undefined,
}));
jest.mock('@/lib/session/store', () => ({ sessionStore: { get: () => Promise.resolve('token') } }));
jest.mock('@/components/ai/PrivateImage', () => ({ PrivateImage: () => null }));

const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });
};
const isDisabled = (el: { props: unknown }) =>
  (el.props as { accessibilityState: { disabled?: boolean } }).accessibilityState.disabled;

const V1 = wsVersion(1, { kind: 'original', made_with_ai: false, run_id: null });
const V2 = wsVersion(2);
const V3 = wsVersion(3, { kind: 'ai_edit', source_version_id: V2.id });
const V4 = wsVersion(4, { kind: 'copy', source_version_id: V2.id, label: 'Sage walls' });
const V5 = wsVersion(5);
const ALL = [V1, V2, V3, V4, V5];

const ok = <T,>(data: T): WsResult<T> => ({ ok: true, data });
const listOf = (items: RedesignVersion[], current: string): RedesignVersionList => ({
  project_id: WS_PROJECT,
  project_title: 'Living room redesign',
  current_version_id: current,
  items: items.map((v) => ({ ...v, is_current: v.id === current })),
});

/** The hook's part: the versions and the current pointer the answers move. */
function Harness({
  restore = jest.fn(),
  branch = jest.fn(),
  rename = jest.fn(),
  readOnly = false,
}: {
  restore?: jest.Mock;
  branch?: jest.Mock;
  rename?: jest.Mock;
  readOnly?: boolean;
}) {
  const [versions, setVersions] = useState<RedesignVersion[]>(ALL);
  const [current, setCurrent] = useState<string>(V5.id);
  const take = (r: WsResult<RedesignVersionList>) => {
    if (r.ok) {
      setVersions(r.data.items);
      setCurrent(r.data.current_version_id!);
    }
    return r;
  };
  return (
    <VersionHistory
      versions={versions}
      currentId={current}
      selectedId={null}
      readOnly={readOnly}
      onView={jest.fn()}
      restore={async (id) => take((await restore(id, current)) as WsResult<RedesignVersionList>)}
      branch={async (id) => take((await branch(id)) as WsResult<RedesignVersionList>)}
      rename={async (id, label) => {
        const r = (await rename(id, label)) as WsResult<RedesignVersion>;
        if (r.ok) setVersions((vs) => vs.map((v) => (v.id === r.data.id ? r.data : v)));
        return r;
      }}
    />
  );
}

beforeEach(() => mockRequest.mockReset());

describe('version history helpers (shared with RedesignVersions)', () => {
  it('builds the tree by source_version_id: edits and branches indented under their parent', () => {
    expect(versionTree(ALL).map((r) => [r.version.number, r.depth])).toEqual([
      [1, 0],
      [2, 0],
      [3, 1],
      [4, 1],
      [5, 0],
    ]);
    // A loop in bad data is cut, not followed forever.
    const a = wsVersion(7, { source_version_id: wsId(88) });
    const b = wsVersion(8, { source_version_id: wsId(87) });
    expect(versionTree([a, b])).toHaveLength(2);
  });

  it('names: label, else "Version N"; compare picks A then B, a third replaces the older', () => {
    expect(versionDisplayName(V4, (n) => `Version ${n}`)).toBe('Sage walls');
    expect(versionDisplayName(V2, (n) => `Version ${n}`)).toBe('Version 2');
    expect(nextComparePick([], 'a')).toEqual(['a']);
    expect(nextComparePick(['a'], 'b')).toEqual(['a', 'b']);
    expect(nextComparePick(['a', 'b'], 'c')).toEqual(['b', 'c']);
    expect(nextComparePick(['a', 'b'], 'a')).toEqual(['b']);
  });
});

describe('VersionHistory', () => {
  it('rows: name or Version N, kind chip, current mark, indented tree', () => {
    render(<Harness />);
    expect(screen.getByRole('button', { name: 'Version 1, Photo' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Version 3, Tatva AI edit' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sage walls, Copy' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Version 5, Tatva AI image, In use' })).toBeTruthy();
    const indent = (id: string) =>
      (screen.getByTestId(`ws-history-row-${id}`).props.style as object[]).find(
        (x) => x && 'marginLeft' in x,
      ) as { marginLeft: number };
    expect(indent(V3.id).marginLeft).toBeGreaterThan(indent(V2.id).marginLeft);
  });

  it('compare any two: pick 2 and 5, the existing BeforeAfter opens with both names', () => {
    render(<Harness />);
    fireEvent.press(screen.getByTestId('ws-history-compare'));
    expect(screen.getByText(t('ws.versions.compare_pick'))).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Compare: Version 2' }));
    fireEvent.press(screen.getByRole('button', { name: 'Compare: Version 5' }));
    expect(screen.getByText('Compare Version 2 with Version 5')).toBeTruthy();
    expect(screen.getByRole('adjustable', { name: 'Before and after divider' })).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: t('ws.versions.compare_close') }));
    expect(screen.queryByTestId('ws-history-pair')).toBeNull();
  });

  it('restore offers Undo for 10 seconds; Undo restores the previous current version', async () => {
    jest.useFakeTimers();
    const restore = jest.fn((id: string) => Promise.resolve(ok(listOf(ALL, id))));
    render(<Harness restore={restore} />);
    fireEvent.press(screen.getByRole('button', { name: 'Use this version: Version 3' }));
    await flush();
    expect(restore).toHaveBeenLastCalledWith(V3.id, V5.id);
    expect(screen.getByTestId('ws-history-note')).toHaveTextContent(t('ws.versions.restored'), {
      exact: false,
    });
    fireEvent.press(screen.getByTestId('ws-history-undo'));
    await flush();
    // Undo moves back to version 5, expecting version 3 as the current one.
    expect(restore).toHaveBeenLastCalledWith(V5.id, V3.id);
    expect(screen.queryByTestId('ws-history-undo')).toBeNull();

    fireEvent.press(screen.getByRole('button', { name: 'Use this version: Version 2' }));
    await flush();
    expect(screen.getByTestId('ws-history-undo')).toBeTruthy();
    act(() => {
      jest.advanceTimersByTime(UNDO_MS);
    });
    expect(screen.queryByTestId('ws-history-undo')).toBeNull();
    jest.useRealTimers();
  });

  it('a restore conflict says the design changed somewhere else', async () => {
    const restore = jest.fn(() =>
      Promise.resolve({ ok: false, status: 409, code: 'DESIGN_VERSION_CONFLICT', details: {} }),
    );
    render(<Harness restore={restore} />);
    fireEvent.press(screen.getByRole('button', { name: 'Use this version: Version 2' }));
    await flush();
    expect(screen.getByTestId('ws-history-note')).toHaveTextContent(t('ws.versions.conflict'));
  });

  it('branch: a copy in the same project becomes current', async () => {
    const copy = wsVersion(6, { kind: 'copy', source_version_id: V2.id });
    const branch = jest.fn(() => Promise.resolve(ok(listOf([...ALL, copy], copy.id))));
    render(<Harness branch={branch} />);
    fireEvent.press(screen.getByRole('button', { name: 'Branch: Version 2' }));
    await flush();
    expect(branch).toHaveBeenCalledWith(V2.id);
    expect(screen.getByTestId('ws-history-note')).toHaveTextContent(t('ws.versions.branched'));
    expect(screen.getByRole('button', { name: 'Version 6, Copy, In use' })).toBeTruthy();
  });

  it('rename inline with label: 60 characters at most, then Name saved', async () => {
    const rename = jest.fn((id: string, label: string) =>
      Promise.resolve(ok({ ...V2, id, label })),
    );
    render(<Harness rename={rename} />);
    fireEvent.press(screen.getByRole('button', { name: 'Rename: Version 2' }));
    fireEvent.changeText(screen.getByTestId('ws-history-rename-input'), 'x'.repeat(61));
    expect(screen.getByText(t('ws.versions.rename_too_long'))).toBeTruthy();
    expect(isDisabled(screen.getByTestId('ws-history-rename-save'))).toBe(true);
    fireEvent.changeText(screen.getByTestId('ws-history-rename-input'), '  Light oak floor  ');
    fireEvent.press(screen.getByTestId('ws-history-rename-save'));
    await flush();
    expect(rename).toHaveBeenCalledWith(V2.id, 'Light oak floor');
    expect(screen.getByTestId('ws-history-note')).toHaveTextContent(t('ws.versions.renamed'));
    expect(screen.getByRole('button', { name: 'Light oak floor, Tatva AI image' })).toBeTruthy();
  });

  it('offline: restore, branch and rename are off', () => {
    render(<Harness readOnly />);
    expect(isDisabled(screen.getByRole('button', { name: 'Use this version: Version 2' }))).toBe(
      true,
    );
    expect(isDisabled(screen.getByRole('button', { name: 'Branch: Version 2' }))).toBe(true);
    expect(isDisabled(screen.getByRole('button', { name: 'Rename: Version 2' }))).toBe(true);
  });
});

describe('useWorkspaceProject versions (ARD 10)', () => {
  it('rename sends label; branch sends same_project and selects the new current version', async () => {
    const copy = wsVersion(6, { kind: 'copy', source_version_id: V2.id });
    mockRequest.mockImplementation((path, opts) => {
      if (path === `/workspace/projects/${WS_PROJECT}` && !opts?.method)
        return Promise.resolve(wsProject({ versions: ALL, current_version_id: V5.id }));
      if (path === `/rooms/versions/${V2.id}` && opts?.method === 'PATCH')
        return Promise.resolve({ ...V2, label: 'Light oak floor' });
      if (path === `/rooms/versions/${V2.id}/duplicate`)
        return Promise.resolve(listOf([...ALL, copy], copy.id));
      return Promise.reject(new Error(`unexpected ${path}`));
    });
    const { result } = renderHook(() => useWorkspaceProject(WS_PROJECT));
    await flush();
    await act(async () => {
      await result.current.rename(V2.id, 'Light oak floor');
    });
    expect(mockRequest).toHaveBeenCalledWith(
      `/rooms/versions/${V2.id}`,
      expect.objectContaining({ method: 'PATCH', body: { label: 'Light oak floor' } }),
    );
    expect(result.current.project?.versions.find((v) => v.id === V2.id)?.label).toBe(
      'Light oak floor',
    );
    await act(async () => {
      await result.current.branch(V2.id);
    });
    expect(mockRequest).toHaveBeenCalledWith(
      `/rooms/versions/${V2.id}/duplicate`,
      expect.objectContaining({ method: 'POST', body: { same_project: true } }),
    );
    expect(result.current.project?.current_version_id).toBe(copy.id);
    expect(result.current.selected).toEqual({ kind: 'version', versionId: copy.id });
  });
});
