import {
  AADHAAR_UNMASKED_NOTE,
  DecidedFirstDetails,
  DecisionIncompleteDetails,
  type AdminVerificationCase,
  type AdminVerificationDocument,
  type VerificationDocType,
} from '@tatva/contracts';
import { VERIFICATION_REASON_TEXT } from '@tatva/core';
import { ageText, exactTime } from '@/components/verification/age';
import {
  BLOCKED_NOTE,
  CHOOSE_REASON,
  DOC_TYPE_NAME,
  FILE_CHECK,
  numberLine,
  professionalSentence,
  type DocumentOutcome,
  type ReasonChoice,
} from '@/components/verification/copy';
import { WHY, type DecisionInput } from '@/components/verification/DecisionBar';
import { AdminApiError } from './admin-client';
import { longDate, timeOfDay } from './admin-list';

/**
 * ADM-24 rules and copy that read the case payload (route 7), kept free of React so they are
 * unit tested: the header line, the profile facts, the document rows, the viewer facts, the
 * decision bar input, the dialog summaries and the page notices. Sheet copy word for word;
 * lines the sheet does not draw are recorded in the decision log (D-P7-115 onward).
 */
type Case = AdminVerificationCase;
type Doc = AdminVerificationDocument;

export const isOpenCase = (c: Pick<Case, 'status'>) => c.status === 'pending';

export const mainCategory = (c: Case) =>
  c.professional.categories.find((x) => x.id === c.professional.primary_category_id)?.name ?? '';

/** The latest new copy on a pending case (the clock counts from it). */
export function newCopyAt(c: Case): string | null {
  if (c.status !== 'pending') return null;
  const times = c.documents.map((d) => d.replaced_at).filter((t): t is string => !!t);
  return times.length ? times.sort().at(-1)! : null;
}

/** "Initial" or "Re-review" (a case whose new copy arrived reads "Re-review", D-P7-115). */
export const caseKind = (c: Case) =>
  c.kind === 're_review' || newCopyAt(c) ? 'Re-review' : 'Initial';

/**
 * The header line: "Architect · Initial · submitted Fri 2 Oct 2026, 5:00 pm · waiting 19 h";
 * a case with a new copy says "new copy received ..."; the wait shows only while pending.
 */
export function headerLine(c: Case, now = Date.now()): string {
  const copy = newCopyAt(c);
  const when = copy
    ? `new copy received ${exactTime(copy)}`
    : `submitted ${exactTime(c.submitted_at)}`;
  const parts = [mainCategory(c), caseKind(c), when];
  if (isOpenCase(c)) {
    parts.push(`waiting ${ageText((now - Date.parse(c.submitted_at)) / 1000)}`);
  }
  return parts.filter(Boolean).join(' · ');
}

/** The header's one pill: "Past 24 h" replaces the status pill on a late case. */
export type HeaderPill = 'late' | 'pending' | 'needs_more' | 'verified' | 'rejected' | 'withdrawn';
export function headerPill(c: Case): HeaderPill {
  if (c.status === 'pending') return c.sla_breached ? 'late' : 'pending';
  return c.status;
}

const PROOF_LABEL: Partial<Record<VerificationDocType, string>> = {
  gst_certificate: 'GSTIN',
  udyam_registration: 'Udyam number',
  trade_licence: 'Trade licence',
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The Profile region's facts, in the sheet's order; empty ones are left out. */
export function profileFacts(c: Case): { label: string; value: string }[] {
  const p = c.professional;
  const facts: { label: string; value: string }[] = [
    { label: 'Display name', value: p.display_name },
  ];
  if (p.business_name) facts.push({ label: 'Business name', value: p.business_name });
  facts.push({ label: 'Main category', value: mainCategory(c) });
  const others = p.categories.filter((x) => x.id !== p.primary_category_id).map((x) => x.name);
  if (others.length) facts.push({ label: 'Additional categories', value: others.join(', ') });
  if (p.localities.length) {
    facts.push({ label: 'Localities served', value: p.localities.map((l) => l.name).join(', ') });
  }
  if (p.years_experience !== null) {
    facts.push({ label: 'Years of experience', value: String(p.years_experience) });
  }
  const proof = c.documents.find((d) => d.doc_type !== 'gov_photo_id' && PROOF_LABEL[d.doc_type]);
  if (proof) {
    facts.push({
      label: PROOF_LABEL[proof.doc_type]!,
      value: numberLine(proof.doc_type, proof.id_number_last4),
    });
  } else if (p.gstin_last4) {
    facts.push({ label: 'GSTIN', value: `GSTIN ending ${p.gstin_last4}` });
  }
  if (p.coa_registration_no) {
    facts.push({ label: 'COA registration number', value: p.coa_registration_no });
  }
  facts.push({
    label: 'Portfolio',
    value: plural(c.preview.projects.length, 'published project', 'published projects'),
  });
  return facts;
}

/** The summary strip that replaces Profile at 1024 ("Architect · Sushant Lok, ... · 12 years"). */
export function profileStrip(c: Case): string {
  const p = c.professional;
  const parts = [mainCategory(c)];
  if (p.localities.length) parts.push(p.localities.map((l) => l.name).join(', '));
  if (p.years_experience !== null) parts.push(plural(p.years_experience, 'year', 'years'));
  const proof = c.documents.find((d) => d.doc_type !== 'gov_photo_id');
  if (proof) parts.push(numberLine(proof.doc_type, proof.id_number_last4));
  else if (p.gstin_last4) parts.push(`GSTIN ending ${p.gstin_last4}`);
  if (p.coa_registration_no) parts.push(`COA ${p.coa_registration_no}`);
  return parts.filter(Boolean).join(' · ');
}

const EVENT_LABEL: Record<string, string> = {
  needs_more: 'Needs more',
  verified: 'Verified',
  rejected: 'Rejected',
  withdrawn: 'Withdrawn',
  suspended: 'Suspended',
  reinstated: 'Reinstated',
  change_verified: 'Change verified',
  change_not_approved: 'Change not approved',
};

/** "Thu 1 Oct 2026 · Needs more · Meera Nair" for each earlier decision on this professional. */
const OWN_KINDS: Record<string, readonly string[]> = {
  verified: ['verified', 'change_verified'],
  rejected: ['rejected', 'change_not_approved'],
  needs_more: ['needs_more'],
};

export function previousDecisions(c: Case): string[] {
  const events = [...c.previous_decisions];
  // A decided case's own decision is its header line, not an earlier one.
  const own = c.decided ? OWN_KINDS[c.status] : undefined;
  if (own) {
    for (let i = events.length - 1; i >= 0; i--) {
      if (own.includes(events[i]!.kind)) {
        events.splice(i, 1);
        break;
      }
    }
  }
  return events.map((e) =>
    [longDate(e.at), EVENT_LABEL[e.kind] ?? e.kind, e.by_name].filter(Boolean).join(' · '),
  );
}

/** A document accepted at an earlier round (re-review or a case sent back): not asked again. */
export function acceptedEarlier(c: Case, d: Doc): boolean {
  return (
    d.status === 'accepted' &&
    !!d.decided &&
    !d.replaced_at &&
    Date.parse(d.decided.at) < Date.parse(c.submitted_at)
  );
}

/** Whether the per-document control opens for this row (the case is open and it is asked). */
export const decidable = (c: Case, d: Doc) => isOpenCase(c) && !acceptedEarlier(c, d);

/**
 * The line under a document's name in Checks: the number line and the file state ("GSTIN ending
 * P1ZQ · Checking file"), "replaced Sat 3 Oct 2026" on a new copy, "Accepted on ..." for an
 * earlier round; on a decided case who decided it and when.
 */
export function documentSub(c: Case, d: Doc): string {
  const number = d.doc_type === 'gov_photo_id' ? null : numberLine(d.doc_type, d.id_number_last4);
  if (acceptedEarlier(c, d)) return `Accepted on ${longDate(d.decided!.at)}`;
  if (!isOpenCase(c)) {
    const by = d.decided
      ? `${d.decided.name} · ${longDate(d.decided.at)}, ${timeOfDay(d.decided.at)}`
      : null;
    return [number, by].filter(Boolean).join(' · ');
  }
  const parts = [number ?? numberLine(d.doc_type, d.id_number_last4)];
  if (d.file_state === 'scanning') parts.push('Checking file');
  else if (d.file_state === 'blocked') parts.push('Blocked');
  if (d.replaced_at) parts.push(`replaced ${longDate(d.replaced_at)}`);
  return parts.join(' · ');
}

/** The viewer facts row: "Type: GST certificate · GSTIN ending 01Z5 · uploaded ... · file check: clean". */
export function viewerFacts(d: Doc): string {
  return [
    `Type: ${DOC_TYPE_NAME[d.doc_type]}`,
    numberLine(d.doc_type, d.id_number_last4),
    d.uploaded_at ? `uploaded ${exactTime(d.uploaded_at)}` : null,
    `file check: ${FILE_CHECK[d.file_state]}`,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** The photos of one document: the front, then the optional second photo (D-P7-06). */
export const photosOf = (d: Doc) => [d.file_id, d.back_file_id].filter((x): x is string => !!x);

/** The decision bar's input from the case. */
export function decisionInput(c: Case): DecisionInput {
  return {
    kind: c.kind,
    documents: c.documents.map((d) => ({
      status: d.status,
      scanning: d.file_state === 'scanning',
    })),
    references: c.references.map((r) => ({ outcome: r.outcome })),
    coa: { required: c.coa.required, result: c.coa.result, checked_on: c.coa.checked_on },
  };
}

/** "Photo ID", "GST certificate" in the dialogs. */
const shortName = (t: VerificationDocType) =>
  t === 'gov_photo_id' ? 'Photo ID' : DOC_TYPE_NAME[t];

/** The Verify dialog's read-only summary (ADM-24 "Verify dialog, default" and "re-review"). */
export function verifySummary(c: Case): string[] {
  const lines = c.documents.map((d) =>
    acceptedEarlier(c, d)
      ? `${shortName(d.doc_type)}: accepted on ${longDate(d.decided!.at)}`
      : `${shortName(d.doc_type)}: ${d.status === 'accepted' ? 'accepted' : d.status.replace('_', ' ')}`,
  );
  if (c.references.length) {
    const confirmed = c.references.filter((r) => r.outcome === 'confirmed').length;
    lines.push(`References: ${confirmed} confirmed`);
  }
  if (c.coa.required && c.coa.result && c.coa.checked_on) {
    lines.push(
      `COA: ${c.coa.result.replace('_', ' ')}, checked ${longDate(`${c.coa.checked_on}T06:30:00Z`)}`,
    );
  }
  return lines;
}

const FIELD_NAME: Record<string, string> = {
  business_name: 'business name',
  gstin: 'GSTIN',
  coa_registration_no: 'COA registration number',
  primary_category: 'main category',
  coa_category: 'categories',
};

/** The Verify dialog's consequence: a re-review replaces the public value. */
export function verifyBody(c: Case): string | undefined {
  if (c.kind !== 're_review' || !c.proposed_change) return undefined;
  const field = FIELD_NAME[c.proposed_change.field] ?? c.proposed_change.field.replace(/_/g, ' ');
  return `The new ${field} replaces the public value. They will be notified.`;
}

/** The name of a changed field in the comparison ("Business name"). */
export function fieldTitle(field: string): string {
  const name = FIELD_NAME[field] ?? field.replace(/_/g, ' ');
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** What the professional will read for a document sent back. */
export function documentSentence(d: Doc): string {
  if (d.note) return d.note;
  return d.reason_code ? (VERIFICATION_REASON_TEXT[d.reason_code] ?? '') : '';
}

/** The Request more dialog's items: each flagged document and reference with its sentence. */
export function requestMoreItems(c: Case): { label: string; sentence: string }[] {
  const items = c.documents
    .filter((d) => d.status === 'needs_more' || d.status === 'rejected')
    .map((d) => ({ label: DOC_TYPE_NAME[d.doc_type], sentence: documentSentence(d) }));
  for (const r of c.references) {
    if (r.outcome === 'unreachable' || r.outcome === 'not_confirmed') {
      const code = r.outcome === 'unreachable' ? 'reference_unreachable' : 'reference_negative';
      items.push({ label: `Reference ${r.index + 1}`, sentence: VERIFICATION_REASON_TEXT[code]! });
    }
  }
  return items;
}

/** A saved document decision as the control shows it again (outcome, the reason picked, note). */
export function savedDecision(
  d: Doc,
): { outcome: DocumentOutcome; choice: ReasonChoice | null; note: string } | null {
  if (d.status === 'pending') return null;
  let choice: ReasonChoice | null = d.reason_code;
  if (d.reason_code === 'document_type_not_accepted' && d.note === AADHAAR_UNMASKED_NOTE) {
    choice = 'aadhaar_unmasked';
  } else if (d.reason_code === 'other' && d.note === BLOCKED_NOTE) {
    choice = 'file_blocked';
  }
  return { outcome: d.status, choice, note: d.note ?? '' };
}

/** "Sent back on Thu 1 Oct 2026 by Meera Nair. 1 document was replaced." */
export function sentBackNotice(c: Case): string | null {
  const copy = newCopyAt(c);
  if (!copy) return null;
  const back = [...c.previous_decisions].reverse().find((e) => e.kind === 'needs_more');
  const n = c.documents.filter((d) => d.replaced_at).length;
  const replaced = `${plural(n, 'document was', 'documents were')} replaced.`;
  if (!back) return replaced;
  const by = back.by_name ? ` by ${back.by_name}` : '';
  return `Sent back on ${longDate(back.at)}${by}. ${replaced}`;
}

/** "Re-review of a changed detail. Imran Qureshi stays verified and public ..." (PROPOSED). */
export function reReviewNotice(c: Case): string | null {
  if (c.kind !== 're_review' || !c.proposed_change || !isOpenCase(c)) return null;
  return `Re-review of a changed detail. ${c.professional.display_name} stays verified and public with the current value while this waits.`;
}

const MATCH: Record<string, string> = {
  gstin: 'the same GSTIN',
  id_number: 'the same ID number',
  phone: 'the same phone number',
};

/** The duplicate banner names the kind of match only (D-P7-12). */
export function duplicateNotice(c: Case): string | null {
  const m = c.possible_duplicates[0];
  if (!m) return null;
  return `Another professional account has ${MATCH[m.matched_on] ?? 'the same details'}. Check before you decide.`;
}

/** The deletion request line (ADM-24 "Deletion requested"). */
export function deletionNotice(c: Case): string | null {
  const p = c.professional;
  if (!p.deletion_requested_at) return null;
  const erase = p.erase_after ? ` the profile will be erased on ${longDate(p.erase_after)}.` : '';
  return `${p.display_name} asked to delete their account on ${longDate(p.deletion_requested_at)}. Deciding is still possible;${erase}`.trimEnd();
}

/** "Interim document standard (placeholder-1). Real verifications wait for the approved standard." */
export const placeholderNotice = (c: Case) =>
  c.requirements_is_placeholder
    ? `Interim document standard (${c.requirements_version}). Real verifications wait for the approved standard.`
    : null;

/** "This case was already decided by Meera Nair at 12:42 pm." */
export function colleagueLine(d: { decided_by: string | null; decided_at: string | null }): string {
  const by = d.decided_by ?? 'a colleague';
  return d.decided_at
    ? `This case was already decided by ${by} at ${timeOfDay(d.decided_at)}.`
    : `This case was already decided by ${by}.`;
}

/** A 409 that means a colleague decided first, with who and when. */
export function decidedFirst(err: unknown): DecidedFirstDetails | null {
  if (!(err instanceof AdminApiError) || err.code !== 'INVALID_STATE') return null;
  const parsed = DecidedFirstDetails.safeParse(err.details);
  return parsed.success ? parsed.data : null;
}

const RULE_TEXT: Record<string, string> = {
  documents_not_accepted: WHY.documents,
  references_not_confirmed: WHY.references,
  files_scanning: WHY.scanning,
  coa_not_matched: WHY.coa,
  nothing_sent_back: WHY.request,
};

/** The line a 422 names in a decision dialog ("Record a COA match before you verify an architect."). */
export function ruleMessage(err: unknown): string | null {
  if (!(err instanceof AdminApiError) || err.status !== 422) return null;
  if (err.code === 'COA_CHECK_REQUIRED') return WHY.coa;
  if (err.code === 'FILE_NOT_READY') return WHY.scanning;
  if (err.code === 'REASON_CODE_REQUIRED') return CHOOSE_REASON;
  if (err.code === 'DECISION_INCOMPLETE') {
    const d = DecisionIncompleteDetails.safeParse(err.details);
    const first = d.success ? d.data.rules[0] : undefined;
    return (first && RULE_TEXT[first]) ?? WHY.documents;
  }
  return null;
}

/** The checks summary at 768 ("References: 1 of 2 confirmed", "Council of Architecture: ..."). */
export function checksSummary(c: Case): { label: string; value: string }[] {
  const confirmed = c.references.filter((r) => r.outcome === 'confirmed').length;
  const rows = [{ label: 'References', value: `${confirmed} of ${c.references.length} confirmed` }];
  if (c.coa.required) {
    rows.push({
      label: 'Council of Architecture',
      value: c.coa.result ? `Checked: ${c.coa.result.replace('_', ' ')}` : 'Check not recorded',
    });
  }
  return rows;
}

/** The professional-facing sentence for a reason a staff member picks (re-exported for the page). */
export { professionalSentence };
