import { ISSUE_PHOTOS_MAX, type IssueSeverity, type IssueStatus } from '@tatva/contracts';
import type { IconName } from '@tatva/icons/native';
import { useState } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { FilterChip, StatusPill } from '@/components/Display';
import { Text } from '@/components/Text';
import { pickRoomPhoto } from '@/lib/room-photo';
import { uploadFile, type PickedImage } from '@/lib/upload';
import { color, radius, size, space, type Tone } from '@/theme';
import { ISSUE } from './issue-copy';

/**
 * Parts shared by the snag screens (W4.01): severity and status pills (always with their words),
 * a row of single-choice chips, and the photo picks of the Add snag and Mark fixed sheets (the
 * existing picker, then the compressed upload with purpose `project_evidence`). Tokens only.
 */

const SEVERITY: Record<IssueSeverity, { tone: Tone; icon: IconName }> = {
  minor: { tone: 'neutral', icon: 'status-info' },
  major: { tone: 'warning', icon: 'status-warning' },
  critical: { tone: 'danger', icon: 'status-critical' },
};

/** Severity as words with its tone, never colour alone. */
export function SeverityPill({ severity }: { severity: IssueSeverity }) {
  const s = SEVERITY[severity];
  return <StatusPill tone={s.tone} icon={s.icon} label={ISSUE.severity[severity]} />;
}

const STATUS: Record<IssueStatus, { tone: Tone; icon: IconName }> = {
  open: { tone: 'info', icon: 'status-not-started' },
  in_progress: { tone: 'info', icon: 'status-pending' },
  fixed: { tone: 'warning', icon: 'status-attention' },
  accepted: { tone: 'success', icon: 'status-success' },
  reopened: { tone: 'warning', icon: 'status-warning' },
};

export function IssueStatusPill({ status }: { status: IssueStatus }) {
  const s = STATUS[status];
  return <StatusPill tone={s.tone} icon={s.icon} label={ISSUE.status[status]} />;
}

/** A labelled row of chips, one chosen (radio semantics). */
export function ChoiceChips<T extends string>({
  label,
  options,
  value,
  onChange,
  testID,
}: {
  label: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  testID?: string;
}) {
  return (
    <View style={styles.choice} accessibilityRole="radiogroup" accessibilityLabel={label}>
      <Text variant="label">{label}</Text>
      <View style={styles.chips}>
        {options.map((o) => (
          <FilterChip
            key={o.value}
            single
            label={o.label}
            selected={o.value === value}
            onPress={() => onChange(o.value)}
            testID={testID ? `${testID}-${o.value}` : undefined}
          />
        ))}
      </View>
    </View>
  );
}

/** One chosen photo; `fileId` is set once it is uploaded, so a retry never uploads it twice. */
export interface PhotoPick {
  picked: PickedImage;
  fileId: string | null;
}

/**
 * Upload the picks that have no file yet, one at a time, reporting each new id as it lands so a
 * failure part way keeps the ones already uploaded. Resolves with every id in order.
 */
export async function uploadPicks(
  picks: PhotoPick[],
  onUploaded: (index: number, fileId: string) => void,
): Promise<string[]> {
  const ids: string[] = [];
  for (const [i, p] of picks.entries()) {
    let id = p.fileId;
    if (!id) {
      id = (await uploadFile(p.picked, 'project_evidence')).fileId;
      onUploaded(i, id);
    }
    ids.push(id);
  }
  return ids;
}

/** The chosen photos as thumbnails with Remove, and Take or Choose while under the limit. */
export function PhotoPicks({
  picks,
  onChange,
  help,
  error,
  disabled,
  testID = 'photo-picks',
}: {
  picks: PhotoPick[];
  onChange: (next: PhotoPick[]) => void;
  help: string;
  error?: string | null;
  disabled?: boolean;
  testID?: string;
}) {
  const [denied, setDenied] = useState(false);
  const full = picks.length >= ISSUE_PHOTOS_MAX;

  const choose = async (source: 'camera' | 'library') => {
    setDenied(false);
    const p = await pickRoomPhoto(source);
    if (p === 'denied') {
      setDenied(true);
      return;
    }
    if (!p || picks.length >= ISSUE_PHOTOS_MAX) return;
    onChange([...picks, { picked: p, fileId: null }]);
  };

  return (
    <View style={styles.photos} testID={testID}>
      <Text variant="label">{ISSUE.photosTitle}</Text>
      <Text variant="caption" tone="secondary">
        {full ? ISSUE.photosMax : help}
      </Text>
      {picks.length > 0 ? (
        <View style={styles.grid}>
          {picks.map((p, i) => (
            <View key={`${p.picked.uri}:${i}`} style={styles.cell}>
              <Image
                source={{ uri: p.picked.uri }}
                style={styles.thumb}
                accessibilityLabel={ISSUE.pickedPhoto(i + 1, picks.length)}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={ISSUE.removePhoto(i + 1)}
                disabled={disabled}
                onPress={() => onChange(picks.filter((_, j) => j !== i))}
                style={styles.remove}
                testID={`${testID}-remove-${i + 1}`}
              >
                <Text variant="caption" tone="danger">
                  {ISSUE.removePhoto(i + 1)}
                </Text>
              </Pressable>
            </View>
          ))}
        </View>
      ) : null}
      {full ? null : (
        <View style={styles.pickRow}>
          <Button
            label={ISSUE.takePhoto}
            variant="secondary"
            size="sm"
            fullWidth={false}
            icon="camera"
            disabled={disabled}
            onPress={() => void choose('camera')}
            testID={`${testID}-camera`}
          />
          <Button
            label={ISSUE.choosePhoto}
            variant="secondary"
            size="sm"
            fullWidth={false}
            icon="image-add"
            disabled={disabled}
            onPress={() => void choose('library')}
            testID={`${testID}-library`}
          />
        </View>
      )}
      {denied ? (
        <Text variant="caption" tone="danger" accessibilityLiveRegion="polite">
          {ISSUE.photosDenied}
        </Text>
      ) : null}
      {error ? (
        <Text variant="caption" tone="danger" accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  choice: { gap: space[8] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
  photos: { gap: space[8] },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space[12] },
  cell: { width: '47%', gap: space[4] },
  thumb: {
    width: '100%',
    aspectRatio: 1,
    borderRadius: radius.img,
    backgroundColor: color.bgSunken,
  },
  remove: { minHeight: size.iconButton, justifyContent: 'center' },
  pickRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
});
