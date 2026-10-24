import type { ConversationSummary } from '@tatva/contracts';
import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { waitingAge } from '@/lib/dates';
import { color, size, space } from '@/theme';
import { Button } from '../Button';
import { Card, Divider } from '../Display';
import { Text } from '../Text';
import { ConversationRow } from './ConversationRow';
import { P10_ENQUIRIES } from './copy';
import { openConversation } from './InboxScreen';

/** P-10 shows at most this many enquiry rows (tatva-messaging-professional, "Verified and active"). */
export const P10_ENQUIRY_ROWS = 2;

/**
 * The P-10 "New enquiries" block (prompt 27, P9.13): "{n} waiting for your reply", "Oldest:
 * {age}", up to two rows oldest first that open M-02, and "Reply", the only filled button, which
 * opens M-01 on New enquiries. No money, lead or score words. Offline keeps the rows readable and
 * disables "Reply" with its caption. With no new enquiries the caller keeps its calm empty block.
 */
export function EnquiryBlock({
  rows,
  total,
  offline,
  now = new Date(),
}: {
  /** New enquiries, oldest first (the API's `new` filter). */
  rows: ConversationSummary[];
  /** `meta.new_total`; falls back to the rows loaded. */
  total: number | null;
  offline: boolean;
  now?: Date;
}) {
  const n = total ?? rows.length;
  const oldest = rows[0];
  return (
    <Card style={styles.block}>
      <View style={styles.head}>
        <Text variant="title3" accessibilityRole="header">
          {P10_ENQUIRIES.title}
        </Text>
        <Text variant="body">{P10_ENQUIRIES.waiting(n)}</Text>
        {oldest ? (
          <Text variant="caption" tone="secondary" style={styles.tabular}>
            {P10_ENQUIRIES.oldest(waitingAge(oldest.enquiry_at, now))}
          </Text>
        ) : null}
      </View>
      <View style={styles.rows}>
        {rows.slice(0, P10_ENQUIRY_ROWS).map((c) => (
          <View key={c.id}>
            <Divider />
            <ConversationRow
              conversation={c}
              waiting
              now={now}
              onPress={() => openConversation(c, 'P-10')}
            />
          </View>
        ))}
      </View>
      <Button
        label={P10_ENQUIRIES.reply}
        disabled={offline}
        reason={offline ? P10_ENQUIRIES.offline : undefined}
        onPress={() => router.navigate({ pathname: '/messages', params: { filter: 'new' } })}
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  block: { gap: space[12], padding: space[16] },
  head: { gap: space[4] },
  rows: {
    marginHorizontal: -space[16],
    borderBottomWidth: size.hairline,
    borderBottomColor: color.borderSubtle,
  },
  tabular: { fontVariant: ['tabular-nums'] },
});
