import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { toStrictSchema } from '@tatva/ai';
import {
  PROJECT_CHAT_MAX_MODEL_CALLS,
  PROJECT_CHAT_MAX_TOOL_CALLS,
  PROJECT_CHAT_STEP_JSON_SCHEMA,
  TURN_STEP_JSON_SCHEMA,
  type ChatToolCall,
} from '@tatva/contracts';
import { describe, expect, it, vi } from 'vitest';
import { RESULTS_LINE_MAX, resultsLine } from './chat-engine-tools';
import {
  FIGURES_REMOVED_REPLY,
  citeReply,
  stripFigures,
  type ChatToolResult,
} from './chat-figures';
import { createToolLoop, type StepOptions } from './chat-tools';
import { TURN_PROMPT_T2, TURN_PROMPT_T3 } from './turn-prompt';
import { TURN_GUARD_REPLY } from './turn-guard';
import { workspaceTurn, type ModelCall, type TurnTools } from './workspace-turn';

const answer = (output: unknown): ModelCall => ({
  output,
  tokens_in: 100,
  tokens_out: 50,
  cost_paise: 10,
  provider: 'fake',
  model_id: 'fake',
  region: 'local',
});
const explain = (reply: string, tool_calls: ChatToolCall[] = []) => ({
  reply,
  intent: { kind: 'explain', topic: 'design' },
  planned_changes: [],
  keep: [],
  tool_calls,
});
const result = (id: string, over: Partial<ChatToolResult> = {}): ChatToolResult => ({
  id,
  tool: 'check_clearances',
  status: 'ok',
  numbers: [
    { ref: `${id}.n1`, value: 600, unit: 'mm', label: 'bed side gap', basis: 'estimate' },
    { ref: `${id}.n2`, value: 12.5, unit: 'm2', label: 'Floor finish area', basis: 'measured' },
  ],
  facts: {},
  ...over,
});
const plain = (reply: string) => ({
  reply,
  intent: { kind: 'explain', topic: 'design' },
  planned_changes: [],
  keep: [],
});
const noTools = (): TurnTools => ({
  apply_settings_patch: vi.fn(),
  queue_generation: vi.fn(),
  queue_edit: vi.fn(),
  request_segments: vi.fn(),
  explain_from_spec: vi.fn(() =>
    Promise.resolve({ ok: true as const, action: { kind: 'none' as const } }),
  ),
});

describe('AI3-06 tool loop', () => {
  it('runs the named tools, sends the results back and returns a plain TurnStep', async () => {
    const steps: StepOptions[] = [];
    const runTool = vi.fn((c: ChatToolCall, id: string) =>
      Promise.resolve(result(id, { tool: c.tool })),
    );
    const loop = createToolLoop({
      runTool,
      callStep: (results, opts) => {
        steps.push(opts);
        return Promise.resolve(
          answer(
            results.length
              ? explain('The gap is about {r1.n1}.')
              : explain('Checking.', [{ tool: 'check_clearances' }]),
          ),
        );
      },
    });
    const out = await loop.call(0);
    expect(runTool).toHaveBeenCalledTimes(1);
    expect(loop.state.results.map((r) => r.id)).toEqual(['r1']);
    expect(loop.state.modelCalls).toBe(2);
    expect(out.output).toEqual({
      reply: 'The gap is about {r1.n1}.',
      intent: { kind: 'explain', topic: 'design' },
      planned_changes: [],
      keep: [],
    });
    // Usage of both calls is summed into the one answer the turn sees.
    expect(out.tokens_in).toBe(200);
    expect(steps.map((s) => s.final)).toEqual([false, false]);
  });

  it('stops at four tool calls and five model calls however often the model asks', async () => {
    const runTool = vi.fn((c: ChatToolCall, id: string) =>
      Promise.resolve(result(id, { tool: c.tool })),
    );
    const callStep = vi.fn((_r: readonly ChatToolResult[], _o: StepOptions) =>
      Promise.resolve(
        answer(
          explain('Checking.', [
            { tool: 'check_clearances' },
            { tool: 'compute_quantities' },
            { tool: 'check_clearances' },
          ]),
        ),
      ),
    );
    const loop = createToolLoop({ runTool, callStep });
    const out = await loop.call(0);
    expect(runTool).toHaveBeenCalledTimes(PROJECT_CHAT_MAX_TOOL_CALLS);
    expect(loop.state.results).toHaveLength(4);
    expect(loop.state.limited).toBe(true);
    expect(callStep.mock.calls.length).toBeLessThanOrEqual(PROJECT_CHAT_MAX_MODEL_CALLS);
    // The last call is told no tools are left, and its step comes back without tool_calls.
    expect(callStep.mock.calls.at(-1)![1].final).toBe(true);
    expect(out.output).not.toHaveProperty('tool_calls');
  });

  it('one tool at a time still ends by the model call cap', async () => {
    const runTool = vi.fn((c: ChatToolCall, id: string) =>
      Promise.resolve(result(id, { tool: c.tool })),
    );
    const callStep = vi.fn(() =>
      Promise.resolve(answer(explain('Again.', [{ tool: 'check_clearances' }]))),
    );
    const loop = createToolLoop({ runTool, callStep, maxModelCalls: 3 });
    await loop.call(0);
    expect(callStep).toHaveBeenCalledTimes(3);
    expect(runTool).toHaveBeenCalledTimes(2);
  });

  it('runs no tool on a suspected injection (budget 0) and answers in one call', async () => {
    const runTool = vi.fn();
    const callStep = vi.fn(() =>
      Promise.resolve(answer(explain('No.', [{ tool: 'check_clearances' }]))),
    );
    const loop = createToolLoop({ runTool, callStep, maxToolCalls: 0 });
    await loop.call(0);
    expect(runTool).not.toHaveBeenCalled();
    expect(callStep).toHaveBeenCalledTimes(1);
  });

  it('answers with the step it has when the turn is out of time', async () => {
    const runTool = vi.fn((c: ChatToolCall, id: string) =>
      Promise.resolve(result(id, { tool: c.tool })),
    );
    const callStep = vi.fn(() =>
      Promise.resolve(answer(explain('About {r1.n1}.', [{ tool: 'check_clearances' }]))),
    );
    const loop = createToolLoop({ runTool, callStep, timeLeft: () => 1_000 });
    const out = await loop.call(0);
    expect(callStep).toHaveBeenCalledTimes(1);
    expect(loop.state.limited).toBe(true);
    expect((out.output as { reply: string }).reply).toBe('About {r1.n1}.');
  });

  it('a step outside the contract goes back to the turn for its stricter retry', async () => {
    const callStep = vi.fn((_r: readonly ChatToolResult[], o: StepOptions) =>
      Promise.resolve(answer(o.attempt === 0 ? { reply: 'x' } : explain('Fine.'))),
    );
    const loop = createToolLoop({ runTool: vi.fn(), callStep });
    expect((await loop.call(0)).output).toEqual({ reply: 'x' });
    expect((await loop.call(1)).output).toMatchObject({ reply: 'Fine.' });
    expect(callStep.mock.calls[1]![1]).toEqual({ attempt: 1, final: true });
  });
});

describe('AI3-06 tool loop failures and the results line', () => {
  it('a provider failure after a step keeps the usage and answers with that step', async () => {
    let n = 0;
    const loop = createToolLoop({
      runTool: (c, id) => Promise.resolve(result(id, { tool: c.tool })),
      callStep: () => {
        n += 1;
        if (n === 1)
          return Promise.resolve(
            answer(explain('Checking {r1.n1}.', [{ tool: 'check_clearances' }])),
          );
        return Promise.reject(new Error('provider down'));
      },
    });
    const out = await loop.call(0);
    expect(out.tokens_in).toBe(100);
    expect(out.cost_paise).toBe(10);
    expect(out.output).toMatchObject({ reply: 'Checking {r1.n1}.' });
    expect(loop.state.limited).toBe(true);
    // A failure on the first step is the turn's provider failure, as before.
    const first = createToolLoop({
      runTool: vi.fn(),
      callStep: () => Promise.reject(new Error('provider down')),
    });
    await expect(first.call(0)).rejects.toThrow('provider down');
  });

  it('four full-size results always make one whole JSON line inside the limit', () => {
    const big = (id: string): ChatToolResult => ({
      id,
      tool: 'lookup_knowledge',
      status: 'ok',
      numbers: Array.from({ length: 12 }, (_, i) => ({
        ref: `${id}.n${i + 1}`,
        value: 1234.5 + i,
        unit: 'mm' as const,
        label: `a long label for number ${i + 1} of this result, as the engine names it`,
        basis: 'estimate' as const,
      })),
      facts: { items: [{ title: 'x'.repeat(120), text: 'y'.repeat(240) }] },
    });
    const line = resultsLine([big('r1'), big('r2'), big('r3'), big('r4')]);
    expect(line.length).toBeLessThanOrEqual(RESULTS_LINE_MAX);
    const parsed = JSON.parse(line) as { id: string; numbers: { cite: string }[] }[];
    expect(parsed.map((r) => r.id)).toEqual(['r1', 'r2', 'r3', 'r4']);
    expect(parsed[0]!.numbers[0]!.cite).toBe('r1.n1');
    // Small results go whole, facts included.
    expect(JSON.parse(resultsLine([result('r1')]))[0]).toHaveProperty('facts');
  });
});

describe('AI3-06 number guard', () => {
  it('writes cited figures from the tool result and tags them', () => {
    const c = citeReply('The bed side gap is about {r1.n1} mm. The floor is {r1.n2}.', [
      result('r1'),
    ]);
    expect(c.text).toBe('The bed side gap is about 600 mm. The floor is 12.5 m².');
    expect(c.guardText).toBe('The bed side gap is about the figure. The floor is the figure.');
    expect(c.figures.map((f) => [f.ref, f.value, f.unit, f.basis])).toEqual([
      ['r1.n1', 600, 'mm', 'estimate'],
      ['r1.n2', 12.5, 'm2', 'measured'],
    ]);
    expect(c.removed).toBe(0);
  });

  it('removes a sentence with a typed number or an unknown citation', () => {
    const c = citeReply(
      'The gap is 900 mm. The bed side gap is about {r1.n1}. The wall is {r2.n1}. Version 2 stays.',
      [result('r1')],
      [2],
    );
    expect(c.text).toBe('The bed side gap is about 600 mm. Version 2 stays.');
    expect(c.removed).toBe(2);
    expect(c.figures).toHaveLength(1);
  });

  it('falls back to fixed words when nothing is left', () => {
    const c = citeReply('It is 3 metres wide.', [result('r1')]);
    expect(c.text).toBe(FIGURES_REMOVED_REPLY);
    expect(c.guardText).toBe('');
    expect(FIGURES_REMOVED_REPLY).not.toMatch(/\d/);
  });

  it('the turn shows cited figures and passes the reply guard', async () => {
    const results = [result('r1')];
    const out = await workspaceTurn({
      facts: {
        labels: ['bed'],
        segmentLabels: null,
        segmentation: false,
        selection: false,
        hasVersion: true,
        activeImage: [],
        allowedNumbers: [3],
      },
      injection: false,
      call: () => Promise.resolve(answer(plain('The bed side gap is about {r1.n1}.'))),
      tools: noTools(),
      toolResults: results,
    });
    expect(out.reply).toBe('The bed side gap is about 600 mm.');
    expect(out.figures).toEqual([
      {
        ref: 'r1.n1',
        tool: 'check_clearances',
        value: 600,
        unit: 'mm',
        label: 'bed side gap',
        basis: 'estimate',
      },
    ]);
    expect(out.blocked).toBeNull();
  });

  it('the turn still blocks a price around a cited figure, and shows no figure then', async () => {
    const out = await workspaceTurn({
      facts: {
        labels: ['bed'],
        segmentLabels: null,
        segmentation: false,
        selection: false,
        hasVersion: true,
        activeImage: [],
        allowedNumbers: [],
      },
      injection: false,
      call: () => Promise.resolve(answer(plain('The floor is {r1.n2}, so the price is low.'))),
      tools: noTools(),
      toolResults: [result('r1')],
    });
    expect(out.reply).toBe(TURN_GUARD_REPLY);
    expect(out.figures).toEqual([]);
  });

  it('without tool results a turn is exactly as before (a typed size is blocked)', async () => {
    const out = await workspaceTurn({
      facts: {
        labels: ['bed'],
        segmentLabels: null,
        segmentation: false,
        selection: false,
        hasVersion: true,
        activeImage: [],
        allowedNumbers: [],
      },
      injection: false,
      call: () => Promise.resolve(answer(plain('The gap is 600 mm.'))),
      tools: noTools(),
    });
    expect(out.reply).toBe(TURN_GUARD_REPLY);
    expect(out.figures).toEqual([]);
  });
});

describe('AI3-06 planned changes on a tool turn', () => {
  it('takes figures out of a planned-change line', () => {
    expect(stripFigures('Wardrobe: 1800 mm wide, oak')).toBe('Wardrobe: wide, oak');
    expect(stripFigures('Bench: {r1.n2} long')).toBe('Bench: long');
    expect(stripFigures('Designs: 3', [3])).toBe('Designs: 3');
  });

  it('the turn shows no figure in planned changes', async () => {
    const out = await workspaceTurn({
      facts: {
        labels: ['sofa'],
        segmentLabels: ['sofa'],
        segmentation: true,
        selection: false,
        hasVersion: true,
        activeImage: [],
        allowedNumbers: [],
      },
      injection: false,
      call: () =>
        Promise.resolve(
          answer({
            reply: 'I plan to make the sofa beige.',
            intent: {
              kind: 'edit',
              target: { label: 'sofa' },
              change: 'beige',
              edit_kind: 'colour',
            },
            planned_changes: ['Sofa: beige, {r1.n1} from the wall'],
            keep: [],
          }),
        ),
      tools: {
        ...noTools(),
        queue_edit: vi.fn(() =>
          Promise.resolve({ ok: true as const, action: { kind: 'edit' as const } }),
        ),
      },
      toolResults: [result('r1')],
    });
    expect(out.planned_changes).toEqual(['Sofa: beige, from the wall']);
  });
});

describe('AI3-06 prompt t3 and seed 104', () => {
  it('seed 104 stores the t3 prompt, inactive, with the ProjectChatStep schema, and the flag off', () => {
    const seed = readFileSync(
      join(__dirname, '../../../../../packages/db/seeds/104_ai3_project_chat.sql'),
      'utf8',
    );
    const q = (s: string) => s.replace(/'/g, "''");
    expect(seed).toContain(
      `('design_turn', 't3', 'CTO', '${q(TURN_PROMPT_T3.system)}', '${q(TURN_PROMPT_T3.template)}',`,
    );
    expect(seed).toContain(`'${q(JSON.stringify(PROJECT_CHAT_STEP_JSON_SCHEMA))}', false)`);
    expect(seed).toContain(`('features.ai_project_chat', '{"enabled":false}',`);
    expect(seed).not.toMatch(/—/);
    expect(TURN_PROMPT_T3.system).not.toMatch(/—/);
    expect(TURN_PROMPT_T3.system).toContain('keep_list');
    expect(TURN_PROMPT_T3.system).toContain('{r1.n2}');
    expect(TURN_PROMPT_T3.system).not.toBe(TURN_PROMPT_T2.system);
  });

  it('the t3 step schema converts for native structured output, as the t2 schema does', () => {
    expect(() => toStrictSchema(TURN_STEP_JSON_SCHEMA as Record<string, unknown>)).not.toThrow();
    expect(() =>
      toStrictSchema(PROJECT_CHAT_STEP_JSON_SCHEMA as Record<string, unknown>),
    ).not.toThrow();
  });
});
