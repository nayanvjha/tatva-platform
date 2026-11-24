import * as Clipboard from 'expo-clipboard';
import { Icon } from '@tatva/icons/native';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { color, radius, size, space } from '@/theme';
import { Text } from '../Text';
import { AFTER } from '../safety/copy';
import { BUBBLE, DELIVERY, PILL } from './copy';

export type Delivery = 'sending' | 'sent' | 'failed';

/**
 * MessageBubble (kit `bubble`, 51.3 and 51.10): radius 16 with the sender corner at 4, at most
 * 75 percent wide. Mine on the soft action fill, theirs raised with a hairline. Text only
 * (MSG-016, D-P9-03): nothing in a bubble is tappable, so links, numbers and emails stay plain,
 * selectable text; a long press offers "Copy text".
 */
export function MessageBubble({
  text,
  mine,
  hidden = false,
  hiddenState = null,
  reportedByMe = false,
  onLongPress,
  footer,
}: {
  text: string;
  mine: boolean;
  hidden?: boolean;
  /** Why it is hidden: pending review after reports, or removed by staff (SRS C-27). */
  hiddenState?: 'under_review' | 'removed' | null;
  /** The viewer reported it (trust-safety 227): a quiet line under the bubble. */
  reportedByMe?: boolean;
  onLongPress?: () => void;
  /** The delivery line under the last bubble of a group. */
  footer?: ReactNode;
}) {
  return (
    <View style={[styles.wrap, mine ? styles.wrapMine : styles.wrapTheirs]}>
      <Pressable
        onLongPress={hidden ? undefined : onLongPress}
        accessibilityRole="text"
        style={[styles.bubble, mine ? styles.mine : styles.theirs, hidden && styles.hidden]}
      >
        <Text
          variant="body"
          tone={hidden ? 'secondary' : 'primary'}
          selectable={!hidden}
          dataDetectorType="none"
        >
          {hidden ? (hiddenState === 'under_review' ? BUBBLE.underReview : BUBBLE.hidden) : text}
        </Text>
      </Pressable>
      {reportedByMe ? (
        <Text variant="caption" tone="secondary" accessibilityLiveRegion="polite">
          {AFTER.reportedMessage}
        </Text>
      ) : null}
      {footer}
    </View>
  );
}

/** Copies a message's text; returns false when the clipboard is not available. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await Clipboard.setStringAsync(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Delivery line (51.4): one line of fixed height, an icon plus words, so the bubble never
 * resizes. "Sending" until the server confirms; "Sent · 4:20 pm"; "Not sent. Tap to retry."
 */
export function DeliveryLine({
  state,
  time,
  onRetry,
  failedLabel = DELIVERY.failed,
}: {
  state: Delivery | 'theirs';
  time: string;
  onRetry?: () => void;
  failedLabel?: string;
}) {
  if (state === 'failed') {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={failedLabel}
        onPress={onRetry}
        hitSlop={space[12]}
        style={styles.delivery}
      >
        <Icon name="status-attention" size={size.iconSm} color={color.dangerText} />
        <Text variant="caption" tone="danger">
          {failedLabel}
        </Text>
      </Pressable>
    );
  }
  const icon = state === 'sending' ? 'status-pending' : state === 'sent' ? 'check' : null;
  const label =
    state === 'sending' ? DELIVERY.sending : state === 'sent' ? DELIVERY.sent(time) : time;
  return (
    <View style={styles.delivery} accessibilityLiveRegion={state === 'sending' ? 'polite' : 'none'}>
      {icon ? <Icon name={icon} size={size.iconSm} color={color.textSecondary} /> : null}
      <Text variant="caption" tone="secondary">
        {label}
      </Text>
    </View>
  );
}

/** A system line in the thread (51.3 "System line", MSG-008): centred, neutral, not a bubble. */
export function SystemLine({ text }: { text: string }) {
  return (
    <View style={styles.system} accessibilityRole="text">
      <Text variant="small" tone="secondary" style={styles.center}>
        {text}
      </Text>
    </View>
  );
}

/** One separator per calendar day (51.4): "Today", "Yesterday", then the full date. */
export function DaySeparator({ label }: { label: string }) {
  return (
    <View style={styles.day} accessibilityRole="header">
      <Text variant="caption" tone="secondary">
        {label}
      </Text>
    </View>
  );
}

/**
 * The new message pill (M-02 "Arrival, scrolled up"): sits above the composer in a zero-height
 * holder, so neither the list nor the composer changes size while the reader is in history.
 */
export function NewMessagePill({ count, onPress }: { count: number; onPress: () => void }) {
  if (count <= 0) return null;
  return (
    <View style={styles.pillHolder} pointerEvents="box-none">
      <Pressable
        accessibilityRole="button"
        accessibilityLiveRegion="polite"
        onPress={onPress}
        style={styles.pill}
      >
        <Text variant="small" style={styles.pillText}>
          {PILL.newMessages(count)}
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { maxWidth: '75%', gap: space[4], marginVertical: space[4] },
  wrapMine: { alignSelf: 'flex-end', alignItems: 'flex-end' },
  wrapTheirs: { alignSelf: 'flex-start', alignItems: 'flex-start' },
  bubble: { paddingVertical: space[8], paddingHorizontal: space[12], borderRadius: radius.card },
  mine: { backgroundColor: color.surfaceSelected, borderBottomRightRadius: space[4] },
  theirs: {
    backgroundColor: color.surfaceRaised,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
    borderBottomLeftRadius: space[4],
  },
  hidden: { backgroundColor: color.bgSunken, borderWidth: 0 },
  delivery: { flexDirection: 'row', alignItems: 'center', gap: space[4], minHeight: space[20] },
  system: { alignSelf: 'center', maxWidth: '85%', paddingVertical: space[8] },
  center: { textAlign: 'center' },
  day: { alignSelf: 'center', paddingVertical: space[8] },
  pillHolder: { height: 0, alignItems: 'center', overflow: 'visible' },
  pill: {
    position: 'absolute',
    bottom: space[8],
    minHeight: size.target,
    justifyContent: 'center',
    paddingHorizontal: space[16],
    borderRadius: radius.ctl,
    backgroundColor: color.actionPrimary,
  },
  pillText: { color: color.textOnAction },
});
