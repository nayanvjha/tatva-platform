import { AADHAAR_UNMASKED_NOTE, DocumentDecision } from '@tatva/contracts';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AdminApiError } from '@/lib/admin-client';
import { AccessReasonDialog, formatRevealed, revealProblem, RevealControl } from './AccessReason';
import { ageText, ageTooltip, isLate } from './age';
import { CoaCheckGroup, coaSavedLine, todayIst } from './CoaCheckGroup';
import {
  accessReasonText,
  BLOCKED_NOTE,
  documentDecisionRequest,
  documentReasons,
  numberLine,
  professionalSentence,
  REASON_LABEL,
} from './copy';
import {
  DecidedBar,
  decidedLine,
  DecisionBar,
  decisionSummary,
  WHY,
  type DecisionInput,
} from './DecisionBar';
import { RejectDialog, RequestMoreDialog, VerifyDialog } from './DecisionDialogs';
import { DocumentDecisionControl, savedLine } from './DocumentDecisionControl';
import {
  DocumentViewer,
  stepZoom,
  turn,
  ZOOM_MAX,
  ZOOM_MIN,
  type ViewerState,
} from './DocumentViewer';
import { AgeCell, Comparison, LatePill, ProfessionalCell } from './Parts';
import { outcomeLine, ReferenceOutcomeControl, type ReferenceView } from './ReferenceOutcome';

const html = (ui: ReactElement) => renderToStaticMarkup(ui);
const noop = () => undefined;
const text = (ui: ReactElement) =>
  html(ui)
    .replace(/<[^>]+>/g, '|')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'");

describe('Age and the 24-hour mark (ADM-03 age specimens)', () => {
  it.each([
    [0, '0 min'],
    [42 * 60, '42 min'],
    [3599, '59 min'],
    [3600, '1 h'],
    [19 * 3600, '19 h'],
    [48 * 3600 - 1, '47 h'],
    [48 * 3600, '2 d 0 h'],
    [76 * 3600 + 59 * 60, '3 d 4 h'],
  ])('%i seconds reads "%s"', (s, out) => expect(ageText(s)).toBe(out));

  it('late only past 24 hours; the tooltip names the submission or the new copy', () => {
    expect(isLate(24 * 3600)).toBe(false);
    expect(isLate(24 * 3600 + 1)).toBe(true);
    expect(ageTooltip('2026-10-01T23:30:00Z', null)).toBe('Submitted Fri 2 Oct 2026, 5:00 am');
    expect(ageTooltip('2026-10-01T23:30:00Z', '2026-10-03T00:30:00Z')).toBe(
      'New copy received Sat 3 Oct 2026, 6:00 am',
    );
  });

  it('the age cell is focusable and described by its tooltip', () => {
    const out = html(<AgeCell seconds={31 * 3600} submittedAt="2026-10-01T23:30:00Z" />);
    expect(out).toContain('tabindex="0"');
    expect(out).toContain('role="tooltip"');
    const id = /aria-describedby="([^"]+)"/.exec(out)?.[1];
    expect(out).toContain(`id="${id}"`);
    expect(text(<AgeCell seconds={31 * 3600} submittedAt="2026-10-01T23:30:00Z" />)).toContain(
      '31 h|',
    );
    expect(text(<LatePill />)).toContain('Past 24 h');
  });

  it('the professional cell: the name link with a Tag, then the business line', () => {
    const out = text(
      <ProfessionalCell
        name="Sample one"
        href="/verifications/1"
        business="Sample Works"
        tags={['Possible duplicate']}
      />,
    );
    expect(out).toMatch(/Sample one\|.*Possible duplicate\|.*Sample Works/);
    expect(html(<ProfessionalCell name="Sample one" href="/verifications/1" />)).toContain(
      'href="/verifications/1"',
    );
  });
});

describe('Reason mapping (D-P7-31, D-P7-34)', () => {
  it('the professional sentence per choice, with the accepted list on a business proof', () => {
    expect(professionalSentence('document_unreadable', 'gst_certificate')).toBe(
      'We could not read this document. Upload a clear photo or PDF showing all four corners.',
    );
    expect(professionalSentence('document_type_not_accepted', 'gst_certificate')).toBe(
      'This is not one of the accepted documents for this step. Accepted: GST certificate, trade licence or Udyam registration.',
    );
    expect(professionalSentence('document_type_not_accepted', 'gov_photo_id')).toBe(
      'This is not one of the accepted documents for this step.',
    );
    expect(professionalSentence('aadhaar_unmasked', 'gov_photo_id')).toBe(AADHAAR_UNMASKED_NOTE);
    expect(professionalSentence('file_blocked', 'gst_certificate')).toBe(BLOCKED_NOTE);
    expect(professionalSentence('other', 'gst_certificate')).toBeNull();
  });

  it('reason lists: Aadhaar first on the photo ID, only the preset on a blocked file', () => {
    expect(documentReasons('gov_photo_id', 'ready').first).toEqual(['aadhaar_unmasked']);
    expect(documentReasons('gst_certificate', 'ready').first).toEqual([]);
    expect(documentReasons('gst_certificate', 'ready').rest.map((r) => REASON_LABEL[r])).toEqual([
      'Unreadable',
      'Part missing',
      'Expired',
      'Details do not match the profile',
      'Not an accepted document',
      'Other',
    ]);
    expect(documentReasons('gst_certificate', 'blocked')).toEqual({
      first: [],
      rest: ['file_blocked'],
    });
  });

  it('builds a valid route 9 body and the recorded reason', () => {
    const cases = [
      documentDecisionRequest('accepted', null, ''),
      documentDecisionRequest('needs_more', 'document_unreadable', '  Lower half in shadow. '),
      documentDecisionRequest('rejected', 'other', 'Does not look original.'),
      documentDecisionRequest('needs_more', 'aadhaar_unmasked', ''),
      documentDecisionRequest('needs_more', 'file_blocked', ''),
    ];
    expect(cases.map((c) => c.reason)).toEqual([
      'Accepted',
      'Needs a new copy: Unreadable',
      'Not accepted: Other',
      'Needs a new copy: Aadhaar not masked',
      'Needs a new copy: File could not be opened',
    ]);
    for (const c of cases) expect(DocumentDecision.safeParse(c.body).success).toBe(true);
    expect(cases[1]!.body).toEqual({
      status: 'needs_more',
      reason_code: 'document_unreadable',
      note: 'Lower half in shadow.',
    });
    expect(cases[3]!.body).toEqual({
      status: 'needs_more',
      reason_code: 'document_type_not_accepted',
      aadhaar_unmasked: true,
      note: AADHAAR_UNMASKED_NOTE,
    });
    expect(cases[4]!.body).toMatchObject({ reason_code: 'other', note: BLOCKED_NOTE });
  });

  it('number lines and the access reason text', () => {
    expect(numberLine('gov_photo_id', null)).toBe('ID number not collected');
    expect(numberLine('gst_certificate', '01Z5')).toBe('GSTIN ending 01Z5');
    expect(numberLine('udyam_registration', '4567')).toBe('Udyam number ending 4567');
    expect(numberLine('trade_licence', '8821')).toBe('Trade licence number ending 8821');
    expect(accessReasonText('Verification review', ' ')).toBe('Verification review');
    expect(accessReasonText('Incident', 'INC-204')).toBe('Incident: INC-204');
  });
});

describe('Decision bar (ADM-24 "Decision bar, every state")', () => {
  const BASE: DecisionInput = {
    kind: 'initial',
    documents: [
      { status: 'accepted', scanning: false },
      { status: 'accepted', scanning: false },
    ],
    references: [{ outcome: 'confirmed' }, { outcome: 'confirmed' }],
    coa: { required: true, result: 'match', checked_on: '2026-10-03' },
  };

  it('every rule met', () => {
    expect(decisionSummary(BASE)).toEqual({
      status:
        '2 of 2 documents accepted · 2 of 2 references confirmed · COA: match, checked Sat 3 Oct 2026',
      why: null,
      canVerify: true,
      canRequest: false,
    });
  });

  it('request more available, and each disabled reason in order', () => {
    const more = decisionSummary({
      ...BASE,
      documents: [BASE.documents[0]!, { status: 'needs_more', scanning: false }],
      references: [{ outcome: 'confirmed' }, { outcome: 'unreachable' }],
      coa: { required: false, result: null, checked_on: null },
    });
    expect(more.status).toBe(
      '1 of 2 documents accepted, 1 needs a new copy · 1 of 2 references confirmed, 1 could not be reached',
    );
    expect(more).toMatchObject({ why: WHY.documents, canVerify: false, canRequest: true });
    expect(
      decisionSummary({ ...BASE, references: [{ outcome: 'confirmed' }, { outcome: 'pending' }] })
        .why,
    ).toBe('Record both references before you verify.');
    const coa = decisionSummary({
      ...BASE,
      coa: { required: true, result: null, checked_on: null },
    });
    expect(coa.status).toBe(
      '2 of 2 documents accepted · 2 of 2 references confirmed · COA check not recorded',
    );
    expect(coa.why).toBe('Record a COA match before you verify an architect.');
    const scan = decisionSummary({
      ...BASE,
      documents: [BASE.documents[0]!, { status: 'pending', scanning: true }],
    });
    expect(scan.status).toBe('1 of 2 documents accepted · 1 file still being checked');
    expect(scan).toMatchObject({ why: 'Wait for the file check to finish.', canRequest: false });
    expect(decisionSummary({ ...BASE, kind: 're_review' }).canRequest).toBe(true);
  });

  it('a polite status line and three buttons; disabled ones stay reachable', () => {
    const out = html(
      <DecisionBar
        summary={decisionSummary({
          ...BASE,
          coa: { required: true, result: null, checked_on: null },
        })}
        onRequestMore={noop}
        onVerify={noop}
        onReject={noop}
      />,
    );
    expect(out).toContain('aria-label="Decision"');
    expect(out).toContain('role="status"');
    expect(
      out.match(
        /<button[^>]*aria-disabled="true"[^>]*>(?:(?!<\/button>).)*?(Request more|Verify)</g,
      ),
    ).toHaveLength(2);
    expect(
      text(
        <DecisionBar
          summary={decisionSummary(BASE)}
          saving="Verifying"
          onRequestMore={noop}
          onVerify={noop}
          onReject={noop}
        />,
      ),
    ).toContain('Saving the decision');
  });

  it('after a decision: who and when, Back to queue and Next case', () => {
    expect(decidedLine('verified', 'Priya Nair', '2026-10-03T07:12:00Z')).toBe(
      'Verified by Priya Nair, Sat 3 Oct 2026, 12:42 pm',
    );
    const out = text(
      <DecidedBar line="Rejected by Priya Nair" queueHref="/verifications" nextHref={null} />,
    );
    expect(out).toContain('Back to queue');
    expect(out).not.toContain('Next case');
  });
});

describe('Document viewer (prompt 35.1)', () => {
  const DOC = {
    id: 'd2',
    title: 'Business proof: GST certificate',
    tag: 'Replaced Sat 3 Oct 2026',
    facts:
      'Type: GST certificate · GSTIN ending 01Z5 · uploaded Fri 2 Oct 2026, 4:52 pm · file check: clean',
  };
  const viewer = (state: ViewerState, index = 1) =>
    html(
      <DocumentViewer
        document={DOC}
        state={state}
        position={{ index, total: 2 }}
        onPrevious={noop}
        onNext={noop}
        onReload={noop}
        onRetry={noop}
        onGiveReason={noop}
      />,
    );

  it('zoom steps of 25 between 50 and 400; rotate a quarter turn', () => {
    expect(stepZoom(100, 1)).toBe(125);
    expect(stepZoom(ZOOM_MAX, 1)).toBe(ZOOM_MAX);
    expect(stepZoom(ZOOM_MIN, -1)).toBe(ZOOM_MIN);
    expect(turn(270)).toBe(0);
  });

  it('image: named controls, the counter, the Tag, the recorded-view notice and facts', () => {
    const out = viewer('image');
    for (const name of [
      'Previous document',
      'Next document',
      'Zoom out',
      'Zoom in',
      'Fit',
      'Rotate 90 degrees clockwise',
      'Open full size',
    ]) {
      expect(out).toContain(`aria-label="${name}"`);
    }
    const t = text(
      <DocumentViewer
        document={DOC}
        state="image"
        position={{ index: 1, total: 2 }}
        onPrevious={noop}
        onNext={noop}
      />,
    );
    expect(t).toContain('2 of 2');
    expect(t).toContain('Replaced Sat 3 Oct 2026');
    expect(t).toContain('100%');
    expect(t).toContain('Each time you open a document it is recorded with your name and reason.');
    expect(t).toContain(DOC.facts);
    expect(out).toMatch(/aria-label="Next document" aria-disabled="true"/);
    expect(viewer('image', 0)).toMatch(/aria-label="Previous document" aria-disabled="true"/);
  });

  it.each([
    ['loading', 'Opening secure document', false, false],
    [
      'scanning',
      'This document is still being scanned. Decisions unlock when the scan finishes.',
      false,
      true,
    ],
    [
      'blocked',
      "This file failed the malware scan and can't be opened. Mark it as needing a new copy.",
      false,
      true,
    ],
    ['expired', 'The secure link expired. Reload the document.', true, true],
    ['failed', "We couldn't open this document. Try again.", false, true],
    ['unsupported', "This file can't be displayed. Ask for a new copy.", false, true],
    ['offline', "You're offline. Documents can't be opened until you reconnect.", false, true],
    [
      'reason',
      'This case was opened more than 30 minutes ago. Give the access reason again to open the next document.',
      true,
      true,
    ],
  ] as const)('%s: its message, controls disabled, notice %s', (state, message, notice, facts) => {
    const out = viewer(state);
    const t = out.replace(/&#x27;/g, "'");
    expect(t).toContain(message);
    expect(out).toMatch(/aria-label="Zoom in" aria-disabled="true"/);
    expect(t.includes('recorded with your name and reason')).toBe(notice);
    expect(t.includes('file check: clean')).toBe(facts);
  });

  it('actions inside messages: Reload, Try again, Give reason', () => {
    expect(viewer('expired')).toContain('>Reload<');
    expect(viewer('failed')).toContain('>Try again<');
    expect(viewer('reason')).toContain('>Give reason<');
  });

  it('nothing selected: "Documents", 0 of 2, previous and next disabled', () => {
    const out = viewer('none');
    expect(out).toContain('Select a document to view it.');
    expect(out).toContain('0 of 2');
    expect(out).toMatch(/aria-label="Previous document" aria-disabled="true"/);
  });

  it('a second photo adds the page control', () => {
    const out = html(
      <DocumentViewer
        document={DOC}
        state="image"
        position={{ index: 0, total: 2 }}
        photo={{ index: 0, total: 2, onPrevious: noop, onNext: noop }}
        onPrevious={noop}
        onNext={noop}
      />,
    );
    expect(out).toContain('Page 1 of 2');
    expect(out).toContain('aria-label="Next page"');
  });
});

describe('Per-document decision control (prompt 35.2)', () => {
  const ctl = (
    fileState: 'ready' | 'scanning' | 'blocked',
    docType: 'gst_certificate' | 'gov_photo_id' = 'gst_certificate',
  ) =>
    html(
      <DocumentDecisionControl
        name="Business proof: GST certificate"
        docType={docType}
        fileState={fileState}
        onSave={() => Promise.resolve('11:48 am')}
      />,
    );

  it('untouched: three outcomes with their meanings and Save', () => {
    const t = text(
      <DocumentDecisionControl
        name="Photo ID"
        docType="gov_photo_id"
        fileState="ready"
        onSave={() => Promise.resolve('')}
      />,
    );
    expect(t).toContain('Accept|');
    expect(t).toContain('This document is fine.');
    expect(t).toContain('Fixable. The professional is asked to replace it.');
    expect(t).toContain('Not fixable. Counts against the application.');
    expect(t).toContain('Save');
    expect(ctl('ready')).toContain('aria-label="Business proof: GST certificate decision"');
  });

  it('blocked file: only "Needs a new copy", the locked preset, the quote and the fixed note', () => {
    const out = ctl('blocked');
    expect((out.match(/type="radio" disabled=""/g) ?? []).length).toBe(2);
    expect(out).toContain('File could not be opened');
    expect(out).toContain('The professional will read');
    expect(out).toContain(BLOCKED_NOTE);
    // The sheet prints 44; the fixed note is 45 characters, and the count is live.
    expect(out).toContain('45 / 1,000');
  });

  it('file being checked: every option locked and the reason line', () => {
    const out = ctl('scanning');
    expect((out.match(/type="radio" disabled=""/g) ?? []).length).toBe(3);
    expect(out).toContain('Wait for the file check to finish.');
  });

  it('saved lines', () => {
    expect(savedLine('accepted', '11:48 am')).toBe(
      'Saved 11:48 am. You can change this until the case is decided.',
    );
    expect(savedLine('needs_more', '11:52 am')).toBe('Saved 11:52 am.');
  });
});

describe('References, reveal and COA (prompts 35.3, 35.4)', () => {
  const REF: Omit<ReferenceView, 'outcome'> = {
    index: 1,
    name: 'Sample two',
    relation: 'Past client, DLF Phase 2 apartment',
    phone_last4: '7723',
    contacted: { name: 'Priya Nair', at: '2026-10-03T06:04:00Z' },
    erased_at: null,
  };
  const row = (
    r: Partial<typeof REF> & { outcome: 'pending' | 'confirmed' | 'unreachable' | 'not_confirmed' },
    extra = {},
  ) =>
    text(
      <ReferenceOutcomeControl
        reference={{ ...REF, ...r }}
        reveal={() => Promise.resolve('')}
        onSave={() => Promise.resolve()}
        {...extra}
      />,
    );

  it('masked default and open: the phone ending, Show phone, three outcomes, the staff note', () => {
    const t = row({ outcome: 'pending' }, { open: true });
    expect(t).toContain('Sample two · Past client, DLF Phase 2 apartment');
    expect(t).toContain('Mobile ending 7723');
    expect(t).toContain('Show phone');
    for (const o of ['Confirmed', 'Could not reach', 'Did not confirm']) expect(t).toContain(o);
    expect(t).toContain('Outcome note (staff only, optional)');
    expect(row({ outcome: 'pending' })).toContain('Outcome not recorded');
  });

  it('saved outcomes as text with when and who; the negative ones name the sentence', () => {
    expect(outcomeLine('confirmed', REF.contacted)).toBe(
      'Confirmed · called Sat 3 Oct 2026, 11:34 am · Priya Nair',
    );
    const confirmed = row({ outcome: 'confirmed' });
    expect(confirmed).not.toContain('Show phone');
    const unreachable = row({ outcome: 'unreachable' });
    expect(unreachable).toContain('Show phone');
    expect(unreachable).toContain(
      'Makes "Request more" available. The professional reads: "We could not reach one of your references. Check the number or give another reference."',
    );
    expect(row({ outcome: 'not_confirmed' })).toContain(
      '"One reference could not confirm your work. Please give another reference."',
    );
    expect(row({ outcome: 'confirmed' }, { kept: true })).toContain(
      'Contact details are kept until the final decision.',
    );
  });

  it('erased after the final decision: no name, no phone ending, no Show phone', () => {
    const t = row({
      outcome: 'confirmed',
      name: null,
      phone_last4: null,
      erased_at: '2026-10-03T07:12:00Z',
    });
    expect(t).toContain('Reference 2|');
    expect(t).toContain('Confirmed · contact details erased on Sat 3 Oct 2026');
    expect(t).not.toContain('Show phone');
    expect(t).not.toContain('Sample two');
  });

  it('reveal: masked text and the tertiary action; the shown value is formatted; refusals', () => {
    const t = text(
      <RevealControl
        field="number"
        masked="GSTIN ending 01Z5"
        reveal={() => Promise.resolve('')}
      />,
    );
    expect(t).toContain('GSTIN ending 01Z5');
    expect(t).toContain('Show number');
    expect(formatRevealed('phone', '+919810104410')).toBe('+91 98101 04410');
    expect(formatRevealed('number', '06ABCDE1234F1Z5')).toBe('06ABCDE1234F1Z5');
    expect(revealProblem(new AdminApiError('NOT_FOUND', {}, undefined, 404))).toBe(
      'There is no number to show for this document.',
    );
    expect(revealProblem(new AdminApiError('INVALID_STATE', {}, undefined, 409))).toContain(
      'erased',
    );
    expect(revealProblem(new AdminApiError('RATE_LIMITED', {}, undefined, 429))).toContain(
      '30 numbers',
    );
  });

  it('access reason dialogs: presets, the optional reference and the recorded line', () => {
    const t = text(<AccessReasonDialog open={false} kind="case" onConfirm={noop} onClose={noop} />);
    expect(t).toContain('Why are you opening this case?');
    expect(t).toContain('Opening a case shows private documents and reference details.');
    for (const p of ['Verification review', 'Report review', 'Support ticket', 'Incident'])
      expect(t).toContain(p);
    expect(t).toContain('Reference (optional)');
    expect(t).toContain(
      'This is recorded with your name each time you open private details. Never write a phone or ID number here.',
    );
    expect(t).toContain('Open case');
    const phone = text(
      <AccessReasonDialog open={false} kind="phone" onConfirm={noop} onClose={noop} />,
    );
    expect(phone).toContain("Show this reference's phone number?");
    expect(phone).toContain('Reference call');
    expect(phone).toContain(
      'Use it only to call from a Tatva phone. Showing it is recorded with your name and reason.',
    );
  });

  it('COA group: the register link opens a new tab; the saved line', () => {
    const out = html(
      <CoaCheckGroup number="CA/2014/63317" saved={null} onRecord={() => Promise.resolve()} />,
    );
    expect(out).toContain('target="_blank"');
    expect(out).toContain('aria-label="Open COA register, opens in a new tab"');
    for (const r of ['Match', 'Not found', 'Name mismatch', 'Checked on', 'Record check'])
      expect(out).toContain(r);
    expect(out).toContain(`max="${todayIst()}"`);
    expect(coaSavedLine('match', '2026-10-03')).toBe('Checked Sat 3 Oct 2026: match');
    expect(todayIst(Date.parse('2026-10-03T20:00:00Z'))).toBe('2026-10-04');
  });
});

describe('Decision dialogs and the comparison', () => {
  it('Verify: title, consequence, summary and the reason helper', () => {
    const t = text(
      <VerifyDialog
        open={false}
        name="Studio K"
        summary={['Photo ID: accepted']}
        submitting={false}
        failure={null}
        onConfirm={noop}
        onClose={noop}
      />,
    );
    expect(t).toContain('Verify Studio K?');
    expect(t).toContain(
      'Their profile becomes public and they can receive enquiries straight away. They will be notified.',
    );
    expect(t).toContain('Photo ID: accepted');
    expect(t).toContain(
      'Recorded in the audit log with this change. Never write a phone or ID number here.',
    );
    expect(t).toContain('Verify professional');
    const failed = text(
      <VerifyDialog
        open={false}
        name="Studio K"
        summary={[]}
        submitting={false}
        failure={{ kind: 'save' }}
        onConfirm={noop}
        onClose={noop}
      />,
    );
    expect(failed.indexOf("We couldn't save the decision.")).toBeLessThan(
      failed.indexOf('Verify Studio K?'),
    );
  });

  it('Request more: each item with its sentence, the case reason', () => {
    const t = text(
      <RequestMoreDialog
        open={false}
        name="Sharma Woodworks"
        items={[{ label: 'Reference 2', sentence: 'We could not reach one of your references.' }]}
        submitting={false}
        failure={null}
        onConfirm={noop}
        onClose={noop}
      />,
    );
    expect(t).toContain('Ask Sharma Woodworks for more?');
    expect(t).toContain(
      'They will be asked to replace only these items. Everything already accepted stays accepted.',
    );
    expect(t).toContain('Reference 2|');
    expect(t).toContain('Case reason (required)');
    expect(t).toContain('Send request');
  });

  it('Reject: an alertdialog with the note and the audit reason kept apart', () => {
    const out = html(
      <RejectDialog
        open={false}
        name="Imran Q"
        submitting={false}
        failure={null}
        onConfirm={noop}
        onClose={noop}
      />,
    );
    expect(out).toContain('role="alertdialog"');
    const t = text(
      <RejectDialog
        open={false}
        name="Imran Q"
        submitting={false}
        failure={null}
        onConfirm={noop}
        onClose={noop}
      />,
    );
    expect(t).toContain(
      'Imran Q will not be public. They can submit again. They will be notified with the reason below.',
    );
    expect(t).toContain('Note: the professional will read this (required)');
    expect(t).toContain('0 / 1,000');
    expect(t).toContain('Reason for the audit log');
    expect(t).toContain(
      'At least 10 characters. Recorded in the audit log. Never write a phone or ID number here.',
    );
    expect(t).toContain('Reject application');
  });

  it('Comparison: the public value and the proposed one', () => {
    const t = text(
      <Comparison field="Business name" from="Qureshi Electricals" to="Qureshi Electric Works" />,
    );
    expect(t).toContain('Changed detail under re-review');
    expect(t).toContain('Business name, public now|');
    expect(t).toContain('Business name, proposed|');
  });
});
