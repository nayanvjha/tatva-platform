import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet, useWindowDimensions } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { color, size } from '@/theme';
import { UploadRow, type UploadRowState } from './UploadRow';
import {
  DocumentGuidanceSheet,
  DocumentReviewSheet,
  DocumentSourceSheet,
} from './verification/CaptureSheets';
import {
  itemName,
  OWNER_STATE,
  photoRowLabel,
  slotCopy,
  slotPill,
  VERIFICATION_COPY as C,
} from './verification/copy';
import {
  AadhaarCaption,
  CameraOffNotice,
  DocumentKindRadios,
  DocumentPhotos,
  DocumentSlot,
} from './verification/DocumentSlot';
import { IdNumberField, idNumberProblem } from './verification/IdNumberField';
import {
  EMPTY_REFERENCE,
  ReferenceFields,
  referenceProblems,
} from './verification/ReferenceFields';
import {
  FactList,
  PublicFacts,
  TatvaNote,
  VerificationItem,
  VerificationStatusBlock,
  WeekCounts,
} from './verification/StatusParts';
import {
  andMore,
  VerificationBanner,
  verificationBannerCopy,
} from './verification/VerificationBanner';
import { chipName, VerificationChip } from './verification/VerificationChip';
import { VerificationKit } from './verification/VerificationKit';

jest.mock('expo-router', () => ({
  router: { back: jest.fn(), canGoBack: jest.fn(() => true), replace: jest.fn() },
}));
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: jest.fn(() => ({ width: 390, height: 844, scale: 3, fontScale: 1 })),
}));

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
const wrap = (ui: React.ReactElement) =>
  render(<SafeAreaProvider initialMetrics={metrics}>{ui}</SafeAreaProvider>);
const flat = (style: unknown) => StyleSheet.flatten(style as never) as Record<string, unknown>;
const noop = () => undefined;
const BASE = { progress: 0, fileId: null, previewUri: null, message: null, size: 3_250_586 };

/** A sm Button is 40 high with a 2 pt slop each side; others are at least 44 themselves. */
function expectTarget(name: string) {
  const b = screen.getByRole('button', { name });
  const s = flat(b.props.style);
  const slop = typeof b.props.hitSlop === 'number' ? b.props.hitSlop : 0;
  const h = Number(s.minHeight ?? s.height ?? 0) + slop * 2;
  expect(h).toBeGreaterThanOrEqual(size.target);
}

describe('UploadRow, document form (P-06 rows)', () => {
  const row = (state: UploadRowState, extra = {}) =>
    render(
      <UploadRow
        kind="document"
        state={state}
        label="GST certificate, 1 photo"
        onCancel={jest.fn()}
        onRetry={jest.fn()}
        onRemove={jest.fn()}
        {...extra}
      />,
    );
  const buttons = () =>
    screen.queryAllByRole('button').map((b) => b.props.accessibilityLabel as string);

  it('uploading: size, percent and Cancel', () => {
    row({ ...BASE, phase: 'uploading', progress: 0.42 });
    expect(screen.getByText('3.1 MB · Uploading 42%')).toBeTruthy();
    expect(buttons()).toEqual(['Cancel']);
    expectTarget('Cancel');
  });

  it('checking: "Checking file", no percent and no action', () => {
    row({ ...BASE, phase: 'checking' });
    expect(screen.getByText('3.1 MB · Checking file')).toBeTruthy();
    expect(buttons()).toEqual([]);
  });

  it('ready: "Ready to submit" with Replace and Remove', () => {
    const onReplace = jest.fn();
    const onRemove = jest.fn();
    row({ ...BASE, phase: 'ready' }, { onReplace, onRemove });
    expect(screen.getByText('3.1 MB · Ready to submit')).toBeTruthy();
    expect(buttons()).toEqual(['Replace', 'Remove']);
    fireEvent.press(screen.getByRole('button', { name: 'Replace' }));
    fireEvent.press(screen.getByRole('button', { name: 'Remove' }));
    expect(onReplace).toHaveBeenCalled();
    expect(onRemove).toHaveBeenCalled();
    expectTarget('Replace');
    expectTarget('Remove');
  });

  it('not accepted by the system: the line and "Upload another" only', () => {
    const onUploadAnother = jest.fn();
    row({ ...BASE, phase: 'blocked', size: null }, { onUploadAnother });
    expect(
      screen.getByText('This file could not be accepted. Take a clear photo of the document.'),
    ).toBeTruthy();
    expect(buttons()).toEqual(['Upload another']);
    fireEvent.press(screen.getByRole('button', { name: 'Upload another' }));
    expect(onUploadAnother).toHaveBeenCalled();
  });

  it('upload failed: "Try again" only, no remove icon and no server message', () => {
    row({ ...BASE, phase: 'failed', message: 'Server said no' });
    expect(screen.getByText('3.1 MB · Upload failed')).toBeTruthy();
    expect(screen.queryByText('Server said no')).toBeNull();
    expect(buttons()).toEqual(['Try again']);
  });

  it('sent: the read-only line after submit, no actions', () => {
    row({ ...BASE, phase: 'sent', size: null, message: 'Sent Thu 1 Oct 2026' });
    expect(screen.getByText('Sent Thu 1 Oct 2026')).toBeTruthy();
    expect(buttons()).toEqual([]);
  });

  it('the photo form keeps its own words', () => {
    render(
      <UploadRow
        state={{ ...BASE, phase: 'checking' }}
        label="Photo 3"
        onCancel={noop}
        onRetry={noop}
        onRemove={noop}
      />,
    );
    expect(screen.getByText('3.1 MB · Checking photo')).toBeTruthy();
  });
});

describe('DocumentSlot and its parts', () => {
  it('names the slot, says why and carries one pill', () => {
    const c = slotCopy('photo_id');
    render(
      <DocumentSlot name={c.name} why={c.why} pill={slotPill('not_added')}>
        <AadhaarCaption />
      </DocumentSlot>,
    );
    expect(screen.getByLabelText('Government photo ID')).toBeTruthy();
    expect(screen.getByText('Confirms you are who you say you are.')).toBeTruthy();
    expect(screen.getByText('Not added')).toBeTruthy();
    expect(
      screen.getByText(
        'If you use Aadhaar, upload a masked copy that shows only the last 4 digits.',
      ),
    ).toBeTruthy();
  });

  it('missing: the danger outline as well as the pill', () => {
    render(<DocumentSlot name="Business proof" pill={slotPill('not_added')} missing />);
    const s = flat(screen.getByTestId('slot-Business proof').props.style);
    expect(s.borderColor).toBe(color.borderError);
    expect(s.borderWidth).toBe(size.indicator);
  });

  it('every pill state from the row family, and the upload percent', () => {
    expect(slotPill('uploading', 42).label).toBe('Uploading 42%');
    expect(
      (
        [
          'not_added',
          'checking',
          'ready',
          'system_refused',
          'in_review',
          'accepted',
          'needs_new_copy',
          'not_accepted',
        ] as const
      ).map((k) => slotPill(k).label),
    ).toEqual([
      'Not added',
      'Checking file',
      'Ready',
      'Not accepted',
      'In review',
      'Accepted',
      'Needs a new copy',
      'Not accepted',
    ]);
  });

  it('a slot the setting adds later reads its own name', () => {
    expect(slotCopy('work_address_proof').name).toBe('Work address proof');
    expect(itemName('gst_certificate')).toBe('Business proof: GST certificate');
    expect(itemName('gov_photo_id')).toBe('Government photo ID');
  });

  it('"Which document?" is a radio group of the slot kinds', () => {
    const onChange = jest.fn();
    render(
      <DocumentKindRadios
        kinds={['gst_certificate', 'trade_licence', 'udyam_registration']}
        value="gst_certificate"
        onChange={onChange}
      />,
    );
    expect(screen.getByLabelText('Which document?').props.accessibilityRole).toBe('radiogroup');
    expect(
      screen.getByRole('radio', { name: 'GST certificate' }).props.accessibilityState,
    ).toMatchObject({ checked: true });
    fireEvent.press(screen.getByRole('radio', { name: 'Udyam registration' }));
    expect(onChange).toHaveBeenCalledWith('udyam_registration');
  });

  it('two photos per document: row names and "Add another photo"', () => {
    expect(photoRowLabel('gov_photo_id', 0, 1)).toBe('Photo ID, 1 photo');
    expect(photoRowLabel('gst_certificate', 1, 2)).toBe('GST certificate, photo 2 of 2');
    const onAddAnother = jest.fn();
    const handlers = {
      onAddAnother,
      onCancel: noop,
      onRetry: noop,
      onRemove: noop,
      onReplace: noop,
      onUploadAnother: noop,
    };
    const { rerender } = render(
      <DocumentPhotos
        docType="gov_photo_id"
        photos={[{ ...BASE, phase: 'ready' }]}
        maxPhotos={2}
        {...handlers}
      />,
    );
    expect(screen.getByText('Photo ID, 1 photo')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Add another photo' }));
    expect(onAddAnother).toHaveBeenCalled();
    rerender(
      <DocumentPhotos
        docType="gov_photo_id"
        photos={[
          { ...BASE, phase: 'ready' },
          { ...BASE, phase: 'uploading', progress: 0.5 },
        ]}
        maxPhotos={2}
        {...handlers}
      />,
    );
    expect(screen.getByText('Photo ID, photo 1 of 2')).toBeTruthy();
    expect(screen.getByText('Photo ID, photo 2 of 2')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add another photo' })).toBeNull();
    rerender(
      <DocumentPhotos
        docType="gov_photo_id"
        photos={[{ ...BASE, phase: 'ready' }]}
        maxPhotos={1}
        {...handlers}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Add another photo' })).toBeNull();
  });

  it('camera denied inside the slot: two ways forward, each a 44 target', () => {
    const onChoose = jest.fn();
    render(<CameraOffNotice onChoosePhotos={onChoose} />);
    expect(screen.getByText('Camera access is off')).toBeTruthy();
    expect(
      screen.getByText(
        'Allow camera access in settings to take a photo, or choose a photo you already have.',
      ),
    ).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Choose from photos' }));
    expect(onChoose).toHaveBeenCalled();
    expectTarget('Open settings');
    expectTarget('Choose from photos');
  });
});

describe('IdNumberField', () => {
  it('checks the format per rule and refuses an Aadhaar-shaped number first', () => {
    expect(idNumberProblem('gstin', '')).toBeNull();
    expect(idNumberProblem('gstin', '06ABCDE1234F1Z5')).toBeNull();
    expect(idNumberProblem('gstin', '06ABCDE1234')).toBe('Check the number format.');
    expect(idNumberProblem('udyam', 'UDYAM-HR-05-0012345')).toBeNull();
    expect(idNumberProblem('trade_licence', 'GGM/TL/2024/004512')).toBeNull();
    expect(idNumberProblem('trade_licence', '1234 5678 9012')).toBe(C.numberAadhaar);
  });

  it('label by rule, helper with the lock, upper case as typed', () => {
    const onChangeText = jest.fn();
    render(<IdNumberField rule="udyam" value="" onChangeText={onChangeText} />);
    expect(screen.getByText('Udyam registration number')).toBeTruthy();
    expect(screen.getByText('Stored encrypted. Never shown on your profile.')).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText('Udyam registration number'), 'udyam-hr');
    expect(onChangeText).toHaveBeenCalledWith('UDYAM-HR');
  });

  it('validates on blur and clears an Aadhaar-shaped entry', () => {
    const onChangeText = jest.fn();
    const { rerender } = render(
      <IdNumberField rule="gstin" value="06ABCDE1234" onChangeText={onChangeText} />,
    );
    expect(screen.queryByText('Check the number format.')).toBeNull();
    fireEvent(screen.getByLabelText('GSTIN'), 'blur');
    expect(screen.getByText('Check the number format.')).toBeTruthy();
    rerender(<IdNumberField rule="gstin" value="123412341234" onChangeText={onChangeText} />);
    fireEvent(screen.getByLabelText('GSTIN'), 'blur');
    expect(onChangeText).toHaveBeenLastCalledWith('');
    expect(screen.getByText(C.numberAadhaar)).toBeTruthy();
  });

  it('saved: never shown back, read-only', () => {
    render(<IdNumberField rule="gstin" value="06ABCDE1234F1Z5" saved onChangeText={noop} />);
    expect(screen.queryByDisplayValue('06ABCDE1234F1Z5')).toBeNull();
    expect(screen.getByDisplayValue('Saved. Not shown again.')).toBeTruthy();
    expect(screen.getByLabelText('GSTIN').props.editable).toBe(false);
  });
});

describe('ReferenceFields', () => {
  it('three fields under "Reference N" with the counsel helper on the mobile', () => {
    render(<ReferenceFields index={1} value={EMPTY_REFERENCE} onChange={noop} />);
    expect(screen.getByLabelText('Reference 1')).toBeTruthy();
    expect(screen.getByText('Name')).toBeTruthy();
    expect(screen.getByText('How do they know your work?')).toBeTruthy();
    expect(screen.getByLabelText('Mobile number, India +91')).toBeTruthy();
    expect(screen.getByText(C.referencePhoneHelper)).toBeTruthy();
  });

  it('the rules: 10 digits, not your own number, two different people', () => {
    const refs = [
      { name: 'Anita Mehra', phone: '98101', relation: 'Client' },
      { name: 'Rajesh Kumar', phone: '9000000001', relation: 'Self' },
    ];
    expect(referenceProblems(refs, '+919000000001')).toEqual([
      { phone: 'Enter a 10-digit Indian mobile number.' },
      { phone: "A reference can't be your own number." },
    ]);
    const same = [
      { name: 'Anita Mehra', phone: '9810100001', relation: 'Client' },
      { name: 'Vikram Sethi', phone: '9810100001', relation: 'Client' },
    ];
    expect(referenceProblems(same, null)[1]).toEqual({ phone: 'Give two different references.' });
    expect(referenceProblems([{ name: 'A', phone: '', relation: 'C' }], null)[0]).toEqual({
      name: C.referenceNameShort,
      relation: C.referenceRelationShort,
    });
    // Validate on blur: untouched fields say nothing.
    expect(referenceProblems(refs, '9000000001', () => false)).toEqual([{}, {}]);
  });

  it('errors under their fields, blur reported per field, the missing outline', () => {
    const onBlurField = jest.fn();
    render(
      <ReferenceFields
        index={2}
        value={{ name: 'Rajesh Kumar', phone: '9000000001', relation: 'Self' }}
        errors={{ phone: "A reference can't be your own number." }}
        onBlurField={onBlurField}
        onChange={noop}
        missing
      />,
    );
    expect(screen.getByText("A reference can't be your own number.")).toBeTruthy();
    fireEvent(screen.getByLabelText('Mobile number, India +91'), 'blur');
    expect(onBlurField).toHaveBeenCalledWith('phone');
    expect(flat(screen.getByTestId('reference-2').props.style).borderColor).toBe(color.borderError);
  });
});

describe('Status parts (P-11)', () => {
  it('status block: pill, the sentence as heading, lines and the date', () => {
    render(
      <VerificationStatusBlock
        pill={OWNER_STATE.pending}
        sentence="We're checking your documents."
        lines={["We usually review within 24 hours. We'll notify you when it's done."]}
        captions={['Submitted Thu 1 Oct 2026']}
      />,
    );
    expect(screen.getByText('In review')).toBeTruthy();
    expect(screen.getByRole('header', { name: "We're checking your documents." })).toBeTruthy();
    expect(screen.getByText('Submitted Thu 1 Oct 2026')).toBeTruthy();
  });

  it('item row: name, pill, reason in secondary text, and the note from Tatva', () => {
    render(
      <VerificationItem
        name="Business proof: GST certificate"
        pill={slotPill('needs_new_copy')}
        lines={['We could not read this document.']}
        note="The lower half is cut off."
      />,
    );
    expect(screen.getByText('Needs a new copy')).toBeTruthy();
    expect(flat(screen.getByText('We could not read this document.').props.style).color).toBe(
      color.textSecondary,
    );
    expect(screen.getByLabelText('Note from Tatva: The lower half is cut off.')).toBeTruthy();
    expect(screen.getByText('"The lower half is cut off."')).toBeTruthy();
  });

  it('note, facts and what homeowners see', () => {
    render(
      <>
        <TatvaNote note="Different business." />
        <FactList plain facts={['Homeowners can send you enquiries.']} />
        <PublicFacts facts={['Two references: contacted and confirmed. Checked Oct 2026.']} />
      </>,
    );
    expect(screen.getByText('Verified')).toBeTruthy();
    expect(
      screen.getByLabelText('Two references: contacted and confirmed. Checked Oct 2026.'),
    ).toBeTruthy();
    expect(screen.getByText(C.notGuarantee)).toBeTruthy();
    expect(screen.getByText(C.neverSee)).toBeTruthy();
    // The fact list fills the card (its parent aligns to the start for the badge), so the lines
    // keep their width (D-P7-128).
    const lists = screen.UNSAFE_queryAllByProps({ accessibilityRole: 'list' });
    expect(lists.length).toBeGreaterThan(0);
    for (const list of lists) {
      expect(StyleSheet.flatten(list.props.style)).toMatchObject({ alignSelf: 'stretch' });
    }
  });

  it('7-day counts appear only once verified', () => {
    const { rerender } = render(<WeekCounts counts={null} />);
    expect(screen.getByText('Stats appear once you are verified')).toBeTruthy();
    rerender(<WeekCounts counts={{ views: 0, enquiries: 3 }} />);
    expect(screen.getByLabelText('Profile views, last 7 days: 0')).toBeTruthy();
    expect(screen.getByLabelText('Enquiries, last 7 days: 3')).toBeTruthy();
  });
});

describe('Header verification chip', () => {
  it('a 44 button with the owner label, named for what it opens', () => {
    const onPress = jest.fn();
    render(<VerificationChip state="needs_more" onPress={onPress} />);
    const b = screen.getByRole('button', { name: chipName('needs_more') });
    expect(chipName('needs_more')).toBe(
      'Verification: Needs more from you. Opens verification status',
    );
    expect(flat(b.props.style)).toMatchObject({ minHeight: size.target, minWidth: size.target });
    expect(screen.getByText('Needs more from you')).toBeTruthy();
    fireEvent.press(b);
    expect(onPress).toHaveBeenCalled();
  });

  it('collapses to the icon at 360 and keeps its name', () => {
    jest
      .mocked(useWindowDimensions)
      .mockReturnValue({ width: 360, height: 800, scale: 3, fontScale: 1 });
    render(<VerificationChip state="pending" onPress={noop} />);
    expect(screen.queryByText('In review')).toBeNull();
    expect(screen.getByRole('button', { name: chipName('pending') })).toBeTruthy();
  });

  it('every owner state label (D-P7-21)', () => {
    expect(Object.values(OWNER_STATE).map((s) => s.label)).toEqual([
      'Not started',
      'In review',
      'Needs more from you',
      'Verified',
      'Not approved',
      'Suspended',
    ]);
  });
});

describe('Verification banner (P-10, one banner)', () => {
  const NOTE = 'The lower half of the certificate is cut off. Please include the full page.';

  it.each([
    [{ state: 'not_started' }, 'neutral', 'Get verified to appear in search', 'Submit documents'],
    [{ state: 'draft' }, 'neutral', 'Finish verification', 'Continue'],
    [{ state: 'pending' }, 'info', "We're checking your documents", 'View status'],
    [
      { state: 'verified_first', city: 'Gurugram' },
      'success',
      "You're verified",
      'View public page',
    ],
  ] as const)('%o', (input, tone, title, action) => {
    const copy = verificationBannerCopy(input);
    expect([copy.tone, copy.title, copy.action]).toEqual([tone, title, action]);
  });

  it('needs more: names the first document, quotes the note, "and N more"', () => {
    expect(andMore('Government photo ID', 2)).toBe('Government photo ID, and 1 more');
    const one = verificationBannerCopy({
      state: 'needs_more',
      items: [{ kind: 'document', doc_type: 'gst_certificate', reason_code: null, note: NOTE }],
    });
    expect(one).toMatchObject({
      tone: 'warning',
      title: 'We need another document: GST certificate',
      message: `"${NOTE}"`,
      action: 'Upload GST certificate',
    });
    const two = verificationBannerCopy({
      state: 'needs_more',
      items: [
        { kind: 'reference', doc_type: null, reason_code: 'reference_unreachable', note: null },
        { kind: 'document', doc_type: 'gov_photo_id', reason_code: 'document_expired', note: null },
      ],
    });
    expect(two.title).toBe('We need another document: Government photo ID, and 1 more');
    expect(two.message).toBe('"This document has expired. Upload a current one."');
    const both = verificationBannerCopy({
      state: 'needs_more',
      items: [
        { kind: 'document', doc_type: 'gst_certificate', reason_code: null, note: NOTE },
        { kind: 'document', doc_type: 'gov_photo_id', reason_code: 'document_expired', note: null },
      ],
    });
    expect(both).toMatchObject({
      title: 'We need two more documents: GST certificate and government photo ID',
      message:
        'GST certificate: the lower half of the certificate is cut off. Please include the full page. Government photo ID: this document has expired. Upload a current one.',
      action: 'Upload documents',
    });
    const ref = verificationBannerCopy({
      state: 'needs_more',
      items: [
        { kind: 'reference', doc_type: null, reason_code: 'reference_unreachable', note: null },
      ],
    });
    expect(ref).toMatchObject({
      title: 'We need another reference',
      message:
        '"We could not reach one of your references. Check the number or give another reference."',
      action: 'Give another reference',
    });
  });

  it('not approved and suspended', () => {
    expect(
      verificationBannerCopy({ state: 'rejected', reasonCode: 'document_mismatch', note: null })
        .message,
    ).toBe(
      'Reason: the details on this document do not match your profile. You can fix this and submit again.',
    );
    const sus = verificationBannerCopy({
      state: 'suspended',
      suspendedAt: '2026-10-21T06:30:00Z',
      reasonCode: 'fake_identity',
    });
    expect(sus.title).toBe('Your profile is hidden from homeowners');
    expect(sus.message).toBe(
      "We paused your verification on Wed 21 Oct 2026. Your existing conversations continue, but you can't receive new enquiries.",
    );
    expect(sus.action).toBe('Contact support');
  });

  it('renders one banner with one action; only the first success can be dismissed; offline', () => {
    const onAction = jest.fn();
    const onDismiss = jest.fn();
    const { rerender } = render(
      <VerificationBanner input={{ state: 'pending' }} onAction={onAction} onDismiss={onDismiss} />,
    );
    expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'View status' }));
    expect(onAction).toHaveBeenCalled();
    rerender(
      <VerificationBanner
        input={{ state: 'verified_first', city: 'Gurugram' }}
        onAction={onAction}
        onDismiss={onDismiss}
      />,
    );
    fireEvent.press(screen.getByRole('button', { name: 'Dismiss' }));
    expect(onDismiss).toHaveBeenCalled();
    rerender(<VerificationBanner input={{ state: 'pending' }} onAction={onAction} offline />);
    expect(
      screen.getByRole('button', { name: 'View status' }).props.accessibilityState,
    ).toMatchObject({ disabled: true });
    expect(screen.getByText('Connect to the internet to continue.')).toBeTruthy();
  });
});

describe('Capture sheets', () => {
  it('source sheet: two rows, the caption, Cancel', () => {
    const onCamera = jest.fn();
    wrap(
      <DocumentSourceSheet
        visible
        short="photo ID"
        onClose={noop}
        onCamera={onCamera}
        onLibrary={noop}
      />,
    );
    expect(screen.getByText('Add your photo ID')).toBeTruthy();
    expect(screen.getByText(C.sourceCaption)).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Take a photo' }));
    expect(onCamera).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Choose from photos' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
  });

  it('guidance sheet: outline drawing, three tips, the Aadhaar line on the photo ID only', () => {
    const { rerender } = wrap(
      <DocumentGuidanceSheet visible photoId onClose={noop} onOpenCamera={noop} onLibrary={noop} />,
    );
    expect(screen.getByText('Take a clear photo')).toBeTruthy();
    expect(screen.getByLabelText(/Line drawing: a card/)).toBeTruthy();
    for (const tip of C.guideTips) expect(screen.getByText(tip)).toBeTruthy();
    expect(screen.getByText(C.guideAadhaar)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open camera' })).toBeTruthy();
    rerender(
      <SafeAreaProvider initialMetrics={metrics}>
        <DocumentGuidanceSheet
          visible
          photoId={false}
          onClose={noop}
          onOpenCamera={noop}
          onLibrary={noop}
        />
      </SafeAreaProvider>,
    );
    expect(screen.queryByText(C.guideAadhaar)).toBeNull();
  });

  it('review sheet: "Use this photo" primary and "Retake"', () => {
    const onUse = jest.fn();
    const onRetake = jest.fn();
    wrap(
      <DocumentReviewSheet
        visible
        uri="file:///doc.jpg"
        onClose={noop}
        onUse={onUse}
        onRetake={onRetake}
      />,
    );
    expect(screen.getByText('Can you read everything?')).toBeTruthy();
    expect(screen.getByText('All four corners visible. No blur or glare.')).toBeTruthy();
    expect(screen.getByLabelText('The photo you just took. Pinch to zoom.')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Use this photo' }));
    fireEvent.press(screen.getByRole('button', { name: 'Retake' }));
    expect(onUse).toHaveBeenCalled();
    expect(onRetake).toHaveBeenCalled();
  });
});

describe('Gallery (/dev/kit, Verification)', () => {
  it('renders every verification part with sample data', () => {
    wrap(<VerificationKit toast={noop} />);
    expect(screen.getByText('Verification (P7)')).toBeTruthy();
    expect(screen.getAllByText('Government photo ID').length).toBeGreaterThan(0);
    expect(screen.getByText('We need another reference')).toBeTruthy();
    expect(screen.getByText('Stats appear once you are verified')).toBeTruthy();
  });
});
