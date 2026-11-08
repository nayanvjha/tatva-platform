import { PlanScene } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { analysePlan } from '../analyse';
import { validatePlan } from '../validate';
import { CORPUS, CORPUS_CATEGORIES, type CorpusFixture } from './corpus';
import { analysisInvariants } from './invariants';
import { itKnownBug } from './known-bugs';

/**
 * DS-016 sub-task 7: every corpus fixture against its exact expected rooms, faces, areas (to
 * 1 mm²) and findings, plus the analysis invariants of properties 3.4 to 3.7 and the fixture's own
 * check. Fixtures that show a listed bug run through `itKnownBug`.
 */

function verify(f: CorpusFixture): void {
  const parsed = PlanScene.safeParse(f.plan);
  if (!parsed.success) throw new Error(`${f.id}: the contract refuses the plan.`);
  const an = analysePlan(f.plan);
  const closed = an.rooms.filter((g) => g.face !== null);
  expect(closed.length, `${f.id}: closed rooms`).toBe(f.expected.rooms);
  if (f.expected.faces !== null) expect(an.faces.length, `${f.id}: faces`).toBe(f.expected.faces);
  for (const [id, want] of Object.entries(f.expected.areas)) {
    const g = an.rooms.find((x) => x.room.id === id);
    if (!g) throw new Error(`${f.id}: no room ${id}.`);
    if (want === null) expect(g.face, `${f.id}: ${id} should not be closed`).toBeNull();
    else {
      expect(g.face, `${f.id}: ${id} should be closed`).not.toBeNull();
      expect(
        Math.abs(g.area_mm2 - want),
        `${f.id}: ${id} area ${g.area_mm2}, want ${want}`,
      ).toBeLessThanOrEqual(1);
    }
  }
  if (f.expected.findings !== null)
    expect(
      validatePlan(f.plan)
        .map((x) => x.rule_id)
        .sort(),
      `${f.id}: findings`,
    ).toEqual([...f.expected.findings].sort());
  const bad = analysisInvariants(an);
  if (bad) throw new Error(`${f.id}: ${bad}`);
  const extra = f.check?.(f.plan) ?? null;
  if (extra) throw new Error(`${f.id}: ${extra}`);
}

describe('geometry corpus (DS-016)', () => {
  it('holds 50 or more fixtures with unique ids, covering every category', () => {
    expect(CORPUS.length).toBeGreaterThanOrEqual(50);
    expect(new Set(CORPUS.map((f) => f.id)).size).toBe(CORPUS.length);
    for (const c of Object.keys(CORPUS_CATEGORIES))
      expect(
        CORPUS.some((f) => f.category === c),
        `category ${c}`,
      ).toBe(true);
  });

  for (const f of CORPUS) {
    if (f.knownBug) itKnownBug(f.knownBug, `${f.id}: ${f.description}`, () => verify(f));
    else it(`${f.id}: ${f.description}`, () => verify(f));
  }
});
