import { uuidV4 } from '@tatva/core';
import type { SupplierEnquiryList, SupplierEnquiryThread } from '@tatva/contracts';
import { router } from 'expo-router';
import { MessageSquareText } from 'lucide-react-native';
import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { ApiError } from '@/lib/api';
import { formatDay, formatTime } from '@/lib/dates';
import { useLoad } from '@/lib/design';
import { productsApi } from '@/lib/products';
import { color, radius, space } from '@/theme';
import { Button } from '../Button';
import { ListRow } from '../Display';
import { EmptyState } from '../EmptyState';
import { PushedScreen } from '../PushedScreen';
import { Banner, Skeleton, useOffline } from '../States';
import { Text } from '../Text';
import { TextField } from '../TextField';
import { ASK_APP as A, PRODUCTS_APP } from './copy';

/**
 * EC-P-06 on the phone: "Your questions to suppliers" (EC-017 member side, D-EC-1707). Newest
 * first, each with the product, the supplier, its state and a "New answer" mark when the supplier
 * wrote since the member last looked. The supplier's phone number is never here, and neither is
 * the member's.
 */
export function EnquiryListScreen() {
  const offline = useOffline();
  const { data, error, reload } = useLoad<SupplierEnquiryList>(
    () => productsApi.enquiries(),
    'supplier-enquiries',
  );
  return (
    <PushedScreen title={A.mine}>
      {error && !data ? (
        <View style={styles.block}>
          <Banner tone="neutral" title={offline ? PRODUCTS_APP.offline : A.mineFailed} />
          <Button label={PRODUCTS_APP.tryAgain} variant="secondary" onPress={reload} />
        </View>
      ) : null}
      {!data && !error ? <Skeleton preset="row" /> : null}
      {data && data.data.length === 0 ? (
        <EmptyState icon={MessageSquareText} title={A.mineEmpty} body={A.mineEmptyLine} />
      ) : null}
      {data?.data.map((e) => (
        <ListRow
          key={e.id}
          title={e.product_name}
          supporting={`${e.other_party}. ${A.status[e.status]}${
            e.unread ? `. ${A.unread}` : ''
          }. ${formatDay(e.last_message_at)}`}
          onPress={() => router.push(`/products/enquiries/${e.id}`)}
          testID={`enquiry-${e.id}`}
        />
      ))}
      <Text variant="caption" tone="tertiary">
        {A.noPhone}
      </Text>
    </PushedScreen>
  );
}

/**
 * One enquiry on the phone: the product (opens its page while it is still listed), the messages in
 * order with who wrote each, and "Write again" while the enquiry is open. A send keeps its client id
 * across retries, so a dropped connection never sends the message twice.
 */
export function EnquiryThreadScreen({ id }: { id: string }) {
  const offline = useOffline();
  const { data, error, reload, setData } = useLoad<SupplierEnquiryThread>(
    () => productsApi.enquiry(id),
    `supplier-enquiry:${id}`,
  );
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const clientId = useRef(uuidV4());

  if (!data) {
    const gone = error instanceof ApiError && error.status === 404;
    return (
      <PushedScreen title={A.mine}>
        {error ? (
          <View style={styles.block}>
            <Banner
              tone="neutral"
              title={gone ? A.threadFailed : offline ? PRODUCTS_APP.offline : A.threadFailed}
            />
            {gone ? null : (
              <Button label={PRODUCTS_APP.tryAgain} variant="secondary" onPress={reload} />
            )}
          </View>
        ) : (
          <Skeleton preset="lines" />
        )}
      </PushedScreen>
    );
  }

  const e = data.enquiry;
  const send = async () => {
    const body = text.trim();
    if (!body) return;
    setBusy(true);
    setSendError(null);
    try {
      const next = await productsApi.reply(id, body, clientId.current);
      setData(next);
      setText('');
      clientId.current = uuidV4();
    } catch {
      setSendError(A.replyFailed);
    } finally {
      setBusy(false);
    }
  };

  return (
    <PushedScreen
      title={e.product_name}
      footer={
        data.can_reply ? (
          <Button
            label={A.replySend}
            loading={busy}
            loadingLabel={A.sending}
            disabled={offline || !text.trim()}
            reason={offline ? A.offline : undefined}
            onPress={() => void send()}
            testID="enquiry-send"
          />
        ) : undefined
      }
    >
      <View style={styles.block}>
        <Text variant="small" tone="secondary">
          {`${e.other_party}. ${A.status[e.status]}.`}
        </Text>
        {e.product_id ? (
          <ListRow
            title={A.product}
            supporting={e.product_name}
            onPress={() => router.push(`/products/${e.product_id}`)}
          />
        ) : null}
      </View>
      <View style={styles.messages}>
        {data.messages.map((m) => (
          <View
            key={m.id}
            style={[styles.bubble, m.from === 'member' ? styles.mine : styles.theirs]}
            accessibilityLabel={`${m.from === 'member' ? A.you : e.other_party}: ${m.body}`}
          >
            <Text variant="caption" tone="secondary">
              {`${m.from === 'member' ? A.you : e.other_party}, ${formatDay(m.created_at)} ${formatTime(m.created_at)}`}
            </Text>
            <Text variant="body">{m.body}</Text>
          </View>
        ))}
      </View>
      {data.can_reply ? (
        <TextField
          label={A.replyLabel}
          value={text}
          onChangeText={setText}
          maxLength={2000}
          multiline
          testID="enquiry-reply"
        />
      ) : (
        <Text variant="small" tone="secondary">
          {A.closedLine}
        </Text>
      )}
      {sendError ? <Banner tone="danger" title={sendError} /> : null}
      <Text variant="caption" tone="tertiary">
        {A.noPhone}
      </Text>
    </PushedScreen>
  );
}

const styles = StyleSheet.create({
  block: { gap: space[8] },
  messages: { gap: space[12] },
  bubble: { gap: space[4], padding: space[12], borderRadius: radius.card },
  mine: { backgroundColor: color.surfaceSelected, marginLeft: space[32] },
  theirs: { backgroundColor: color.bgSubtle, marginRight: space[32] },
});
