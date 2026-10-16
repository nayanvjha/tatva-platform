import type { VerificationDocType } from '@tatva/contracts';
import { CameraOff, Upload } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import { color, radius, size, space } from '@/theme';
import { Button } from '../Button';
import { Radio } from '../Choice';
import { StatusPill } from '../Display';
import { FieldMessage } from '../FieldMessage';
import { Banner } from '../States';
import { Text } from '../Text';
import { UploadRow, type UploadRowState } from '../UploadRow';
import { DOC_LABEL, photoRowLabel, VERIFICATION_COPY as C, type PillSpec } from './copy';

/**
 * DocumentSlot (pro-verification x-slot): one requirement on P-06. A bordered panel on the card
 * ground, radius 12, padding 16, 12 between lines: the name and one StatusPill on the first
 * line (the pill never wraps; the why line wraps beneath it at 360), then the slot's body.
 * `missing` adds the danger outline used after a submit with gaps, so the state is never colour
 * alone (the pill and text say it too). `locked` is the collapsed accepted row in resubmit mode.
 * The slot is a group named by the document.
 */
export function DocumentSlot({
  name,
  why,
  pill,
  missing = false,
  locked = false,
  children,
}: {
  name: string;
  why?: string;
  pill: PillSpec;
  missing?: boolean;
  locked?: boolean;
  children?: ReactNode;
}) {
  return (
    <View
      accessibilityLabel={name}
      testID={`slot-${name}`}
      style={[styles.slot, missing && styles.missing, locked && styles.locked]}
    >
      <View style={[styles.head, locked && styles.headLocked]}>
        <View style={styles.headText}>
          <Text variant="label" accessibilityRole="header">
            {name}
          </Text>
          {why ? (
            <Text variant="small" tone="tertiary">
              {why}
            </Text>
          ) : null}
        </View>
        <StatusPill tone={pill.tone} icon={pill.icon} label={pill.label} />
      </View>
      {children}
    </View>
  );
}

/** The slot's one secondary "Upload" (disabled until the kind is chosen, or offline). */
export function SlotUploadButton({
  onPress,
  disabled = false,
  label = C.upload,
}: {
  onPress: () => void;
  disabled?: boolean;
  label?: string;
}) {
  return (
    <Button
      label={label}
      variant="secondary"
      size="sm"
      icon={Upload}
      fullWidth={false}
      disabled={disabled}
      onPress={onPress}
    />
  );
}

/** "Which document?": the Radio group of the slot's accepted kinds, before any upload. */
export function DocumentKindRadios({
  kinds,
  value,
  onChange,
  disabled = false,
}: {
  kinds: VerificationDocType[];
  value: VerificationDocType | null;
  onChange: (kind: VerificationDocType) => void;
  disabled?: boolean;
}) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={C.whichDocument}>
      <Text variant="small" tone="secondary">
        {C.whichDocument}
      </Text>
      {kinds.map((k) => (
        <Radio
          key={k}
          label={DOC_LABEL[k]}
          selected={value === k}
          disabled={disabled}
          onSelect={() => onChange(k)}
        />
      ))}
    </View>
  );
}

/**
 * The photos of one document (D-P7-06): the front, then an optional second photo. Each photo
 * is a document-form UploadRow; "Add another photo" (tertiary, PROPOSED) appears once the
 * first photo is in and the setting allows a second.
 */
export function DocumentPhotos({
  docType,
  photos,
  maxPhotos,
  disabled = false,
  onAddAnother,
  onCancel,
  onRetry,
  onRemove,
  onReplace,
  onUploadAnother,
  onOpen,
}: {
  docType: VerificationDocType;
  photos: UploadRowState[];
  maxPhotos: number;
  disabled?: boolean;
  onAddAnother: () => void;
  onCancel: (index: number) => void;
  onRetry: (index: number) => void;
  onRemove: (index: number) => void;
  onReplace: (index: number) => void;
  onUploadAnother: (index: number) => void;
  /** Opens the owner's own view of a photo (tapping its thumbnail). */
  onOpen?: (index: number) => void;
}) {
  const shown = photos.filter((p) => p.phase !== 'idle');
  const canAdd =
    !disabled &&
    shown.length > 0 &&
    shown.length < maxPhotos &&
    shown.every((p) => p.phase === 'ready');
  return (
    <View>
      {shown.map((p, i) => (
        <UploadRow
          key={i}
          kind="document"
          state={p}
          label={photoRowLabel(docType, i, shown.length)}
          onCancel={() => onCancel(i)}
          onRetry={() => onRetry(i)}
          onRemove={() => onRemove(i)}
          onReplace={disabled ? undefined : () => onReplace(i)}
          onUploadAnother={() => onUploadAnother(i)}
          onOpen={onOpen && p.phase === 'ready' ? () => onOpen(i) : undefined}
        />
      ))}
      {canAdd ? (
        <Button
          label={C.addAnotherPhoto}
          variant="tertiary"
          size="sm"
          fullWidth={false}
          onPress={onAddAnother}
        />
      ) : null}
    </View>
  );
}

/** The Aadhaar caption under the photo ID slot (PENDING COUNSEL, MVP-D-072). */
export function AadhaarCaption() {
  return (
    <Text variant="caption" tone="tertiary">
      {C.aadhaarCaption}
    </Text>
  );
}

/**
 * A line inside the slot: a refusal decided on the phone ("Choose a photo ... under 15 MB.")
 * with the danger icon, or plain text ("This upload expired. Upload again.").
 */
export function SlotMessage({ text, error = false }: { text: string; error?: boolean }) {
  return error ? (
    <FieldMessage message={text} />
  ) : (
    <Text variant="small" tone="secondary">
      {text}
    </Text>
  );
}

/**
 * "Camera access is off" inside the slot (main sheet P-06 camera denied): two ways forward,
 * "Open settings" and "Choose from photos", which continues the same slot.
 */
export function CameraOffNotice({
  onChoosePhotos,
  disabled = false,
}: {
  onChoosePhotos: () => void;
  disabled?: boolean;
}) {
  return (
    <Banner
      tone="neutral"
      icon={CameraOff}
      title={C.cameraOffTitle}
      message={C.cameraOffBody}
      action={
        <View style={styles.actions}>
          <Button
            label={C.openSettings}
            variant="secondary"
            size="sm"
            fullWidth={false}
            onPress={() => void Linking.openSettings()}
          />
          <Button
            label={C.choosePhotos}
            variant="tertiary"
            size="sm"
            fullWidth={false}
            disabled={disabled}
            onPress={onChoosePhotos}
          />
        </View>
      }
    />
  );
}

const styles = StyleSheet.create({
  slot: {
    backgroundColor: color.surfaceCard,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
    borderRadius: radius.tile,
    padding: space[16],
    gap: space[12],
  },
  missing: { borderColor: color.borderError, borderWidth: size.indicator },
  locked: { paddingVertical: space[12] },
  head: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: space[12],
  },
  headLocked: { alignItems: 'center' },
  headText: { flex: 1, minWidth: 0, gap: space[2] },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8], marginTop: space[4] },
});
