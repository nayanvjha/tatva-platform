import { describe, expect, it } from 'vitest';
import { p01Requirements, requirementsStandard, type RequirementsStandard } from './requirements';
import {
  decisionBlockers,
  type DecisionFacts,
  decisionNeedsReasonCode,
  decisionReasonLevel,
  erasesReferenceContacts,
  evaluateSubmission,
  nothingMissing,
  referenceNeedsReplacement,
  type SubmissionFacts,
} from './rules';

/** The seeded FD-1 default (seed 005), as the setting stores it. */
const FD1 = {
  version: 'fd1-default-1',
  is_placeholder: true,
  slots: [
    {
      slot: 'photo_id',
      required: 'always',
      documents: [{ doc_type: 'gov_photo_id', accepts_id_number: false }],
    },
    {
      slot: 'business_proof',
      required: 'when_business_name',
      documents: [
        { doc_type: 'gst_certificate', accepts_id_number: true, id_number_rule: 'gstin' },
        { doc_type: 'trade_licence', accepts_id_number: true, id_number_rule: 'trade_licence' },
        { doc_type: 'udyam_registration', accepts_id_number: true, id_number_rule: 'udyam' },
      ],
    },
  ],
  mime_allowed: ['image/jpeg', 'image/png', 'image/webp'],
  max_photos_per_document: 2,
  references: { required: 2 },
  first_project: { required: true, min_attached_photos: 3 },
} as const;

const PLACEHOLDER = {
  version: 'placeholder-1',
  documents: [
    { doc_type: 'government_photo_id', required: true },
    { doc_type: 'business_proof', one_of: ['gst', 'trade_licence', 'udyam'], required: true },
  ],
  references_required: 2,
};

const fd1: RequirementsStandard = requirementsStandard(structuredClone(FD1) as never);

describe('requirements standard (D-P7-05, D-P7-08)', () => {
  it('reads the FD-1 default as slots', () => {
    expect(fd1).toEqual({
      version: 'fd1-default-1',
      isPlaceholder: true,
      slots: [
        {
          slot: 'photo_id',
          required: 'always',
          documents: [{ docType: 'gov_photo_id', acceptsIdNumber: false, idNumberRule: null }],
        },
        {
          slot: 'business_proof',
          required: 'when_business_name',
          documents: [
            { docType: 'gst_certificate', acceptsIdNumber: true, idNumberRule: 'gstin' },
            { docType: 'trade_licence', acceptsIdNumber: true, idNumberRule: 'trade_licence' },
            { docType: 'udyam_registration', acceptsIdNumber: true, idNumberRule: 'udyam' },
          ],
        },
      ],
      mimeAllowed: ['image/jpeg', 'image/png', 'image/webp'],
      maxPhotosPerDocument: 2,
      referencesRequired: 2,
      firstProject: { required: true, minAttachedPhotos: 3 },
    });
  });

  it('turns the old placeholder into the same slots, with business proof always required', () => {
    const legacy = requirementsStandard(PLACEHOLDER);
    expect(legacy.version).toBe('placeholder-1');
    expect(
      legacy.slots.map((s) => [s.slot, s.required, s.documents.map((d) => d.docType)]),
    ).toEqual([
      ['photo_id', 'always', ['gov_photo_id']],
      ['business_proof', 'always', ['gst_certificate', 'trade_licence', 'udyam_registration']],
    ]);
    expect(legacy.referencesRequired).toBe(2);
  });

  it('keeps the P-01 answer in the shape the app reads, from either setting', () => {
    expect(p01Requirements(fd1, 3)).toEqual({
      documents: [
        { doc_type: 'government_photo_id', required: true },
        { doc_type: 'business_proof', one_of: ['gst', 'trade_licence', 'udyam'], required: false },
      ],
      references_required: 2,
      min_portfolio_images: 3,
    });
    expect(p01Requirements(requirementsStandard(PLACEHOLDER), 3).documents).toEqual(
      PLACEHOLDER.documents,
    );
  });
});

describe('submission requirements (D-P7-05)', () => {
  const ready: SubmissionFacts = {
    standard: fd1,
    businessName: 'Rao Interiors',
    documents: [
      { slot: 'photo_id', docType: 'gov_photo_id', hasIdNumber: false, hasBackPhoto: true },
      {
        slot: 'business_proof',
        docType: 'gst_certificate',
        hasIdNumber: true,
        hasBackPhoto: false,
      },
    ],
    referencesCount: 2,
    firstProject: { state: 'draft', attachedPhotos: 3 },
    coaRequired: false,
    coaNumberOnProfile: false,
  };

  it('passes a complete submission; a draft first project with 3 photos counts (D-P6-39)', () => {
    const r = evaluateSubmission(ready);
    expect(r.problems).toEqual([]);
    expect(nothingMissing(r.missing)).toBe(true);
    expect(r.coaMissing).toBe(false);
  });

  it('asks for business proof only when a business name is shown', () => {
    const photoOnly = { ...ready, documents: [ready.documents[0]!] };
    expect(evaluateSubmission({ ...photoOnly, businessName: null }).missing.slots).toEqual([]);
    expect(evaluateSubmission({ ...photoOnly, businessName: '  ' }).missing.slots).toEqual([]);
    expect(evaluateSubmission(photoOnly).missing.slots).toEqual(['business_proof']);
  });

  it('names every missing item together: slots, references and the first project', () => {
    const r = evaluateSubmission({
      ...ready,
      documents: [],
      referencesCount: 1,
      firstProject: { state: 'published', attachedPhotos: 2 },
    });
    expect(r.missing).toEqual({
      slots: ['photo_id', 'business_proof'],
      references_missing: 1,
      first_project: true,
    });
    expect(
      evaluateSubmission({ ...ready, firstProject: { state: 'none', attachedPhotos: 0 } }).missing
        .first_project,
    ).toBe(true);
  });

  it('flags documents that do not fit the standard', () => {
    const r = evaluateSubmission({
      ...ready,
      documents: [
        { slot: 'licence', docType: 'gov_photo_id', hasIdNumber: false, hasBackPhoto: false },
        { slot: 'photo_id', docType: 'gst_certificate', hasIdNumber: false, hasBackPhoto: false },
        { slot: 'photo_id', docType: 'gov_photo_id', hasIdNumber: true, hasBackPhoto: false },
        {
          slot: 'business_proof',
          docType: 'udyam_registration',
          hasIdNumber: false,
          hasBackPhoto: false,
        },
      ],
    });
    expect(r.problems).toEqual([
      { index: 0, rule: 'unknown_slot' },
      { index: 1, rule: 'doc_type_not_in_slot' },
      { index: 2, rule: 'id_number_not_accepted' },
      { index: 3, rule: 'id_number_required' },
    ]);
    const onePhoto = { ...fd1, maxPhotosPerDocument: 1 };
    expect(evaluateSubmission({ ...ready, standard: onePhoto }).problems).toEqual([
      { index: 0, rule: 'too_many_photos' },
    ]);
  });

  it('needs a COA number on the profile for an Architect', () => {
    expect(evaluateSubmission({ ...ready, coaRequired: true }).coaMissing).toBe(true);
    expect(
      evaluateSubmission({ ...ready, coaRequired: true, coaNumberOnProfile: true }).coaMissing,
    ).toBe(false);
  });
});

describe('decision rules (D-P7-11, SRS D-14-3, D-14-4)', () => {
  const allGood: DecisionFacts = {
    kind: 'initial',
    documents: [
      { status: 'accepted', fileState: 'ready' },
      { status: 'accepted', fileState: 'ready' },
    ],
    references: [{ outcome: 'confirmed' }, { outcome: 'confirmed' }],
    referencesRequired: 2,
    coaRequired: false,
    coaResult: null,
  };

  it('verifies only when every item passes', () => {
    expect(decisionBlockers('verified', allGood)).toEqual([]);
    expect(
      decisionBlockers('verified', {
        ...allGood,
        documents: [{ status: 'pending', fileState: 'scanning' }],
        references: [{ outcome: 'confirmed' }, { outcome: 'unreachable' }],
        coaRequired: true,
        coaResult: 'name_mismatch',
      }),
    ).toEqual([
      'documents_not_accepted',
      'files_scanning',
      'references_not_confirmed',
      'coa_not_matched',
    ]);
    expect(
      decisionBlockers('verified', { ...allGood, references: [{ outcome: 'confirmed' }] }),
    ).toEqual(['references_not_confirmed']);
    expect(
      decisionBlockers('verified', { ...allGood, coaRequired: true, coaResult: 'match' }),
    ).toEqual([]);
  });

  it('verifies a re-review without references', () => {
    expect(decisionBlockers('verified', { ...allGood, kind: 're_review', references: [] })).toEqual(
      [],
    );
  });

  it('asks for more only when something is sent back', () => {
    expect(decisionBlockers('needs_more', allGood)).toEqual(['nothing_sent_back']);
    // A re-review has no items to flag: its reason code and note say what to change (D-P7-72).
    expect(
      decisionBlockers('needs_more', {
        ...allGood,
        kind: 're_review',
        documents: [],
        references: [],
      }),
    ).toEqual([]);
    expect(
      decisionBlockers('needs_more', {
        ...allGood,
        documents: [{ status: 'needs_more', fileState: 'ready' }],
      }),
    ).toEqual([]);
    for (const outcome of ['unreachable', 'not_confirmed'] as const) {
      expect(
        decisionBlockers('needs_more', {
          ...allGood,
          references: [{ outcome: 'confirmed' }, { outcome }],
        }),
      ).toEqual([]);
    }
  });

  it('rejects with no item rule; reason code and C2 reason come with the request', () => {
    expect(decisionBlockers('rejected', { ...allGood, documents: [] })).toEqual([]);
    expect(decisionNeedsReasonCode('rejected')).toBe(true);
    expect(decisionNeedsReasonCode('needs_more')).toBe(true);
    expect(decisionNeedsReasonCode('verified')).toBe(false);
    expect(decisionReasonLevel('rejected')).toBe('C2');
    expect(decisionReasonLevel('verified')).toBe('C1');
    expect(decisionReasonLevel('needs_more')).toBe('C1');
  });

  it('erases reference contacts only at a final decision; a confirmed reference survives a send-back', () => {
    expect(erasesReferenceContacts('verified')).toBe(true);
    expect(erasesReferenceContacts('rejected')).toBe(true);
    expect(erasesReferenceContacts('needs_more')).toBe(false);
    expect(referenceNeedsReplacement('confirmed')).toBe(false);
    expect(referenceNeedsReplacement('pending')).toBe(false);
    expect(referenceNeedsReplacement('unreachable')).toBe(true);
    expect(referenceNeedsReplacement('not_confirmed')).toBe(true);
  });
});
