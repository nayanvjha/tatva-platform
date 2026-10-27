import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { color, radius, space } from '@/theme';
import { Button } from '../Button';
import { Stack } from '../Layout';
import { Text } from '../Text';
import { AIConsentSheet } from './AIConsentSheet';
import { AIStatePanel } from './AIStatePanel';
import { AITag, AITagCorner } from './AITag';
import { AI_STATE_NAMES, type AiStateName } from './copy';
import { GenerationProgress } from './GenerationProgress';
import { UsageMeter } from './UsageMeter';

/** Kit sample values only; `{n}` and `{reset date}` stand in for limits that are not decided. */
const RESET = '2026-11-01T00:00:00.000Z';

/**
 * Kit gallery entries for the MB-8 AI components (prompt 68.3 to 68.6, AI-11): the AITag variants,
 * the consent sheet in first-use and review mode, GenerationProgress staged and uploading, the
 * UsageMeter plenty and low, and every AI-11 state one at a time.
 */
export function AiKit({ toast }: { toast: (text: string) => void }) {
  const [sheet, setSheet] = useState<'first' | 'review' | null>(null);
  const [index, setIndex] = useState(0);
  const state: AiStateName = AI_STATE_NAMES[index] ?? 'consent_needed';
  return (
    <Stack gap={16}>
      <Text variant="label">AITag</Text>
      <View style={styles.row}>
        <AITag />
        <View style={styles.image}>
          <AITagCorner variant="scrim" />
        </View>
        <View style={styles.thumb}>
          <AITagCorner variant="icon" />
        </View>
      </View>

      <Text variant="label">AIConsentSheet</Text>
      <Button
        label="Open consent, first use"
        variant="secondary"
        size="md"
        onPress={() => setSheet('first')}
      />
      <Button
        label="Open consent, review"
        variant="secondary"
        size="md"
        onPress={() => setSheet('review')}
      />
      <AIConsentSheet
        visible={sheet !== null}
        review={sheet === 'review'}
        givenOn="Tue 29 Sep 2026"
        onAgree={() => {
          setSheet(null);
          toast('Agreed');
        }}
        onNotNow={() => setSheet(null)}
        onClose={() => setSheet(null)}
        onWithdraw={() => {
          setSheet(null);
          toast('Turned off');
          return true;
        }}
      />

      <Text variant="label">GenerationProgress</Text>
      <GenerationProgress
        progress={{ stage: 'concept', concept: 2, of: 3 }}
        onCancel={() => toast('Stopped')}
      />
      <GenerationProgress uploadPercent={62} onCancel={() => toast('Stopped')} />

      <Text variant="label">UsageMeter</Text>
      <UsageMeter status={{ enabled: true, remaining: 12, reset_at: RESET, warn_at: 2 }} />
      <UsageMeter status={{ enabled: true, remaining: 2, reset_at: RESET, warn_at: 2 }} />

      <Text variant="label">{`AI-11 state ${index + 1} of ${AI_STATE_NAMES.length}: ${state}`}</Text>
      <AIStatePanel
        state={state}
        vars={{ percent: 62, ready: 2, total: 3, n: 2, resetDate: 'Sun 1 Nov 2026' }}
        onAction={(a) => toast(a)}
      />
      <Button
        label="Next state"
        variant="secondary"
        size="md"
        onPress={() => setIndex((i) => (i + 1) % AI_STATE_NAMES.length)}
      />
    </Stack>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space[12], flexWrap: 'wrap' },
  image: {
    width: space[80] + space[64],
    height: space[80] + space[16],
    borderRadius: radius.tile,
    backgroundColor: color.surfaceInverse,
  },
  thumb: {
    width: space[56],
    height: space[56],
    borderRadius: radius.tile,
    backgroundColor: color.bgSunken,
  },
});
