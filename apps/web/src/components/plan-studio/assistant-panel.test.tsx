// @vitest-environment jsdom
import type { PlanAssistantTurnResult, PlanScene, RoomType } from '@tatva/contracts';
import {
  applyPlanCommand,
  applyPlanCommands,
  createBlankPlan,
  EDIT_EXAMPLES,
  EMPTY_SELECTION,
  parsePlanEdit,
  PLAIN_RULE_WORDS,
  UNKNOWN_FINDING_TITLE,
  type PlanCommand,
  type PlanHistory,
  runPlan,
  type SelectionSet,
  startPlanHistory,
  undoPlan,
} from '@tatva/design';
import { act, useEffect, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { MODEL_PATH_COPY, localInterpreter, type Interpreter } from '@/lib/plan-interpreter';
import { type AssistantAsk, AssistantPanel, localAsk, READER_NOTE } from './AssistantPanel';
import { HONESTY_LABELS } from './honesty';
import { askFrom } from './model-path';

/**
 * DS-045 (sub-tasks 10, 11 and 13): the assistant panel on a two-room plan with the editor's own
 * history (`runPlan`, `undoPlan`), as `Editor` wires it.
 */

function plan(): PlanScene {
  let p = createBlankPlan('Panel test');
  const rooms: [string, RoomType, number, number, number, number][] = [
    ['Living', 'living', 0, 0, 5_000, 4_500],
    ['Kitchen', 'kitchen', 5_000, 0, 4_000, 3_000],
    ['Dining', 'dining', 5_000, 3_000, 4_000, 1_500],
  ];
  for (const [name, room_type, x_mm, y_mm, w_mm, h_mm] of rooms)
    p = applyPlanCommand(p, { type: 'add_rect_room', x_mm, y_mm, w_mm, h_mm, name, room_type });
  const win = parsePlanEdit('add a window to the kitchen', p);
  if (!win.ok) throw new Error(win.reason);
  return applyPlanCommands(p, win.commands);
}

let root: Root | null = null;
let host: HTMLDivElement | null = null;
/** What the harness exposes to the tests, set after each render. */
const probe: { history: PlanHistory | null; manual: (c: PlanCommand) => void } = {
  history: null,
  manual: () => {},
};
let outlines: unknown = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
});

function Harness({ ask, selection }: { ask?: AssistantAsk; selection?: SelectionSet }) {
  const [h, setH] = useState(() => startPlanHistory(plan()));
  useEffect(() => {
    probe.history = h;
    probe.manual = (c) => setH((x) => runPlan(x, c));
  }, [h]);
  return (
    <AssistantPanel
      plan={h.present}
      selection={selection ?? EMPTY_SELECTION}
      present={h.present}
      onApply={(commands) => {
        const next = runPlan(h, commands);
        setH(next);
        return next.present;
      }}
      onUndo={() => setH((x) => undoPlan(x))}
      onPreview={(o) => {
        outlines = o;
      }}
      {...(ask ? { ask } : {})}
    />
  );
}

const render = (props: { ask?: AssistantAsk; selection?: SelectionSet } = {}) => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(<Harness {...props} />));
};
const button = (text: string) =>
  [...host!.querySelectorAll<HTMLButtonElement>('button')].find((x) => x.textContent === text);
const type = (text: string) => {
  const area = host!.querySelector('textarea')!;
  act(() => {
    Reflect.set(HTMLTextAreaElement.prototype, 'value', text, area);
    area.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
const send = async (text: string) => {
  type(text);
  await act(async () => {
    button('Send')!.click();
    await Promise.resolve();
  });
};

describe('Assistant panel (DS-045)', () => {
  it('renders the labelled box, the placeholder and the selection chip', () => {
    render();
    const label = host!.querySelector('label')!;
    expect(label.textContent).toBe('Ask for a change');
    const box = host!.querySelector('textarea')!;
    expect(label.htmlFor).toBe(box.id);
    expect(box.placeholder).toBe('For example: make the study 1 ft wider');
    expect(host!.textContent).toContain('No room selected');
    expect(button('Send')!.disabled).toBe(true);
  });

  it('previews a change, applies it as one history step, and "Undo this" restores the plan exactly', async () => {
    render();
    const before = probe.history!.present;
    const steps = probe.history!.past.length;
    await send('make the kitchen 300 mm wider');
    expect(host!.textContent).toContain(READER_NOTE.grammar);
    const card = host!.querySelector('[aria-label="Proposed change"]')!;
    // BF-073: the shared ChangePreview (D-BF-0730): summary, size, What else moves, Checks.
    expect(card.querySelector('[data-testid="assistant-preview"]')).not.toBeNull();
    expect(card.textContent).toContain('Kitchen: 12.0 sq m to 12.9 sq m');
    expect(card.textContent).toContain('What else moves');
    expect(outlines).toHaveLength(2);
    // Nothing changed before Apply.
    expect(probe.history!.present).toBe(before);
    act(() => button('Apply')!.click());
    expect(probe.history!.past.length).toBe(steps + 1);
    expect(probe.history!.past[probe.history!.past.length - 1]).toBe(before);
    expect(outlines).toBeNull();
    const list = host!.querySelector('[aria-label="Assistant changes"]')!;
    expect(list.textContent).toContain('Kitchen: add 300 mm');
    const undo = button('Undo this')!;
    expect(undo.disabled).toBe(false);
    act(() => undo.click());
    expect(probe.history!.present).toBe(before);
    expect(probe.history!.present).toEqual(before);
  });

  it('says why "Undo this" is off once the change is not the latest step', async () => {
    render();
    await send('make the kitchen 300 mm wider');
    act(() => button('Apply')!.click());
    act(() => probe.manual({ type: 'set_name', name: 'Renamed' }));
    const b = button('Use undo to go back')!;
    expect(b.disabled).toBe(true);
    expect(b.title).toBe('Only the latest change can be undone here. Use Undo to go back.');
  });

  it('turns Apply off with the reason when the change adds an error-severity check', async () => {
    const overlapping: AssistantAsk = (_t, p) => {
      const win = p.openings.find((o) => o.kind === 'window')!;
      const { id: _id, provenance: _pv, ...rest } = win;
      const commands = [{ type: 'add_opening', opening: rest }];
      return Promise.resolve({
        reader: 'grammar',
        reply: 'Another window.',
        proposal: {
          summary: 'Another window.',
          commands,
          lines: [],
          area_changes: [],
          findings_added: [],
          findings_removed: [],
          room_ids: [],
        },
      } as PlanAssistantTurnResult);
    };
    render({ ask: overlapping });
    const before = probe.history!.present;
    await send('add a window to the kitchen');
    const apply = button('Apply')!;
    expect(apply.disabled).toBe(true);
    const reason = host!.querySelector(`#${apply.getAttribute('aria-describedby')}`)!;
    expect(reason.textContent).toContain('This change would add a problem');
    expect(host!.textContent).toContain(
      `New: ${PLAIN_RULE_WORDS['PL-GEO-03']?.plain_title ?? UNKNOWN_FINDING_TITLE}`,
    );
    act(() => apply.click());
    expect(probe.history!.present).toBe(before);
    act(() => button('Cancel')!.click());
    expect(host!.textContent).toContain('Discarded. Nothing changed.');
  });

  it('offers the phrases it reads when the fixed reader cannot read the request', async () => {
    render();
    await send('paint the ceiling like a sunset');
    const chips = host!.querySelector('[aria-label="Phrases the fixed reader reads"]')!;
    expect(chips.textContent).toContain(EDIT_EXAMPLES[0]);
    expect(host!.querySelector('[aria-label="Proposed change"]')).toBeNull();
  });

  it('labels a model answer as a suggestion to check', async () => {
    const model: AssistantAsk = () =>
      Promise.resolve({ reader: 'model', reply: 'Which room do you mean?', proposal: null });
    render({ ask: model });
    await send('make it bigger');
    expect(host!.textContent).toContain(READER_NOTE.model);
  });
});

describe('BF-110 model path wiring (switch off, and on in tests)', () => {
  it('the editor passes the fixed reader itself while the switch is off', () => {
    expect(askFrom(localInterpreter)).toBe(localAsk);
    expect(READER_NOTE.model).toBe(HONESTY_LABELS.model);
  });

  it('a model answer from the API shows the model label; the fixed reader never does', async () => {
    const remote: Interpreter = {
      kind: 'remote',
      interpret: () =>
        Promise.resolve({
          result: { kind: 'question', reader: 'model', question: 'Which room do you mean?' },
          reader: 'model',
        }),
    };
    render({ ask: askFrom(remote) });
    await send('make it bigger');
    expect(host!.textContent).toContain('Which room do you mean?');
    expect(host!.textContent).toContain(HONESTY_LABELS.model);
    expect(host!.textContent).not.toContain(MODEL_PATH_COPY.fallback);
  });

  it('a remote timeout answers with the fixed reader and one plain line', async () => {
    const slow: Interpreter = {
      kind: 'remote',
      interpret: async (input) => ({
        result: await input.rules(),
        reader: 'rule',
        fallback: 'timeout',
      }),
    };
    render({ ask: askFrom(slow) });
    await send('make the kitchen 1 ft wider');
    expect(host!.textContent).toContain(READER_NOTE.grammar);
    expect(host!.textContent).toContain(MODEL_PATH_COPY.fallback);
    expect(host!.textContent).not.toContain(HONESTY_LABELS.model);
  });

  it('a remote commands answer is checked by the engine on this plan before the card shows', async () => {
    const remote: Interpreter = {
      kind: 'remote',
      interpret: () =>
        Promise.resolve({
          result: {
            kind: 'commands',
            reader: 'model',
            summary: 'Here is the change for you to check.',
            commands: [{ name: 'swap_rooms', args: { a: 'room-missing', b: 'room-gone' } }],
          },
          reader: 'model',
        }),
    };
    render({ ask: askFrom(remote) });
    await send('swap the rooms');
    expect(host!.querySelector('[aria-label="Proposed change"]')).toBeNull();
    expect(host!.textContent).toContain('That change cannot be made on this plan.');
  });
});
