import type {
  AdminVerificationCase,
  AdminVerificationDocument,
  AdminVerificationReference,
} from '@tatva/contracts';

/**
 * A sample ADM-24 case for the web tests and the Playwright specs (fictional names from the
 * sheet; never rendered outside tests). `caseFixture()` is an Architect case with a photo ID
 * accepted, a GST certificate pending, one reference confirmed and one not yet called.
 */
export const fid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const CASE_ID = fid(901);
export const PHOTO_ID_DOC = fid(911);
export const GST_DOC = fid(912);

const staff = (name: string, at: string) => ({ name, at });

export function documentFixture(
  over: Partial<AdminVerificationDocument> = {},
): AdminVerificationDocument {
  return {
    id: GST_DOC,
    slot: 'business_proof',
    doc_type: 'gst_certificate',
    file_id: fid(922),
    back_file_id: null,
    file_state: 'ready',
    uploaded_at: '2026-10-02T11:22:00Z',
    has_id_number: true,
    id_number_last4: '01Z5',
    status: 'pending',
    reason_code: null,
    note: null,
    decided: null,
    replaced_at: null,
    ...over,
  };
}

export function referenceFixture(
  over: Partial<AdminVerificationReference> = {},
): AdminVerificationReference {
  return {
    index: 0,
    name: 'Sunita Rao',
    relation: 'Past client, Sector 56 villa',
    phone_last4: '4410',
    outcome: 'pending',
    outcome_note: null,
    needs_replacement: false,
    contacted: null,
    erased_at: null,
    ...over,
  };
}

export function caseFixture(over: Partial<AdminVerificationCase> = {}): AdminVerificationCase {
  return {
    id: CASE_ID,
    kind: 'initial',
    status: 'pending',
    requirements_version: 'fd1-default-1',
    requirements_is_placeholder: true,
    submitted_at: '2026-10-02T11:30:00Z',
    sla_due_at: '2026-10-03T11:30:00Z',
    sla_breached: false,
    decided: null,
    decision_reason_code: null,
    decision_note: null,
    decision_reason: null,
    professional: {
      id: fid(902),
      display_name: 'Studio Kanika Bhalla',
      business_name: 'Studio Kanika Bhalla',
      categories: [
        { id: fid(903), name: 'Architect', requires_coa: true },
        { id: fid(904), name: 'Interior Designer', requires_coa: false },
      ],
      primary_category_id: fid(903),
      localities: [
        { id: fid(905), name: 'Sushant Lok' },
        { id: fid(906), name: 'DLF Phase 2' },
        { id: fid(907), name: 'Golf Course Road' },
      ],
      years_experience: 12,
      gstin_last4: '01Z5',
      coa_registration_no: 'CA/2014/63317',
      portfolio_count: 4,
      verification_status: 'pending',
      deletion_requested_at: null,
      erase_after: null,
    },
    documents: [
      documentFixture({
        id: PHOTO_ID_DOC,
        slot: 'photo_id',
        doc_type: 'gov_photo_id',
        file_id: fid(921),
        back_file_id: fid(923),
        uploaded_at: '2026-10-02T11:19:00Z',
        has_id_number: false,
        id_number_last4: null,
        status: 'accepted',
        decided: staff('Priya Nair', '2026-10-03T06:14:00Z'),
      }),
      documentFixture(),
    ],
    references: [
      referenceFixture({
        outcome: 'confirmed',
        contacted: staff('Priya Nair', '2026-10-03T05:50:00Z'),
      }),
      referenceFixture({
        index: 1,
        name: 'Arvind Menon',
        relation: 'Past client, DLF Phase 2 apartment',
        phone_last4: '7723',
      }),
    ],
    coa: { required: true, result: null, checked_on: null, checked_by_name: null },
    possible_duplicates: [],
    previous_decisions: [],
    proposed_change: null,
    preview: {
      headline: null,
      bio: 'We design homes that stay cool and bright through a Gurugram summer.',
      cover_file_id: null,
      projects: [
        { id: fid(931), title: 'Courtyard villa, Sector 56', image_file_ids: [fid(941), fid(942)] },
        { id: fid(932), title: 'Builder floor, Sushant Lok', image_file_ids: [fid(943)] },
      ],
    },
    ...over,
  };
}

/** Every check passes: both documents accepted, both references confirmed, COA match. */
export function readyCase(over: Partial<AdminVerificationCase> = {}): AdminVerificationCase {
  const c = caseFixture();
  return {
    ...c,
    documents: c.documents.map((d) => ({
      ...d,
      status: 'accepted',
      decided: d.decided ?? staff('Priya Nair', '2026-10-03T06:18:00Z'),
    })),
    references: c.references.map((r) => ({
      ...r,
      outcome: 'confirmed',
      contacted: staff('Priya Nair', '2026-10-03T06:04:00Z'),
    })),
    coa: {
      required: true,
      result: 'match',
      checked_on: '2026-10-03',
      checked_by_name: 'Priya Nair',
    },
    ...over,
  };
}
