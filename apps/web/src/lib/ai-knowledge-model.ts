import type { AdminKnowledgeRow, KnowledgeKind } from '@tatva/contracts';
import { AI_RULE_NEXT_STATUS } from '@tatva/contracts';

/** AI3-04 staff knowledge words and pure helpers (render tests use these). */
export const AI_KNOWLEDGE_COPY = {
  title: 'Tatva AI knowledge',
  line: 'The design knowledge Tatva AI looks up: materials, palettes, styles and lighting. A change goes draft, tested, approved, then active. Only active notes are used.',
  failed: "We couldn't load the knowledge.",
  empty: 'No knowledge matches this filter.',
  versionsOf: 'Versions of',
  backToList: 'Back to the knowledge list',
  newVersion: 'New draft version',
  editDraft: 'Save draft',
  saved: 'Knowledge saved',
  saveFailed: "We couldn't save this change. Nothing was changed. Try again.",
  forbidden: 'Only a super admin can approve, activate or retire a note.',
} as const;

export const KNOWLEDGE_KIND_LABEL: Readonly<Record<KnowledgeKind, string>> = {
  material: 'Material',
  palette: 'Palette',
  style: 'Style',
  lighting: 'Lighting',
  ceiling: 'Ceiling',
  wall: 'Wall',
  furniture_size: 'Furniture size',
  principle: 'Principle',
};

const ACTION_LABEL = {
  tested: 'Mark tested',
  approved: 'Approve',
  active: 'Make active',
  retired: 'Retire',
} as const;

/** The one next step a staff member may take, or null (super admin for the last three). */
export function knowledgeNextAction(
  row: Pick<AdminKnowledgeRow, 'status'>,
  role: 'ops' | 'support' | 'super_admin',
): { to: keyof typeof ACTION_LABEL; label: string } | null {
  const to = AI_RULE_NEXT_STATUS[row.status];
  if (!to || to === 'draft' || role === 'support') return null;
  if (to !== 'tested' && role !== 'super_admin') return null;
  return { to, label: ACTION_LABEL[to] };
}

/** `material/oak@v2`, with the region when there is one. */
export function knowledgeLabel(
  row: Pick<AdminKnowledgeRow, 'kind' | 'key' | 'region' | 'version'>,
) {
  return `${row.kind}/${row.key}${row.region ? `:${row.region}` : ''}@v${row.version}`;
}

/** The filters in words: "Rooms: living, dining. Styles: japandi." or ''. */
export function knowledgeFiltersText(
  row: Pick<AdminKnowledgeRow, 'room_types' | 'styles' | 'materials' | 'budget_band'>,
): string {
  const parts = [
    row.room_types.length ? `Rooms: ${row.room_types.join(', ')}.` : '',
    row.styles.length ? `Styles: ${row.styles.join(', ')}.` : '',
    row.materials.length ? `Materials: ${row.materials.join(', ')}.` : '',
    row.budget_band ? `Budget band: ${row.budget_band}.` : '',
  ];
  return parts.filter(Boolean).join(' ');
}

/** The plain reason a change was refused (409 `details.reason` or 400 field rule). */
export function knowledgeRefusalText(reason: unknown): string {
  switch (reason) {
    case 'not_next_step':
      return 'A note moves one step at a time: draft, tested, approved, active, retired.';
    case 'needs_reviewer':
      return 'A named staff reviewer is needed.';
    case 'content':
    case 'standard_text':
    case 'money':
    case 'em_dash':
      return 'Use Tatva wording only: no standard text, no prices and no long dashes.';
    case 'not_draft':
      return 'Only a draft can be edited. Make a new draft version.';
    default:
      return AI_KNOWLEDGE_COPY.saveFailed;
  }
}
