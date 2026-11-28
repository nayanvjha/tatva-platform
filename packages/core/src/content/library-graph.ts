/**
 * The content library status graph (Track C Part 3, D-TC-42 to D-TC-45; TC3-PLAN.md section 5.1).
 * One pure function, used by the API's transition service, the worker jobs and the staging pilot.
 * Facts are read by the caller in the same transaction that writes the move; this file only
 * decides. A refusal names every missing item, so staff see the whole list at once.
 */

export type LibraryStatusName =
  | 'research_reference'
  | 'awaiting_permission'
  | 'permission_granted'
  | 'licensed'
  | 'uploaded'
  | 'metadata_pending'
  | 'under_review'
  | 'approved'
  | 'published'
  | 'rejected'
  | 'expired'
  | 'takedown_requested'
  | 'removed';

/** Staff act through the console; the system is the API on its own account, a worker job or the pilot. */
export type LibraryActorKind = 'staff' | 'system';

/** The approve checklist (D-TC-44): every answer is required. */
export interface LibraryChecklist {
  people_shown: boolean;
  model_release: boolean;
  no_watermark: boolean;
  interior: boolean;
  not_ai_stock: boolean;
}

export interface LibraryLicenceFacts {
  hotlink_only: boolean;
  allowed_display: boolean;
  allowed_commercial: boolean;
  /** `starts_at` has passed. */
  started: boolean;
  /** `expires_at` has passed. */
  expired: boolean;
  /** An evidence file or an agreement reference is recorded. */
  evidence: boolean;
  /** The licence carries attribution text. */
  attribution_text: boolean;
}

export interface LibraryFileFacts {
  clean: boolean;
  approved: boolean;
  /** Deleted, or moderation `removed`. */
  removed: boolean;
  /** Below `library.min_long_edge` for the content kind, or not measured yet. */
  too_small: boolean;
  /** `files.rights` holds the licence snapshot. */
  rights_snapshot: boolean;
  /** Fields `rightsCompleteness` reports missing. */
  rights_missing: readonly string[];
  /** `files.source_kind = 'licensed'`: needs `features.licensed_content` to publish (D-TC-47). */
  external: boolean;
}

export interface LibraryFacts {
  source: boolean;
  licence: LibraryLicenceFacts | null;
  file: LibraryFileFacts | null;
  title: boolean;
  /** Null when no category is set. */
  category: { active: boolean } | null;
  /** `ai_concept` and other kinds refused in this Part (D-TC-58): an AI concept on a file that is not
   * Tatva-owned. */
  content_kind_refused: boolean;
  /** D-AIC-01: an `ai_concept` on a Tatva-owned file. The checklist's "not AI stock" answer is then not
   * required, because the design is labelled "Made with Tatva AI" instead. */
  tatva_ai_concept?: boolean;
  /** The checklist sent with the approve move. */
  checklist?: LibraryChecklist | null;
  /** `quality.duplicate_of` is set. */
  duplicate?: boolean;
  /** `features.licensed_content`. */
  licensed_content: boolean;
  /** `library.two_person` is on and the actor is the approver and not a super admin (D-TC-45). */
  two_person_blocked?: boolean;
  /** The removal request on the file was resolved as rejected. */
  removal_rejected?: boolean;
  /** A new licence was linked, or the licence review date has passed. */
  relinked_or_review_due?: boolean;
}

export type LibraryTransitionResult = { ok: true } | { ok: false; missing: string[] };

type Who = 'any' | 'system';
type Check = (f: LibraryFacts, actor: LibraryActorKind) => string[];

const FINAL: ReadonlySet<LibraryStatusName> = new Set(['removed', 'rejected']);

function licenceUsable(f: LibraryFacts): string[] {
  const l = f.licence;
  if (!l) return ['licence'];
  const out: string[] = [];
  if (l.hotlink_only) out.push('licence_hotlink_only');
  if (!l.allowed_display) out.push('licence_display_not_allowed');
  if (!l.allowed_commercial) out.push('licence_commercial_not_allowed');
  if (l.expired) out.push('licence_expired');
  if (!l.started) out.push('licence_not_started');
  return out;
}

function fileFor(f: LibraryFacts, checks: readonly (keyof LibraryFileFacts)[]): string[] {
  const file = f.file;
  if (!file) return ['file'];
  const out: string[] = [];
  for (const c of checks) {
    if (c === 'clean' && !file.clean) out.push('file_not_clean');
    if (c === 'approved' && !file.approved) out.push('file_not_approved');
    if (c === 'removed' && file.removed) out.push('file_removed');
    if (c === 'too_small' && file.too_small) out.push('file_too_small');
    if (c === 'rights_snapshot' && !file.rights_snapshot) out.push('rights_snapshot');
    if (c === 'rights_missing')
      out.push(...file.rights_missing.map((m) => `rights_incomplete:${m}`));
  }
  return out;
}

function categoryFor(f: LibraryFacts): string[] {
  if (!f.category) return ['category'];
  return f.category.active ? [] : ['category_not_active'];
}

/** D-TC-43: everything a publish needs, also checked again when a takedown is rejected. */
function publishList(f: LibraryFacts, actor: LibraryActorKind, twoPerson: boolean): string[] {
  const out = [
    ...fileFor(f, ['rights_missing']),
    ...licenceUsable(f),
    ...(f.licence && !f.licence.attribution_text ? ['attribution_text'] : []),
    ...categoryFor(f),
    ...(f.title ? [] : ['title']),
    ...(f.file ? fileFor(f, ['clean', 'approved', 'removed', 'too_small']) : []),
    ...(f.file?.external && !f.licensed_content ? ['licensed_content_off'] : []),
    ...(twoPerson && actor === 'staff' && f.two_person_blocked ? ['two_person'] : []),
  ];
  return [...new Set(out)];
}

const checklistFor: Check = (f) => {
  const c = f.checklist;
  if (!c) return ['checklist'];
  const out: string[] = [];
  if (c.people_shown && !c.model_release) out.push('model_release');
  if (!c.no_watermark) out.push('watermark');
  if (!c.interior) out.push('not_interior');
  if (!c.not_ai_stock && !f.tatva_ai_concept) out.push('ai_stock');
  return out;
};

const removedCheck: Check = (f, a) => (a === 'staff' && f.two_person_blocked ? ['two_person'] : []);
const reviewCheck: Check = (f) => (f.relinked_or_review_due ? [] : ['relink_or_review_due']);

/** The edges of TC3-PLAN.md section 5.1. `from: null` is a create. */
const EDGES: readonly {
  from: LibraryStatusName | null;
  to: LibraryStatusName;
  who: Who;
  check: Check;
}[] = [
  { from: null, to: 'research_reference', who: 'any', check: () => [] },
  {
    from: null,
    to: 'licensed',
    who: 'any',
    check: (f) => [...(f.source ? [] : ['source']), ...licenceUsable(f)],
  },
  {
    from: 'research_reference',
    to: 'awaiting_permission',
    who: 'any',
    check: (f) => (f.source ? [] : ['source']),
  },
  {
    from: 'awaiting_permission',
    to: 'permission_granted',
    who: 'any',
    check: (f) => (!f.licence ? ['licence'] : f.licence.evidence ? [] : ['licence_evidence']),
  },
  { from: 'permission_granted', to: 'licensed', who: 'any', check: (f) => licenceUsable(f) },
  {
    from: 'licensed',
    to: 'uploaded',
    who: 'system',
    check: (f) => [...fileFor(f, ['rights_snapshot']), ...licenceUsable(f)],
  },
  {
    from: 'uploaded',
    to: 'metadata_pending',
    who: 'system',
    check: (f) => fileFor(f, ['clean', 'too_small']),
  },
  {
    from: 'metadata_pending',
    to: 'under_review',
    who: 'any',
    check: (f) => [
      ...(f.title ? [] : ['title']),
      ...categoryFor(f),
      ...(f.content_kind_refused ? ['content_kind_refused'] : []),
    ],
  },
  {
    from: 'under_review',
    to: 'approved',
    who: 'any',
    check: (f, a) => [
      ...checklistFor(f, a),
      ...(f.duplicate ? ['duplicate'] : []),
      ...fileFor(f, ['rights_missing']),
      ...(f.content_kind_refused ? ['content_kind_refused'] : []),
    ],
  },
  { from: 'under_review', to: 'rejected', who: 'any', check: () => [] },
  { from: 'approved', to: 'rejected', who: 'any', check: () => [] },
  { from: 'approved', to: 'published', who: 'any', check: (f, a) => publishList(f, a, true) },
  { from: 'published', to: 'expired', who: 'system', check: () => [] },
  { from: 'published', to: 'takedown_requested', who: 'system', check: () => [] },
  {
    from: 'takedown_requested',
    to: 'published',
    who: 'system',
    check: (f, a) => [
      ...(f.removal_rejected ? [] : ['removal_not_rejected']),
      ...publishList(f, a, false),
    ],
  },
  ...(['published', 'takedown_requested', 'expired'] as const).map((from) => ({
    from,
    to: 'removed' as const,
    who: 'any' as const,
    check: removedCheck,
  })),
  ...(['approved', 'published', 'expired'] as const).map((from) => ({
    from,
    to: 'under_review' as const,
    who: 'any' as const,
    check: reviewCheck,
  })),
];

/** Every allowed move, for the console's buttons and the tests. */
export const LIBRARY_EDGES: readonly {
  from: LibraryStatusName | null;
  to: LibraryStatusName;
  system_only: boolean;
}[] = EDGES.map((e) => ({ from: e.from, to: e.to, system_only: e.who === 'system' }));

/**
 * May the asset move from `from` (null for a create) to `to`, given the facts and who asks?
 * Refusals: `final` from removed or rejected, `edge_not_allowed` for any other pair not in the
 * graph, `system_only` when staff ask for a system move, else the missing items in order.
 */
export function libraryTransition(
  from: LibraryStatusName | null,
  to: LibraryStatusName,
  facts: LibraryFacts,
  actor: LibraryActorKind,
): LibraryTransitionResult {
  if (from !== null && FINAL.has(from)) return { ok: false, missing: ['final'] };
  const edge = EDGES.find((e) => e.from === from && e.to === to);
  if (!edge) return { ok: false, missing: ['edge_not_allowed'] };
  if (edge.who === 'system' && actor !== 'system') return { ok: false, missing: ['system_only'] };
  const missing = edge.check(facts, actor);
  return missing.length === 0 ? { ok: true } : { ok: false, missing };
}
