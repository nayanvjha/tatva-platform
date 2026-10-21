import { describe, expect, it } from 'vitest';
import { ERROR_STATUS } from './errors';
import {
  SERVER_EVENT_ACTOR,
  SERVER_EVENT_ENTITY,
  SERVER_EVENT_NAMES,
  SERVER_EVENT_PROPS,
  SERVER_EVENTS_NEVER_FORWARDED,
} from './events';
import { buildOpenApiDocument } from './openapi/document';
import { ProfessionalSelf } from './professionals';
import {
  AdminVerificationQuery,
  checkIdNumber,
  DocumentDecision,
  ID_NUMBER_RULE_BY_DOC_TYPE,
  idNumberLast4,
  LegacyVerificationRequirementsSetting,
  looksLikeAadhaar,
  normaliseIdNumber,
  ProfessionalDashboard,
  ProfessionalVerificationStatus,
  ResubmitVerification,
  RevealRequest,
  RevealResult,
  SubmitVerification,
  VerificationDecision,
  VerificationDocType,
  VerificationReasonCode,
  VerificationRequirementsSetting,
  VerificationStatusView,
} from './verification';

const FILE = '00000000-0000-4000-8000-000000000001';
const FILE2 = '00000000-0000-4000-8000-000000000002';
const ID = '00000000-0000-4000-8000-000000000003';
const GSTIN = '07AABCU9603R1ZM';

const refs = [
  { name: 'Ravi Kumar', phone: '+919811111111', relation: 'Client, 3 BHK interiors' },
  { name: 'Meena Shah', phone: '+919822222222', relation: 'Site supervisor' },
];
const photoId = { slot: 'photo_id', doc_type: 'gov_photo_id', file_id: FILE } as const;
const gst = {
  slot: 'business_proof',
  doc_type: 'gst_certificate',
  file_id: FILE2,
  id_number: GSTIN,
} as const;

const issues = (r: { success: boolean; error?: { issues: { message: string }[] } }) =>
  r.success ? [] : r.error!.issues.map((i) => i.message);

describe('ID number rules (SRS §14.2, MVP-D-083)', () => {
  it('normalises case and spacing, and shows the last 4', () => {
    expect(normaliseIdNumber(' 07aabcu 9603r1zm ')).toBe(GSTIN);
    expect(idNumberLast4(GSTIN)).toBe('R1ZM');
    expect(idNumberLast4('ab1')).toBe('AB1');
  });

  it('refuses an Aadhaar-shaped number before any format check, whatever the field', () => {
    for (const v of ['234567890123', '2345 6789 0123', '2345-6789-0123']) {
      expect(looksLikeAadhaar(v)).toBe(true);
      expect(checkIdNumber('trade_licence', v)).toBe('aadhaar_not_accepted');
      expect(checkIdNumber('gstin', v)).toBe('aadhaar_not_accepted');
    }
    expect(looksLikeAadhaar('23456789012')).toBe(false);
    expect(looksLikeAadhaar('2345678901234')).toBe(false);
  });

  it('checks GSTIN, Udyam and trade licence formats', () => {
    expect(checkIdNumber('gstin', GSTIN)).toBe('ok');
    expect(checkIdNumber('gstin', '07aabcu9603r1zm')).toBe('ok');
    expect(checkIdNumber('gstin', '07AABCU9603R1Z')).toBe('id_number_format');
    expect(checkIdNumber('udyam', 'UDYAM-HR-05-0012345')).toBe('ok');
    expect(checkIdNumber('udyam', 'UDYAM-HR-5-0012345')).toBe('id_number_format');
    expect(checkIdNumber('trade_licence', 'GGN/TL/2024/118')).toBe('ok');
    expect(checkIdNumber('trade_licence', 'x'.repeat(41))).toBe('id_number_format');
  });

  it('maps every document type to its number rule; the photo ID takes none (D-P7-03)', () => {
    expect(Object.keys(ID_NUMBER_RULE_BY_DOC_TYPE).sort()).toEqual(
      [...VerificationDocType.options].sort(),
    );
    expect(ID_NUMBER_RULE_BY_DOC_TYPE.gov_photo_id).toBeNull();
  });
});

describe('submit and resubmit requests', () => {
  it('accepts two documents, a second photo and two references', () => {
    const body = { documents: [{ ...photoId, back_file_id: FILE2 }, gst], references: refs };
    expect(issues(SubmitVerification.safeParse(body))).toEqual([]);
  });

  it('names each refusal: Aadhaar, format, number on a photo ID, same phone, same slot, same file', () => {
    const run = (body: unknown) => issues(SubmitVerification.safeParse(body));
    expect(run({ documents: [{ ...gst, id_number: '2345 6789 0123' }], references: refs })).toEqual(
      ['aadhaar_not_accepted'],
    );
    expect(run({ documents: [{ ...gst, id_number: 'NOTAGSTIN' }], references: refs })).toEqual([
      'id_number_format',
    ]);
    expect(
      run({ documents: [{ ...photoId, id_number: 'DL0420110012345' }], references: refs }),
    ).toEqual(['id_number_not_accepted']);
    expect(run({ documents: [photoId], references: [refs[0], refs[0]] })).toEqual([
      'same_phone_twice',
    ]);
    expect(run({ documents: [photoId, photoId], references: refs })).toEqual(['slot_twice']);
    expect(run({ documents: [{ ...photoId, back_file_id: FILE }], references: refs })).toEqual([
      'same_file_twice',
    ]);
  });

  it('refuses a landline or short phone, a one-letter name and unknown keys', () => {
    const bad = (ref: object) =>
      SubmitVerification.safeParse({ documents: [photoId], references: [ref] }).success;
    expect(bad({ ...refs[0], phone: '+911234567890' })).toBe(false);
    expect(bad({ ...refs[0], phone: '9811111111' })).toBe(false);
    expect(bad({ ...refs[0], name: 'R' })).toBe(false);
    expect(bad({ ...refs[0], email: 'x@example.test' })).toBe(false);
    expect(SubmitVerification.safeParse({ documents: [], references: refs }).success).toBe(false);
  });

  it('resubmits only what was sent back, and something must be sent', () => {
    expect(issues(ResubmitVerification.safeParse({ documents: [], references: [] }))).toEqual([
      'nothing_to_resubmit',
    ]);
    expect(
      ResubmitVerification.safeParse({
        documents: [
          { replaces_document_id: ID, file_id: FILE, doc_type: 'trade_licence', id_number: 'TL-1' },
        ],
        references: [{ ...refs[0], replaces_index: 1 }],
      }).success,
    ).toBe(true);
    expect(
      issues(
        ResubmitVerification.safeParse({
          documents: [{ replaces_document_id: ID, file_id: FILE, id_number: '234567890123' }],
          references: [],
        }),
      ),
    ).toEqual(['aadhaar_not_accepted']);
  });
});

describe('responses keep numbers and phones out (SEC-11)', () => {
  const status = {
    verification_status: 'needs_more',
    verified_at: null,
    coa_checked_at: null,
    current_case: {
      id: ID,
      kind: 'initial',
      status: 'needs_more',
      submitted_at: '2026-10-17T05:00:00.000Z',
      decided_at: '2026-10-17T09:00:00.000Z',
      decision_reason_code: 'document_unreadable',
      decision_note: 'The photo is blurred.',
      documents: [
        {
          id: ID,
          slot: 'business_proof',
          doc_type: 'gst_certificate',
          status: 'needs_more',
          reason_code: 'document_unreadable',
          note: null,
          decided_at: '2026-10-17T09:00:00.000Z',
          has_back: false,
          file_id: FILE,
          replaced_at: null,
        },
      ],
      references: [
        {
          index: 0,
          name: 'Ravi Kumar',
          relation: 'Client',
          status: 'confirmed',
          needs_replacement: false,
        },
      ],
    },
    proposed_change: null,
    revocation: null,
    last_rejection: null,
    history: [{ kind: 'submitted', at: '2026-10-17T05:00:00.000Z' }],
    facts: { verified_at: null, checked_doc_types: [], coa_checked_at: null },
  };

  it('parses the P-11 view and refuses a number, a phone or a staff name in it', () => {
    expect(issues(VerificationStatusView.safeParse(status))).toEqual([]);
    const doc = status.current_case.documents[0]!;
    const ref = status.current_case.references[0]!;
    const withDoc = (extra: object) => ({
      ...status,
      current_case: { ...status.current_case, documents: [{ ...doc, ...extra }] },
    });
    const withRef = (extra: object) => ({
      ...status,
      current_case: { ...status.current_case, references: [{ ...ref, ...extra }] },
    });
    expect(VerificationStatusView.safeParse(withDoc({ id_number: GSTIN })).success).toBe(false);
    expect(VerificationStatusView.safeParse(withDoc({ decided_by: 'Ops' })).success).toBe(false);
    expect(VerificationStatusView.safeParse(withRef({ phone: '+919811111111' })).success).toBe(
      false,
    );
  });

  it('carries the value only in the reveal result', () => {
    expect(RevealRequest.safeParse({ field: 'id_number', document_id: ID }).success).toBe(true);
    expect(RevealRequest.safeParse({ field: 'reference_phone', reference_index: 1 }).success).toBe(
      true,
    );
    expect(RevealRequest.safeParse({ field: 'reference_phone', reference_index: 5 }).success).toBe(
      false,
    );
    expect(RevealRequest.safeParse({ field: 'name', reference_index: 0 }).success).toBe(false);
    expect(
      RevealResult.safeParse({ field: 'id_number', target_id: ID, value: GSTIN }).success,
    ).toBe(true);
  });

  it('gives the dashboard counts only as numbers or null', () => {
    const dashboard = {
      banner: {
        state: 'pending',
        items: [],
        decided_at: null,
        suspended_at: null,
        reason_code: null,
      },
      chip: { state: 'pending', first_session_after_decision: false },
      missing_items: ['bio'],
      counts: null,
      deletion: null,
      onboarding_done: true,
    };
    expect(issues(ProfessionalDashboard.safeParse(dashboard))).toEqual([]);
    expect(
      ProfessionalDashboard.safeParse({
        ...dashboard,
        counts: { profile_views_7d: 0, enquiries_7d: 0 },
      }).success,
    ).toBe(true);
    expect(
      ProfessionalDashboard.safeParse({
        ...dashboard,
        counts: { profile_views_7d: -1, enquiries_7d: 0 },
      }).success,
    ).toBe(false);
  });

  it('keeps the professional status values in step with the self view', () => {
    const self = ProfessionalSelf.shape.verification_status.options;
    expect([...self].sort()).toEqual([...ProfessionalVerificationStatus.options].sort());
  });
});

describe('staff requests', () => {
  it('defaults the queue to pending, page 1, and bounds search', () => {
    expect(AdminVerificationQuery.parse({})).toEqual({ status: 'pending', page: 1 });
    expect(AdminVerificationQuery.safeParse({ q: 'a' }).success).toBe(false);
    expect(AdminVerificationQuery.safeParse({ status: 'withdrawn' }).success).toBe(false);
  });

  it('asks for a reason code and a note where the rules say (D-P7-11)', () => {
    expect(VerificationDecision.safeParse({ outcome: 'verified' }).success).toBe(true);
    expect(
      issues(VerificationDecision.safeParse({ outcome: 'verified', reason_code: 'other' })),
    ).toEqual(['not_for_verified']);
    expect(
      issues(
        VerificationDecision.safeParse({ outcome: 'rejected', reason_code: 'document_mismatch' }),
      ),
    ).toEqual(['note_required_for_rejected']);
    expect(
      VerificationDecision.safeParse({ outcome: 'needs_more', note: 'x'.repeat(1001) }).success,
    ).toBe(false);
    expect(
      issues(DocumentDecision.safeParse({ status: 'needs_more', reason_code: 'other' })),
    ).toEqual(['note_required_for_other']);
    expect(
      issues(DocumentDecision.safeParse({ status: 'accepted', reason_code: 'document_expired' })),
    ).toEqual(['not_for_accepted']);
    // The unmasked Aadhaar path is "Needs a new copy" with document_type_not_accepted only (D-P7-04).
    expect(
      DocumentDecision.safeParse({
        status: 'needs_more',
        reason_code: 'document_type_not_accepted',
        aadhaar_unmasked: true,
      }).success,
    ).toBe(true);
    expect(
      issues(
        DocumentDecision.safeParse({
          status: 'rejected',
          reason_code: 'document_type_not_accepted',
          aadhaar_unmasked: true,
        }),
      ),
    ).toEqual(['aadhaar_rule']);
    expect(
      issues(
        DocumentDecision.safeParse({
          status: 'needs_more',
          reason_code: 'document_unreadable',
          aadhaar_unmasked: true,
        }),
      ),
    ).toEqual(['aadhaar_rule']);
  });

  it('uses the ten 07 reason codes (MVP-D-073)', () => {
    expect(VerificationReasonCode.options).toHaveLength(10);
  });

  it('uses only error codes from the catalogue', () => {
    for (const code of [
      'MISSING_DOCUMENTS',
      'VERIFICATION_OPEN',
      'NO_OPEN_CASE',
      'DOCUMENT_NOT_REPLACEABLE',
      'FILE_NOT_READY',
      'COA_REQUIRED',
      'INVALID_STATE',
      'STAFF_ROLE_REQUIRED',
      'REASON_REQUIRED',
      'REASON_CODE_REQUIRED',
      'COA_CHECK_REQUIRED',
      'SELF_ACTION_NOT_ALLOWED',
      'DECISION_INCOMPLETE',
      'ACTION_NOT_APPLICABLE',
      'ROLE_REQUIRED',
    ] as const) {
      expect(ERROR_STATUS[code]).toBeGreaterThanOrEqual(400);
    }
  });
});

describe('settings shapes (D-P7-08)', () => {
  it('reads the FD-1 default and the old placeholder shape', () => {
    expect(
      VerificationRequirementsSetting.safeParse({
        version: 'fd1-default-1',
        is_placeholder: true,
        slots: [
          {
            slot: 'photo_id',
            required: 'always',
            documents: [{ doc_type: 'gov_photo_id', accepts_id_number: false }],
          },
        ],
        mime_allowed: ['image/jpeg'],
        max_photos_per_document: 2,
        references: { required: 2 },
        first_project: { required: true, min_attached_photos: 3 },
      }).success,
    ).toBe(true);
    expect(
      LegacyVerificationRequirementsSetting.safeParse({
        version: 'placeholder-1',
        documents: [{ doc_type: 'government_photo_id', required: true }],
        references_required: 2,
      }).success,
    ).toBe(true);
  });
});

describe('verification server events (13 §2.3, D-P7-35)', () => {
  const valid: Record<string, Record<string, unknown>> = {
    verification_submitted: {
      professional_id: ID,
      case_id: FILE,
      doc_types: ['gov_photo_id'],
      is_resubmission: false,
      category_id: FILE2,
      requires_registration: true,
    },
    verification_decided: {
      case_id: FILE,
      professional_id: ID,
      outcome: 'needs_more',
      reason_codes: ['document_unreadable'],
      docs_needing_action: 1,
      coa_checked: false,
      hours_since_submitted: 3,
    },
    professional_verified: {
      professional_id: ID,
      category_id: FILE2,
      locality_count: 2,
      is_first_verification: true,
      hours_since_submitted: 20,
    },
  };

  it('names the three events, their entity, actor and forwarding', () => {
    const names = SERVER_EVENT_NAMES.filter(
      (n) => n.startsWith('verification_') || n === 'professional_verified',
    );
    expect([...names].sort()).toEqual(Object.keys(valid).sort());
    expect(SERVER_EVENT_ENTITY.verification_submitted).toBe('case_id');
    expect(SERVER_EVENT_ENTITY.professional_verified).toBe('professional_id');
    expect(SERVER_EVENT_ACTOR.verification_submitted).toBe('user');
    expect(SERVER_EVENT_ACTOR.verification_decided).toBe('staff');
    expect(SERVER_EVENT_ACTOR.professional_verified).toBe('system');
    expect(SERVER_EVENTS_NEVER_FORWARDED.has('verification_decided')).toBe(true);
    for (const name of SERVER_EVENT_NAMES) expect(SERVER_EVENT_ACTOR[name]).toBeDefined();
  });

  it('carries ids, enums, counts and booleans only', () => {
    for (const [name, props] of Object.entries(valid)) {
      const schema = SERVER_EVENT_PROPS[name as keyof typeof SERVER_EVENT_PROPS];
      expect(schema.safeParse(props).success).toBe(true);
      expect(schema.safeParse({ ...props, note: 'blurred' }).success).toBe(false);
      for (const key of Object.keys(props)) {
        expect({
          name,
          key,
          ok: schema.safeParse({ ...props, [key]: 'Asha 07AABCU9603R1ZM' }).success,
        }).toEqual({ name, key, ok: false });
      }
    }
  });
});

describe('verification openapi', () => {
  it('registers the owner and staff operations with their security', () => {
    const paths = buildOpenApiDocument().paths ?? {};
    const owner = [
      ['get', '/verification/requirements'],
      ['post', '/professionals/me/verification'],
      ['post', '/professionals/me/verification/documents'],
      ['get', '/professionals/me/verification'],
      ['get', '/professionals/me/dashboard'],
    ] as const;
    const staff = [
      ['get', '/admin/verifications'],
      ['get', '/admin/verifications/{id}'],
      ['post', '/admin/verifications/{id}/reveal'],
      ['patch', '/admin/verifications/{id}/documents/{documentId}'],
      ['patch', '/admin/verifications/{id}/references/{index}'],
      ['post', '/admin/verifications/{id}/coa-check'],
      ['post', '/admin/verifications/{id}/decision'],
    ] as const;
    const check = (list: readonly (readonly [string, string])[], security: unknown) => {
      for (const [method, path] of list) {
        const op = (paths[path] as Record<string, { security?: unknown }> | undefined)?.[method];
        expect({ method, path, security: op?.security }).toEqual({ method, path, security });
      }
    };
    check(owner, [{ session: [] }]);
    check(staff, [{ staffSession: [] }]);
  });
});
