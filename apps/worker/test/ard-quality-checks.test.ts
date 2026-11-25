import { drawSyntheticRoom, syntheticPng } from '@tatva/ai';
import { OutputQualityChecks } from '@tatva/contracts';
import { createTempDatabase } from '@tatva/db/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { qualityCheckTargets, runQualityCheck } from '../src/ai/quality-checks';
import { MemoryStorage, newFile, newRun, newUser, setting } from './ard-helpers';

/** ARD 12 (prompt 12 I.5): J-43 quality checks on a real temp database and an in-memory store. */

type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
let owner: string;
let storage: MemoryStorage;
const log = { info: vi.fn(), warn: vi.fn() };

beforeAll(async () => {
  temp = await createTempDatabase();
  owner = await newUser(temp.sql, '+919000000012');
});
afterAll(async () => {
  await temp?.drop();
});
beforeEach(async () => {
  storage = new MemoryStorage();
  await setting(temp.sql, 'ai.checks', { enabled: false });
});

const keyOf = async (fileId: string) =>
  (await temp.sql<{ k: string }[]>`SELECT storage_key AS k FROM files WHERE id = ${fileId}`)[0]!.k;

async function storedRun(capability: 'room_redesign' | 'room_edit', checks: unknown) {
  const input = await newFile(temp.sql, owner, 'ai_input');
  storage.objects.set(
    await keyOf(input),
    Buffer.from(syntheticPng(drawSyntheticRoom('living_box', 1))),
  );
  const runId = await newRun(temp.sql, owner, capability, { inputs: [input], status: 'done' });
  const file = await newFile(temp.sql, owner, 'ai_output');
  const master = await newFile(temp.sql, owner, 'ai_master');
  storage.objects.set(
    await keyOf(master),
    Buffer.from(syntheticPng(drawSyntheticRoom('living_box', 1, { windowShiftPx: 30 }))),
  );
  const [o] = await temp.sql<{ id: string }[]>`
    INSERT INTO ai_run_outputs (run_id, variant_index, file_id, master_file_id, checks)
    VALUES (${runId}, 0, ${file}, ${master}, ${JSON.stringify(checks)}::jsonb) RETURNING id`;
  return { runId, outputId: o!.id, master };
}

const checksOf = async (id: string) =>
  (
    await temp.sql<
      { c: Record<string, unknown> }[]
    >`SELECT checks AS c FROM ai_run_outputs WHERE id = ${id}`
  )[0]!.c;

describe('J-43 quality checks', () => {
  it('queues nothing while ai.checks.enabled is false (the default)', async () => {
    const { runId } = await storedRun('room_redesign', {
      size: true,
      aspect: true,
      blank: true,
      unchanged: true,
    });
    expect(await qualityCheckTargets(temp.sql, runId)).toEqual([]);
  });

  it('when on: queues the outputs and writes checks.quality, keeping the 06 checks and the run status', async () => {
    await setting(temp.sql, 'ai.checks', { enabled: true });
    const before = { size: true, aspect: true, blank: true, unchanged: true };
    const { runId, outputId } = await storedRun('room_redesign', before);
    expect(await qualityCheckTargets(temp.sql, runId)).toEqual([outputId]);
    expect(await runQualityCheck({ sql: temp.sql, storage, log }, outputId)).toBe('written');
    const checks = await checksOf(outputId);
    expect(checks).toMatchObject(before);
    const q = OutputQualityChecks.parse(checks.quality);
    expect(q.metrics.edge_drift.value).toBeGreaterThan(0);
    expect(q.metrics.aspect_diff.value).toBe(0);
    expect(q.method_versions).toEqual(['edge_v1', 'frame_v1', 'orient_v1', 'phash_v1']);
    expect(q.compared_with).toBe('input');
    expect(q.segmentation).toBe('skipped_no_key');
    expect(q.failures).toEqual([]);
    const [run] = await temp.sql<
      { s: string }[]
    >`SELECT status::text AS s FROM ai_runs WHERE id = ${runId}`;
    expect(run!.s).toBe('done');
    const events = await temp.sql<{ step: string; outcome: string }[]>`
      SELECT step, outcome FROM ai_run_events WHERE run_id = ${runId}`;
    expect(events).toEqual([{ step: 'checking_quality', outcome: 'ok' }]);
  });

  it('an edit copies 09 outside-mask values and records a leak as a fact failure', async () => {
    await setting(temp.sql, 'ai.checks', { enabled: true });
    const outside = {
      provider_mad: 3.2,
      provider_changed_ratio: 0.12,
      final_changed_pixels: 0,
      mask_coverage: 0.2,
      feather_px: 8,
      adapter_mask_mode: 'guidance',
    };
    const { outputId } = await storedRun('room_edit', {
      scope: 'local',
      outside_mask: outside,
      current_moved: false,
    });
    expect(
      await runQualityCheck(
        { sql: temp.sql, storage, log, adapters: ['anthropic', 'fal'] },
        outputId,
      ),
    ).toBe('written');
    const q = OutputQualityChecks.parse((await checksOf(outputId)).quality);
    expect(q.metrics.outside_mask).toEqual({
      provider_mad: 3.2,
      provider_changed_ratio: 0.12,
      final_changed_pixels: 0,
    });
    expect(q.failures).toEqual(['mask_leak']);
    // fal trains on inputs, so segmentation is never called with member photos.
    expect(q.segmentation).toBe('skipped_trains_on_inputs');
  });

  it('a metric error leaves the output untouched and is logged', async () => {
    await setting(temp.sql, 'ai.checks', { enabled: true });
    const before = { size: true, aspect: true, blank: true, unchanged: true };
    const { outputId, master } = await storedRun('room_redesign', before);
    storage.objects.set(await keyOf(master), Buffer.from('not an image'));
    expect(await runQualityCheck({ sql: temp.sql, storage, log }, outputId)).toBe('error');
    expect(await checksOf(outputId)).toEqual(before);
    expect(log.warn).toHaveBeenCalled();
  });

  it('skips a capability that is not an image one', async () => {
    const runId = await newRun(temp.sql, owner, 'room_analysis', { status: 'done' });
    const [o] = await temp.sql<{ id: string }[]>`
      INSERT INTO ai_run_outputs (run_id, variant_index) VALUES (${runId}, 0) RETURNING id`;
    expect(await runQualityCheck({ sql: temp.sql, storage, log }, o!.id)).toBe('skipped');
  });
});
