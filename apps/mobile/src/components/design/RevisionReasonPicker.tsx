import {
  REVISION_REASON_CONSENT_WORDS,
  REVISION_REASON_LABELS,
  REVISION_REASON_PROMPT,
  REVISION_REASON_SKIP,
  REVISION_REASON_THANKS,
  RevisionReasonCode,
} from '@tatva/contracts';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { FilterChip } from '@/components/Display';
import { Text } from '@/components/Text';
import { space } from '@/theme';

/**
 * AI3-12: the one-tap "Why did you change it?" picker a professional sees after saving version 2
 * or later of a room designer design. One tap sends the reason and closes it; Skip keeps nothing.
 * The tap is the consent for that one answer, so the words say what Tatva keeps. A failed send is
 * dropped quietly: the design is already saved and nothing else depends on the answer.
 */
export function RevisionReasonPicker({
  send,
  onDone,
}: {
  send: (code: RevisionReasonCode) => Promise<unknown>;
  onDone: () => void;
}) {
  const [state, setState] = useState<'asking' | 'sending' | 'thanks'>('asking');
  if (state === 'thanks')
    return (
      <View style={styles.wrap} testID="revision-reason-thanks">
        <Text tone="secondary">{REVISION_REASON_THANKS}</Text>
      </View>
    );
  const pick = (code: RevisionReasonCode) => {
    if (state !== 'asking') return;
    setState('sending');
    send(code).then(
      () => setState('thanks'),
      () => onDone(),
    );
  };
  return (
    <View style={styles.wrap} testID="revision-reason-picker">
      <Text variant="label">{REVISION_REASON_PROMPT}</Text>
      <Text tone="secondary">{REVISION_REASON_CONSENT_WORDS}</Text>
      <View style={styles.chips}>
        {RevisionReasonCode.options.map((code) => (
          <FilterChip
            key={code}
            testID={`revision-reason-${code}`}
            label={REVISION_REASON_LABELS[code]}
            selected={false}
            onPress={() => pick(code)}
          />
        ))}
      </View>
      <Button
        label={REVISION_REASON_SKIP}
        variant="tertiary"
        size="sm"
        fullWidth={false}
        disabled={state === 'sending'}
        onPress={onDone}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space[8], paddingVertical: space[8] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
});
