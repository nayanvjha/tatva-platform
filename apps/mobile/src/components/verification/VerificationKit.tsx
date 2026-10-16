import type { VerificationDocType } from '@tatva/contracts';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { color, size, space } from '@/theme';
import { AppBar } from '../AppBar';
import { Button } from '../Button';
import { Stack } from '../Layout';
import { Timeline } from '../ProgressSteps';
import { Banner } from '../States';
import { Text } from '../Text';
import type { UploadRowState } from '../UploadRow';
import {
  DocumentGuidanceSheet,
  DocumentOutline,
  DocumentReviewSheet,
  DocumentSourceSheet,
} from './CaptureSheets';
import { itemName, OWNER_STATE, slotCopy, slotPill, VERIFICATION_COPY as C } from './copy';
import {
  AadhaarCaption,
  CameraOffNotice,
  DocumentKindRadios,
  DocumentPhotos,
  DocumentSlot,
  SlotMessage,
  SlotUploadButton,
} from './DocumentSlot';
import { IdNumberField } from './IdNumberField';
import {
  EMPTY_REFERENCE,
  ReferenceFields,
  referenceProblems,
  type ReferenceDraft,
  type ReferenceField,
} from './ReferenceFields';
import {
  FactList,
  PublicFacts,
  TatvaNote,
  VerificationItem,
  VerificationSection,
  VerificationStatusBlock,
  WeekCounts,
} from './StatusParts';
import { VerificationBanner, type VerificationBannerInput } from './VerificationBanner';
import { VerificationChip } from './VerificationChip';

const BASE = { progress: 0, fileId: null, previewUri: null, message: null, size: 3_250_586 };
const ROWS: UploadRowState[] = [
  { ...BASE, phase: 'uploading', progress: 0.42 },
  { ...BASE, phase: 'checking' },
  { ...BASE, phase: 'ready' },
  { ...BASE, phase: 'blocked', size: null },
  { ...BASE, phase: 'failed' },
  { ...BASE, phase: 'sent', message: 'Sent Thu 1 Oct 2026', size: null },
];
const FACTS = [
  'Government photo ID: name and photo match the profile. Checked Oct 2026.',
  'Business proof (GST certificate): business is registered. Checked Oct 2026.',
  'Two references: contacted and confirmed. Checked Oct 2026.',
];
const NOTE = 'The lower half of the certificate is cut off. Please include the full page.';
const BANNERS: VerificationBannerInput[] = [
  { state: 'not_started' },
  { state: 'draft' },
  { state: 'pending' },
  {
    state: 'needs_more',
    items: [{ kind: 'document', doc_type: 'gst_certificate', reason_code: null, note: NOTE }],
  },
  {
    state: 'needs_more',
    items: [
      { kind: 'document', doc_type: 'gov_photo_id', reason_code: 'document_expired', note: null },
      { kind: 'reference', doc_type: null, reason_code: 'reference_unreachable', note: null },
    ],
  },
  {
    state: 'needs_more',
    items: [
      { kind: 'reference', doc_type: null, reason_code: 'reference_unreachable', note: null },
    ],
  },
  { state: 'verified_first', city: 'Gurugram' },
  { state: 'rejected', reasonCode: 'document_mismatch', note: null },
  { state: 'suspended', suspendedAt: '2026-10-21T06:30:00Z', reasonCode: 'fake_identity' },
];

/**
 * The P7 part of the dev kit gallery (/dev/kit): every native verification part and state the
 * sheets draw, with sample data only. Local and development builds only.
 */
export function VerificationKit({ toast }: { toast: (text: string) => void }) {
  const [kind, setKind] = useState<VerificationDocType | null>('gst_certificate');
  const [gstin, setGstin] = useState('06ABCDE1234');
  const [refs, setRefs] = useState<ReferenceDraft[]>([
    { name: 'Anita Mehra', phone: '98101', relation: 'Client, 3 BHK interiors in Sector 56' },
    { ...EMPTY_REFERENCE },
  ]);
  const [touched, setTouched] = useState<Set<string>>(new Set());
  const [sheet, setSheet] = useState<'source' | 'guide' | 'review' | null>(null);
  const errors = referenceProblems(refs, '9000000001', (i, f) => touched.has(`${i}:${f}`));
  const blur = (i: number) => (f: ReferenceField) => setTouched((t) => new Set(t).add(`${i}:${f}`));
  const photoId = slotCopy('photo_id');
  const business = slotCopy('business_proof');
  const noop = () => toast('Pressed');

  return (
    <Stack gap={16}>
      <Text variant="eyebrow" tone="tertiary">
        Verification (P7)
      </Text>
      <View style={styles.frame}>
        <AppBar
          variant="root"
          trailing={<VerificationChip state="needs_more" compact={false} onPress={noop} />}
        />
        <AppBar
          variant="root"
          trailing={<VerificationChip state="pending" compact onPress={noop} />}
        />
      </View>
      <View style={styles.row}>
        {(Object.keys(OWNER_STATE) as (keyof typeof OWNER_STATE)[]).map((s) => (
          <VerificationChip key={s} state={s} compact={false} onPress={noop} />
        ))}
      </View>

      <DocumentSlot name={photoId.name} why={photoId.why} pill={slotPill('not_added')}>
        <View>
          <SlotUploadButton onPress={() => setSheet('source')} />
        </View>
        <AadhaarCaption />
      </DocumentSlot>
      <DocumentSlot name={photoId.name} why={photoId.why} pill={slotPill('not_added')}>
        <View>
          <SlotUploadButton onPress={noop} />
        </View>
        <CameraOffNotice onChoosePhotos={noop} />
        <SlotMessage text={C.fileRefused} error />
        <SlotMessage text={C.uploadExpired} />
      </DocumentSlot>
      <DocumentSlot name={business.name} why={business.why} pill={slotPill('uploading', 42)}>
        <DocumentKindRadios
          kinds={['gst_certificate', 'trade_licence', 'udyam_registration']}
          value={kind}
          onChange={setKind}
        />
        {kind ? (
          <>
            <DocumentPhotos
              docType={kind}
              photos={[{ ...BASE, phase: 'ready' }]}
              maxPhotos={2}
              onAddAnother={noop}
              onCancel={noop}
              onRetry={noop}
              onRemove={noop}
              onReplace={noop}
              onUploadAnother={noop}
            />
            <IdNumberField
              rule={
                kind === 'gst_certificate'
                  ? 'gstin'
                  : kind === 'udyam_registration'
                    ? 'udyam'
                    : 'trade_licence'
              }
              value={gstin}
              onChangeText={setGstin}
            />
          </>
        ) : null}
      </DocumentSlot>
      <DocumentSlot name={business.name} why={business.why} pill={slotPill('in_review')}>
        <DocumentPhotos
          docType="gst_certificate"
          photos={[ROWS[5]!, { ...ROWS[5]! }]}
          maxPhotos={2}
          disabled
          onAddAnother={noop}
          onCancel={noop}
          onRetry={noop}
          onRemove={noop}
          onReplace={noop}
          onUploadAnother={noop}
        />
        <IdNumberField rule="gstin" value="" saved onChangeText={noop} />
      </DocumentSlot>
      <DocumentSlot name={business.name} pill={slotPill('not_added')} missing>
        <DocumentPhotos
          docType="gov_photo_id"
          photos={ROWS.slice(0, 5)}
          maxPhotos={2}
          onAddAnother={noop}
          onCancel={noop}
          onRetry={noop}
          onRemove={noop}
          onReplace={noop}
          onUploadAnother={noop}
        />
      </DocumentSlot>
      <DocumentSlot name={itemName('gov_photo_id')} pill={slotPill('accepted')} locked />

      <Text variant="small" tone="secondary">
        {C.referenceNote}
      </Text>
      {refs.map((r, i) => (
        <ReferenceFields
          key={i}
          index={i + 1}
          value={r}
          errors={errors[i]}
          onBlurField={blur(i)}
          onChange={(next) => setRefs((all) => all.map((o, j) => (j === i ? next : o)))}
        />
      ))}
      <ReferenceFields
        index={2}
        value={EMPTY_REFERENCE}
        missing
        reason="We could not reach one of your references. Check the number or give another reference."
        onChange={noop}
      />

      <Button
        label="Open source sheet"
        variant="secondary"
        size="md"
        onPress={() => setSheet('source')}
      />
      <Button
        label="Open guidance sheet"
        variant="secondary"
        size="md"
        onPress={() => setSheet('guide')}
      />
      <Button
        label="Open review sheet"
        variant="secondary"
        size="md"
        onPress={() => setSheet('review')}
      />
      <DocumentOutline />

      <VerificationStatusBlock
        pill={OWNER_STATE.needs_more}
        sentence="We need more from you."
        lines={['One item needs a new copy. Everything else is accepted and stays as it is.']}
        captions={['Decided Fri 2 Oct 2026']}
      />
      <VerificationSection title="Needs a new copy">
        <VerificationItem
          first
          name={itemName('gst_certificate')}
          pill={slotPill('needs_new_copy')}
          lines={[
            'We could not read this document. Upload a clear photo showing all four corners.',
          ]}
          note={NOTE}
        />
        <VerificationItem
          name={itemName('gov_photo_id')}
          pill={slotPill('accepted')}
          lines={['Checked Fri 2 Oct 2026']}
        />
        <VerificationItem name="2 references" caption="Both accepted. Checked Fri 2 Oct 2026" />
      </VerificationSection>
      <TatvaNote note="The GST certificate is in the name of a different business." />
      <VerificationSection title="History">
        <Timeline
          steps={[
            { state: 'done', title: 'Submitted', detail: 'Thu 1 Oct 2026' },
            { state: 'done', title: 'Needs more from you', detail: 'Fri 2 Oct 2026' },
            { state: 'current', title: 'In review', detail: 'We usually review within 24 hours.' },
            { state: 'blocked', title: 'Not approved', detail: 'Sat 3 Oct 2026' },
          ]}
        />
      </VerificationSection>
      <VerificationSection title="What homeowners see">
        <PublicFacts facts={FACTS} />
      </VerificationSection>
      <VerificationSection title="What changes now">
        <FactList
          plain
          facts={[
            'Your profile and published projects are public in the app and on the web.',
            'Homeowners can send you enquiries.',
          ]}
        />
      </VerificationSection>
      <WeekCounts counts={null} />
      <WeekCounts counts={{ views: 0, enquiries: 0 }} />

      {BANNERS.map((b, i) => (
        <VerificationBanner key={i} input={b} onAction={noop} onDismiss={noop} />
      ))}
      <VerificationBanner input={{ state: 'pending' }} offline onAction={noop} />
      <Banner tone="info" title={C.privacyTitle} message={C.privacyMessage} />

      <DocumentSourceSheet
        visible={sheet === 'source'}
        short={photoId.short}
        onClose={() => setSheet(null)}
        onCamera={() => setSheet('guide')}
        onLibrary={() => setSheet(null)}
      />
      <DocumentGuidanceSheet
        visible={sheet === 'guide'}
        photoId
        onClose={() => setSheet(null)}
        onOpenCamera={() => setSheet('review')}
        onLibrary={() => setSheet(null)}
      />
      <DocumentReviewSheet
        visible={sheet === 'review'}
        uri={null}
        onClose={() => setSheet(null)}
        onUse={() => setSheet(null)}
        onRetake={() => setSheet('guide')}
      />
    </Stack>
  );
}

const styles = StyleSheet.create({
  frame: { borderWidth: size.hairline, borderColor: color.borderSubtle, gap: space[8] },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
});
