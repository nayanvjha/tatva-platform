import type { ConversationDetail, Message } from '@tatva/contracts';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ConversationHeader } from '@/components/messaging/ConversationHeader';
import { renderMessage } from '@/components/messaging/MessageRenderer';
import { firstName } from '@/components/discovery/copy';
import { Skeleton } from '@/components/States';
import { messagingApi } from '@/lib/messaging';
import { color, space } from '@/theme';

/**
 * M-02 for now (phase 4.6, D-P9-64): where a sent enquiry lands, showing the thread read-only.
 * Phase 4.8 replaces this file with the full conversation (polling, sending, decline, call links).
 */
export default function Conversation() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [detail, setDetail] = useState<ConversationDetail | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  useEffect(() => {
    let live = true;
    const cid = String(id ?? '');
    void Promise.all([messagingApi.detail(cid), messagingApi.messages(cid)])
      .then(([d, m]) => {
        if (!live) return;
        setDetail(d);
        setMessages(m.data);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [id]);
  const back = () => (router.canGoBack() ? router.back() : router.replace('/messages'));
  if (!detail) {
    return (
      <SafeAreaView style={styles.safe}>
        <Skeleton preset="lines" />
      </SafeAreaView>
    );
  }
  const cp = detail.counterpart;
  const first = firstName(cp.kind === 'professional' ? cp.display_name : (cp.name ?? ''));
  const viewer = cp.kind === 'professional' ? 'homeowner' : 'professional';
  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom', 'left', 'right']}>
      <ConversationHeader counterpart={cp} subtitle={detail.category?.name ?? null} onBack={back} />
      <ScrollView contentContainerStyle={styles.list}>
        {messages.map((m) => (
          <View key={m.id}>
            {renderMessage(m, {
              viewer,
              counterpartFirst: first,
              readOnly: true,
              offline: false,
              declineNote: detail.declined?.note ?? null,
            })}
          </View>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: color.bgPage },
  list: { padding: space[16], gap: space[4] },
});
