import {
  CircleAlert,
  CircleCheck,
  Clock,
  Image as ImageIcon,
  ShieldAlert,
} from 'lucide-react-native';
import { Image, StyleSheet, View } from 'react-native';
import { color, radius, size, space } from '@/theme';
import type { UploadState } from '@/lib/upload';
import { Button } from './Button';
import { Text } from './Text';

/** Photo limits as the app enforces them before upload (D-P5-02, D-P5-10). */
export const UPLOAD_LIMIT_MB = 15;

/**
 * The row also draws three states that never reach the upload pipeline (kit UploadRow): queued
 * (waiting for its turn), too large and wrong type (refused before upload).
 */
export type UploadRowState = Omit<UploadState, 'phase'> & {
  phase: UploadState['phase'] | 'queued' | 'too_large' | 'wrong_type';
};

const STATUS: Record<
  Exclude<UploadRowState['phase'], 'idle'>,
  { line: string; tone: 'secondary' | 'danger' }
> = {
  queued: { line: 'Waiting to upload', tone: 'secondary' },
  too_large: { line: `Photos can be up to ${UPLOAD_LIMIT_MB} MB.`, tone: 'danger' },
  wrong_type: {
    line: `Upload a photo (JPEG, PNG, HEIC or WebP) under ${UPLOAD_LIMIT_MB} MB.`,
    tone: 'danger',
  },
  preparing: { line: 'Preparing the photo', tone: 'secondary' },
  uploading: { line: 'Uploading', tone: 'secondary' },
  checking: { line: 'Checking the file', tone: 'secondary' },
  ready: { line: 'Ready', tone: 'secondary' },
  held: { line: 'Held for review by Tatva', tone: 'secondary' },
  blocked: { line: 'This file was blocked by our safety check', tone: 'danger' },
  failed: { line: 'Upload failed', tone: 'danger' },
};

const formatSize = (bytes: number) =>
  bytes >= 1_048_576 ? `${(bytes / 1_048_576).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`;

/**
 * UploadRow (06 §12.39): thumbnail, size, a 4 px progress bar with a percentage while uploading,
 * the status line, and Cancel, Try again or Remove. Status changes are announced politely.
 */
export function UploadRow({
  state,
  label,
  onCancel,
  onRetry,
  onRemove,
}: {
  state: UploadRowState;
  /** What the file is, e.g. "Profile image"; file names are never shown or sent. */
  label: string;
  onCancel: () => void;
  onRetry: () => void;
  onRemove: () => void;
}) {
  if (state.phase === 'idle') return null;
  const status = STATUS[state.phase];
  const percent = Math.round(state.progress * 100);
  const busy =
    state.phase === 'preparing' || state.phase === 'uploading' || state.phase === 'checking';
  const Icon =
    state.phase === 'ready'
      ? CircleCheck
      : state.phase === 'held'
        ? Clock
        : state.phase === 'blocked'
          ? ShieldAlert
          : state.phase === 'failed' || state.phase === 'too_large' || state.phase === 'wrong_type'
            ? CircleAlert
            : null;
  return (
    <View style={styles.row}>
      {state.previewUri ? (
        <Image
          source={{ uri: state.previewUri }}
          style={styles.thumb}
          accessibilityIgnoresInvertColors
          accessibilityLabel={`${label} preview`}
        />
      ) : (
        <View style={[styles.thumb, styles.placeholder]}>
          <ImageIcon size={size.iconMd} strokeWidth={size.iconStroke} color={color.textTertiary} />
        </View>
      )}
      <View style={styles.body}>
        <View style={styles.titleLine}>
          <Text variant="small" numberOfLines={1} style={styles.flex}>
            {label}
          </Text>
          {state.size ? (
            <Text variant="caption" tone="tertiary">
              {formatSize(state.size)}
            </Text>
          ) : null}
        </View>
        {state.phase === 'uploading' ? (
          <View
            accessibilityRole="progressbar"
            accessibilityLabel={`Uploading ${label}`}
            accessibilityValue={{ min: 0, max: 100, now: percent }}
            style={styles.track}
          >
            <View style={[styles.fill, { width: `${percent}%` }]} />
          </View>
        ) : null}
        <View style={styles.statusLine} accessibilityLiveRegion="polite">
          {Icon ? (
            <Icon
              size={size.iconSm}
              strokeWidth={size.iconStroke}
              color={status.tone === 'danger' ? color.dangerText : color.textSecondary}
            />
          ) : null}
          <Text variant="caption" tone={status.tone}>
            {state.phase === 'uploading' ? `${status.line} ${percent}%` : status.line}
            {state.phase === 'failed' && state.message ? `. ${state.message}` : ''}
          </Text>
        </View>
        <View style={styles.actions}>
          {busy ? (
            <Button
              label="Cancel"
              variant="tertiary"
              size="sm"
              fullWidth={false}
              onPress={onCancel}
            />
          ) : null}
          {state.phase === 'failed' ? (
            <Button
              label="Try again"
              variant="secondary"
              size="sm"
              fullWidth={false}
              onPress={onRetry}
            />
          ) : null}
          {state.phase === 'failed' ||
          state.phase === 'blocked' ||
          state.phase === 'held' ||
          state.phase === 'queued' ||
          state.phase === 'too_large' ||
          state.phase === 'wrong_type' ? (
            <Button
              label="Remove"
              variant="tertiary"
              size="sm"
              fullWidth={false}
              accessibilityHint={`Removes ${label}`}
              onPress={onRemove}
            />
          ) : null}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: space[12], alignItems: 'flex-start' },
  thumb: { width: 48, height: 48, borderRadius: radius.tile, backgroundColor: color.bgSunken },
  placeholder: { alignItems: 'center', justifyContent: 'center' },
  body: { flex: 1, gap: space[4] },
  titleLine: { flexDirection: 'row', alignItems: 'center', gap: space[8] },
  flex: { flex: 1 },
  track: {
    height: 4,
    borderRadius: radius.ctl,
    backgroundColor: color.borderSubtle,
    overflow: 'hidden',
  },
  fill: { height: 4, backgroundColor: color.actionPrimary },
  statusLine: { flexDirection: 'row', alignItems: 'center', gap: space[4] },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
});
