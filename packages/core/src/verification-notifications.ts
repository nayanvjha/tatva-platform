import type { SharedInAppCopy } from './notifications';

/**
 * Verification notices (11 NTF-08 to NTF-13, SRS §22 NTF-49 to NTF-51; P7-PLAN §9, D-P7-14).
 * In-app only until push (P11); no email or SMS (MVP-D-119). Professional notices are in the
 * locked `verification` group, priority as 11 lists them, deep link P-11. NTF-08 is a staff row
 * (`ops` group). No payload carries an ID number, a phone, a reference name or a staff name.
 */

/** P-11, the deep link of every professional verification notice (11 NTF-10 to NTF-13). */
export const VERIFICATION_STATUS_LINK = '/pro/verification';

/**
 * What the professional reads for each 07 reason code (SRS §14.6, draft copy owned by design and
 * counsel, D-P7-36). `other` reads the staff note instead.
 */
export const VERIFICATION_REASON_TEXT: Readonly<Record<string, string>> = {
  document_unreadable:
    'We could not read this document. Upload a clear photo or PDF showing all four corners.',
  document_missing: 'Part of this document is missing. Upload every page, front and back.',
  document_expired: 'This document has expired. Upload a current one.',
  document_mismatch:
    'The details on this document do not match your profile. Update your profile or upload a matching document.',
  document_type_not_accepted: 'This is not one of the accepted documents for this step.',
  registration_not_found:
    'We could not find this registration number with the Council of Architecture, or the record is under a different name.',
  reference_unreachable:
    'We could not reach one of your references. Check the number or give another reference.',
  reference_negative: 'One reference could not confirm your work. Please give another reference.',
  duplicate_account:
    'You already have a professional account on Tatva. Sign in with that account or contact support.',
};

/**
 * Revocation reasons (`moderation_reason_code`) as a short clause for NTF-13 (D-P7-70, draft copy
 * marked REVIEW). An unknown code, `other` and `no_violation` read "a review by our team", as the
 * account screens do (D-DA-A-13).
 */
export const REVOCATION_REASON_TEXT: Readonly<Record<string, string>> = {
  spam: 'spam',
  abuse: 'abusive behaviour',
  fake: 'a profile that is not genuine',
  copyright: 'a copyright problem',
  inappropriate: 'inappropriate content',
  unsafe_image: 'an unsafe image',
  fake_identity: 'an identity we could not confirm',
  copyright_repeat: 'repeated copyright problems',
  fraud_suspected: 'suspected fraud',
  verification_revoked: 'a review of your verification',
};
const REVIEW_BY_TEAM = 'a review by our team';

/** "Reason: {reason_text}." without a doubled full stop. */
function reasonClause(text: string): string {
  return text.trim().replace(/[.\s]+$/, '');
}

/** The reason a professional reads for a case decision: the code's text, or the note for `other`. */
export function verificationReasonText(code: string | null, note: string | null): string {
  const text = code ? VERIFICATION_REASON_TEXT[code] : undefined;
  if (text) return text;
  return note?.trim() || 'Our team could not verify the details you sent.';
}

const professional = (
  code: string,
  priority: SharedInAppCopy['priority'],
  title: string,
): SharedInAppCopy => ({
  code,
  group: 'verification',
  priority,
  title,
  body: null,
  deepLink: VERIFICATION_STATUS_LINK,
});

/** NTF-10: verified (11 in-app copy). */
export function ntf10Verified(): SharedInAppCopy {
  return professional(
    'NTF-10',
    'critical',
    'Your profile is verified and now visible to homeowners.',
  );
}

/** NTF-11: needs more (11 in-app copy, "{doc_count} document(s)"; references count as items). */
export function ntf11NeedsMore(itemCount: number): SharedInAppCopy {
  const n = Math.max(1, itemCount);
  return professional(
    'NTF-11',
    'critical',
    `${n} ${n === 1 ? 'document needs' : 'documents need'} attention before we can verify you.`,
  );
}

/** NTF-12: not approved (11 in-app copy). */
export function ntf12Rejected(reasonText: string): SharedInAppCopy {
  return professional(
    'NTF-12',
    'critical',
    `We could not verify your profile. Reason: ${reasonClause(reasonText)}.`,
  );
}

/** NTF-13: verification paused by the CLI revoke (11 in-app copy). */
export function ntf13Revoked(revocationCode: string): SharedInAppCopy {
  const reason = REVOCATION_REASON_TEXT[revocationCode] ?? REVIEW_BY_TEAM;
  return professional(
    'NTF-13',
    'critical',
    `Your verification was paused. Reason: ${reason}. Your existing conversations stay open.`,
  );
}

/** Field names for NTF-49 and NTF-50 ("your change to {field_label}"). */
export const PROPOSED_FIELD_LABEL: Readonly<Record<string, string>> = {
  business_name: 'your business name',
  gstin: 'your GSTIN',
  coa_registration_no: 'your COA registration number',
  primary_category: 'your main category',
  coa_category: 'your categories',
};

/** NTF-49: a re-review change approved (SRS §22 in-app copy). */
export function ntf49ChangeApproved(field: string): SharedInAppCopy {
  const label = PROPOSED_FIELD_LABEL[field] ?? 'your profile';
  return professional(
    'NTF-49',
    'high',
    `We approved your change to ${label}. It is now on your public profile.`,
  );
}

/** NTF-50: a re-review change not approved; the old value stays public (SRS §22 in-app copy). */
export function ntf50ChangeNotApproved(field: string, reasonText: string): SharedInAppCopy {
  const label = PROPOSED_FIELD_LABEL[field] ?? 'your profile';
  return professional(
    'NTF-50',
    'high',
    `We could not approve your change to ${label}. Reason: ${reasonClause(reasonText)}. Your profile still shows the earlier value.`,
  );
}

/** NTF-51: verification restored by the CLI reinstate (SRS §22 in-app copy). */
export function ntf51Reinstated(): SharedInAppCopy {
  return professional(
    'NTF-51',
    'high',
    'Your verification was restored. Homeowners can find you and send enquiries again.',
  );
}

/** `ntfNN:{case_id}:{decision_id}` (SRS §22.4); the decision id is the history row's id. */
export const verificationDecisionDedupeKey = (code: string, caseId: string, decisionId: string) =>
  `${code.toLowerCase().replace('-', '')}:${caseId}:${decisionId}`;

/** NTF-13 and NTF-51 are per professional and moment: `ntf13:{professional_id}:{event_id}`. */
export const verificationStandingDedupeKey = (
  code: string,
  professionalId: string,
  eventId: string,
) => `${code.toLowerCase().replace('-', '')}:${professionalId}:${eventId}`;

/** ADM-24 for one case: the deep link of the staff NTF-08 row. */
export const adminCaseLink = (caseId: string) => `/verifications/${caseId}`;

/**
 * NTF-08: a case has waited past its clock (11 NTF-08 badge copy, written as a staff in-app row
 * for every active ops and super admin, D-P7-14). No name and no document detail.
 */
export function ntf08SlaPassed(caseId: string, hoursWaiting: number): SharedInAppCopy {
  return {
    code: 'NTF-08',
    group: 'ops',
    priority: 'high',
    title: 'Verification waiting over 24 hours',
    body: `A case was submitted ${hoursWaiting} hours ago and is still pending. The professional was told "usually within 24 hours".`,
    deepLink: adminCaseLink(caseId),
  };
}

/** One NTF-08 per case and submission (11 §3.2: `ntf08:{case_id}`; a resubmit starts a new clock). */
export const ntf08DedupeKey = (caseId: string, submittedAt: Date) =>
  `ntf08:${caseId}:${submittedAt.getTime()}`;
