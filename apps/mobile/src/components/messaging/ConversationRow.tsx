import type { ConversationSummary } from '@tatva/contracts';
import { messagePreview } from '@tatva/core';
import { Pressable, StyleSheet, View } from 'react-native';
import { inboxTime, waitingAge } from '@/lib/dates';
import { color, size, space } from '@/theme';
import { Avatar, Badge, StatusPill, Tag, VerifiedBadge } from '../Display';
import { Text } from '../Text';
import { ROW } from './copy';

/**
 * ConversationRow (kit `convrow`, 51.1): avatar, name, the verified mark, one line of preview and
 * the time. The row sits on the page's ivory ground and the list draws the rules, as the sheet's
 * "ruled list on ivory" does; pressed is the subtle ground. The name wraps to two lines before it
 * truncates (A11Y-22), so a long name or a large text size is never cut to one line. One pill at most, and it replaces the preview (Declined, Closed). A professional's
 * new enquiry carries the "Enquiry" tag after the name and a context line ("{trade}, {area}", or
 * the area alone, or no line; never "Unknown"). In New enquiries and on P-10 the time reads
 * "Waiting {age}" from when the enquiry started, in neutral caption text. Unread is weight, a
 * darker preview and a bronze count. A former member has a neutral avatar and no badge. The row
 * is one button whose name says it all.
 */
export function ConversationRow({
  conversation: c,
  onPress,
  showNewPill = false,
  showContext = showNewPill,
  waiting = false,
  now = new Date(),
}: {
  conversation: ConversationSummary;
  onPress: () => void;
  /** The professional's "Enquiry" tag on a new enquiry (M-01 professional). */
  showNewPill?: boolean;
  /** The trade and area line under a new enquiry's name (M-01; not on P-10). */
  showContext?: boolean;
  /** "Waiting {age}" in place of the time (New enquiries, P-10). */
  waiting?: boolean;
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
  const isNew = c.status === 'new' && !former;
  const time =
    waiting && isNew
      ? ROW.waiting(waitingAge(c.enquiry_at, now))
      : inboxTime(c.last_message_at ?? c.created_at, now);
  const tag = showNewPill && isNew;
  const context =
    tag && showContext
      ? [c.category?.name, c.locality?.name].filter(Boolean).join(', ') || null
      : null;
  const pill =
    c.read_only_reason === 'blocked'
      ? ROW.blocked
      : c.status === 'declined'
        ? ROW.declined
        : c.status === 'closed' || former
          ? ROW.closed
          : null;
  const preview = c.last_message
    ? messagePreview({
        kind: c.last_message.kind,
        snippet: c.last_message.snippet,
        senderIsMe: c.last_message.sender_is_me,
        // A board card's snippet is its title while the share is active (D-MB3-08).
        title: c.last_message.kind === 'board' ? c.last_message.snippet : null,
      })
    : null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={ROW.a11y(name, verified, unread, time, tag ? ROW.newEnquiry : null)}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <Avatar
        name={former ? '' : name}
        uri={cp.kind === 'professional' && !former ? (cp.cover?.url ?? null) : null}
      />
      <View style={styles.body}>
        <View style={[styles.line, styles.nameLine]}>
          <Text variant={unread > 0 ? 'label' : 'body'} numberOfLines={2} style={styles.name}>
            {name}
          </Text>
          {verified ? <VerifiedBadge compact /> : null}
          {tag ? <Tag label={ROW.newEnquiry} /> : null}
          <Text variant="caption" tone="secondary" style={[styles.time, styles.tabular]}>
            {time}
          </Text>
        </View>
        {context ? (
          <Text variant="caption" tone="secondary" numberOfLines={1}>
            {context}
          </Text>
        ) : null}
        <View style={styles.line}>
          {pill ? (
            <StatusPill
              label={pill}
              tone="neutral"
              icon={
                pill === ROW.blocked
                  ? 'status-blocked'
                  : pill === ROW.declined
                    ? 'status-unavailable'
                    : 'locked'
              }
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
  },
  pressed: { backgroundColor: color.bgSubtle },
  body: { flex: 1, gap: space[4] },
  line: { flexDirection: 'row', alignItems: 'center', gap: space[8] },
  // A wrapped name keeps the time on its first line.
  nameLine: { alignItems: 'flex-start' },
  name: { flexShrink: 1 },
  time: { marginLeft: 'auto' },
  tabular: { fontVariant: ['tabular-nums'] },
  preview: { flex: 1 },
});
