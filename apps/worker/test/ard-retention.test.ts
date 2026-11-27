import { createTempDatabase } from '@tatva/db/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { runAiRetention } from '../src/ai/retention';
import { runFilePurge } from '../src/media/purge-files';
import { fileDeleted, MemoryStorage, newFile, newRun, newUser, setting } from './ard-helpers';

/**
 * ARD 03A (D-ARD-04): J-31 retention by reference and the J-15 guard. A file a saved room, a
 * redesign, a version or a workspace row owns is never marked deleted and its bytes are never
 * removed; unreferenced inputs still expire; an unkept output's master goes with it.
 */

type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
let owner: string;

async function project(): Promise<string> {
  const [p] = await temp.sql<{ id: string }[]>`
    INSERT INTO design_projects (owner_user_id, title, room_type) VALUES (${owner}, 'Room', 'living')
    RETURNING id`;
  return p!.id;
}

async function version(p: string, n: number, file: string, original: string): Promise<string> {
  const kind = file === original ? 'original' : 'ai_redesign';
  const [v] = await temp.sql<{ id: string }[]>`
    INSERT INTO redesign_versions (project_id, user_id, number, kind, file_id, original_file_id, made_with_ai)
    VALUES (${p}, ${owner}, ${n}, ${kind}, ${file}, ${original}, ${kind !== 'original'}) RETURNING id`;
  return v!.id;
}

/** An output row for a done run, created `days` ago, with an optional master. */
async function output(
  runId: string,
  index: number,
  file: string,
  master: string | null,
  days: number,
) {
  await temp.sql`
    INSERT INTO ai_run_outputs (run_id, variant_index, file_id, master_file_id, created_at)
    VALUES (${runId}, ${index}, ${file}, ${master}, now() - make_interval(days => ${days}))`;
}

beforeAll(async () => {
  temp = await createTempDatabase();
  owner = await newUser(temp.sql, '+919800004001');
  await setting(temp.sql, 'ai.retention_days', { input_days: 7, unkept_output_days: 30 });
});
afterAll(async () => {
  await temp?.drop();
});

describe('J-31 by reference (D-ARD-04)', () => {
  it('never marks an input older than 8 days that any of the nine sources references; marks an unreferenced one', async () => {
    const old = { daysOld: 9 };
    const p = await project();
    const sources: Record<string, string> = {};

    sources.photo_set = await newFile(temp.sql, owner, 'ai_input', old);
    const [set] = await temp.sql<{ id: string }[]>`
      INSERT INTO room_photo_sets (user_id) VALUES (${owner}) RETURNING id`;
    await temp.sql`INSERT INTO room_photo_set_files (set_id, file_id, position, is_main)
                   VALUES (${set!.id}, ${sources.photo_set}, 0, true)`;

    const redesignRun = await newRun(temp.sql, owner, 'room_redesign', { status: 'done' });
    sources.redesign_source = await newFile(temp.sql, owner, 'ai_input', old);
    sources.redesign_saved = await newFile(temp.sql, owner, 'ai_input', old);
    await temp.sql`
      INSERT INTO room_redesigns (run_id, user_id, project_id, base_version, source_file_id, request,
                                  saved_file_id, saved_at)
      VALUES (${redesignRun}, ${owner}, ${p}, 0, ${sources.redesign_source}, '{}'::jsonb,
              ${sources.redesign_saved}, now())`;

    sources.version_original = await newFile(temp.sql, owner, 'ai_input', old);
    sources.version_file = await newFile(temp.sql, owner, 'ai_input', old);
    const v1 = await version(p, 1, sources.version_original, sources.version_original);
    await version(p, 2, sources.version_file, sources.version_original);

    sources.project_source = await newFile(temp.sql, owner, 'ai_input', old);
    await temp.sql`UPDATE design_projects SET kind = 'workspace', source_file_id = ${sources.project_source}
                    WHERE id = ${p}`;

    sources.reference = await newFile(temp.sql, owner, 'ai_input', old);
    await temp.sql`INSERT INTO workspace_references (project_id, user_id, file_id, role)
                   VALUES (${p}, ${owner}, ${sources.reference}, 'colour')`;

    sources.mask = await newFile(temp.sql, owner, 'ai_input', old);
    await temp.sql`
      INSERT INTO workspace_edits (project_id, user_id, base_version_id, mask_file_id, kind, scope, instruction)
      VALUES (${p}, ${owner}, ${v1}, ${sources.mask}, 'colour', 'local', 'Sage green wall')`;

    // The ninth source: an ai_input id used as a master of an output a version uses.
    const keptOut = await newFile(temp.sql, owner, 'ai_output', old);
    await version(p, 3, keptOut, sources.version_original);
    sources.master_of_kept = await newFile(temp.sql, owner, 'ai_input', old);
    await output(redesignRun, 0, keptOut, sources.master_of_kept, 9);

    const lone = await newFile(temp.sql, owner, 'ai_input', old);
    const young = await newFile(temp.sql, owner, 'ai_input', { daysOld: 2 });

    const r = await runAiRetention(temp.sql);
    expect(r.inputs).toBe(1);
    for (const [name, id] of Object.entries(sources)) {
      expect({ name, deleted: await fileDeleted(temp.sql, id) }).toEqual({ name, deleted: false });
    }
    expect(await fileDeleted(temp.sql, lone)).toBe(true);
    expect(await fileDeleted(temp.sql, young)).toBe(false);
  });

  it('keeps unkept outputs a version uses; an unreferenced unkept output and its master go together', async () => {
    const p = await project();
    const photo = await newFile(temp.sql, owner, 'ai_input');
    await version(p, 1, photo, photo);
    const runId = await newRun(temp.sql, owner, 'room_redesign', { status: 'done' });
    const used = await newFile(temp.sql, owner, 'ai_output', { daysOld: 40 });
    const usedMaster = await newFile(temp.sql, owner, 'ai_master', { daysOld: 40 });
    await version(p, 2, used, photo);
    const loose = await newFile(temp.sql, owner, 'ai_output', { daysOld: 40 });
    const looseMaster = await newFile(temp.sql, owner, 'ai_master', { daysOld: 40 });
    await output(runId, 0, used, usedMaster, 40);
    await output(runId, 1, loose, looseMaster, 40);

    const r = await runAiRetention(temp.sql);
    expect(r.outputs).toBe(1);
    expect(await fileDeleted(temp.sql, used)).toBe(false);
    expect(await fileDeleted(temp.sql, usedMaster)).toBe(false);
    expect(await fileDeleted(temp.sql, loose)).toBe(true);
    expect(await fileDeleted(temp.sql, looseMaster)).toBe(true);
  });

  it('a run purge (DELETE /ai/runs/{id}) spares outputs a version uses and their masters', async () => {
    const p = await project();
    const photo = await newFile(temp.sql, owner, 'ai_input');
    await version(p, 1, photo, photo);
    const runId = await newRun(temp.sql, owner, 'room_redesign', {
      status: 'done',
      inputs: [photo],
    });
    const used = await newFile(temp.sql, owner, 'ai_output');
    const usedMaster = await newFile(temp.sql, owner, 'ai_master');
    const loose = await newFile(temp.sql, owner, 'ai_output');
    const looseMaster = await newFile(temp.sql, owner, 'ai_master');
    await version(p, 2, used, photo);
    await output(runId, 0, used, usedMaster, 0);
    await output(runId, 1, loose, looseMaster, 0);
    await runAiRetention(temp.sql, { runId });
    expect(await fileDeleted(temp.sql, photo)).toBe(false);
    expect(await fileDeleted(temp.sql, used)).toBe(false);
    expect(await fileDeleted(temp.sql, usedMaster)).toBe(false);
    expect(await fileDeleted(temp.sql, loose)).toBe(true);
    expect(await fileDeleted(temp.sql, looseMaster)).toBe(true);
  });
});

describe('J-15 guard (D-ARD-04)', () => {
  it('un-deletes a referenced file and removes none of its bytes; purges an unreferenced one', async () => {
    const p = await project();
    const photo = await newFile(temp.sql, owner, 'ai_input', { deleted: true });
    await version(p, 1, photo, photo);
    const lone = await newFile(temp.sql, owner, 'ai_input', { deleted: true });
    const storage = new MemoryStorage();
    const warn = vi.fn();
    const r = await runFilePurge(temp.sql, storage.asStorage(), 200, { warn });
    expect(r.kept).toBeGreaterThanOrEqual(1);
    expect(await fileDeleted(temp.sql, photo)).toBe(false);
    expect(storage.removed.filter((k) => k.includes(photo))).toEqual([]);
    expect(warn).toHaveBeenCalledWith(
      { fileId: photo, reason: 'still_referenced' },
      'file purge skipped',
    );
    const [gone] = await temp.sql`SELECT 1 FROM files WHERE id = ${lone}`;
    expect(gone).toBeUndefined();
    expect(storage.removed.some((k) => k.includes(lone))).toBe(true);
  });
});

describe('RR-9: AI eval pictures (LIVE-01 F-4)', () => {
  /** A bucket listing with ages, as the worker's `Storage.listOlder` answers it. */
  function evalStore(objects: Record<string, number>) {
    const now = Date.now();
    const removed: string[] = [];
    return {
      removed,
      listOlder: vi.fn((prefix: string, before: Date, max = 1000) =>
        Promise.resolve(
          Object.entries(objects)
            .filter(
              ([k, days]) => k.startsWith(prefix) && now - days * 86_400_000 < before.getTime(),
            )
            .map(([k]) => k)
            .slice(0, max),
        ),
      ),
      remove: vi.fn((key: string) => {
        removed.push(key);
        return Promise.resolve();
      }),
    };
  }

  it('the daily sweep removes eval pictures older than unkept_output_days, and only those', async () => {
    const store = evalStore({
      'eval/room-image/v1/room-eval-2026-11-25-bea100ed/slot-1/input.jpg': 31,
      'eval/room-image/v1/room-eval-2026-11-25-bea100ed/slot-1/output-0.png': 31,
      'eval/room-image/v1/room-eval-2026-11-26-aaaa0000/slot-1/output-0.png': 5,
    });
    const r = await runAiRetention(temp.sql, {}, store);
    expect(r.evalImages).toBe(2);
    expect(store.listOlder).toHaveBeenCalledWith('eval/', expect.any(Date), 500);
    expect(store.removed.sort()).toEqual([
      'eval/room-image/v1/room-eval-2026-11-25-bea100ed/slot-1/input.jpg',
      'eval/room-image/v1/room-eval-2026-11-25-bea100ed/slot-1/output-0.png',
    ]);
  });

  it('follows ai.retention_days; a run purge and a sweep without a store touch no eval picture', async () => {
    await setting(temp.sql, 'ai.retention_days', { input_days: 7, unkept_output_days: 3 });
    try {
      const store = evalStore({ 'eval/plan/v1/x/output-0.png': 5 });
      expect((await runAiRetention(temp.sql, {}, store)).evalImages).toBe(1);
      const untouched = evalStore({ 'eval/plan/v1/y/output-0.png': 400 });
      const runId = await newRun(temp.sql, owner, 'room_redesign', { status: 'done' });
      expect((await runAiRetention(temp.sql, { runId }, untouched)).evalImages).toBeUndefined();
      expect((await runAiRetention(temp.sql, {})).evalImages).toBeUndefined();
      expect(untouched.remove).not.toHaveBeenCalled();
    } finally {
      await setting(temp.sql, 'ai.retention_days', { input_days: 7, unkept_output_days: 30 });
    }
  });

  it('a storage failure in the eval sweep is reported and does not fail the database sweep', async () => {
    const input = await newFile(temp.sql, owner, 'ai_input', { daysOld: 9 });
    const broken = {
      listOlder: () => Promise.reject(new Error('storage down')),
      remove: () => Promise.resolve(),
    };
    const r = await runAiRetention(temp.sql, {}, broken);
    expect(r).toMatchObject({ evalImages: 0, evalFailed: true });
    expect(await fileDeleted(temp.sql, input)).toBe(true);
  });

  it('ai_input and unkept ai_output retention still work with the eval sweep on', async () => {
    const input = await newFile(temp.sql, owner, 'ai_input', { daysOld: 9 });
    const out = await newFile(temp.sql, owner, 'ai_output', { daysOld: 40 });
    const runId = await newRun(temp.sql, owner, 'room_redesign', { status: 'done' });
    await output(runId, 0, out, null, 40);
    await runAiRetention(temp.sql, {}, evalStore({}));
    expect(await fileDeleted(temp.sql, input)).toBe(true);
    expect(await fileDeleted(temp.sql, out)).toBe(true);
  });
});
