import { AADHAAR_UNMASKED_NOTE } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { WHY } from '@/components/verification/DecisionBar';
import { AdminApiError } from './admin-client';
import {
  acceptedEarlier,
  caseKind,
  checksSummary,
  colleagueLine,
  decidable,
  decidedFirst,
  decisionInput,
  deletionNotice,
  documentSub,
  duplicateNotice,
  headerLine,
  headerPill,
  placeholderNotice,
  previousDecisions,
  profileFacts,
  profileStrip,
  requestMoreItems,
  reReviewNotice,
  ruleMessage,
  savedDecision,
  sentBackNotice,
  verifyBody,
  verifySummary,
  viewerFacts,
} from './verification-case';
import {
  caseFixture,
  documentFixture,
  GST_DOC,
  PHOTO_ID_DOC,
  readyCase,
  referenceFixture,
} from './verification-case.fixture';

const NOW = Date.parse('2026-10-03T06:30:00Z');

describe('ADM-24 header', () => {
  it('reads category, kind, submitted and the wait, with one pill', () => {
    const c = caseFixture();
    expect(headerLine(c, NOW)).toBe(
      'Architect · Initial · submitted Fri 2 Oct 2026, 5:00 pm · waiting 19 h',
    );
    expect(headerPill(c)).toBe('pending');
    expect(headerPill({ ...c, sla_breached: true })).toBe('late');
    expect(headerPill({ ...c, status: 'verified' })).toBe('verified');
  });

  it('names the new copy on a case sent back and resubmitted, and drops the wait once decided', () => {
    const c = caseFixture({
      documents: [documentFixture({ replaced_at: '2026-10-03T00:30:00Z' })],
      submitted_at: '2026-10-03T00:30:00Z',
    });
    expect(caseKind(c)).toBe('Re-review');
    expect(headerLine(c, NOW)).toBe(
      'Architect · Re-review · new copy received Sat 3 Oct 2026, 6:00 am · waiting 6 h',
    );
    expect(headerLine({ ...caseFixture(), status: 'verified' }, NOW)).toBe(
      'Architect · Initial · submitted Fri 2 Oct 2026, 5:00 pm',
    );
  });
});

describe('ADM-24 profile', () => {
  it('lists the facts in the sheet order', () => {
    expect(profileFacts(caseFixture())).toEqual([
      { label: 'Display name', value: 'Studio Kanika Bhalla' },
      { label: 'Business name', value: 'Studio Kanika Bhalla' },
      { label: 'Main category', value: 'Architect' },
      { label: 'Additional categories', value: 'Interior Designer' },
      { label: 'Localities served', value: 'Sushant Lok, DLF Phase 2, Golf Course Road' },
      { label: 'Years of experience', value: '12' },
      { label: 'GSTIN', value: 'GSTIN ending 01Z5' },
      { label: 'COA registration number', value: 'CA/2014/63317' },
      { label: 'Portfolio', value: '2 published projects' },
    ]);
  });

  it('names the business proof number by its kind', () => {
    const c = caseFixture({
      documents: [documentFixture({ doc_type: 'udyam_registration', id_number_last4: '4567' })],
    });
    expect(profileFacts(c)).toContainEqual({
      label: 'Udyam number',
      value: 'Udyam number ending 4567',
    });
  });

  it('draws the 1024 summary strip', () => {
    expect(profileStrip(caseFixture())).toBe(
      'Architect · Sushant Lok, DLF Phase 2, Golf Course Road · 12 years · GSTIN ending 01Z5 · COA CA/2014/63317',
    );
  });

  it("lists earlier decisions, never the case's own", () => {
    const c = caseFixture({
      status: 'verified',
      decided: { name: 'Priya Nair', at: '2026-10-03T07:12:00Z' },
      previous_decisions: [
        { kind: 'needs_more', at: '2026-10-01T04:30:00Z', by_name: 'Meera Nair', reason_code: 'x' },
        { kind: 'verified', at: '2026-10-03T07:12:00Z', by_name: 'Priya Nair', reason_code: null },
      ],
    });
    expect(previousDecisions(c)).toEqual(['Thu 1 Oct 2026 · Needs more · Meera Nair']);
  });
});

describe('ADM-24 documents', () => {
  it('writes each row line: number, file state, replaced, accepted earlier, decided', () => {
    const c = caseFixture();
    expect(documentSub(c, c.documents[0]!)).toBe('ID number not collected');
    expect(documentSub(c, c.documents[1]!)).toBe('GSTIN ending 01Z5');
    expect(documentSub(c, documentFixture({ file_state: 'scanning' }))).toBe(
      'GSTIN ending 01Z5 · Checking file',
    );
    expect(documentSub(c, documentFixture({ file_state: 'blocked' }))).toBe(
      'GSTIN ending 01Z5 · Blocked',
    );
    expect(
      documentSub(
        c,
        documentFixture({
          doc_type: 'udyam_registration',
          id_number_last4: '4567',
          replaced_at: '2026-10-03T00:30:00Z',
        }),
      ),
    ).toBe('Udyam number ending 4567 · replaced Sat 3 Oct 2026');
    const decided = readyCase({ status: 'verified' });
    expect(documentSub(decided, decided.documents[0]!)).toBe(
      'Priya Nair · Sat 3 Oct 2026, 11:44 am',
    );
    expect(documentSub(decided, decided.documents[1]!)).toBe(
      'GSTIN ending 01Z5 · Priya Nair · Sat 3 Oct 2026, 11:48 am',
    );
  });

  it('does not ask again for a document accepted at an earlier round', () => {
    const c = caseFixture({ submitted_at: '2026-10-03T00:30:00Z' });
    expect(acceptedEarlier(c, c.documents[0]!)).toBe(false);
    const earlier = {
      ...c,
      documents: [
        { ...c.documents[0]!, decided: { name: 'Meera Nair', at: '2026-10-01T04:00:00Z' } },
      ],
    };
    expect(acceptedEarlier(earlier, earlier.documents[0]!)).toBe(true);
    expect(documentSub(earlier, earlier.documents[0]!)).toBe('Accepted on Thu 1 Oct 2026');
    expect(decidable(earlier, earlier.documents[0]!)).toBe(false);
    expect(decidable({ ...c, status: 'verified' }, c.documents[1]!)).toBe(false);
  });

  it('writes the viewer facts row', () => {
    const c = caseFixture();
    expect(viewerFacts(c.documents[1]!)).toBe(
      'Type: GST certificate · GSTIN ending 01Z5 · uploaded Fri 2 Oct 2026, 4:52 pm · file check: clean',
    );
    expect(viewerFacts(c.documents[0]!)).toBe(
      'Type: Government photo ID · ID number not collected · uploaded Fri 2 Oct 2026, 4:49 pm · file check: clean',
    );
  });

  it('shows a saved decision again, with the Aadhaar and blocked presets', () => {
    expect(savedDecision(documentFixture())).toBeNull();
    expect(
      savedDecision(
        documentFixture({
          status: 'needs_more',
          reason_code: 'document_type_not_accepted',
          note: AADHAAR_UNMASKED_NOTE,
        }),
      ),
    ).toEqual({ outcome: 'needs_more', choice: 'aadhaar_unmasked', note: AADHAAR_UNMASKED_NOTE });
    expect(
      savedDecision(
        documentFixture({
          status: 'needs_more',
          reason_code: 'other',
          note: 'We could not open this file. Upload it again.',
        }),
      )?.choice,
    ).toBe('file_blocked');
  });
});

describe('ADM-24 decision', () => {
  it('maps the case to the bar rules', () => {
    const input = decisionInput(caseFixture());
    expect(input.documents).toEqual([
      { status: 'accepted', scanning: false },
      { status: 'pending', scanning: false },
    ]);
    expect(input.references).toEqual([{ outcome: 'confirmed' }, { outcome: 'pending' }]);
    expect(input.coa).toEqual({ required: true, result: null, checked_on: null });
  });

  it('summarises a ready case for Verify, and the re-review consequence', () => {
    expect(verifySummary(readyCase())).toEqual([
      'Photo ID: accepted',
      'GST certificate: accepted',
      'References: 2 confirmed',
      'COA: match, checked Sat 3 Oct 2026',
    ]);
    expect(verifyBody(readyCase())).toBeUndefined();
    expect(
      verifyBody(
        readyCase({
          kind: 're_review',
          proposed_change: { field: 'business_name', from: 'A', to: 'B' },
        }),
      ),
    ).toBe('The new business name replaces the public value. They will be notified.');
  });

  it('lists every flagged item with the sentence the professional reads', () => {
    const c = caseFixture({
      documents: [
        documentFixture({ status: 'needs_more', reason_code: 'document_unreadable' }),
        documentFixture({
          id: PHOTO_ID_DOC,
          doc_type: 'gov_photo_id',
          status: 'rejected',
          reason_code: 'other',
          note: 'Edited figures.',
        }),
      ],
      references: [
        referenceFixture({ outcome: 'unreachable' }),
        referenceFixture({ index: 1, outcome: 'not_confirmed' }),
      ],
    });
    expect(requestMoreItems(c)).toEqual([
      {
        label: 'GST certificate',
        sentence:
          'We could not read this document. Upload a clear photo or PDF showing all four corners.',
      },
      { label: 'Government photo ID', sentence: 'Edited figures.' },
      {
        label: 'Reference 1',
        sentence:
          'We could not reach one of your references. Check the number or give another reference.',
      },
      { label: 'Reference 2', sentence: expect.any(String) as string },
    ]);
  });

  it('reads a colleague decision and the rules a 422 names', () => {
    const err = new AdminApiError(
      'INVALID_STATE',
      {
        reason: 'already_decided',
        status: 'verified',
        decided_by: 'Meera Nair',
        decided_at: '2026-10-03T07:12:00Z',
      },
      'r',
      409,
    );
    const first = decidedFirst(err)!;
    expect(colleagueLine(first)).toBe('This case was already decided by Meera Nair at 12:42 pm.');
    expect(decidedFirst(new AdminApiError('INVALID_STATE', {}, 'r', 409))).toBeNull();
    expect(ruleMessage(new AdminApiError('COA_CHECK_REQUIRED', {}, 'r', 422))).toBe(WHY.coa);
    expect(
      ruleMessage(
        new AdminApiError('DECISION_INCOMPLETE', { rules: ['references_not_confirmed'] }, 'r', 422),
      ),
    ).toBe(WHY.references);
    expect(ruleMessage(new AdminApiError('INTERNAL_ERROR', {}, 'r', 500))).toBeNull();
  });
});

describe('ADM-24 notices', () => {
  it('words the placeholder, send-back, re-review, duplicate and deletion lines', () => {
    expect(placeholderNotice(caseFixture())).toBe(
      'Interim document standard (fd1-default-1). Real verifications wait for the approved standard.',
    );
    const back = caseFixture({
      documents: [documentFixture({ replaced_at: '2026-10-03T00:30:00Z' })],
      previous_decisions: [
        { kind: 'needs_more', at: '2026-10-01T04:30:00Z', by_name: 'Meera Nair', reason_code: 'x' },
      ],
    });
    expect(sentBackNotice(back)).toBe(
      'Sent back on Thu 1 Oct 2026 by Meera Nair. 1 document was replaced.',
    );
    expect(sentBackNotice(caseFixture())).toBeNull();
    expect(
      reReviewNotice(
        caseFixture({
          kind: 're_review',
          proposed_change: { field: 'business_name', from: 'A', to: 'B' },
          professional: { ...caseFixture().professional, display_name: 'Imran Qureshi' },
        }),
      ),
    ).toBe(
      'Re-review of a changed detail. Imran Qureshi stays verified and public with the current value while this waits.',
    );
    expect(duplicateNotice(caseFixture({ possible_duplicates: [{ matched_on: 'gstin' }] }))).toBe(
      'Another professional account has the same GSTIN. Check before you decide.',
    );
    expect(
      deletionNotice(
        caseFixture({
          professional: {
            ...caseFixture().professional,
            deletion_requested_at: '2026-10-02T06:00:00Z',
            erase_after: '2026-10-16T06:00:00Z',
          },
        }),
      ),
    ).toBe(
      'Studio Kanika Bhalla asked to delete their account on Fri 2 Oct 2026. Deciding is still possible; the profile will be erased on Fri 16 Oct 2026.',
    );
  });

  it('summarises checks for the stacked layout', () => {
    expect(checksSummary(caseFixture())).toEqual([
      { label: 'References', value: '1 of 2 confirmed' },
      { label: 'Council of Architecture', value: 'Check not recorded' },
    ]);
    expect(GST_DOC).toBeTruthy();
  });
});
