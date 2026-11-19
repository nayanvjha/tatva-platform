import {
  PLAN_REPORT_DISCLAIMER,
  PlanRuleBasis,
  type PlanFinding,
  type PlanReportFamily,
  type PlanReportFinding,
  type PlanScene,
  type PlanSource,
  type PlanStatusStep,
  type PlanValidationReport,
} from '@tatva/contracts';
import { analysePlan, type PlanAnalysis } from './analyse';
import { allProvenance } from './model';
import { lightAirTable, ruleFamily } from './rules-extended';
import {
  currentStatus,
  findingKey,
  PLAN_RULES_VERSION,
  statusLadder,
  validatePlan,
  type LadderStep,
} from './validate';

/**
 * DS-053 item 12 (BF-141): the validation report of one plan version. Pure: the caller passes the
 * time (`meta.generated_at`), so the engine never reads the clock. Sections follow the families in
 * `PLAN_REPORT_FAMILY_ORDER`, each sorted error, warning, info; on a plan with more than one level
 * a family appears once per level. The disclaimer is the one fixed string from the contracts.
 */

export interface ReportMeta {
  plan_id: string | null;
  version: number | null;
  title: string;
  generated_at: string;
  stored_status?: PlanStatusStep | null;
}

export const PLAN_REPORT_FAMILY_ORDER: readonly PlanReportFamily[] = [
  'layout',
  'room_sizes',
  'light_air',
  'circulation',
  'furniture',
  'stairs',
  'accessibility',
  'site',
  'vastu',
];

/** Plain titles for the report sections (copy, `design-sheets/copy.md`). */
export const PLAN_REPORT_FAMILY_TITLES: Record<PlanReportFamily, string> = {
  layout: 'Layout and walls',
  room_sizes: 'Room sizes and doors',
  light_air: 'Light and air',
  circulation: 'Passages',
  furniture: 'Furniture and walking space',
  stairs: 'Stairs and floors',
  accessibility: 'Step-free living (advice)',
  site: 'Plot and site',
  vastu: 'Vastu preferences',
};

const SEVERITY_ORDER = { error: 0, warning: 1, info: 2 } as const;

/** The plan's findings with the extended checks, as the server stores them on a save. */
export function reportFindings(plan: PlanScene, analysis?: PlanAnalysis): PlanFinding[] {
  return validatePlan(plan, analysis, { extended: true });
}

export function buildValidationReport(
  plan: PlanScene,
  findings: readonly PlanFinding[],
  ladder: readonly LadderStep[],
  meta: ReportMeta,
): PlanValidationReport {
  const roomName = new Map(plan.rooms.map((r) => [r.id, r.name]));
  const multi = plan.levels.length > 1;
  const groups = new Map<string, PlanReportFinding[]>();
  for (const f of findings) {
    const family = ruleFamily(f.rule_id) as PlanReportFamily;
    const level = multi ? (f.level_id ?? null) : null;
    const k = `${family}|${level ?? ''}`;
    const item: PlanReportFinding = {
      key: findingKey(f),
      rule_id: f.rule_id,
      severity: f.severity,
      basis: f.basis,
      message: f.message,
      element_ids: [...f.element_ids],
      room_names: f.element_ids.flatMap((id) => (roomName.has(id) ? [roomName.get(id)!] : [])),
      ...(f.level_id ? { level_id: f.level_id } : {}),
      source: f.source,
    };
    groups.set(k, [...(groups.get(k) ?? []), item]);
  }
  const levelOrder = multi
    ? [...plan.levels].sort((a, b) => a.order - b.order).map((l) => l.id as string | null)
    : [null];
  const sections: PlanValidationReport['sections'] = [];
  for (const level of [null, ...levelOrder.filter((l) => l !== null)])
    for (const family of PLAN_REPORT_FAMILY_ORDER) {
      const list = groups.get(`${family}|${level ?? ''}`);
      if (!list?.length) continue;
      sections.push({
        family,
        title: PLAN_REPORT_FAMILY_TITLES[family],
        level_id: level,
        findings: [...list].sort(
          (a, b) =>
            SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
            a.rule_id.localeCompare(b.rule_id) ||
            a.key.localeCompare(b.key),
        ),
      });
    }
  const byBasis: Record<string, number> = Object.fromEntries(
    PlanRuleBasis.options.map((b) => [b, 0]),
  );
  for (const f of findings) byBasis[f.basis] = (byBasis[f.basis] ?? 0) + 1;
  const counts = new Map<PlanSource, number>();
  for (const p of allProvenance(plan)) counts.set(p.source, (counts.get(p.source) ?? 0) + 1);
  const lightAir = [...plan.levels]
    .sort((a, b) => a.order - b.order)
    .flatMap((l) => lightAirTable(l.id, analysePlan(plan, l.id)));
  return {
    plan_id: meta.plan_id,
    version: meta.version,
    title: meta.title,
    rules_version: PLAN_RULES_VERSION,
    generated_at: meta.generated_at,
    status: currentStatus([...ladder]),
    stored_status: meta.stored_status ?? null,
    summary: {
      errors: findings.filter((f) => f.severity === 'error').length,
      warnings: findings.filter((f) => f.severity === 'warning').length,
      info: findings.filter((f) => f.severity === 'info').length,
      by_basis: byBasis,
    },
    sections,
    light_air: lightAir,
    measurements: [...counts.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([source, count]) => ({ source, count })),
    ladder: ladder.map((s) => ({ ...s })),
    disclaimer: PLAN_REPORT_DISCLAIMER,
  };
}

/** The report of a plan on the device (signed out): version null, ladder without reviews. */
export function deviceReport(plan: PlanScene, generatedAt: string): PlanValidationReport {
  const findings = reportFindings(plan);
  return buildValidationReport(plan, findings, statusLadder(plan, findings, null), {
    plan_id: null,
    version: null,
    title: plan.name,
    generated_at: generatedAt,
  });
}

/** DS-053 item 14: words no report string may use (the banned-words test). */
export const REPORT_BANNED_WORDS = /\b(complies|compliant|approved|certified)\b/i;
