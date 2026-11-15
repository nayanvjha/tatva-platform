import type { Facing, PlanFinding } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { planFixtures } from '../benchmark';
import { generatePlansV2 } from '../generate-v2';
import { validatePlan } from '../validate';
import { VASTU_ID_TO_LEGACY } from './rules';

/**
 * BF-191 sub-task 12: v1 (four quarters from `facing`, the room anchor, the box of the plan's
 * corners) against v2 (3 by 3 grid on true north, the room's area centroid, the buildable area) on
 * the plan benchmark fixtures. Each fixture's first generator v2 layout is read with Vastu on; a
 * fixture with no facing is read facing east. The counts are written into records/BF-191.md; the
 * test holds only what must stay true, since generator changes move the counts.
 */

const vastuIds = (f: readonly PlanFinding[], v2: boolean) =>
  new Set(
    f
      .filter((x) => (v2 ? x.rule_id.startsWith('VR-') : x.rule_id.startsWith('PL-VASTU')))
      .map((x) => (v2 ? VASTU_ID_TO_LEGACY[x.rule_id]! : x.rule_id)),
  );

describe('BF-191 v1 against v2 on the benchmark fixtures', () => {
  // int-5: generator v2 over every benchmark fixture takes about 6 s alone and over 30 s under the
  // full check's load (BF-043 widened the search), so it gets the benchmark tests' longer limit.
  it('counts the changed Vastu findings', { timeout: 120_000 }, () => {
    let plans = 0;
    let v1Total = 0;
    let v2Total = 0;
    let onlyV1 = 0;
    let onlyV2 = 0;
    let plansChanged = 0;
    for (const fx of planFixtures()) {
      if (fx.expect_refusal) continue;
      const facing: Facing = fx.brief.facing ?? 'east';
      const brief = {
        ...fx.brief,
        facing,
        vastu: true,
        extras: [...new Set([...fx.brief.extras, 'pooja' as const])].slice(0, 6),
      };
      const r = generatePlansV2({ brief, site: fx.site });
      if (!r.ok || !r.variants.length) continue;
      const scene = r.variants[0]!.scene;
      plans++;
      const a = vastuIds(validatePlan(scene), false);
      const b = vastuIds(validatePlan(scene, undefined, { vastuEngine: 'v2' }), true);
      v1Total += a.size;
      v2Total += b.size;
      const gone = [...a].filter((x) => !b.has(x)).length;
      const added = [...b].filter((x) => !a.has(x)).length;
      onlyV1 += gone;
      onlyV2 += added;
      if (gone || added) plansChanged++;
    }
    const summary = { plans, v1Total, v2Total, onlyV1, onlyV2, plansChanged };
    // eslint-disable-next-line no-console -- the counts go into records/BF-191.md (section A)
    console.info(`BF-191 v1 vs v2: ${JSON.stringify(summary)}`);
    expect(plans).toBeGreaterThan(10);
    expect(onlyV1 + onlyV2).toBeGreaterThanOrEqual(0);
    expect(plansChanged).toBeLessThanOrEqual(plans);
  });
});
