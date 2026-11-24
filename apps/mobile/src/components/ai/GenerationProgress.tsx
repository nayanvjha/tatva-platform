import type { AiProgress } from '@tatva/contracts';
import { Check, Circle } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';
import { color, radius, size, space } from '@/theme';
import { Button } from '../Button';
import { Text } from '../Text';
import { PROGRESS } from './copy';

type StepId = 'checking' | 'making' | 'finishing';
const STEPS: { id: StepId; label: string }[] = [
  { id: 'checking', label: PROGRESS.checking },
  { id: 'making', label: PROGRESS.making },
  { id: 'finishing', label: PROGRESS.finishing },
];

/** Which named step a server stage belongs to (`AiStage`, prompt 68.5 stages). */
function stepIndex(stage: AiProgress['stage']): number {
  switch (stage) {
    case 'queued':
      return -1;
    case 'checking_photo':
    case 'preparing_mask':
      return 0;
    case 'preparing_brief':
    case 'generating':
    case 'concept':
    case 'calling_provider':
      return 1;
    case 'validating':
    case 'storing':
    case 'checking':
    case 'saving':
    case 'compositing':
      return 2;
  }
}

/**
 * GenerationProgress (prompt 68.5): the honest wait, in the place the result will appear. Named
 * stages with a check per finished stage and "{n} of {m}" while concepts arrive; a determinate bar
 * and a percentage only for the upload, the one stage with real progress. No bar that creeps, no
 * invented percentage. "Cancel" is first in focus order and asks nothing. Stage changes are
 * announced politely.
 */
export function GenerationProgress({
  progress,
  uploadPercent,
  onCancel,
  cancelling = false,
}: {
  /** The run's progress from `GET /ai/runs/:id`; omitted while the photo uploads. */
  progress?: AiProgress;
  /** Real upload progress, 0 to 100; when given the upload stage shows. */
  uploadPercent?: number;
  onCancel: () => void;
  cancelling?: boolean;
}) {
  const uploading = uploadPercent !== undefined;
  const current = uploading || !progress ? -1 : stepIndex(progress.stage);
  const count =
    progress?.concept !== undefined && progress.of !== undefined
      ? PROGRESS.of(progress.concept, progress.of)
      : null;
  const pct = uploading ? Math.max(0, Math.min(100, uploadPercent)) : 0;
  const live = uploading
    ? PROGRESS.uploading
    : current < 0
      ? PROGRESS.queued
      : [STEPS[current]!.label, count].filter(Boolean).join(', ');

  return (
    <View style={styles.root} testID="generation-progress">
      <Button
        label={PROGRESS.cancel}
        variant="tertiary"
        size="md"
        fullWidth={false}
        loading={cancelling}
        onPress={onCancel}
      />
      <Text
        variant="small"
        tone="secondary"
        accessibilityLiveRegion="polite"
        accessibilityRole="text"
        testID="generation-stage"
      >
        {live}
      </Text>
      {uploading ? (
        <View
          accessible
          accessibilityRole="progressbar"
          accessibilityLabel={PROGRESS.uploading}
          accessibilityValue={{ min: 0, max: 100, now: pct, text: PROGRESS.uploadValue(pct) }}
          style={styles.uploadRow}
        >
          <View style={styles.track}>
            <View style={[styles.fill, { width: `${pct}%` }]} />
          </View>
          <Text variant="small" tone="secondary" style={styles.tabular}>
            {`${Math.round(pct)}%`}
          </Text>
        </View>
      ) : (
        <View style={styles.steps}>
          {STEPS.map((s, i) => {
            const done = i < current;
            const now = i === current;
            const name = [s.label, now ? count : null, done ? PROGRESS.done : null]
              .filter(Boolean)
              .join(', ');
            return (
              <View key={s.id} style={styles.step} accessible accessibilityLabel={name}>
                {done ? (
                  <Check
                    size={size.iconSm}
                    strokeWidth={size.iconStroke}
                    absoluteStrokeWidth
                    color={color.successText}
                  />
                ) : (
                  <Circle
                    size={size.iconSm}
                    strokeWidth={size.iconStroke}
                    absoluteStrokeWidth
                    color={now ? color.textPrimary : color.textDisabled}
                  />
                )}
                <Text variant={now ? 'label' : 'small'} tone={now || done ? 'primary' : 'tertiary'}>
                  {s.label}
                </Text>
                {now && count ? (
                  <Text variant="small" tone="secondary" style={styles.tabular}>
                    {count}
                  </Text>
                ) : null}
              </View>
            );
          })}
        </View>
      )}
      <Text variant="caption" tone="tertiary">
        {PROGRESS.leave}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: space[12], alignItems: 'flex-start', width: '100%' },
  uploadRow: { flexDirection: 'row', alignItems: 'center', gap: space[12], alignSelf: 'stretch' },
  track: {
    flex: 1,
    height: space[4],
    borderRadius: radius.ctl,
    backgroundColor: color.bgSunken,
    overflow: 'hidden',
  },
  fill: { height: '100%', backgroundColor: color.actionPrimary },
  tabular: { fontVariant: ['tabular-nums'] },
  steps: { gap: space[8] },
  step: { flexDirection: 'row', alignItems: 'center', gap: space[8], minHeight: size.target },
});
