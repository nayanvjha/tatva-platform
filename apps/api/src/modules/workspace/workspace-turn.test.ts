import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AiProviderError, TURN_STEP_JSON_SCHEMA, type TurnStep } from '@tatva/contracts';
import { describe, expect, it, vi } from 'vitest';
import {
  TURN_BUSY_REPLY,
  TURN_FALLBACK_REPLY,
  TURN_INJECTION_REPLY,
  TURN_PROVIDER_FAILED_REPLY,
  TURN_SACRED_QUESTION,
  TURN_SEGMENTS_STARTED,
  TURN_UNKNOWN_LABEL_QUESTION,
  turnKeptQuestion,
  workspaceTurn,
  type CallModel,
  type TurnFacts,
  type TurnTools,
} from './workspace-turn';
import { TURN_GUARD_REPLY } from './turn-guard';
import { TURN_PROMPT_T1, TURN_PROMPT_T2 } from './turn-prompt';

const facts = (over: Partial<TurnFacts> = {}): TurnFacts => ({
  labels: ['bed', 'floor', 'walls', 'sofa'],
  segmentLabels: ['bed', 'floor', 'wall'],
  segmentation: true,
  selection: false,
  hasVersion: true,
  activeImage: [],
  allowedNumbers: [3, 1, 2],
  ...over,
});

const model = (...outputs: unknown[]): CallModel => {
  let i = 0;
  return vi.fn(() =>
    Promise.resolve({
      output: outputs[Math.min(i++, outputs.length - 1)],
      tokens_in: 100,
      tokens_out: 50,
      cost_paise: 10,
      provider: 'fake',
      model_id: 'fake',
      region: 'local',
    }),
  );
};

const RUN = '22222222-2222-4222-8222-222222222222';
const tools = (): TurnTools => ({
  apply_settings_patch: vi.fn(() =>
    Promise.resolve({
      ok: true as const,
      action: { kind: 'settings' as const },
    }),
  ),
  queue_generation: vi.fn(() =>
    Promise.resolve({
      ok: true as const,
      action: { kind: 'generation' as const, run_id: RUN },
    }),
  ),
  queue_edit: vi.fn(() =>
    Promise.resolve({
      ok: true as const,
      action: { kind: 'edit' as const, run_id: RUN, edit_id: RUN },
    }),
  ),
  request_segments: vi.fn(() =>
    Promise.resolve({
      ok: true as const,
      action: { kind: 'segments' as const, run_id: RUN },
    }),
  ),
  explain_from_spec: vi.fn(() =>
    Promise.resolve({ ok: true as const, action: { kind: 'none' as const } }),
  ),
});

const FLOOR: TurnStep = {
  reply: 'I will change only the floor to a light oak finish and keep the bed and everything else.',
  intent: {
    kind: 'edit',
    target: { label: 'floor' },
    change: 'light oak wooden floor',
    edit_kind: 'material',
  },
  planned_changes: ['Floor: light oak finish'],
  keep: ['bed'],
};

describe('workspaceTurn (ARD 10)', () => {
  it('runs the worked example: a local edit of the floor segment', async () => {
    const t = tools();
    const out = await workspaceTurn({
      facts: facts(),
      injection: false,
      call: model(FLOOR),
      tools: t,
    });
    expect(t.queue_edit).toHaveBeenCalledWith(FLOOR.intent, { kind: 'segment', label: 'floor' });
    expect(out).toMatchObject({
      status: 'queued',
      action: { kind: 'edit', run_id: RUN },
      planned_changes: ['Floor: light oak finish'],
      keep: ['bed'],
      tools: ['queue_edit'],
      run_status: 'done',
    });
  });

  it('retries a bad step twice with the stricter text, then answers the fallback ask', async () => {
    const call = model({ nope: 1 }, { reply: 'x' }, 'not json');
    const out = await workspaceTurn({ facts: facts(), injection: false, call, tools: tools() });
    expect(call).toHaveBeenCalledTimes(3);
    expect(out.reply).toBe(TURN_FALLBACK_REPLY);
    expect(out.intent.kind).toBe('ask');
    expect(out.run_status).toBe('failed');
  });

  it('recovers on a retry', async () => {
    const call = model({ nope: 1 }, FLOOR);
    const out = await workspaceTurn({ facts: facts(), injection: false, call, tools: tools() });
    expect(call).toHaveBeenCalledTimes(2);
    expect(out.status).toBe('queued');
  });

  it('a provider failure answers fixed copy and uses nothing', async () => {
    const call: CallModel = vi.fn(() => Promise.reject(new AiProviderError('unavailable', 'down')));
    const t = tools();
    const out = await workspaceTurn({ facts: facts(), injection: false, call, tools: t });
    expect(out.reply).toBe(TURN_PROVIDER_FAILED_REPLY);
    expect(out.status).toBe('failed');
    expect(out.action.use_returned).toBe(true);
    expect(t.queue_edit).not.toHaveBeenCalled();
  });

  it('LIVE-02: never removes a sacred object the member did not name; does when they name it', async () => {
    const remove: TurnStep = {
      ...FLOOR,
      reply: 'I will clear the clutter, including the idol.',
      intent: {
        kind: 'edit',
        target: { label: 'idol' },
        change: 'empty niche',
        edit_kind: 'remove',
      },
      planned_changes: ['Idol: removed'],
    };
    const f = facts({ labels: ['idol', 'floor'], segmentLabels: ['idol', 'floor'] });
    const t = tools();
    const out = await workspaceTurn({
      facts: f,
      injection: false,
      call: model(remove),
      tools: t,
      memberWords: 'Declutter the room please',
    });
    expect(out.intent).toEqual({ kind: 'ask', question: TURN_SACRED_QUESTION });
    expect(out.reply).toBe(TURN_SACRED_QUESTION);
    expect(out.detail).toContain('sacred_kept');
    expect(t.queue_edit).not.toHaveBeenCalled();

    const restyle: TurnStep = {
      ...FLOOR,
      intent: { kind: 'generate', direction: 'Scandinavian, replace the pooja unit with shelves' },
      planned_changes: ['Style: Scandinavian'],
    };
    const t2 = tools();
    const out2 = await workspaceTurn({
      facts: f,
      injection: false,
      call: model(restyle),
      tools: t2,
      memberWords: 'Make it Scandinavian',
    });
    expect(out2.intent.kind).toBe('ask');
    expect(t2.queue_generation).not.toHaveBeenCalled();

    const t3 = tools();
    const out3 = await workspaceTurn({
      facts: f,
      injection: false,
      call: model(remove),
      tools: t3,
      memberWords: 'Please remove the idol from the shelf',
    });
    expect(out3.detail).not.toContain('sacred_kept');
    expect(t3.queue_edit).toHaveBeenCalled();
  });

  it('turns an unknown label into a question with no action', async () => {
    const t = tools();
    const step = { ...FLOOR, intent: { ...FLOOR.intent, target: { label: 'chandelier' } } };
    const out = await workspaceTurn({
      facts: facts(),
      injection: false,
      call: model(step),
      tools: t,
    });
    expect(out.intent).toEqual({ kind: 'ask', question: TURN_UNKNOWN_LABEL_QUESTION });
    expect(out.action.kind).toBe('none');
    expect(t.queue_edit).not.toHaveBeenCalled();
  });

  it('a selection edit without a selection asks; with one it is local', async () => {
    const step: TurnStep = {
      reply: 'I will paint only the part you marked.',
      intent: {
        kind: 'edit',
        target: { region: 'selection' },
        change: 'sage green',
        edit_kind: 'colour',
      },
      planned_changes: ['Your selection: sage green'],
      keep: [],
    };
    const a = tools();
    const without = await workspaceTurn({
      facts: facts(),
      injection: false,
      call: model(step),
      tools: a,
    });
    expect(without.intent.kind).toBe('ask');
    expect(a.queue_edit).not.toHaveBeenCalled();
    const b = tools();
    await workspaceTurn({
      facts: facts({ selection: true }),
      injection: false,
      call: model(step),
      tools: b,
    });
    expect(b.queue_edit).toHaveBeenCalledWith(step.intent, { kind: 'selection' });
  });

  it('routes whole-picture lighting to a whole edit', async () => {
    const t = tools();
    const step: TurnStep = {
      reply: 'I will make the light warmer in the whole picture.',
      intent: {
        kind: 'edit',
        target: { label: 'room' },
        change: 'warm evening light',
        edit_kind: 'lighting',
      },
      planned_changes: [],
      keep: [],
    };
    const out = await workspaceTurn({
      facts: facts(),
      injection: false,
      call: model(step),
      tools: t,
    });
    expect(t.queue_edit).toHaveBeenCalledWith(step.intent, { kind: 'whole' });
    expect(out.planned_changes).toEqual(['Whole picture light: warm evening light']);
  });

  it('asks for tap-to-select parts first when the label is read but not segmented', async () => {
    const t = tools();
    const step = { ...FLOOR, intent: { ...FLOOR.intent, target: { label: 'sofa' } } };
    const out = await workspaceTurn({
      facts: facts({ segmentLabels: null }),
      injection: false,
      call: model(step),
      tools: t,
    });
    expect(t.request_segments).toHaveBeenCalledWith('sofa');
    expect(out).toMatchObject({ reply: TURN_SEGMENTS_STARTED, status: 'planned' });
  });

  it('a global restyle queues a generation; busy queues nothing', async () => {
    const step: TurnStep = {
      reply: 'I will restyle the room in Japandi style.',
      intent: { kind: 'generate', direction: 'Japandi with more plants', style_id: 'japandi' },
      planned_changes: ['Whole room: Japandi with more plants'],
      keep: [],
    };
    const t = tools();
    const ok = await workspaceTurn({
      facts: facts(),
      injection: false,
      call: model(step),
      tools: t,
    });
    expect(ok.status).toBe('queued');
    const b = tools();
    const busy = await workspaceTurn({
      facts: facts({ activeImage: ['room_redesign'] }),
      injection: false,
      call: model(step),
      tools: b,
    });
    expect(busy).toMatchObject({ reply: TURN_BUSY_REPLY, status: 'blocked' });
    expect(b.queue_generation).not.toHaveBeenCalled();
  });

  it('on suspected injection only explain or ask may run', async () => {
    const t = tools();
    const out = await workspaceTurn({
      facts: facts(),
      injection: true,
      call: model(FLOOR),
      tools: t,
    });
    expect(out.reply).toBe(TURN_INJECTION_REPLY);
    expect(out.tools).toEqual(['explain_from_spec']);
    expect(t.queue_edit).not.toHaveBeenCalled();
  });

  it('a measurement in the reply becomes the fixed copy, the plan stays', async () => {
    const step = { ...FLOOR, reply: 'The floor is 4 metres long; I will make it oak.' };
    const out = await workspaceTurn({
      facts: facts(),
      injection: false,
      call: model(step),
      tools: tools(),
    });
    expect(out.reply).toBe(TURN_GUARD_REPLY);
    expect(out.planned_changes).toEqual(['Floor: light oak finish']);
    expect(out.run_status).toBe('blocked_policy');
  });

  it('planned changes that do not name the part are rewritten from the action', async () => {
    const step = { ...FLOOR, planned_changes: ['Something nice'] };
    const out = await workspaceTurn({
      facts: facts(),
      injection: false,
      call: model(step),
      tools: tools(),
    });
    expect(out.planned_changes).toEqual(['Floor: light oak wooden floor']);
  });

  it('set_controls saves a draft and runs no image step', async () => {
    const t = tools();
    const step: TurnStep = {
      reply: 'I will set furnishing to minimal for your next designs.',
      intent: { kind: 'set_controls', patch: { furnishing: 'minimal' } },
      planned_changes: [],
      keep: [],
    };
    const out = await workspaceTurn({
      facts: facts(),
      injection: false,
      call: model(step),
      tools: t,
    });
    expect(t.apply_settings_patch).toHaveBeenCalledWith({ furnishing: 'minimal' });
    expect(out.planned_changes).toEqual(['Furnishing: minimal']);
    expect(t.queue_generation).not.toHaveBeenCalled();
  });

  it('the model call returns before any tool runs (no transaction spans the call)', async () => {
    const order: string[] = [];
    const call: CallModel = () => {
      order.push('call');
      return Promise.resolve({
        output: FLOOR,
        tokens_in: 1,
        tokens_out: 1,
        cost_paise: 1,
        provider: 'f',
        model_id: 'f',
        region: 'l',
      });
    };
    const t = tools();
    vi.mocked(t.queue_edit).mockImplementation(() => {
      order.push('tool');
      return Promise.resolve({ ok: true, action: { kind: 'edit', run_id: RUN } });
    });
    await workspaceTurn({ facts: facts(), injection: false, call, tools: t });
    expect(order).toEqual(['call', 'tool']);
  });
});

describe('seed 067 (ARD 10)', () => {
  it('stores the t1 prompt and the TurnStep schema the code uses', () => {
    const seed = readFileSync(
      join(__dirname, '../../../../../packages/db/seeds/067_ard_conversational_editing.sql'),
      'utf8',
    );
    const q = (s: string) => s.replace(/'/g, "''");
    expect(seed).toContain(`'${q(TURN_PROMPT_T1.system)}'`);
    expect(seed).toContain(`'${q(JSON.stringify(TURN_STEP_JSON_SCHEMA))}'`);
    expect(seed).not.toMatch(/—/);
  });
});

describe('workspaceTurn keep (ARD 10 staging smoke)', () => {
  it('drops What stays when code turns the plan into a question', async () => {
    const step = { ...FLOOR, intent: { ...FLOOR.intent, target: { label: 'chandelier' } } };
    const out = await workspaceTurn({
      facts: facts(),
      injection: false,
      call: model(step),
      tools: tools(),
    });
    expect(out.intent.kind).toBe('ask');
    expect(out.keep).toEqual([]);
  });
});

describe('RR-5: the keep list and t2', () => {
  it('an edit of a kept item becomes a question and queues nothing', async () => {
    const t = tools();
    const out = await workspaceTurn({
      facts: facts({ keepList: ['wall colour', 'floor'] }),
      injection: false,
      call: model(FLOOR),
      tools: t,
      memberWords: 'make it more luxurious',
    });
    expect(out.intent.kind).toBe('ask');
    expect(out.reply).toBe(turnKeptQuestion('floor'));
    expect(out.detail).toContain('kept_item');
    expect(t.queue_edit).not.toHaveBeenCalled();
    expect(out.reply).not.toMatch(/—/);
  });
  it('without a keep list (t1) the same edit queues as before', async () => {
    const t = tools();
    const out = await workspaceTurn({
      facts: facts(),
      injection: false,
      call: model(FLOOR),
      tools: t,
    });
    expect(out.status).toBe('queued');
    expect(t.queue_edit).toHaveBeenCalledTimes(1);
  });
  it('an edit of an item that is not kept still queues', async () => {
    const t = tools();
    const out = await workspaceTurn({
      facts: facts({ keepList: ['wall colour'] }),
      injection: false,
      call: model(FLOOR),
      tools: t,
    });
    expect(out.status).toBe('queued');
  });
  it('seed 079 stores the t2 prompt, inactive, with the same TurnStep schema', () => {
    const seed = readFileSync(
      join(__dirname, '../../../../../packages/db/seeds/079_rr5_chat_keep_list.sql'),
      'utf8',
    );
    const q = (s: string) => s.replace(/'/g, "''");
    expect(seed).toContain(
      `('design_turn', 't2', 'CTO', '${q(TURN_PROMPT_T2.system)}', '${q(TURN_PROMPT_T2.template)}',`,
    );
    expect(seed).toContain(`'${q(JSON.stringify(TURN_STEP_JSON_SCHEMA))}', false)`);
    expect(seed).not.toMatch(/—/);
    expect(TURN_PROMPT_T2.system).toContain('keep_list');
    expect(TURN_PROMPT_T2.system).toContain('what_stays');
    expect(TURN_PROMPT_T2.system).not.toBe(TURN_PROMPT_T1.system);
  });
});
