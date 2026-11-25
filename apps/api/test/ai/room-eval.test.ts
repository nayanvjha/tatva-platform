import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RoomEvalCaseResult, RoomEvalSummary } from '@tatva/contracts';
import { createTempDatabase } from '@tatva/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { main, manifestSha256, writeRoomEvalRun } from '../../scripts/room-eval';

/**
 * ARD 12 (prompt 12 I.3): the fake harness runs every manifest case through the real compiler, the
 * fake adapter, the metrics and the fake judge, and writes one `ai_eval_runs` row per capability
 * with the summary shape. This is the CI run; it calls no provider.
 */

type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let db: TempDb;

beforeAll(async () => {
  db = await createTempDatabase();
});
afterAll(async () => {
  await db?.drop();
});

describe('room eval on the fake adapter', () => {
  it('runs all 18 cases and writes a redesign row and an edit row', async () => {
    const lines: string[] = [];
    const sql = db.sql as unknown as Parameters<typeof writeRoomEvalRun>[0];
    const code = await main(['--provider', 'fake'], {
      out: (s) => lines.push(s),
      env: { APP_ENV: 'test' },
      cwd: join(__dirname, '../..'),
      write: (row) => writeRoomEvalRun(sql, row),
    });
    expect(code).toBe(0);
    const rows = await db.sql<
      {
        capability: string;
        set_version: string;
        provider: string;
        results: unknown;
        summary: unknown;
      }[]
    >`SELECT capability::text, set_version, provider, results, summary FROM ai_eval_runs ORDER BY capability`;
    expect(rows.map((r) => r.capability).sort()).toEqual(['room_edit', 'room_redesign']);
    const text = readFileSync(join(__dirname, 'eval/room-image-v1.json'), 'utf8');
    for (const r of rows) {
      expect(r.set_version).toBe('room-image/v1');
      expect(r.provider).toBe('fake');
      const summary = RoomEvalSummary.parse(r.summary);
      expect(summary.manifest_sha256).toBe(manifestSha256(text));
      expect(summary.done_count).toBe(summary.case_count);
      expect(summary.real).toBe(false);
      expect(summary.judge.done).toBe(summary.case_count);
      expect(summary.method_versions).toEqual([
        'edge_v1',
        'frame_v1',
        'judge_v1',
        'orient_v1',
        'phash_v1',
      ]);
      const results = (r.results as unknown[]).map((x) => RoomEvalCaseResult.parse(x));
      for (const res of results) {
        expect(res.metrics!.edge_drift.method_version).toBe('edge_v1');
        expect(res.instruction_hash).toMatch(/^[0-9a-f]{64}$/);
        // The fake stores nothing: no eval picture leaves the test.
        expect(res.output_refs).toEqual([]);
      }
      if (r.capability === 'room_edit') {
        expect(results).toHaveLength(5);
        for (const res of results) {
          // The fake paints the leak colour outside the mask: a fact failure, and the composite repairs it.
          expect(res.metrics!.outside_mask!.final_changed_pixels).toBe(0);
          expect(res.failures).toContainEqual({ code: 'mask_leak', source: 'metrics' });
          expect(res.compiler_version).toBe('e1');
        }
      } else {
        expect(results).toHaveLength(13);
        // Conceptual cases are summarised on their own, never averaged with strict ones.
        expect(Object.keys(summary.metrics.edge_drift!).sort()).toEqual([
          'conceptual',
          'flexible',
          'strict',
        ]);
        expect(results.every((x) => x.compiler_version === 'c4')).toBe(true);
      }
    }
    expect(lines.join('\n')).toContain('room_redesign: 13 of 13 done');
  });
});
