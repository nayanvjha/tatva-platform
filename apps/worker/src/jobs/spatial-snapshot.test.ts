import { applyPlanCommand, createBlankPlan } from '@tatva/design';
import type { Storage } from '@tatva/storage';
import type { Sql } from 'postgres';
import { describe, expect, it, vi } from 'vitest';
import { runSpatialSnapshot } from './spatial-snapshot';

/**
 * SI-006 server path, unit level: the job claims a `spatial_snapshot` row, renders the one-page PDF
 * on the deterministic engine and `@tatva/pdf`, stores it and marks the row ready. A fake `sql` tag
 * and a fake storage stand in for Postgres and S3 (the live run needs the environment).
 */

const scene = applyPlanCommand(createBlankPlan('Test home'), {
  type: 'add_rect_room',
  x_mm: 0,
  y_mm: 0,
  w_mm: 4000,
  h_mm: 4000,
  name: 'Bedroom',
  room_type: 'bedroom',
});

type Rows = Record<string, unknown>[];

function fakeSql(answer: (query: string) => Rows) {
  const queries: { text: string; values: unknown[] }[] = [];
  const tag = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join('?');
    queries.push({ text, values });
    return Promise.resolve(answer(text));
  };
  return { sql: tag as unknown as Sql, queries };
}

function fakeStorage() {
  const write = vi.fn((_key: string, _body: Buffer, _mime: string) => Promise.resolve());
  const remove = vi.fn(() => Promise.resolve());
  return { storage: { write, remove } as unknown as Storage, write, remove };
}

const claimed = { id: 'e1', plan_id: 'p1', version: 1, requested_by_user_id: 'u1' };

describe('runSpatialSnapshot (SI-006 server)', () => {
  it('renders the Snapshot PDF, stores it privately and marks the export ready', async () => {
    const { sql } = fakeSql((q) => {
      if (q.includes("SET status = 'preparing'")) return [claimed];
      if (q.includes('FROM home_plans p'))
        return [{ title: 'Test home', scene, city: 'Bengaluru' }];
      if (q.includes('INSERT INTO files')) return [{ id: 'f1' }];
      if (q.includes("SET status = 'ready'")) return [{ id: 'e1' }];
      return [];
    });
    const { storage, write } = fakeStorage();
    const outcome = await runSpatialSnapshot({ sql, storage, now: () => new Date(0) }, 'e1');
    expect(outcome).toBe('ready');
    expect(write).toHaveBeenCalledTimes(1);
    const [key, body, mime] = write.mock.calls[0]!;
    expect(key).toBe('exports/plans/e1.pdf');
    expect(mime).toBe('application/pdf');
    expect(body.subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('skips a row that is not queued (or not a spatial snapshot)', async () => {
    const { sql } = fakeSql(() => []);
    const { storage, write } = fakeStorage();
    expect(await runSpatialSnapshot({ sql, storage }, 'e1')).toBe('skipped');
    expect(write).not.toHaveBeenCalled();
  });

  it('fails with plan_gone when the plan or version was deleted', async () => {
    const { sql, queries } = fakeSql((q) =>
      q.includes("SET status = 'preparing'") ? [claimed] : [],
    );
    const { storage, write } = fakeStorage();
    expect(await runSpatialSnapshot({ sql, storage }, 'e1')).toBe('failed');
    expect(write).not.toHaveBeenCalled();
    const failed = queries.find((q) => q.text.includes("status = 'failed'"));
    expect(failed?.values).toContain('plan_gone');
  });
});
