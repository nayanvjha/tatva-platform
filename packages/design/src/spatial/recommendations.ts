/**
 * SI-005: recommendations and the rescore comparison. From the findings it produces ranked,
 * concrete corrections, non-structural first (D-SI-09): furniture moves and layout re-use before a
 * structural change, which is clearly marked and gated behind professional review. Nothing
 * auto-applies. After an edit is saved, `rescore` compares the before and after index so the person
 * sees the gain (D-SI-10). Pure and deterministic.
 *
 * Furniture and layout moves reuse the existing deterministic engine (`furniture/furnish.ts`,
 * `clearance.ts`, `vastu/improve.ts`) in Canvas; here the recommendation descriptors say what to do,
 * how feasible it is, and the estimated gain, which the Canvas loop then validates and applies.
 */

import {
  type SpatialFinding,
  type SpatialIndex,
  type SpatialPillarKey,
  type SpatialRecommendation,
  type SpatialRecommendationKind,
  type SpatialFeasibility,
  type SpatialRescore,
  type SpatialPillarDelta,
} from '@tatva/contracts';
import { selectFindings, type FindingOptions } from './findings';

interface RecTemplate {
  kind: SpatialRecommendationKind;
  feasibility: SpatialFeasibility;
  title: string;
  detail: string;
  impact: number;
  structural: boolean;
}

/** Per-pillar corrections, non-structural first. Each pillar offers one or two. */
const TEMPLATES: Partial<Record<SpatialPillarKey, RecTemplate[]>> = {
  light_solar: [
    {
      kind: 'layout',
      feasibility: 'easy',
      title: 'Match the room use to its light',
      detail:
        'A west room that overheats in the afternoon suits a study or store, not a bedroom. Swapping room uses needs no building work.',
      impact: 1.5,
      structural: false,
    },
    {
      kind: 'structural',
      feasibility: 'professional',
      title: 'Add or enlarge a window on the shaded wall',
      detail:
        'A new or larger window brings in daylight. This changes a wall, so a professional should review it.',
      impact: 2.5,
      structural: true,
    },
  ],
  circulation_access: [
    {
      kind: 'furniture',
      feasibility: 'easy',
      title: 'Clear the main path',
      detail: 'Move furniture out of the route between rooms so the path is wide and direct.',
      impact: 1.5,
      structural: false,
    },
    {
      kind: 'structural',
      feasibility: 'professional',
      title: 'Widen a doorway or passage',
      detail:
        'A wider door or passage removes a bottleneck. This moves a wall, so get it reviewed.',
      impact: 2,
      structural: true,
    },
  ],
  functional_zoning: [
    {
      kind: 'layout',
      feasibility: 'moderate',
      title: 'Re-assign room uses',
      detail:
        'Give each room the use that fits its aspect and its neighbours, without moving walls.',
      impact: 1.5,
      structural: false,
    },
    {
      kind: 'structural',
      feasibility: 'professional',
      title: 'Move a wall to group related rooms',
      detail:
        'Bringing related rooms together can need a wall moved; a professional should review it.',
      impact: 2.5,
      structural: true,
    },
  ],
  spatial_proportions: [
    {
      kind: 'furniture',
      feasibility: 'easy',
      title: 'Balance a long room with furniture',
      detail: 'Zone a long or narrow room with furniture so it reads as two comfortable areas.',
      impact: 1,
      structural: false,
    },
  ],
  ventilation_comfort: [
    {
      kind: 'furniture',
      feasibility: 'easy',
      title: 'Keep the cross-breeze path clear',
      detail: 'Keep furniture low and clear between openings on opposite walls so air can cross.',
      impact: 1,
      structural: false,
    },
    {
      kind: 'structural',
      feasibility: 'professional',
      title: 'Add an opening on the opposite wall',
      detail: 'An opening across the room lets air cross. This changes a wall; get it reviewed.',
      impact: 2,
      structural: true,
    },
  ],
  vastu: [
    {
      kind: 'layout',
      feasibility: 'moderate',
      title: 'Adjust room placement for the preferences you chose',
      detail:
        'Where it does not fight the brief, place rooms in their preferred directions. A preference, not a building rule.',
      impact: 1,
      structural: false,
    },
  ],
};

const FEASIBILITY_SCORE: Record<SpatialFeasibility, number> = {
  easy: 1,
  moderate: 0.7,
  professional: 0.4,
};

/**
 * Ranked recommendations for a plan's findings. Non-structural items first (a structural item is
 * pushed below any non-structural one regardless of raw score); within each group, impact x
 * feasibility decides. Nothing auto-applies.
 */
export function recommendationsForIndex(
  index: SpatialIndex,
  options: FindingOptions = {},
): SpatialRecommendation[] {
  const findings = selectFindings(index, options).filter((f) => f.severity !== 'resolved');
  return recommendationsForFindings(findings);
}

/** Recommendations for a given set of findings. */
export function recommendationsForFindings(
  findings: readonly SpatialFinding[],
): SpatialRecommendation[] {
  const recs: SpatialRecommendation[] = [];
  for (const finding of findings) {
    const templates = TEMPLATES[finding.pillar] ?? [];
    templates.forEach((t, i) => {
      const score = t.impact * FEASIBILITY_SCORE[t.feasibility];
      recs.push({
        id: `rec-${finding.pillar}-${i}`,
        findingId: finding.id,
        pillar: finding.pillar,
        kind: t.kind,
        feasibility: t.feasibility,
        title: t.title,
        detail: t.detail,
        estimatedImpact: t.impact,
        needsProfessionalReview: t.structural,
        autoApply: false,
        rank: score,
      });
    });
  }
  // Non-structural first, then by impact x feasibility.
  return recs.sort((a, b) => {
    const sa = a.kind === 'structural' ? 1 : 0;
    const sb = b.kind === 'structural' ? 1 : 0;
    if (sa !== sb) return sa - sb;
    return b.rank - a.rank || (a.id < b.id ? -1 : 1);
  });
}

/** SI-005 (D-SI-10): the before/after comparison of two index snapshots (recomputed on save). */
export function rescore(before: SpatialIndex, after: SpatialIndex): SpatialRescore {
  const byKey = (idx: SpatialIndex) => new Map(idx.pillars.map((p) => [p.key, p.value]));
  const b = byKey(before);
  const a = byKey(after);
  const keys = new Set<SpatialPillarKey>([...b.keys(), ...a.keys()]);
  const pillars: SpatialPillarDelta[] = [...keys].map((key) => {
    const bv = b.get(key) ?? null;
    const av = a.get(key) ?? null;
    return {
      key,
      before: bv,
      after: av,
      delta: bv !== null && av !== null ? Math.round((av - bv) * 10) / 10 : null,
    };
  });
  const overallDelta =
    before.overall !== null && after.overall !== null
      ? Math.round((after.overall - before.overall) * 10) / 10
      : null;
  return {
    overallBefore: before.overall,
    overallAfter: after.overall,
    overallDelta,
    bandBefore: before.band,
    bandAfter: after.band,
    pillars,
  };
}
