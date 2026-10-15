import { CircleCheck, CircleX } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';
import { color, radius, size, space } from '@/theme';
import { Text } from './Text';

/**
 * ProgressSteps (kit 40.38, horizontal): the words first ("Step 2 of 7: Service area" in
 * caption), then a segmented bar, 4 high, gap 4; done and current bronze, upcoming subtle.
 * Never a percentage or a time estimate, nothing pulses. One accessible element that reads the
 * text line. On onboarding it sits in the AppBar title slot (`<AppBar title={<ProgressSteps />}>`
 * or TaskScreen `progress`).
 */
export function ProgressSteps({
  step,
  total,
  label,
}: {
  /** 1-based current step. */
  step: number;
  total: number;
  /** The current step's name. */
  label?: string;
}) {
  const text = `Step ${step} of ${total}${label ? `: ${label}` : ''}`;
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={text}
      accessibilityValue={{ min: 1, max: total, now: step }}
      style={styles.wrap}
    >
      <Text variant="caption" tone="tertiary">
        {text}
      </Text>
      <View style={styles.bar}>
        {Array.from({ length: total }, (_, i) => (
          <View
            key={i}
            testID={`progress-segment-${i}`}
            style={[styles.segment, i < step && styles.segmentOn]}
          />
        ))}
      </View>
    </View>
  );
}

export type TimelineState = 'done' | 'current' | 'upcoming' | 'blocked';

/**
 * Timeline (kit 40.38, vertical): verification status. Each node is icon plus label plus date:
 * done circle-check in success, current a bronze ring, upcoming an empty control circle, blocked
 * circle-x in danger. A 1 pt rule joins the nodes.
 */
export function Timeline({
  steps,
}: {
  steps: { state: TimelineState; title: string; detail?: string }[];
}) {
  return (
    <View accessibilityRole="list" style={styles.timeline}>
      {steps.map((s, i) => {
        const last = i === steps.length - 1;
        const stateWord =
          s.state === 'done'
            ? 'done'
            : s.state === 'current'
              ? 'current'
              : s.state === 'blocked'
                ? 'needs attention'
                : 'not yet';
        return (
          <View
            key={`${s.title}-${i}`}
            accessible
            accessibilityLabel={[s.title, s.detail, stateWord].filter(Boolean).join(', ')}
            style={[styles.step, !last && styles.stepGap]}
          >
            {!last ? <View style={styles.rule} /> : null}
            <View style={styles.node}>
              {s.state === 'done' ? (
                <CircleCheck
                  size={size.iconLg}
                  strokeWidth={size.iconStroke}
                  absoluteStrokeWidth
                  color={color.successText}
                />
              ) : s.state === 'blocked' ? (
                <CircleX
                  size={size.iconLg}
                  strokeWidth={size.iconStroke}
                  absoluteStrokeWidth
                  color={color.dangerText}
                />
              ) : (
                <View style={[styles.ring, s.state === 'current' && styles.ringCurrent]} />
              )}
            </View>
            <View style={styles.text}>
              <Text variant="body" tone={s.state === 'upcoming' ? 'tertiary' : 'primary'}>
                {s.title}
              </Text>
              {s.detail ? (
                <Text variant="caption" tone="tertiary" style={styles.detail}>
                  {s.detail}
                </Text>
              ) : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}

const NODE = size.iconLg;
const RING = space[16] + space[2];

const styles = StyleSheet.create({
  wrap: { gap: space[8], width: '100%' },
  bar: { flexDirection: 'row', gap: space[4], width: '100%' },
  segment: {
    flex: 1,
    height: space[4],
    borderRadius: radius.ctl,
    backgroundColor: color.borderSubtle,
  },
  segmentOn: { backgroundColor: color.actionPrimary },
  timeline: { width: '100%' },
  step: { flexDirection: 'row', gap: space[12] },
  stepGap: { paddingBottom: space[20] },
  rule: {
    position: 'absolute',
    left: NODE / 2 - size.hairline / 2,
    top: NODE + space[2],
    bottom: space[2],
    width: size.hairline,
    backgroundColor: color.borderDefault,
  },
  node: { width: NODE, height: NODE, alignItems: 'center', justifyContent: 'center' },
  ring: {
    width: RING,
    height: RING,
    borderRadius: radius.ctl,
    borderWidth: size.hairline,
    borderColor: color.borderControl,
  },
  ringCurrent: {
    borderWidth: size.indicator,
    borderColor: color.borderSelected,
    backgroundColor: color.surfaceSelected,
  },
  text: { flex: 1, minWidth: 0 },
  detail: { fontVariant: ['tabular-nums'] },
});
