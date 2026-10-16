import {
  CircleAlert,
  CircleCheck,
  Clock,
  Image as ImageIcon,
  ImageOff,
  Pause,
  ShieldAlert,
  CircleX,
  FileText,
  X,
  type LucideIcon,
} from 'lucide-react-native';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Image,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';
import { color, motion, radius, size, space } from '@/theme';
import type { UploadState } from '@/lib/upload';
import { Button } from './Button';
import { IconButton } from './IconButton';
import { Text } from './Text';

/** Photo limits as the app enforces them before upload (D-P5-02, D-P5-10). */
export const UPLOAD_LIMIT_MB = 15;

/**
 * The row also draws states that never come from the single-photo pipeline (media-upload 23.3,
 * row form, 12 states): queued (waiting for its turn), too large and wrong type (refused before
 * upload), stopped (the connection or the app went away mid-transfer) and removed (by Tatva).
 */
export type UploadRowState = Omit<UploadState, 'phase'> & {
  phase:
    UploadState['phase'] | 'queued' | 'too_large' | 'wrong_type' | 'stopped' | 'removed' | 'sent';
};

/**
 * Where the row is used. `document` is the verification form (P-06, pro-verification "Rows /
 * Before submit"): "Checking file", "Ready to submit" with Replace and Remove, a refused file
 * offers "Upload another", a failed upload offers "Try again" only, and `sent` is the read-only
 * line after submit ("Sent Thu 1 Oct 2026", passed as `message`). Documents have no held state.
 */
export type UploadRowKind = 'photo' | 'document';

type Tone = 'neutral' | 'success' | 'warning' | 'danger';
type Phase = Exclude<UploadRowState['phase'], 'idle'>;

/** Status words per state (media-upload sheet 23.3): icon plus text, never colour alone. */
const STATUS: Record<Phase, { line: string; tone: Tone; icon: LucideIcon | 'spin' | null }> = {
  queued: { line: 'Queued', tone: 'neutral', icon: Clock },
  too_large: {
    line: `This file is larger than ${UPLOAD_LIMIT_MB} MB.`,
    tone: 'danger',
    icon: CircleAlert,
  },
  wrong_type: {
    line: "This file type can't be used. Choose a JPEG, PNG, HEIC or WebP photo.",
    tone: 'danger',
    icon: CircleAlert,
  },
  preparing: { line: 'Preparing', tone: 'neutral', icon: null },
  uploading: { line: 'Uploading', tone: 'neutral', icon: null },
  checking: { line: 'Checking photo', tone: 'neutral', icon: 'spin' },
  ready: { line: 'Ready', tone: 'success', icon: CircleCheck },
  held: { line: 'Held for review', tone: 'warning', icon: Clock },
  blocked: {
    line: 'This file could not be accepted. Choose a different photo.',
    tone: 'danger',
    icon: ShieldAlert,
  },
  failed: { line: 'Upload failed', tone: 'danger', icon: CircleAlert },
  stopped: { line: 'Upload stopped', tone: 'neutral', icon: Pause },
  removed: { line: 'Removed by Tatva', tone: 'danger', icon: CircleX },
  sent: { line: 'Sent', tone: 'neutral', icon: null },
};

/** The document form's own words (pro-verification P-06 rows, media-upload 23.3 documents). */
const DOCUMENT_LINE: Partial<Record<Phase, string>> = {
  checking: 'Checking file',
  ready: 'Ready to submit',
  blocked: 'This file could not be accepted. Take a clear photo of the document.',
};

const INK: Record<Tone, string> = {
  neutral: color.textTertiary,
  success: color.successText,
  warning: color.warningText,
  danger: color.dangerText,
};

const formatSize = (bytes: number) =>
  bytes >= 1_048_576 ? `${(bytes / 1_048_576).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`;

/** A 4 pt bar that runs while the length of the wait is unknown (Preparing, Checking). */
export function IndeterminateBar({ label }: { label: string }) {
  const [x] = useState(() => new Animated.Value(0));
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(x, {
        toValue: 1,
        duration: motion.toast / 3,
        easing: Easing.inOut(Easing.ease),
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [x]);
  const translateX = x.interpolate({ inputRange: [0, 1], outputRange: [-width * 0.4, width] });
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      style={styles.track}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
    >
      <Animated.View style={[styles.fill, styles.indeterminate, { transform: [{ translateX }] }]} />
    </View>
  );
}

/**
 * UploadRow (06 §12.39, media-upload sheet 23.3): thumbnail 48 radius 12, the file's human name,
 * a 4 pt bar (a percentage while uploading, running while preparing or checking), the status as
 * icon plus "size · words", an optional caption, and the row actions at the end: Cancel while it
 * moves, Try again and Remove after a failure, Remove when refused. A held photo is dimmed.
 * Status changes are announced politely.
 */
export function UploadRow({
  state,
  label,
  onCancel,
  onRetry,
  onRemove,
  onReplace,
  onUploadAnother,
  heldCaption = 'Our team will check this photo.',
  kind = 'photo',
  onOpen,
}: {
  state: UploadRowState;
  /** What the file is, e.g. "Profile photo"; file names are never shown or sent. */
  label: string;
  onCancel: () => void;
  onRetry: () => void;
  onRemove: () => void;
  /** The line under a held photo; the host says what happens to it. */
  heldCaption?: string;
  /** Document form: "Replace" beside "Remove" on a ready file. */
  onReplace?: () => void;
  /** Document form: "Upload another" on a file the system could not accept. */
  onUploadAnother?: () => void;
  kind?: UploadRowKind;
  /** Document form: tapping the 48 thumbnail opens the owner's own view (P-06). */
  onOpen?: () => void;
}) {
  if (state.phase === 'idle') return null;
  const phase: Phase = state.phase;
  const doc = kind === 'document';
  const status =
    doc && DOCUMENT_LINE[phase] ? { ...STATUS[phase], line: DOCUMENT_LINE[phase] } : STATUS[phase];
  const percent = Math.round(state.progress * 100);
  const moving = phase === 'queued' || phase === 'preparing' || phase === 'uploading';
  const refused =
    phase === 'blocked' || phase === 'too_large' || phase === 'wrong_type' || phase === 'removed';
  const retryable = phase === 'failed' || phase === 'stopped';
  const words =
    phase === 'uploading'
      ? `${status.line} ${percent}%`
      : phase === 'sent'
        ? (state.message ?? status.line)
        : status.line;
  const line =
    state.size && !refused && phase !== 'sent' ? `${formatSize(state.size)} · ${words}` : words;
  const caption =
    phase === 'held'
      ? heldCaption
      : phase === 'failed' && state.message && !doc
        ? state.message
        : null;
  const ink = INK[status.tone];
  const Icon = status.icon && status.icon !== 'spin' ? status.icon : null;
  const noThumb = phase === 'blocked' || phase === 'removed';
  const ThumbIcon = noThumb ? ImageOff : doc ? FileText : ImageIcon;
  const thumb =
    state.previewUri && !noThumb ? (
      <Image
        source={{ uri: state.previewUri }}
        style={[styles.thumb, phase === 'held' && styles.dim]}
        accessibilityIgnoresInvertColors
        accessibilityLabel={`${label} preview`}
      />
    ) : (
      <View style={[styles.thumb, styles.placeholder]}>
        <ThumbIcon size={size.iconLg} strokeWidth={size.iconStroke} color={color.textTertiary} />
      </View>
    );
  return (
    <View style={styles.row}>
      {onOpen && !noThumb ? (
        <Pressable accessibilityRole="button" accessibilityLabel={`Open ${label}`} onPress={onOpen}>
          {thumb}
        </Pressable>
      ) : (
        thumb
      )}
      <View style={styles.body}>
        <Text variant="small" numberOfLines={1}>
          {label}
        </Text>
        {phase === 'uploading' ? (
          <View
            accessibilityRole="progressbar"
            accessibilityLabel={`Uploading ${label}`}
            accessibilityValue={{ min: 0, max: 100, now: percent }}
            style={styles.track}
          >
            <View style={[styles.fill, { width: `${percent}%` }]} />
          </View>
        ) : phase === 'preparing' || phase === 'checking' ? (
          <IndeterminateBar label={`${status.line}, ${label}`} />
        ) : null}
        <View style={styles.statusLine} accessibilityLiveRegion="polite">
          {status.icon === 'spin' ? (
            <ActivityIndicator size="small" color={ink} style={styles.spin} />
          ) : Icon ? (
            <View style={styles.statusIcon}>
              <Icon size={size.iconSm} strokeWidth={size.iconStroke} color={ink} />
            </View>
          ) : null}
          <Text variant="caption" style={[styles.flex, { color: ink }]}>
            {line}
          </Text>
        </View>
        {caption ? (
          <Text variant="caption" tone="tertiary">
            {caption}
          </Text>
        ) : null}
      </View>
      <View style={styles.actions}>
        {moving ? (
          <Button
            label="Cancel"
            variant="tertiary"
            size="sm"
            fullWidth={false}
            onPress={onCancel}
          />
        ) : null}
        {retryable ? (
          <>
            <Button
              label="Try again"
              variant="tertiary"
              size="sm"
              fullWidth={false}
              onPress={onRetry}
            />
            {doc ? null : (
              <IconButton icon={X} label="Remove" iconSize={size.iconMd} onPress={onRemove} />
            )}
          </>
        ) : null}
        {doc && phase === 'blocked' ? (
          <Button
            label="Upload another"
            variant="tertiary"
            size="sm"
            fullWidth={false}
            accessibilityHint={`Replaces ${label}`}
            onPress={onUploadAnother ?? onRemove}
          />
        ) : null}
        {doc && phase === 'ready' && onReplace ? (
          <Button
            label="Replace"
            variant="tertiary"
            size="sm"
            fullWidth={false}
            accessibilityHint={`Replaces ${label}`}
            onPress={onReplace}
          />
        ) : null}
        {(refused && !(doc && phase === 'blocked')) || phase === 'ready' ? (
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
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    gap: space[12],
    alignItems: 'center',
    paddingVertical: space[12],
  },
  thumb: {
    width: space[48],
    height: space[48],
    borderRadius: radius.tile,
    backgroundColor: color.bgSunken,
    overflow: 'hidden',
  },
  dim: { opacity: 0.45 },
  placeholder: { alignItems: 'center', justifyContent: 'center' },
  body: { flex: 1, gap: space[2], minWidth: 0 },
  flex: { flex: 1 },
  track: {
    height: space[4],
    borderRadius: radius.ctl,
    backgroundColor: color.borderSubtle,
    overflow: 'hidden',
    marginTop: space[4],
    marginBottom: space[2],
  },
  fill: { height: space[4], backgroundColor: color.actionPrimary },
  indeterminate: { width: '40%' },
  statusLine: { flexDirection: 'row', alignItems: 'flex-start', gap: space[8] },
  statusIcon: { paddingTop: space[2] },
  spin: { transform: [{ scale: 0.7 }] },
  actions: { flexDirection: 'row', alignItems: 'center' },
});
