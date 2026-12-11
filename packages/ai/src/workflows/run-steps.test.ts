/* eslint-disable @typescript-eslint/require-await -- stub handlers keep the async handler shape */
import { describe, expect, it } from 'vitest';
import { planWorkflow, planWorkflowById, type WorkflowPlan } from './plan';
import {
  ENGINE_TOOLS,
  runEngineSteps,
  type EngineHandlers,
  type WorkflowStepEvent,
} from './run-steps';

/** AHS-P02.6: the engine-step executor, pure over injected handlers and an injected sink. */
const okHandlers = (): EngineHandlers & { calls: string[] } => {
  const calls: string[] = [];
  return {
    calls,
    compile_part_spec: async ({ step }) => {
      calls.push(step.id);
      return { outcome: 'ok', output: { program: 'p' }, facts: { compiler_version: 'c@1' } };
    },
    geom_eval: async ({ step, outputs }) => {
      calls.push(step.id);
      expect(outputs.geometry_program).toEqual({ program: 'p' });
      return {
        outcome: 'ok',
        output: { job_id: 'j', status: 'done' },
        facts: { executor_id: 'manifold', executor_version: '4.0.0' },
      };
    },
    part_checks: async ({ step }) => {
      calls.push(step.id);
      return { outcome: 'ok', output: { findings: [] } };
    },
  };
};

function clock() {
  let t = 1_000;
  return () => (t += 5);
}

const editPlan = (): WorkflowPlan =>
  planWorkflow({ intent: 'model', state: { hasPhoto: false, hasVersion: true }, inputHash: 'h' })!;
const previewPlan = (): WorkflowPlan => planWorkflowById('geometry_preview', { inputHash: 'h' });

describe('AHS-P02.6 runEngineSteps', () => {
  it('runs a stored proposal to the approve step and writes one event per step', async () => {
    const events: WorkflowStepEvent[] = [];
    const h = okHandlers();
    const r = await runEngineSteps(editPlan(), h, {
      sink: (e) => void events.push(e),
      provided: { proposal: { spec_hash: 'a'.repeat(64) } },
      facts: { spec_hash: 'a'.repeat(64), plan_version: 3 },
      now: clock(),
    });
    expect(r.status).toBe('awaiting_approval');
    expect(r.stopped_at).toBe('approve');
    expect(h.calls).toEqual(['compile', 'preview', 'checks']);
    expect(events.map((e) => [e.step, e.outcome])).toEqual([
      ['proposal', 'reused'],
      ['compile', 'ok'],
      ['preview', 'ok'],
      ['checks', 'ok'],
    ]);
    // The human step writes no event here; the approve endpoint writes it.
    expect(events.find((e) => e.step === 'approve')).toBeUndefined();
    expect(events[1]!.detail).toMatchObject({
      executor: 'engine',
      tool: 'compile_part_spec',
      spec_hash: 'a'.repeat(64),
      plan_version: 3,
      compiler_version: 'c@1',
      executor_id: null,
    });
    expect(events[2]!.detail).toMatchObject({ executor_id: 'manifold', executor_version: '4.0.0' });
    expect(events[1]!.latency_ms).toBe(5);
    expect(r.outputs).toMatchObject({
      part_spec_proposal: { spec_hash: 'a'.repeat(64) },
      geometry_program: { program: 'p' },
      preview_artefacts: { job_id: 'j', status: 'done' },
      check_report: { findings: [] },
    });
  });

  it('runs geometry_preview to the end', async () => {
    const events: WorkflowStepEvent[] = [];
    const r = await runEngineSteps(previewPlan(), okHandlers(), {
      sink: (e) => void events.push(e),
    });
    expect(r.status).toBe('done');
    expect(r.stopped_at).toBeNull();
    expect(events.map((e) => e.outcome)).toEqual(['ok', 'ok', 'ok']);
  });

  it('never calls a model: a provider step with no stored output is refused', async () => {
    const events: WorkflowStepEvent[] = [];
    const h = okHandlers();
    const r = await runEngineSteps(editPlan(), h, { sink: (e) => void events.push(e) });
    expect(r).toMatchObject({ status: 'refused', stopped_at: 'proposal' });
    expect(events).toHaveLength(1);
    expect(events[0]!.detail.reason).toBe('executor_not_supported');
    expect(h.calls).toEqual([]);
  });

  it('refuses gemini and retrieval steps as not supported by this executor', async () => {
    for (const intent of ['edit', 'ask'] as const) {
      const plan = planWorkflow({
        intent,
        state: { hasPhoto: true, hasVersion: true },
        inputHash: 'h',
      })!;
      // Mark every claude step as made elsewhere so the walk reaches a gemini or retrieval step.
      const provided = Object.fromEntries(
        plan.steps.filter((s) => s.step.executor === 'claude').map((s) => [s.step.id, {}]),
      );
      const events: WorkflowStepEvent[] = [];
      const r = await runEngineSteps(plan, okHandlers(), {
        sink: (e) => void events.push(e),
        provided,
      });
      expect(r.status).toBe('refused');
      const last = events.at(-1)!;
      expect(last.detail.executor).toBe(intent === 'edit' ? 'gemini' : 'retrieval');
      expect(last.detail.reason).toBe('executor_not_supported');
    }
  });

  it('fails an unknown tool without calling any handler', async () => {
    const plan = previewPlan();
    const bad: WorkflowPlan = {
      ...plan,
      steps: [
        { ...plan.steps[0]!, step: { ...plan.steps[0]!.step, tool: 'rm_rf' } },
        ...plan.steps.slice(1),
      ],
    };
    const events: WorkflowStepEvent[] = [];
    const h = okHandlers();
    const r = await runEngineSteps(bad, h, { sink: (e) => void events.push(e) });
    expect(r).toMatchObject({ status: 'failed', stopped_at: 'compile' });
    expect(events[0]).toMatchObject({ outcome: 'failed', detail: { reason: 'unknown_tool' } });
    expect(h.calls).toEqual([]);
    expect(ENGINE_TOOLS).not.toContain('rm_rf');
  });

  it('fails a step with no handler, a handler that throws, and an ok with no output', async () => {
    const sink = () => undefined;
    expect(
      await runEngineSteps(
        previewPlan(),
        { compile_part_spec: okHandlers().compile_part_spec },
        { sink },
      ),
    ).toMatchObject({
      status: 'failed',
      stopped_at: 'preview',
      steps: [{}, { reason: 'no_handler' }],
    });

    const events: WorkflowStepEvent[] = [];
    const thrown = await runEngineSteps(
      previewPlan(),
      {
        ...okHandlers(),
        compile_part_spec: async () => {
          throw new Error('width 1234 mm is secret');
        },
      },
      { sink: (e) => void events.push(e) },
    );
    expect(thrown).toMatchObject({ status: 'failed', stopped_at: 'compile' });
    expect(JSON.stringify(events)).not.toContain('1234');
    expect(events[0]!.detail.reason).toBe('handler_error');

    expect(
      await runEngineSteps(
        previewPlan(),
        { ...okHandlers(), compile_part_spec: async () => ({ outcome: 'ok' }) },
        { sink },
      ),
    ).toMatchObject({ status: 'failed', steps: [{ reason: 'no_output' }] });
  });

  it('stops at a refused, timed out or cancelled engine step and runs nothing after it', async () => {
    for (const outcome of ['refused', 'timed_out', 'cancelled'] as const) {
      const h = okHandlers();
      const r = await runEngineSteps(
        previewPlan(),
        { ...h, geom_eval: async () => ({ outcome, reason: 'x' }) },
        { sink: () => undefined },
      );
      expect(r).toMatchObject({ status: outcome, stopped_at: 'preview' });
      expect(h.calls).toEqual(['compile']);
    }
  });

  it('writes a cancelled event and stops when the signal is already aborted', async () => {
    const ac = new AbortController();
    ac.abort();
    const events: WorkflowStepEvent[] = [];
    const h = okHandlers();
    const r = await runEngineSteps(previewPlan(), h, {
      sink: (e) => void events.push(e),
      signal: ac.signal,
    });
    expect(r).toMatchObject({ status: 'cancelled', stopped_at: 'compile' });
    expect(events.map((e) => e.outcome)).toEqual(['cancelled']);
    expect(h.calls).toEqual([]);
  });

  it('a sink error stops the run: no step runs unaudited', async () => {
    const h = okHandlers();
    await expect(
      runEngineSteps(previewPlan(), h, {
        sink: () => {
          throw new Error('db down');
        },
      }),
    ).rejects.toThrow('db down');
    expect(h.calls).toEqual(['compile']);
  });

  it('skips an omitted optional step without an event', async () => {
    const plan = previewPlan();
    const withOptional: WorkflowPlan = {
      ...plan,
      steps: [{ ...plan.steps[0]!, action: 'omitted' }, ...plan.steps.slice(1)],
    };
    const events: WorkflowStepEvent[] = [];
    await runEngineSteps(
      withOptional,
      { ...okHandlers(), geom_eval: async () => ({ outcome: 'ok', output: {} }) },
      { sink: (e) => void events.push(e) },
    );
    expect(events.map((e) => e.step)).toEqual(['preview', 'checks']);
  });

  it('engine step overhead stays well under 20 ms a step (estimate in the prompt)', async () => {
    const t0 = performance.now();
    for (let i = 0; i < 100; i++)
      await runEngineSteps(previewPlan(), okHandlers(), { sink: () => undefined });
    expect((performance.now() - t0) / 300).toBeLessThan(20);
  });
});
