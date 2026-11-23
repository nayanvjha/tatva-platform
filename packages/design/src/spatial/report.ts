/**
 * SI-006: the Snapshot report data assembly. It gathers the index, the top findings, one
 * non-structural correction and (where present) the before/after into the one-page Snapshot's data,
 * with the honest limitations note and the correct labels. The PDF itself is rendered by the
 * existing export pipeline (reused, no new service); this is the content it draws. Pure and
 * deterministic: the timestamp is passed in, never read from a clock.
 */

import {
  SPATIAL_LIMITATIONS_NOTE,
  type SpatialIndex,
  type SpatialRecommendation,
  type SpatialRescore,
  type SpatialSnapshotReport,
} from '@tatva/contracts';
import { selectFindings, type FindingOptions } from './findings';
import { recommendationsForFindings } from './recommendations';

export interface SnapshotOptions {
  planTitle: string;
  /** ISO timestamp (deterministic input, not a clock read). */
  generatedAt: string;
  /** Finding selection (D-SI-07 cap). */
  findingOptions?: FindingOptions;
  /** A before/after when a revision exists. */
  rescore?: SpatialRescore | null;
}

/** Assemble the one-page Snapshot report data from an index. */
export function assembleSnapshotReport(
  index: SpatialIndex,
  options: SnapshotOptions,
): SpatialSnapshotReport {
  const findings = selectFindings(index, options.findingOptions ?? { max: 4 });
  const issueFindings = findings.filter((f) => f.severity !== 'resolved');
  const recs = recommendationsForFindings(issueFindings);
  // The one correction on the one-pager: the top non-structural recommendation.
  const correction: SpatialRecommendation | null =
    recs.find((r) => r.kind !== 'structural') ?? null;
  const pendingPillars = index.pillars.filter((p) => p.status === 'pending').map((p) => p.key);
  const assessedPillars = index.pillars.filter((p) => p.status === 'assessed');
  return {
    schema: 'spatial-snapshot-1',
    planTitle: options.planTitle,
    generatedAt: options.generatedAt,
    overall: index.overall,
    band: index.band,
    pillars: assessedPillars,
    pendingPillars,
    findings,
    correction,
    rescore: options.rescore ?? null,
    professionalReviewNeeded: findings.some((f) => f.needsProfessionalReview),
    limitationsNote: SPATIAL_LIMITATIONS_NOTE,
    uncalibrated: true,
    assessmentWordingAllowed: false,
  };
}
