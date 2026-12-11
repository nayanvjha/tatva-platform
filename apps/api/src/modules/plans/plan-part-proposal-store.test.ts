import { randomUUID } from 'node:crypto';
import { PlanScene, type PlanFurniture } from '@tatva/contracts';
import { applyPlanCommands, createBlankPlan } from '@tatva/design';
import { describe, expect, it } from 'vitest';
import type { Runner } from '../conversations/conversation-views';
import { PART_PROPOSAL_UNAVAILABLE } from './plan-part-ai';
import {
  previewableProposal,
  proposalExpired,
  storedPartProposal,
} from './plan-part-proposal-store';

/**
 * AHS-P02.7: the shared proposal reader, by file with a planted row (no database). The SQL filters
 * (own run, `part_model`, this plan, not deleted) are covered against Postgres in
 * `plan-geometry.e2e.test.ts` and `plan-part-proposals.e2e.test.ts`.
 */
const planId = randomUUID();
const runId = randomUUID();
const runner = (rows: unknown[]): Runner =>
  ({ execute: () => Promise.resolve(rows) }) as unknown as Runner;

/** A real `table@1` spec, as the design package computes it. */
function tableSpec() {
  const p = applyPlanCommands(createBlankPlan('Proposal'), [
    {
      type: 'add_rect_room',
      x_mm: 0,
      y_mm: 0,
      w_mm: 5_000,
      h_mm: 4_000,
      name: 'Dining',
      room_type: 'living',
    },
  ]);
  const table: PlanFurniture = {
    id: 'table_1',
    level_id: p.levels[0]!.id,
    item: { kind: 'generic', ref: 'dining_table', variant_ref: null, label: 'Table' },
    category: 'dining_table',
    x_mm: 2_500,
    y_mm: 2_000,
    rotation_deg: 0,
    size: {
      width_mm: 1_200,
      depth_mm: 600,
      height_mm: 750,
      source: 'generic_standard',
      note: null,
    },
    elevation_mm: 0,
    front_access: 'none',
    floor_layer: false,
    layer_id: null,
    locked: false,
  };
  return applyPlanCommands(PlanScene.parse({ ...p, furniture: [table] }), [
    {
      type: 'set_part_spec',
      furniture_id: 'table_1',
      family: 'table',
      params: { overall_width: 1200, overall_depth: 600, table_height: 660 },
    },
  ]).furniture[0]!.part_spec!;
}
const spec = tableSpec();

function proposalRow(over: Record<string, unknown> = {}, expiresInMs = 60_000) {
  return {
    status: 'done',
    output: {
      part_proposal: {
        kind: 'proposal',
        proposal: {
          proposal_id: runId,
          plan_id: planId,
          base_version: 2,
          object_id: 'table_1',
          spec,
          spec_hash: 'a'.repeat(64),
          diff: [],
          missing: [],
          expires_at: new Date(Date.now() + expiresInMs).toISOString(),
          ...over,
        },
        summary: 'A lower table.',
      },
    },
  };
}

describe('storedPartProposal', () => {
  it('is 404 when no row matches (another member, plan or capability, or deleted)', async () => {
    await expect(storedPartProposal(runner([]), 'u', planId, runId)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('answers the fixed question for a failed run and 404 for a done run with no answer', async () => {
    await expect(
      storedPartProposal(runner([{ status: 'failed', output: null }]), 'u', planId, runId),
    ).resolves.toMatchObject({ kind: 'question', question: PART_PROPOSAL_UNAVAILABLE });
    await expect(
      storedPartProposal(runner([{ status: 'done', output: {} }]), 'u', planId, runId),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('previewableProposal', () => {
  const at = { version: 2, objectId: 'table_1' };

  it('answers the stored proposal for its piece and version, or for its piece alone', async () => {
    const p = await previewableProposal(runner([proposalRow()]), 'u', planId, runId, at);
    expect(p).toMatchObject({ proposal_id: runId, base_version: 2, object_id: 'table_1' });
    expect(p.spec).toEqual(spec);
    await expect(
      previewableProposal(runner([proposalRow()]), 'u', planId, runId, { objectId: 'table_1' }),
    ).resolves.toMatchObject({ base_version: 2 });
  });

  it('is 404 for another piece, another version, or an answer naming another plan or run', async () => {
    const no = (rows: unknown[], where = at) =>
      expect(previewableProposal(runner(rows), 'u', planId, runId, where)).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
    await no([proposalRow()], { version: 2, objectId: 'sofa_9' });
    await no([proposalRow()], { version: 1, objectId: 'table_1' });
    await no([proposalRow({ plan_id: randomUUID() })]);
    await no([proposalRow({ proposal_id: randomUUID() })]);
  });

  it('leaves expiry to the caller: an expired proposal still reads', async () => {
    const p = await previewableProposal(runner([proposalRow({}, -1_000)]), 'u', planId, runId, at);
    expect(proposalExpired(p)).toBe(true);
  });

  it('refuses a question: it has no spec to preview', async () => {
    await expect(
      previewableProposal(runner([{ status: 'failed', output: null }]), 'u', planId, runId, {
        objectId: 'table_1',
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('proposalExpired', () => {
  it('is true at and after expires_at', () => {
    const now = new Date('2026-12-11T10:00:00.000Z');
    const at = (iso: string) =>
      proposalExpired(
        {
          proposal_id: runId,
          plan_id: planId,
          base_version: 1,
          object_id: 'table_1',
          spec: {} as never,
          spec_hash: 'a'.repeat(64),
          diff: [],
          missing: [],
          expires_at: iso,
        },
        now,
      );
    expect(at('2026-12-11T10:00:01.000Z')).toBe(false);
    expect(at('2026-12-11T10:00:00.000Z')).toBe(true);
    expect(at('2026-12-11T09:59:59.000Z')).toBe(true);
  });
});
