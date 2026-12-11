import type { Sql } from 'postgres';
import { describe, expect, it } from 'vitest';
import {
  BackwardsMove,
  GEOMETRY_TRANSITIONS,
  canMove,
  moveRows,
  pickUpRefusal,
  proposalPaused,
  reapAfterMs,
  writePreviewEvents,
  type GeomControls,
} from './lifecycle';

/**
 * AHS-P02.9: the lifecycle rules without a database. The database cases (pick-up refusals, the
 * timeout, the reaper and the sweep against real rows) are in `apps/worker/test/geom-eval.test.ts`.
 */
const controls = (over: Partial<GeomControls> = {}): GeomControls => ({
  killed: false,
  paused: [],
  executorEnabled: true,
  timeoutMs: 10_000,
  ...over,
});

/** A tagged-template stand-in for `postgres` that records each statement's values. */
function fakeSql(answer: (values: unknown[]) => unknown = () => Object.assign([], { count: 1 })) {
  const calls: unknown[][] = [];
  const sql = ((_: TemplateStringsArray, ...values: unknown[]) => {
    calls.push(values);
    return Promise.resolve(answer(values));
  }) as unknown as Sql;
  return { sql, calls };
}

describe('geometry job status machine', () => {
  it('only moves forward', () => {
    expect(canMove('queued', 'running')).toBe(true);
    expect(canMove('running', 'done')).toBe(true);
    expect(canMove('running', 'cancelled')).toBe(true);
    expect(canMove('queued', 'cancelled')).toBe(true);
    expect(canMove('running', 'queued')).toBe(false);
    expect(canMove('done', 'running')).toBe(false);
    for (const end of ['done', 'failed', 'cancelled'] as const)
      expect(GEOMETRY_TRANSITIONS[end]).toEqual([]);
  });

  it('refuses a backwards move before it touches the database', async () => {
    const { sql, calls } = fakeSql();
    await expect(moveRows(sql, ['x'], 'done', 'running')).rejects.toBeInstanceOf(BackwardsMove);
    await expect(moveRows(sql, ['x'], 'failed', 'queued')).rejects.toBeInstanceOf(BackwardsMove);
    expect(calls).toHaveLength(0);
    expect(await moveRows(sql, [], 'queued', 'running')).toEqual([]);
    expect(calls).toHaveLength(0);
  });
});

describe('pick-up refusals', () => {
  it('kill switch and a geom_eval pause stop every executor', () => {
    expect(pickUpRefusal(controls({ killed: true }), 'ts-box')).toBe('killed');
    expect(pickUpRefusal(controls({ paused: ['geom_eval'] }), 'manifold')).toBe('paused');
  });

  it('a pause of another capability does not stop geometry', () => {
    expect(pickUpRefusal(controls({ paused: ['room_redesign', 'part_model'] }), 'manifold')).toBe(
      null,
    );
    expect(proposalPaused(controls({ paused: ['part_model'] }))).toBe(true);
    expect(proposalPaused(controls({ paused: ['geom_eval'] }))).toBe(false);
  });

  it('executor switch off stops Manifold (and any other engine) but never ts-box', () => {
    const off = controls({ executorEnabled: false });
    expect(pickUpRefusal(off, 'manifold')).toBe('executor_off');
    expect(pickUpRefusal(off, 'sculta-cli')).toBe('executor_off');
    expect(pickUpRefusal(off, 'ts-box')).toBe(null);
    expect(pickUpRefusal(controls(), 'manifold')).toBe(null);
  });
});

describe('reaper bound', () => {
  it('is twice the longer of the job timeout and the row wall clock', () => {
    expect(reapAfterMs(10_000, 2_000)).toBe(20_000);
    expect(reapAfterMs(10_000, 15_000)).toBe(30_000);
    expect(reapAfterMs(1_000, 30_000)).toBe(60_000);
  });
});

describe('preview events', () => {
  const facts = {
    started_at: new Date(Date.now() - 50),
    status: 'failed' as const,
    error_code: 'TIMED_OUT' as const,
    spec_hash: 'a'.repeat(64),
    plan_version: 3,
    executor_id: 'manifold',
    executor_version: 'manifold-3d@3.2.1+wasm.abcdefabcdef+runner.1',
    compiler_version: 'compiler 1',
    cpu_ms: 12,
    wall_ms: 1_000,
    peak_rss_kb: 2_048,
    exit_code: null,
  };

  it('writes one row per Tatva AI run with fixed keys, and none for a stored preview', async () => {
    const { sql, calls } = fakeSql();
    const n = await writePreviewEvents(
      sql,
      [
        { id: 'job-1', run_id: 'run-1' },
        { id: 'job-2', run_id: 'run-1' },
        { id: 'job-3', run_id: null },
      ],
      facts,
    );
    expect(n).toBe(1);
    expect(calls).toHaveLength(1);
    const values = calls[0]!;
    expect(values).toContain('timed_out');
    const detail = JSON.parse(
      values.find((v) => typeof v === 'string' && v.startsWith('{')) as string,
    );
    expect(Object.keys(detail).sort()).toEqual(
      [
        'compiler_version',
        'cpu_ms',
        'error_code',
        'executor',
        'executor_id',
        'executor_version',
        'exit_code',
        'geometry_job_id',
        'peak_rss_kb',
        'plan_version',
        'source',
        'spec_hash',
        'status',
        'tool',
        'wall_ms',
      ].sort(),
    );
    expect(JSON.stringify(detail).length).toBeLessThan(2_048);
  });

  it('never fails the job when the event cannot be written', async () => {
    const { sql } = fakeSql(() => {
      throw new Error('run gone');
    });
    const warned: object[] = [];
    const n = await writePreviewEvents(sql, [{ id: 'job-1', run_id: 'run-1' }], facts, {
      warn: (o) => warned.push(o),
    });
    expect(n).toBe(0);
    expect(warned).toHaveLength(1);
  });
});
