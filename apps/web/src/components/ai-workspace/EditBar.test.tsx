// @vitest-environment jsdom
import type { EditKind, WorkspaceReference } from '@tatva/contracts';
import { act, createElement, useEffect, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { seriousViolations } from '@/components/plan-studio/a11y/axe-check';
import { EditBar, editBarState, type EditBarInput } from './EditBar';
import { WS } from './workspace-copy';

/**
 * ARD 09 (prompt 09 I.6, G): the edit bar. Uses, references and dates are TEST FIXTURES shaped like
 * the project payload; nothing is sent.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const RESET = '2026-11-30T00:00:00.000Z';

const input = (over: Partial<EditBarInput> = {}): EditBarInput => ({
  editsState: 'on',
  online: true,
  submitting: false,
  busy: false,
  kind: 'colour',
  hasSelection: true,
  instruction: 'make the sofa deep olive',
  uses: { remaining: 4, limit: 5, reset_at: RESET, period_days: 7 },
  ...over,
});

const ref = (n: number): WorkspaceReference => ({
  id: ID(50 + n),
  file_id: ID(60 + n),
  role: 'style',
  status: 'ready',
  analysis: null,
  created_at: '2026-11-24T10:00:00.000Z',
});

describe('editBarState', () => {
  it('ready: the uses line from edit_uses, with or without a date', () => {
    const s = editBarState(input());
    expect(s).toMatchObject({ disabled: false, label: WS['ws.edit.apply'], scope: 'local' });
    expect(s.line).toBe('Uses 1 of 4 left until 30 Nov');
    expect(editBarState(input({ uses: { remaining: 2 } })).line).toBe('Uses 1 of 2 left');
    expect(editBarState(input({ uses: {} })).line).toBeNull();
  });

  it('says why it cannot run, in order', () => {
    const why = (over: Partial<EditBarInput>) => {
      const s = editBarState(input(over));
      expect(s.disabled).toBe(true);
      return s.line;
    };
    expect(why({ editsState: 'not_set_up', online: false })).toBe(WS['ws.edit.not_set_up']);
    expect(why({ online: false })).toBe(WS['ws.edit.offline']);
    expect(why({ busy: true })).toBe(WS['ws.edit.busy']);
    expect(why({ uses: { remaining: 0, reset_at: RESET } })).toBe(
      'You have used all your changes for now. More from 30 Nov.',
    );
    expect(why({ limitAt: RESET })).toBe(
      'You have used all your changes for now. More from 30 Nov.',
    );
    expect(why({ hasSelection: false })).toBe(WS['ws.edit.select_first']);
    expect(why({ instruction: '   ' })).toBe(WS['ws.edit.instruction']);
    const sending = editBarState(input({ submitting: true }));
    expect(sending).toMatchObject({ disabled: true, label: WS['ws.edit.submitting'] });
  });

  it('Lighting needs no selection and then changes the whole picture', () => {
    const whole = editBarState(input({ kind: 'lighting', hasSelection: false }));
    expect(whole).toMatchObject({ disabled: false, scope: 'whole' });
    expect(editBarState(input({ kind: 'lighting', hasSelection: true })).scope).toBe('local');
  });
});

let host: HTMLDivElement;
let root: Root;
const onApply = vi.fn();
const onCancel = vi.fn();
const seen: { kind: EditKind; ref: string | null } = { kind: 'material', ref: null };

function Harness({
  hasSelection = true,
  references = [] as WorkspaceReference[],
  error = null as string | null,
  extra = {} as Partial<EditBarInput>,
}) {
  const [kind, setKind] = useState<EditKind>('material');
  const [words, setWords] = useState('');
  const [refId, setRefId] = useState<string | null>(null);
  useEffect(() => {
    seen.kind = kind;
    seen.ref = refId;
  });
  const state = editBarState(input({ kind, hasSelection, instruction: words, ...extra }));
  return createElement(EditBar, {
    state,
    kind,
    onKind: setKind,
    instruction: words,
    onInstruction: setWords,
    max: 40,
    references,
    referenceId: refId,
    onReference: setRefId,
    error,
    onApply,
    onCancel,
  });
}

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  onApply.mockReset();
  onCancel.mockReset();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const apply = () => host.querySelector<HTMLButtonElement>('[data-edit-action="apply-edit"]')!;
const scope = () => host.querySelector('[data-scope]')!;
const radio = (label: string) =>
  [...host.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find(
    (b) => b.textContent === label,
  )!;
const type = (text: string) =>
  act(() => {
    const area = host.querySelector('textarea')!;
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    set.call(area, text);
    area.dispatchEvent(new Event('input', { bubbles: true }));
  });
const click = (el: Element) =>
  act(() => {
    (el as HTMLElement).click();
  });

describe('EditBar', () => {
  it('the six types, the words with a counter, and the scope lines', () => {
    act(() => root.render(createElement(Harness, { hasSelection: false })));
    const labels = [...host.querySelectorAll('[role="radio"]')].map((b) => b.textContent);
    expect(labels).toEqual(['Material', 'Colour', 'Replace', 'Remove', 'Add', 'Lighting']);
    expect(host.querySelector('[role="radiogroup"]')!.getAttribute('aria-label')).toBe(
      WS['ws.edit.kind_label'],
    );
    expect(scope().textContent).toBe(WS['ws.edit.rest_kept']);
    expect(host.textContent).toContain('0 of 40');
    type('warm evening light');
    expect(host.textContent).toContain('18 of 40');
    // Nothing selected: disabled with the reason, and a press does nothing.
    expect(apply().getAttribute('aria-disabled')).toBe('true');
    expect(host.textContent).toContain(WS['ws.edit.select_first']);
    click(apply());
    expect(onApply).not.toHaveBeenCalled();
    click(radio('Lighting'));
    expect(seen.kind).toBe('lighting');
    expect(scope().textContent).toBe(WS['ws.edit.whole_scope']);
    expect(apply().hasAttribute('aria-disabled')).toBe(false);
    expect(host.textContent).toContain('Uses 1 of 4 left until 30 Nov');
    click(apply());
    expect(onApply).toHaveBeenCalledTimes(1);
    click(
      [...host.querySelectorAll('button')].find((b) => b.textContent === WS['ws.edit.cancel'])!,
    );
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('the words stop at the limit', () => {
    act(() => root.render(createElement(Harness)));
    type('x'.repeat(60));
    expect(host.querySelector('textarea')!.value).toHaveLength(40);
    expect(host.textContent).toContain('40 of 40');
  });

  it('one optional inspiration photo from the ready references', () => {
    act(() => root.render(createElement(Harness)));
    expect(host.querySelector('select')).toBeNull();
    act(() => root.render(createElement(Harness, { references: [ref(1), ref(2)] })));
    const select = host.querySelector('select')!;
    expect([...select.options].map((o) => o.textContent)).toEqual([
      WS['ws.edit.reference_none'],
      'Reference picture 1',
      'Reference picture 2',
    ]);
    act(() => {
      select.value = ID(52);
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(seen.ref).toBe(ID(52));
  });

  it('shows the refusal line and the not set up reason', () => {
    act(() =>
      root.render(
        createElement(Harness, {
          error: WS['ws.edit.mask_too_large'],
          extra: { editsState: 'not_set_up' },
        }),
      ),
    );
    expect(host.querySelector('[role="alert"]')!.textContent).toBe(WS['ws.edit.mask_too_large']);
    expect(host.textContent).toContain(WS['ws.edit.not_set_up']);
    expect(apply().getAttribute('aria-disabled')).toBe('true');
  });

  it('has no serious or critical axe findings', async () => {
    act(() =>
      root.render(createElement(Harness, { references: [ref(1)], error: WS['ws.edit.busy'] })),
    );
    expect(await seriousViolations(host)).toEqual([]);
  });
});
