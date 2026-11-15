// @vitest-environment jsdom
import type { Lock, PlanAssistantProposal, PlanFinding } from '@tatva/contracts';
import { applyLockChanges, PLAIN_RULE_WORDS, readEdit, startDesignHistory } from '@tatva/design';
import { act, type ReactNode, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AssistantPanel, localAsk } from './AssistantPanel';
import { ChangePreview, keptThing, previewSections } from './ChangePreview';
import { buildPreview, type Preview } from './conversation/workspace-edits';
import { runDesignStep, runPlanStep } from './design-steps';
import { cardPlan } from './selected-test-fixtures';
import { EMPTY_SELECTION } from '@tatva/design';

/**
 * BF-073 section 15: the one change preview. Sections render from a proposal in order; a lock
 * offers "Stop keeping ..."; a new Important issue offers "Ask for a different change"; a measured
 * length needs the tick before Apply; Apply is one entry of the design history (plan and locks);
 * Advanced (the assistant panel) and Simple show the same `ChangePreview`.
 */

let root: Root | null = null;
let host: HTMLElement;
function mount(node: ReactNode) {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(node));
}
const nameOf = (el: Element) => (el.textContent ?? '').replace(/\s+/g, ' ').trim();
const button = (name: string, within: ParentNode = host) =>
  [...within.querySelectorAll('button')].find((b) => nameOf(b) === name) ?? null;

beforeEach(() => {
  (globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

const finding = (rule_id: string): PlanFinding =>
  ({
    rule_id,
    severity: 'warning',
    message: 'engine words',
    element_ids: ['r1'],
  }) as PlanFinding;

const RULES = Object.keys(PLAIN_RULE_WORDS);
const proposal = (extra: Partial<PlanAssistantProposal> = {}): PlanAssistantProposal => ({
  summary: 'Living room grows by 2 ft in width.',
  commands: [{ type: 'set_name', name: 'x' }],
  lines: [],
  area_changes: [{ room_id: 'r1', name: 'Living room', before_m2: 15.6, after_m2: 18.2 }],
  findings_added: [finding(RULES[0]!)],
  findings_removed: [finding(RULES[1]!)],
  room_ids: ['r1'],
  tradeoffs: ['Bedroom 2 becomes 2 ft narrower.'],
  locks_checked: ['Keep the Pooja room'],
  ...extra,
});

/** The visible order of a preview's parts (labels and buttons), for comparing two previews. */
const outline = (el: Element) =>
  [...el.querySelectorAll('p, button, label')]
    .map((n) => nameOf(n))
    .filter((t) => /^(What else moves|Checks|Keeps:|Cannot apply this change|Apply|Cancel)/.test(t))
    .map((t) => t.replace(/:.*/, ':'));

describe('ChangePreview (BF-073)', () => {
  it('renders the summary, size, What else moves, Checks (New and Fixed), Keeps, Apply and Cancel in order', () => {
    let applied = 0;
    mount(
      <ChangePreview
        proposal={proposal()}
        summary="Living room grows by 2 ft in width."
        units="imperial"
        canApply
        onApply={() => (applied += 1)}
        onCancel={() => undefined}
      />,
    );
    const text = host.textContent ?? '';
    const order = [
      'Here is the change',
      'Living room grows by 2 ft in width.',
      'Living room: 168 sq ft to 196 sq ft',
      'What else moves',
      'Bedroom 2 becomes 2 ft narrower.',
      'Checks',
      `New: ${PLAIN_RULE_WORDS[RULES[0]!]!.plain_title}`,
      `Fixed: ${PLAIN_RULE_WORDS[RULES[1]!]!.plain_title}`,
      'Keeps: the Pooja room',
      'Apply',
      'Cancel',
    ];
    let at = -1;
    for (const part of order) {
      const i = text.indexOf(part, at + 1);
      expect(i, `${part} after position ${at} in: ${text}`).toBeGreaterThan(at);
      at = i;
    }
    expect(text).not.toContain('engine words');
    act(() => button('Apply')!.click());
    expect(applied).toBe(1);
  });

  it('a lock keeps Apply off with the reason above it and offers "Stop keeping the Pooja room"', () => {
    let stopped = 0;
    mount(
      <ChangePreview
        proposal={proposal({
          apply_blocked: 'This would move the Pooja room, which you asked to keep.',
          blocked_reason: 'lock',
        })}
        summary="Move the Pooja room to the south west."
        units="imperial"
        canApply={false}
        onApply={() => undefined}
        onCancel={() => undefined}
        stopKeeping={{ thing: keptThing('Keep the Pooja room'), onSelect: () => (stopped += 1) }}
      />,
    );
    const apply = button('Apply')!;
    expect(apply.disabled).toBe(true);
    const reason = host.querySelector(`[id="${apply.getAttribute('aria-describedby')}"]`)!;
    expect(reason.textContent).toContain('which you asked to keep');
    expect(button('Ask for a different change')).toBeNull();
    act(() => button('Stop keeping the Pooja room')!.click());
    expect(stopped).toBe(1);
  });

  it('a new Important issue offers "Ask for a different change"', () => {
    let asked = 0;
    mount(
      <ChangePreview
        proposal={proposal({
          apply_blocked: 'This would add an Important issue: a room has no door.',
          blocked_reason: 'new_important_issue',
        })}
        summary="x"
        units="metric"
        canApply={false}
        onApply={() => undefined}
        onCancel={() => undefined}
        onAskDifferent={() => (asked += 1)}
      />,
    );
    expect(button('Stop keeping the Pooja room')).toBeNull();
    act(() => button('Ask for a different change')!.click());
    expect(asked).toBe(1);
  });

  it('a measured length needs the tick: checked again with it allowed, then Apply adds ONE entry', () => {
    // Every wall of this plan is a length the person gave (source `user`).
    const plan = cardPlan('user');
    const words = 'make bedroom 2 2 ft bigger';
    const read = readEdit(words, { plan, units: 'imperial' });
    expect(read.result.kind).toBe('commands');
    if (read.result.kind !== 'commands') return;
    const calls = read.result.commands;
    const opts = { selection: [], level_id: null, units: 'imperial' as const, locks: [] };
    const held = buildPreview(calls, plan, words, opts, read.result.summary);
    expect(held.ok && held.preview.why).toBe('measured_length');
    let history = startDesignHistory(plan);
    function Harness() {
      const [p, setP] = useState<Preview>(held.ok ? held.preview : (null as never));
      return (
        <ChangePreview
          proposal={p.proposal}
          summary={p.summary}
          units="imperial"
          canApply={!p.blocked && p.commands.length > 0}
          blocked={p.blocked}
          blockedReason={p.why}
          measured={{
            confirmed: p.confirmed,
            onChange: (yes) => {
              const again = buildPreview(
                calls,
                plan,
                words,
                { ...opts, confirm_measured: yes },
                p.summary,
              );
              if (again.ok) setP(again.preview);
            },
          }}
          onApply={() => {
            history = runDesignStep(history, { commands: p.commands, lock_changes: p.lockChanges });
          }}
          onCancel={() => undefined}
        />
      );
    }
    mount(<Harness />);
    expect(button('Apply')!.disabled).toBe(true);
    expect(host.textContent).toContain('Cannot apply this change');
    const box = host.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(box.closest('label')!.textContent).toBe('Yes, change the length I gave');
    act(() => box.click());
    expect(host.textContent).not.toContain('Cannot apply this change');
    expect(button('Apply')!.disabled).toBe(false);
    act(() => button('Apply')!.click());
    expect(history.past).toHaveLength(1);
    // The changed walls keep the source the person gave (D-BF-0732).
    const sources = new Set(history.present.plan.walls.map((w) => w.length.source));
    expect([...sources]).toEqual(['user']);
  });

  it('Apply of a change and its lock is one entry; Undo restores the plan and the locks', () => {
    const plan = cardPlan();
    const lock: Lock = {
      id: 'lk1',
      kind: 'outer_walls',
      label: 'Keep the outside walls',
      quote: null,
      created_at: '2026-11-16T00:00:00.000Z',
    };
    const h0 = startDesignHistory(plan);
    const h1 = runDesignStep(h0, {
      commands: [{ type: 'set_name', name: 'Our house' }],
      lock_changes: [{ op: 'add', lock }],
    });
    expect(h1.past).toHaveLength(1);
    expect(h1.present.locks.map((l) => l.id)).toEqual(['lk1']);
    expect(applyLockChanges([], [{ op: 'add', lock }])).toHaveLength(1);
    expect(h1.past[0]!.locks).toEqual([]);
    expect(h1.past[0]!.plan).toBe(plan);
    // D-BF-0731: a direct (Advanced) edit that breaks a lock is refused with the breach sentence.
    const outer = plan.walls.find((w) => w.kind === 'exterior') ?? plan.walls[0]!;
    expect(() => runPlanStep(h1, { type: 'remove_wall', id: outer.id })).toThrow(/keep/i);
  });

  it('previewSections leaves out info findings and a title both added and fixed', () => {
    const s = previewSections(
      proposal({
        findings_added: [{ ...finding(RULES[2]!), severity: 'info' }, finding(RULES[0]!)],
        findings_removed: [finding(RULES[0]!)],
      }),
      'metric',
    );
    expect(s.added).toEqual([]);
    expect(s.fixed).toEqual([]);
    expect(s.keeps).toEqual(['the Pooja room']);
  });
});

describe('one preview for Advanced and Simple (D-BF-0730)', () => {
  it('the assistant panel shows the same ChangePreview parts, in the same order', async () => {
    const plan = cardPlan();
    mount(
      <AssistantPanel
        plan={plan}
        selection={EMPTY_SELECTION}
        present={plan}
        onApply={() => plan}
        onUndo={() => undefined}
        ask={localAsk}
        units="imperial"
      />,
    );
    const box = host.querySelector('textarea')!;
    act(() => {
      Reflect.set(HTMLTextAreaElement.prototype, 'value', 'make the kitchen 300 mm wider', box);
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      button('Send')!.click();
      await Promise.resolve();
    });
    const advanced = host.querySelector('[data-testid="assistant-preview"]')!;
    expect(advanced, host.textContent ?? '').not.toBeNull();
    const advancedParts = outline(advanced);
    act(() => root?.unmount());
    document.body.innerHTML = '';
    // The Simple workspace's preview for a change in words, through the same component.
    const words = 'make the kitchen 1 ft wider';
    const read = readEdit(words, { plan, units: 'imperial' });
    if (read.result.kind !== 'commands') throw new Error('not read');
    const built = buildPreview(
      read.result.commands,
      plan,
      words,
      { selection: [], level_id: null, units: 'imperial', locks: [] },
      read.result.summary,
    );
    if (!built.ok) throw new Error('not built');
    mount(
      <ChangePreview
        proposal={built.preview.proposal}
        summary={built.preview.summary}
        units="imperial"
        canApply
        onApply={() => undefined}
        onCancel={() => undefined}
        title={false}
      />,
    );
    const simpleParts = outline(host);
    expect(advancedParts).toEqual(simpleParts);
    expect(advancedParts).toContain('Checks');
    expect(advancedParts.slice(-2)).toEqual(['Apply', 'Cancel']);
  });
});
