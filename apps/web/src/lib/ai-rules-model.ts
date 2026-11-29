import type { AdminAiRuleRow, AiRuleDomain, AiRuleStatus } from '@tatva/contracts';
import { AI_RULE_NEXT_STATUS } from '@tatva/contracts';
import type { Tone } from '@/components/ui/Status';

/** AI3-03 staff rulebook words and pure helpers (render tests use these). */
export const AI_RULES_COPY = {
  title: 'Tatva AI rulebook',
  line: 'The rules Tatva AI and the design checks follow. A change goes draft, tested, approved, then active. Nothing reaches members until a version is active.',
  failed: "We couldn't load the rulebook.",
  empty: 'No rules match this filter.',
  versionsOf: 'Versions of',
  backToList: 'Back to the rulebook',
  runTests: 'Run tests',
  newVersion: 'New draft version',
  needsEngineer: 'Needs an engineer: approving an engineering rule needs a note on who checked it.',
  saved: 'Rulebook saved',
  saveFailed: "We couldn't save this change. Nothing was changed. Try again.",
  forbidden: 'Only a super admin can approve, activate or retire a rule.',
} as const;

export const RULE_STATUS_LABEL: Readonly<Record<AiRuleStatus, string>> = {
  draft: 'Draft',
  tested: 'Tested',
  approved: 'Approved',
  active: 'Active',
  retired: 'Retired',
};

export const RULE_STATUS_TONE: Readonly<Record<AiRuleStatus, Tone>> = {
  draft: 'neutral',
  tested: 'info',
  approved: 'warning',
  active: 'success',
  retired: 'neutral',
};

export const RULE_DOMAIN_LABEL: Readonly<Record<AiRuleDomain, string>> = {
  architecture: 'Architecture',
  interior: 'Interior',
  exterior: 'Exterior',
  furniture: 'Furniture',
  wall: 'Wall',
  ceiling: 'Ceiling',
  lighting: 'Lighting',
  decor: 'Decor',
  materials: 'Materials',
  spatial: 'Spatial',
  engineering: 'Engineering',
  manufacturing: 'Manufacturing',
};

const ACTION_LABEL: Readonly<Record<AiRuleStatus, string>> = {
  draft: '',
  tested: 'Mark tested',
  approved: 'Approve',
  active: 'Make active',
  retired: 'Retire',
};

/** The one next step a staff member may take on a version, or null (super admin for the last three). */
export function ruleNextAction(
  row: Pick<AdminAiRuleRow, 'status'>,
  role: 'ops' | 'support' | 'super_admin',
): { to: Exclude<AiRuleStatus, 'draft'>; label: string } | null {
  const to = AI_RULE_NEXT_STATUS[row.status];
  if (!to || to === 'draft' || role === 'support') return null;
  if (to !== 'tested' && role !== 'super_admin') return null;
  return { to, label: ACTION_LABEL[to] };
}

/** The value in words: millimetres for a constraint, the guidance text for an instruction. */
export function ruleValueText(row: Pick<AdminAiRuleRow, 'kind' | 'value'>): string {
  const v = row.value;
  if (row.kind === 'constraint' && typeof v.value_mm === 'number') {
    const mm = (n: number) => `${n.toLocaleString('en-IN')} mm`;
    return typeof v.preferred_mm === 'number'
      ? `${mm(v.value_mm)} (preferred ${mm(v.preferred_mm)})`
      : mm(v.value_mm);
  }
  if (typeof v.text === 'string') return v.text;
  return JSON.stringify(v);
}

/** "2 of 3 passed", or "No tests yet". */
export function ruleTestsText(row: Pick<AdminAiRuleRow, 'tests'>): string {
  if (!row.tests.length) return 'No tests yet';
  const passed = row.tests.filter((t) => t.last_result === 'pass').length;
  const notRun = row.tests.filter((t) => t.last_result === null).length;
  return `${passed} of ${row.tests.length} passed${notRun ? `, ${notRun} not run` : ''}`;
}

/** The plain reason a step was refused (409 `details.reason`). */
export function ruleRefusalText(reason: unknown): string {
  switch (reason) {
    case 'not_next_step':
      return 'A rule moves one step at a time: draft, tested, approved, active, retired.';
    case 'tests_not_passed':
      return 'Every stored test must pass first (a value rule needs at least one test).';
    case 'needs_approver':
      return 'A named staff approver is needed.';
    case 'needs_engineer_note':
      return AI_RULES_COPY.needsEngineer;
    case 'tests_fixed':
      return 'Tests are fixed once a version is tested. Make a new draft version.';
    default:
      return AI_RULES_COPY.saveFailed;
  }
}
