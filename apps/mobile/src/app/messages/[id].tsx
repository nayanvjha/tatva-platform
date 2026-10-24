import { useLocalSearchParams } from 'expo-router';
import { ConversationScreen } from '@/components/messaging/ConversationScreen';

/**
 * M-02 Conversation (P9 phase 4.8, D-P9-25): `/messages/{id}`, the M-03 success, inbox rows, home
 * blocks and `tatva://messages/{id}` land here. `from` names the screen that opened it for
 * `conversation_opened`.
 */
export default function Conversation() {
  const { id, from } = useLocalSearchParams<{ id: string; from?: string }>();
  return <ConversationScreen key={String(id)} id={String(id ?? '')} from={from ?? null} />;
}
