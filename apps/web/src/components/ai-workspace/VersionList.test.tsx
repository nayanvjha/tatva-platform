// @vitest-environment jsdom
import type { RedesignVersion } from '@tatva/contracts';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { seriousViolations } from '@/components/plan-studio/a11y/axe-check';
import { VersionList, type VersionActions } from './VersionList';
import { WS } from './workspace-copy';
import { versionName, versionTree } from './workspace-model';

/**
 * ARD 10 (prompt 10 I.5, J.5): version history as a tree. Every version is a TEST FIXTURE shaped
 * like `RedesignVersion`; nothing is sent.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const v = (
  n: number,
  kind: RedesignVersion['kind'],
  parent: number | null,
  over: Partial<RedesignVersion> = {},
): RedesignVersion => ({
  id: ID(n),
  project_id: ID(99),
  number: n,
  kind,
  file_id: ID(50 + n),
  original_file_id: ID(51),
  made_with_ai: kind !== 'original',
  run_id: null,
  source_version_id: parent ? ID(parent) : null,
  note: null,
  label: null,
  is_current: false,
  created_at: '2026-11-24T10:00:00.000Z',
  ...over,
});

// 1 photo; 2 an AI image; 3 an edit of 2; 4 a branch (copy) of 2; 5 an edit of 4.
const VERSIONS = [
  v(1, 'original', null),
  v(2, 'ai_redesign', null),
  v(3, 'ai_edit', 2),
  v(4, 'copy', 2, { label: 'My branch' }),
  v(5, 'ai_edit', 4, { is_current: true }),
];

let host: HTMLDivElement;
let root: Root;
let actions: VersionActions & {
  onRename: ReturnType<typeof vi.fn<(v: RedesignVersion, label: string) => Promise<boolean>>>;
};

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  actions = {
    onView: vi.fn(),
    onRestore: vi.fn(),
    onBranch: vi.fn(),
    onRename: vi.fn((_v: RedesignVersion, _label: string) => Promise.resolve(true)),
    onPick: vi.fn(),
    onKeep: vi.fn(),
    onShare: null,
    onExport: null,
  };
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const flush = () => act(async () => await new Promise((r) => setTimeout(r, 0)));
const row = (n: number) => host.querySelector(`li[data-version="${ID(n)}"]`)!;
const own = (n: number, label: string) =>
  [...row(n).querySelectorAll(':scope > div button')].find((b) => b.textContent === label) as
    HTMLButtonElement | undefined;
const click = (el: Element | null | undefined) => {
  act(() => {
    (el as HTMLElement).dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
};

/** The page's pick-two rule (last two kept), so Compare behaves as it does on the page. */
function Picking({ versions }: { versions: RedesignVersion[] }) {
  const [picked, setPicked] = useState<string[]>([]);
  return (
    <VersionList
      versions={versions}
      currentId={ID(5)}
      picked={picked}
      busy={false}
      readOnly={false}
      actions={{
        ...actions,
        onPick: (x) =>
          setPicked((list) =>
            list.includes(x.id) ? list.filter((i) => i !== x.id) : [...list, x.id].slice(-2),
          ),
      }}
      keptOf={(x) => (x.number === 2 ? false : null)}
    />
  );
}

describe('versionTree', () => {
  it('puts edits and branches under the version they came from, newest first', () => {
    expect(versionTree(VERSIONS).map((n) => [n.version.number, n.depth])).toEqual([
      [2, 0],
      [4, 1],
      [5, 2],
      [3, 1],
      [1, 0],
    ]);
  });

  it('a parent cycle in bad data still lists each version once', () => {
    const a = v(1, 'copy', 2);
    const b = v(2, 'copy', 1);
    expect(
      versionTree([a, b])
        .map((n) => n.version.number)
        .sort(),
    ).toEqual([1, 2]);
  });

  it('a name is the label, else "Version N"', () => {
    expect(versionName(VERSIONS[3]!)).toBe('My branch');
    expect(versionName(VERSIONS[0]!)).toBe('Version 1');
  });
});

describe('VersionList', () => {
  it('rows: name, kind chip, time, Current; nested under their parent', async () => {
    act(() => root.render(<Picking versions={VERSIONS} />));
    expect(row(5).closest('li[data-version]')?.parentElement?.closest('li')).toBe(row(4));
    expect(row(4).parentElement?.closest('li')).toBe(row(2));
    expect(row(1).getAttribute('data-depth')).toBe('0');
    expect(row(1).querySelector('[data-kind]')?.textContent).toBe(WS['ws.versions.kind_original']);
    expect(row(3).querySelector('[data-kind]')?.textContent).toBe(WS['ws.versions.kind_ai_edit']);
    expect(row(4).querySelector('[data-kind]')?.textContent).toBe(WS['ws.versions.kind_copy']);
    expect(row(2).querySelector('[data-version-name]')?.textContent).toBe('Version 2');
    expect(row(4).querySelector('[data-version-name]')?.textContent).toBe('My branch');
    expect(row(1).querySelector('time')?.getAttribute('datetime')).toBe('2026-11-24T10:00:00.000Z');
    expect(row(5).textContent).toContain(WS['ws.versions.current']);
    // The current version has no Restore.
    expect(own(5, WS['ws.versions.restore'])).toBeUndefined();
    expect(await seriousViolations(host)).toEqual([]);
  });

  it('compare any two: pick A then B, the line names both, a third replaces the first', () => {
    act(() => root.render(<Picking versions={VERSIONS} />));
    const line = () => host.querySelector('[data-compare-line]')!.textContent;
    expect(line()).toBe(WS['ws.versions.compare_pick']);
    click(own(1, WS['ws.versions.compare']));
    click(own(5, WS['ws.versions.compare']));
    expect(line()).toBe('Compare Version 1 with Version 5');
    expect(own(5, WS['ws.versions.compare'])?.getAttribute('aria-pressed')).toBe('true');
    click(own(3, WS['ws.versions.compare']));
    expect(line()).toBe('Compare Version 5 with Version 3');
    expect(own(1, WS['ws.versions.compare'])?.getAttribute('aria-pressed')).toBe('false');
  });

  it('restore, branch and keep call their actions with the row', () => {
    act(() => root.render(<Picking versions={VERSIONS} />));
    click(own(3, WS['ws.versions.restore']));
    expect(actions.onRestore).toHaveBeenCalledWith(VERSIONS[2]);
    click(own(4, WS['ws.versions.branch']));
    expect(actions.onBranch).toHaveBeenCalledWith(VERSIONS[3]);
    // Keep only on the concept version that is not kept yet.
    expect(own(3, WS['ws.versions.keep'])).toBeUndefined();
    click(own(2, WS['ws.versions.keep']));
    expect(actions.onKeep).toHaveBeenCalledWith(VERSIONS[1]);
  });

  it('rename inline: the label, at most 60 characters; Cancel leaves it', async () => {
    act(() => root.render(<Picking versions={VERSIONS} />));
    click(own(2, WS['ws.versions.rename']));
    const input = row(2).querySelector('input')!;
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    const type = (value: string) =>
      act(() => {
        set.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    type('x'.repeat(61));
    expect(row(2).textContent).toContain(WS['ws.versions.rename_too_long']);
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(own(2, WS['ws.versions.rename_save'])?.disabled).toBe(true);
    type('  Warm evening  ');
    expect(own(2, WS['ws.versions.rename_save'])?.disabled).toBe(false);
    act(() => row(2).querySelector('form')!.requestSubmit());
    await flush();
    expect(actions.onRename).toHaveBeenCalledWith(VERSIONS[1], 'Warm evening');
    expect(row(2).textContent).toContain(WS['ws.versions.renamed']);
    expect(row(2).querySelector('form')).toBeNull();

    click(own(3, WS['ws.versions.rename']));
    click(own(3, WS['ws.versions.rename_cancel']));
    expect(row(3).querySelector('form')).toBeNull();
    expect(actions.onRename).toHaveBeenCalledTimes(1);
  });

  it('offline: look only', () => {
    act(() =>
      root.render(
        <VersionList
          versions={VERSIONS}
          currentId={ID(5)}
          picked={[]}
          busy={false}
          readOnly
          actions={actions}
        />,
      ),
    );
    expect(own(3, WS['ws.versions.restore'])?.disabled).toBe(true);
    expect(own(3, WS['ws.versions.branch'])?.disabled).toBe(true);
    expect(own(3, WS['ws.versions.rename'])?.disabled).toBe(true);
    expect(own(3, WS['ws.versions.compare'])?.disabled).toBe(false);
  });
});
