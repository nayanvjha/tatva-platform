import { act, fireEvent, render, screen } from '@testing-library/react-native';
import {
  UpdateWorkspaceLocks,
  WorkspaceLocks,
  type UpdateWorkspaceLocks as UpdateBody,
} from '@tatva/contracts';
import type { ReactNode } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { WsFailure, WsResult } from '@/lib/workspace';
import { KeepPartsSheet } from './KeepPartsSheet';
import {
  canAddMore,
  cleanFreeText,
  keptLine,
  lockRefusalOf,
  locksBody,
  pickedElements,
  picksChanged,
  startingPicks,
  type LockRefusal,
} from './lock-model';
import { ResultActionRow } from './ResultActions';
import { WS, t } from './workspace-copy';

// T2 lock elements (phone half). Every id and lock here is a TEST FIXTURE, not AI output.

const V1 = '00000000-0000-4000-8000-000000000081';
const V2 = '00000000-0000-4000-8000-000000000082';
const locksOf = (
  elements: string[],
  versionId: string | null = V1,
  regenerate_available = true,
): WorkspaceLocks =>
  WorkspaceLocks.parse({
    source_version_id: elements.length ? versionId : null,
    locks: elements.map((element) => ({ element, source_version_id: versionId })),
    regenerate_available,
    updated_at: elements.length ? '2026-11-27T08:00:00.000Z' : null,
  });
const fail = (code: string, status: number, details: Record<string, unknown> = {}): WsFailure => ({
  ok: false,
  status,
  code,
  details,
});

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const wrap = (node: ReactNode) =>
  render(<SafeAreaProvider initialMetrics={metrics}>{node}</SafeAreaProvider>);
const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
  });
};
const press = async (id: string) => {
  await act(async () => {
    fireEvent.press(screen.getByTestId(id));
    await Promise.resolve();
  });
  await flush();
};
const isDisabled = (id: string) =>
  (screen.getByTestId(id).props as { accessibilityState: { disabled?: boolean } })
    .accessibilityState.disabled;

const isChecked = (name: string) =>
  (screen.getByRole('checkbox', { name }).props as { accessibilityState: { checked?: boolean } })
    .accessibilityState.checked;

describe('lock model', () => {
  it('builds the PUT body the contract accepts, chips in the named order, free text last', () => {
    const picked = pickedElements(['walls', 'bed'], '  The Brass   Mirror ');
    expect(picked).toEqual(['bed', 'walls', 'the brass mirror']);
    const body = locksBody(picked, V1);
    expect(UpdateWorkspaceLocks.parse(body)).toEqual(body);
    expect(body.locks.every((l) => l.source_version_id === V1)).toBe(true);
    expect(locksBody([], V1)).toEqual({ locks: [] });
  });

  it('refuses free text the server refuses, and dedupes it against the chips', () => {
    expect(cleanFreeText('a')).toBeNull();
    expect(cleanFreeText('the lamp.')).toBeNull();
    expect(cleanFreeText('<b>rug</b>')).toBeNull();
    expect(cleanFreeText('x'.repeat(41))).toBeNull();
    expect(cleanFreeText('Rug')).toBe('rug');
    expect(pickedElements(['rug'], 'Rug')).toEqual(['rug']);
  });

  it('caps at 8 parts, the free text counting toward them', () => {
    const seven = ['sofa', 'bed', 'flooring', 'walls', 'ceiling', 'curtains', 'lighting'];
    expect(canAddMore(seven, '')).toBe(true);
    expect(canAddMore(seven, 'the brass mirror')).toBe(false);
    expect(canAddMore([...seven, 'rug'], '')).toBe(false);
  });

  it('the Kept line shows only on the version that holds the locks', () => {
    const l = locksOf(['bed', 'walls']);
    expect(keptLine(l, V1)).toBe('Kept: bed, walls');
    expect(keptLine(l, V2)).toBeNull();
    expect(keptLine(locksOf([]), V1)).toBeNull();
    expect(keptLine(null, V1)).toBeNull();
    expect(keptLine(locksOf(['bed', 'the brass mirror']), V1)).toBe('Kept: bed, the brass mirror');
  });

  it('starts from the saved picks on their own version only, and spots a change', () => {
    const l = locksOf(['bed', 'the brass mirror']);
    expect(startingPicks(l, V1)).toEqual({ chips: ['bed'], free: 'the brass mirror' });
    expect(startingPicks(l, V2)).toEqual({ chips: [], free: '' });
    expect(picksChanged(l, V1, ['bed', 'the brass mirror'])).toBe(false);
    expect(picksChanged(l, V1, ['bed'])).toBe(true);
    expect(picksChanged(l, V2, ['bed', 'the brass mirror'])).toBe(true);
  });

  it('names every lock refusal in plain words', () => {
    const rule = (r: string) => ({ issues: [{ path: '$.locks', rule: r }] });
    expect(lockRefusalOf(fail('VALIDATION_FAILED', 400, rule('no_locks'))).kind).toBe('no_locks');
    expect(lockRefusalOf(fail('VALIDATION_FAILED', 400, rule('not_generated'))).kind).toBe(
      'not_generated',
    );
    expect(lockRefusalOf(fail('NOT_FOUND', 404)).kind).toBe('gone');
    expect(lockRefusalOf(fail('NETWORK', 0)).kind).toBe('offline');
    const off = lockRefusalOf(fail('AI_DISABLED', 503, { reason: 'not_set_up' }));
    expect(off).toEqual({ kind: 'lock_off', text: t('ws.lock.off') });
    // Every other answer reads as Generate reads it (use limit, consent, a run going).
    const limit = lockRefusalOf(
      fail('AI_LIMIT_REACHED', 429, { reset_at: '2026-11-28T00:00:00.000Z' }),
    );
    expect(limit.kind === 'generate' && limit.refusal.kind).toBe('limit');
    const busy = lockRefusalOf(fail('AI_RUN_IN_PROGRESS', 409));
    expect(busy.kind === 'generate' && busy.refusal.kind).toBe('run_in_progress');
    const consent = lockRefusalOf(fail('AI_CONSENT_REQUIRED', 403));
    expect(consent.kind === 'generate' && consent.refusal.kind).toBe('consent');
  });

  it('the copy is plain: no em dash, and every named element has a label', () => {
    const lockKeys = Object.entries(WS).filter(([k]) => k.startsWith('ws.lock.'));
    expect(lockKeys.length).toBeGreaterThan(20);
    for (const [, v] of lockKeys) expect(v).not.toMatch(/—/);
  });
});

describe('ResultActionRow "Keep parts and redesign the rest"', () => {
  const props = {
    actions: { save: 'save' as const, share: false, download: false, refine: true, moreLike: true },
    readOnly: false,
    review: undefined,
    saving: false,
    moreLike: { disabled: false, line: null },
    onSave: jest.fn(),
    onShare: jest.fn(),
    onDownload: jest.fn(),
    onRefine: jest.fn(),
    onMoreLike: jest.fn(),
  };

  it('sits in the More row, and the Kept line shows outside it', () => {
    const onOpen = jest.fn();
    render(
      <ResultActionRow
        {...props}
        keepParts={{ kept: 'Kept: bed, walls', disabled: false, onOpen }}
      />,
    );
    expect(screen.getByTestId('ws-kept-line').props.children).toBe('Kept: bed, walls');
    expect(screen.queryByTestId('ws-keep-parts-open')).toBeNull();
    fireEvent.press(screen.getByTestId('ws-more'));
    expect(screen.getByText('Keep parts and redesign the rest')).toBeTruthy();
    fireEvent.press(screen.getByTestId('ws-keep-parts-open'));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('is off while disabled and absent without a generated version', () => {
    const onOpen = jest.fn();
    const { rerender } = render(
      <ResultActionRow {...props} keepParts={{ kept: null, disabled: true, onOpen }} />,
    );
    expect(screen.queryByTestId('ws-kept-line')).toBeNull();
    fireEvent.press(screen.getByTestId('ws-more'));
    fireEvent.press(screen.getByTestId('ws-keep-parts-open'));
    expect(onOpen).not.toHaveBeenCalled();
    rerender(<ResultActionRow {...props} />);
    expect(screen.queryByTestId('ws-keep-parts-open')).toBeNull();
  });
});

describe('KeepPartsSheet', () => {
  type SaveFn = (b: UpdateBody) => Promise<WsResult<WorkspaceLocks>>;
  const saveOk = (regen = true) =>
    jest.fn<ReturnType<SaveFn>, Parameters<SaveFn>>((b) =>
      Promise.resolve({
        ok: true,
        data: locksOf(
          b.locks.map((l) => l.element),
          b.locks[0]?.source_version_id ?? V1,
          regen,
        ),
      }),
    );
  const sheet = (
    over: Partial<{
      locks: WorkspaceLocks | null;
      readOnly: boolean;
      save: SaveFn;
      run: () => Promise<LockRefusal | null>;
      disabled: boolean;
      line: string | null;
      versionId: string;
    }> = {},
  ) => {
    const save = over.save ?? saveOk();
    const run = over.run ?? jest.fn(() => Promise.resolve(null));
    wrap(
      <KeepPartsSheet
        visible
        onClose={jest.fn()}
        versionId={over.versionId ?? V1}
        locks={'locks' in over ? (over.locks ?? null) : locksOf([])}
        readOnly={over.readOnly ?? false}
        save={save}
        redesign={{ disabled: over.disabled ?? false, line: over.line ?? null, run }}
      />,
    );
    return { save, run };
  };

  it('shows the 12 named elements and one free-text item, and caps at 8', async () => {
    sheet();
    for (const label of [
      'Sofa',
      'Bed',
      'Flooring',
      'Walls',
      'Ceiling',
      'Curtains',
      'Lighting',
      'Rug',
      'Storage',
      'Table',
      'Chairs',
      'Decor',
    ])
      expect(screen.getByRole('checkbox', { name: label })).toBeTruthy();
    expect(screen.getByTestId('ws-lock-free')).toBeTruthy();
    for (const el of ['sofa', 'bed', 'flooring', 'walls', 'ceiling', 'curtains', 'lighting', 'rug'])
      await press(`ws-lock-${el}`);
    expect(screen.getByTestId('ws-lock-count').props.children).toBe('8 of 8 parts');
    expect(isDisabled('ws-lock-storage')).toBe(true);
    await press('ws-lock-storage');
    expect(screen.getByTestId('ws-lock-count').props.children).toBe('8 of 8 parts');
    // An unticked chip frees a place again.
    await press('ws-lock-rug');
    expect(isDisabled('ws-lock-storage')).toBe(false);
  });

  it('saves the picks with PUT for this version, including the free text', async () => {
    const { save } = sheet();
    await press('ws-lock-bed');
    await press('ws-lock-walls');
    act(() => {
      fireEvent.changeText(screen.getByTestId('ws-lock-free'), 'The brass mirror');
    });
    await press('ws-lock-save');
    expect(save).toHaveBeenCalledWith({
      locks: [
        { element: 'bed', source_version_id: V1 },
        { element: 'walls', source_version_id: V1 },
        { element: 'the brass mirror', source_version_id: V1 },
      ],
    });
    expect(screen.getByTestId('ws-lock-message').props.children).toBe(t('ws.lock.saved'));
  });

  it('Redesign the rest saves changed picks first, then runs', async () => {
    const order: string[] = [];
    const save = jest.fn<ReturnType<SaveFn>, Parameters<SaveFn>>((b) => {
      order.push('put');
      return Promise.resolve({ ok: true, data: locksOf(b.locks.map((l) => l.element)) });
    });
    const run = jest.fn(() => {
      order.push('post');
      return Promise.resolve(null);
    });
    sheet({ save, run });
    expect(isDisabled('ws-lock-redesign')).toBe(true);
    expect(screen.getByTestId('ws-lock-redesign-line').props.children).toBe(
      t('ws.lock.pick_first'),
    );
    await press('ws-lock-bed');
    await press('ws-lock-redesign');
    expect(order).toEqual(['put', 'post']);
  });

  it('never runs with old locks: a failed save stops the press', async () => {
    const save = jest.fn(() =>
      Promise.resolve(fail('VALIDATION_FAILED', 400, { issues: [{ rule: 'not_generated' }] })),
    );
    const { run } = sheet({ save });
    await press('ws-lock-bed');
    await press('ws-lock-redesign');
    expect(run).not.toHaveBeenCalled();
    expect(screen.getByTestId('ws-lock-message').props.children).toBe(t('ws.lock.not_generated'));
  });

  it('saved picks on this design run without a second PUT, and a 400 no_locks is words', async () => {
    const save = saveOk();
    const run = jest.fn(() =>
      Promise.resolve<LockRefusal | null>({ kind: 'no_locks', text: t('ws.lock.no_locks') }),
    );
    sheet({ locks: locksOf(['bed', 'walls']), save, run });
    expect(isChecked('Bed')).toBe(true);
    expect(isDisabled('ws-lock-save')).toBe(true);
    await press('ws-lock-redesign');
    expect(save).not.toHaveBeenCalled();
    expect(run).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('ws-lock-message').props.children).toBe(t('ws.lock.no_locks'));
  });

  it('a 503 not_set_up turns the button off with plain words; the picks stay', async () => {
    const run = jest.fn(() =>
      Promise.resolve<LockRefusal | null>({ kind: 'lock_off', text: t('ws.lock.off') }),
    );
    sheet({ locks: locksOf(['bed']), run });
    await press('ws-lock-redesign');
    expect(isDisabled('ws-lock-redesign')).toBe(true);
    expect(screen.getByTestId('ws-lock-redesign-line').props.children).toBe(t('ws.lock.off'));
    expect(isChecked('Bed')).toBe(true);
  });

  it('while the lock-aware instructions are off, saving works and the button says why', () => {
    sheet({ locks: locksOf(['bed'], V1, false) });
    expect(isDisabled('ws-lock-redesign')).toBe(true);
    expect(screen.getByTestId('ws-lock-redesign-line').props.children).toBe(t('ws.lock.off'));
  });

  it('the use limit or a running design keeps the button off with the Generate line', async () => {
    const line = t('ws.err.ai_limit_reached_no_date');
    const { run } = sheet({ locks: locksOf(['bed']), disabled: true, line });
    expect(isDisabled('ws-lock-redesign')).toBe(true);
    expect(screen.getByTestId('ws-lock-redesign-line').props.children).toBe(line);
    await press('ws-lock-redesign');
    expect(run).not.toHaveBeenCalled();
  });

  it('offline: everything reads, nothing saves or runs', async () => {
    const { save, run } = sheet({ locks: locksOf(['bed']), readOnly: true });
    expect(isDisabled('ws-lock-bed')).toBe(true);
    expect(isDisabled('ws-lock-save')).toBe(true);
    expect(isDisabled('ws-lock-redesign')).toBe(true);
    expect(screen.getByTestId('ws-lock-redesign-line').props.children).toBe(t('ws.lock.offline'));
    await press('ws-lock-redesign');
    expect(save).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  it('bad free text blocks saving with a plain line', async () => {
    const { save } = sheet();
    act(() => {
      fireEvent.changeText(screen.getByTestId('ws-lock-free'), 'the lamp.');
    });
    expect(screen.getByTestId('ws-lock-free-bad')).toBeTruthy();
    expect(isDisabled('ws-lock-save')).toBe(true);
    await press('ws-lock-save');
    expect(save).not.toHaveBeenCalled();
  });

  it('locks from another design: says so, starts empty, and saving replaces them', async () => {
    const { save } = sheet({ locks: locksOf(['sofa'], V2) });
    expect(screen.getByTestId('ws-lock-other').props.children).toBe(
      t('ws.lock.other_design', { items: 'sofa' }),
    );
    expect(isChecked('Sofa')).toBe(false);
    await press('ws-lock-rug');
    await press('ws-lock-save');
    expect(save).toHaveBeenCalledWith({ locks: [{ element: 'rug', source_version_id: V1 }] });
  });

  it('Clear kept parts sends an empty list', async () => {
    const { save } = sheet({ locks: locksOf(['bed']) });
    await press('ws-lock-clear');
    expect(save).toHaveBeenCalledWith({ locks: [] });
    expect(screen.getByTestId('ws-lock-message').props.children).toBe(t('ws.lock.cleared'));
  });
});
