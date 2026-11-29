/**
 * SI-004: the finding selector. From the SI-002 index it produces a ranked, capped set of findings
 * to draw on the plan, each with a location, a severity, one plain statement, the pillar it comes
 * from, and whether it is structural (needs professional review). Pure and deterministic.
 *
 * D-SI-07: rank by (pillar weight x gap-from-ideal), capped at the two to four worst, so the honest
 * "a couple of findings" of the reference is kept while more can be asked for. D-SI-08: red for
 * critical, amber for improvement, green for well-resolved, blue for environmental (light and
 * ventilation); colour is never the only signal, so each finding also carries a word and an icon.
 */

import {
  SPATIAL_PILLAR_LABELS,
  SPATIAL_SEVERITY_COLOUR,
  type SpatialFinding,
  type SpatialIndex,
  type SpatialPillar,
  type SpatialPillarKey,
  type SpatialSeverity,
} from '@tatva/contracts';

export interface FindingOptions {
  /** The most findings to return (D-SI-07 default 4). */
  max?: number;
  /** The fewest to return when that many have any gap (default 2). */
  min?: number;
  /** Include one "well resolved" green highlight when a pillar scores very well (default true). */
  includeResolved?: boolean;
}

/** Environmental pillars are shown in blue, not as a red/amber defect. */
const ENVIRONMENTAL: ReadonlySet<SpatialPillarKey> = new Set([
  'light_solar',
  'ventilation_comfort',
]);
/** Geometry pillars whose critical findings usually need a wall moved (structural). */
const GEOMETRY: ReadonlySet<SpatialPillarKey> = new Set([
  'functional_zoning',
  'circulation_access',
  'spatial_proportions',
]);

const ICONS: Record<SpatialSeverity, string> = {
  critical: 'alert',
  improvement: 'wrench',
  resolved: 'check',
  environmental: 'sun',
};

function severityOf(pillar: SpatialPillar): SpatialSeverity {
  if (ENVIRONMENTAL.has(pillar.key) && (pillar.value ?? 10) < 7) return 'environmental';
  const v = pillar.value ?? 10;
  if (v < 4) return 'critical';
  if (v < 7) return 'improvement';
  return 'resolved';
}

function statementFor(pillar: SpatialPillar, severity: SpatialSeverity): string {
  const label = SPATIAL_PILLAR_LABELS[pillar.key];
  switch (severity) {
    case 'critical':
      return `${label}: a serious issue on this plan.`;
    case 'improvement':
      return `${label}: room to improve.`;
    case 'environmental':
      return `${label}: worth a closer look (estimated).`;
    case 'resolved':
      return `${label}: well resolved.`;
  }
}

/** The worst room for a pillar that has per-room data (light and solar): least sun or most heat. */
function worstRoom(index: SpatialIndex, key: SpatialPillarKey) {
  if (key !== 'light_solar') return null;
  const rooms = index.rooms.filter((r) => r.hasExteriorWall || r.directSunHoursEstimate !== null);
  if (!rooms.length) return null;
  const sorted = [...rooms].sort((a, b) => {
    const heat = (r: typeof a) => (r.heatExposure === 'high' ? 1 : 0);
    if (heat(b) !== heat(a)) return heat(b) - heat(a);
    return (a.directSunHoursEstimate ?? 0) - (b.directSunHoursEstimate ?? 0);
  });
  return sorted[0] ?? null;
}

export function selectFindings(
  index: SpatialIndex,
  options: FindingOptions = {},
): SpatialFinding[] {
  const max = options.max ?? 4;
  const min = options.min ?? 2;
  const includeResolved = options.includeResolved ?? true;

  const assessed = index.pillars.filter((p) => p.value !== null);
  // Candidates: pillars with any gap from ideal, ranked by weight x gap.
  const ranked = assessed
    .map((p) => ({ pillar: p, priority: (10 - (p.value ?? 10)) * p.weight }))
    .filter((c) => c.priority > 0)
    .sort((a, b) => b.priority - a.priority || (a.pillar.key < b.pillar.key ? -1 : 1));

  const chosen = ranked.slice(0, Math.max(min, Math.min(max, ranked.length)));

  const findings: SpatialFinding[] = chosen.map(({ pillar, priority }) => {
    const severity = severityOf(pillar);
    const room = worstRoom(index, pillar.key);
    const structural = severity === 'critical' && GEOMETRY.has(pillar.key);
    return {
      id: `finding-${pillar.key}`,
      pillar: pillar.key,
      severity,
      colour: SPATIAL_SEVERITY_COLOUR[severity],
      icon: ICONS[severity],
      scope: room ? 'room' : 'plan',
      roomId: room?.roomId ?? null,
      roomName: room?.roomName ?? null,
      levelId: room?.levelId ?? null,
      statement: statementFor(pillar, severity),
      method: pillar.method,
      confidence: pillar.confidence,
      reason: pillar.reason,
      needsProfessionalReview: structural || pillar.needsProfessionalReview,
      priority,
    };
  });

  // One green highlight: the best pillar, when it is genuinely well resolved.
  if (includeResolved) {
    const best = [...assessed].sort((a, b) => (b.value ?? 0) - (a.value ?? 0))[0];
    if (best && (best.value ?? 0) >= 8.5 && !findings.some((f) => f.pillar === best.key)) {
      findings.push({
        id: `finding-${best.key}`,
        pillar: best.key,
        severity: 'resolved',
        colour: 'green',
        icon: 'check',
        scope: 'plan',
        roomId: null,
        roomName: null,
        levelId: null,
        statement: statementFor(best, 'resolved'),
        method: best.method,
        confidence: best.confidence,
        reason: best.reason,
        needsProfessionalReview: false,
        priority: 0,
      });
    }
  }

  return findings;
}
