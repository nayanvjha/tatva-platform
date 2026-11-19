import type { PlanFinding, PlanScene } from '@tatva/contracts';
import { useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button } from '@/components/Button';
import { Text } from '@/components/Text';
import { usePlanConversation } from '@/lib/plans';
import { useReducedMotion } from '@/lib/use-reduced-motion';
import { color, radius, space, typography } from '@/theme';
import { PLAN_APP } from './copy';

/**
 * BF-151 section 7 items 4 to 9: "Ask about this plan", a bottom sheet (React Native core `Modal`,
 * no new module) with a message list and a composer. Tatva's rule-based reader answers in the app
 * from the plan in memory, and each answer carries its exact honesty label. The phone changes
 * nothing: there is no preview, no save and no undo here. The composer stays above the keyboard
 * and inside the safe areas; reduced motion turns the slide off.
 */
export function ConversationSheet({
  visible,
  onClose,
  planId,
  plan,
  findings,
  selectedRoomId,
}: {
  visible: boolean;
  onClose: () => void;
  planId: string;
  plan: PlanScene;
  findings: readonly PlanFinding[];
  selectedRoomId: string | null;
}) {
  const reduced = useReducedMotion();
  const { messages, ask } = usePlanConversation(planId, plan, findings, selectedRoomId);
  const [draft, setDraft] = useState('');
  const scroll = useRef<ScrollView>(null);
  const send = (text: string) => {
    if (!text.trim()) return;
    ask(text);
    setDraft('');
  };
  return (
    <Modal
      visible={visible}
      transparent
      animationType={reduced ? 'none' : 'slide'}
      onRequestClose={onClose}
    >
      <View style={styles.scrim}>
        <KeyboardAvoidingView
          style={styles.flex}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
          <SafeAreaView style={styles.sheet} edges={['bottom', 'left', 'right']}>
            <View style={styles.head}>
              <Text variant="title3" accessibilityRole="header">
                {PLAN_APP.askTitle}
              </Text>
              <Button
                label={PLAN_APP.close}
                variant="tertiary"
                size="md"
                fullWidth={false}
                onPress={onClose}
              />
            </View>
            <ScrollView
              ref={scroll}
              style={styles.flex}
              contentContainerStyle={styles.messages}
              onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: !reduced })}
              keyboardShouldPersistTaps="handled"
              testID="conversation-messages"
            >
              {messages.length === 0 ? (
                <Text variant="bodyLg" tone="secondary">
                  {PLAN_APP.askLead}
                </Text>
              ) : null}
              {messages.map((m) => (
                <View
                  key={m.id}
                  style={[styles.bubble, m.from === 'you' ? styles.you : styles.tatva]}
                  accessible
                  accessibilityLabel={`${m.from === 'you' ? PLAN_APP.you : PLAN_APP.tatva}: ${m.text}${m.answer ? `. ${m.answer.label}` : ''}`}
                >
                  <Text variant="bodyLg">{m.text}</Text>
                  {m.answer?.examples.map((ex) => (
                    <Button
                      key={ex}
                      label={ex}
                      variant="secondary"
                      size="md"
                      onPress={() => send(ex)}
                    />
                  ))}
                  {m.answer ? (
                    <Text variant="small" tone="tertiary">
                      {m.answer.label}
                    </Text>
                  ) : null}
                </View>
              ))}
            </ScrollView>
            <View style={styles.composer}>
              <TextInput
                value={draft}
                onChangeText={setDraft}
                placeholder={PLAN_APP.composer}
                placeholderTextColor={color.textTertiary}
                accessibilityLabel={PLAN_APP.composer}
                style={styles.input}
                maxLength={600}
                returnKeyType="send"
                onSubmitEditing={() => send(draft)}
                testID="conversation-input"
              />
              <Button
                label={PLAN_APP.send}
                size="md"
                fullWidth={false}
                disabled={!draft.trim()}
                onPress={() => send(draft)}
              />
            </View>
          </SafeAreaView>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  scrim: { flex: 1, backgroundColor: color.scrim, paddingTop: space[40] },
  sheet: {
    flex: 1,
    backgroundColor: color.bgPage,
    borderTopLeftRadius: radius.card,
    borderTopRightRadius: radius.card,
    paddingHorizontal: space[16],
    paddingTop: space[12],
  },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 44,
  },
  messages: { gap: space[8], paddingVertical: space[12] },
  bubble: { padding: space[12], borderRadius: radius.tile, gap: space[8], maxWidth: '92%' },
  you: { alignSelf: 'flex-end', backgroundColor: color.surfaceSelected },
  tatva: {
    alignSelf: 'flex-start',
    backgroundColor: color.surfaceCard,
    borderWidth: 1,
    borderColor: color.borderSubtle,
  },
  composer: {
    flexDirection: 'row',
    gap: space[8],
    alignItems: 'center',
    paddingVertical: space[8],
  },
  input: {
    flex: 1,
    minHeight: 44,
    ...typography.bodyLg,
    paddingHorizontal: space[12],
    borderRadius: radius.tile,
    borderWidth: 1,
    borderColor: color.borderStrong,
    color: color.textPrimary,
    backgroundColor: color.surfaceCard,
  },
});
