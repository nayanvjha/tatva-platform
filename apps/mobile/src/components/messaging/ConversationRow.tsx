import type { ConversationSummary } from '@tatva/contracts';
import { messagePreview } from '@tatva/core';
import { CircleSlash, Inbox, Lock } from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';
import { inboxTime } from '@/lib/dates';
import { color, size, space } from '@/theme';
import { Avatar, Badge, StatusPill, VerifiedBadge } from '../Display';
import { Text } from '../Text';
import { ROW } from './copy';

/**
 * ConversationRow (kit `convrow`, 51.1): avatar, name, the verified mark, one line of preview and
 * the time. One pill at most, and it replaces the preview (Declined, Closed; the professional's
 * New). Unread is weight, a darker preview and a bronze count. A former member has a neutral
 * avatar and no badge. The row is one button whose name says it all.
 */
export function ConversationRow({
  conversation: c,
  onPress,
  showNewPill = false,
  now = new Date(),
}: {
  conversation: ConversationSummary;
  onPress: () => void;
  /** The professional's New enquiries pill (M-01 professional). */
  showNewPill?: boolean;
  now?: Date;
}) {
  const cp = c.counterpart;
  const former = cp.is_former_member;
  const name = former
    ? ROW.formerMember
    : cp.kind === 'professional'
      ? cp.display_name
      : (cp.name ?? ROW.formerMember);
  const verified = cp.kind === 'professional' && !former;
  const unread = c.unread_count;
  const time = inboxTime(c.last_message_at ?? c.created_at, now);
  const pill =
    c.status === 'declined'
      ? ROW.declined
      : c.status === 'closed' || former
        ? ROW.closed
        : showNewPill && c.status === 'new'
          ? ROW.newEnquiry
          : null;
  const preview = c.last_message
    ? messagePreview({
        kind: c.last_message.kind,
        snippet: c.last_message.snippet,
        senderIsMe: c.last_message.sender_is_me,
      })
    : null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={ROW.a11y(name, verified, unread, time)}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <Avatar
        name={former ? '' : name}
        uri={cp.kind === 'professional' && !former ? (cp.cover?.url ?? null) : null}
      />
      <View style={styles.body}>
        <View style={styles.line}>
          <Text variant={unread > 0 ? 'label' : 'body'} numberOfLines={1} style={styles.name}>
            {name}
          </Text>
          {verified ? <VerifiedBadge compact /> : null}
          <Text variant="caption" tone="secondary" style={styles.time}>
            {time}
          </Text>
        </View>
        <View style={styles.line}>
          {pill ? (
            <StatusPill
              label={pill}
              tone={pill === ROW.newEnquiry ? 'info' : 'neutral'}
              icon={pill === ROW.declined ? CircleSlash : pill === ROW.closed ? Lock : Inbox}
            />
          ) : (
            <Text
              variant="small"
              tone={unread > 0 ? 'primary' : 'secondary'}
              numberOfLines={1}
              style={styles.preview}
            >
              {preview ?? ''}
            </Text>
          )}
          <Badge count={unread} />
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    gap: space[12],
    paddingVertical: space[12],
    paddingHorizontal: space[16],
    minHeight: size.target + space[24],
    alignItems: 'center',
    backgroundColor: color.surfaceRaised,
  },
  pressed: { backgroundColor: color.bgSubtle },
  body: { flex: 1, gap: space[4] },
  line: { flexDirection: 'row', alignItems: 'center', gap: space[8] },
  name: { flexShrink: 1 },
  time: { marginLeft: 'auto' },
  preview: { flex: 1 },
});
