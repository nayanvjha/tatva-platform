/*
 * AI3-14: the Studio layout's project steps at the top of the phone sheet's Design tab, and the
 * home's "More ways to start". Plain rows (no animation, no images) so a low-end Android phone draws
 * them at once. Each step shows that part of the same project; each start opens a screen that
 * already exists and shows only while its own switch is on.
 */

import { router } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';
import { featureOn, useFeatures } from '@/lib/features';
import { radius, size, space } from '@/theme';
import { workspaceColor as c } from '@/theme/workspace';
import { STATE_WORDS, UX_COPY, studioUxOn, type SpineStep, type SpineStepId } from './studio-ux';
import { WsSection, WsText } from './ws-kit';

export function StudioSteps({
  steps,
  onStep,
}: {
  steps: readonly SpineStep[];
  onStep: (id: SpineStepId) => void;
}) {
  return (
    <View testID="ws-studio-steps">
      <WsSection title={UX_COPY.stepsTitle}>
        <View style={s.list}>
          {steps.map((step) => (
            <Pressable
              key={step.id}
              testID={`ws-step-${step.id}`}
              accessibilityRole="button"
              accessibilityLabel={`${step.label}. ${step.detail}. ${STATE_WORDS[step.state]}`}
              accessibilityHint={UX_COPY.stepHint}
              accessibilityState={{ selected: step.state === 'now' }}
              onPress={() => onStep(step.id)}
              style={[s.row, step.state === 'now' ? s.now : null]}
            >
              <View style={s.flex}>
                <WsText variant="small">{step.label}</WsText>
                <WsText variant="caption" tone="secondary">
                  {step.detail}
                </WsText>
              </View>
              <WsText variant="caption" tone="secondary">
                {STATE_WORDS[step.state]}
              </WsText>
            </Pressable>
          ))}
        </View>
      </WsSection>
    </View>
  );
}

/** The home's extra starts with the Studio layout: the room designer and the moodboards. */
export function StudioMoreStarts() {
  const features = useFeatures();
  if (!studioUxOn(features)) return null;
  const starts = [
    featureOn(features, 'design_canvas')
      ? {
          id: 'sizes',
          label: UX_COPY.startSizes,
          body: UX_COPY.startSizesBody,
          go: () => router.push('/design/new'),
        }
      : null,
    featureOn(features, 'collections')
      ? {
          id: 'boards',
          label: UX_COPY.startBoards,
          body: UX_COPY.startBoardsBody,
          go: () => router.push('/boards'),
        }
      : null,
  ].filter((x) => x !== null);
  if (starts.length === 0) return null;
  return (
    <View testID="ws-studio-starts">
      <WsSection title={UX_COPY.moreStarts}>
        <View style={s.list}>
          {starts.map((x) => (
            <Pressable
              key={x.id}
              testID={`ws-start-${x.id}`}
              accessibilityRole="button"
              accessibilityLabel={`${x.label}. ${x.body}`}
              onPress={x.go}
              style={s.row}
            >
              <View style={s.flex}>
                <WsText variant="small">{x.label}</WsText>
                <WsText variant="caption" tone="secondary">
                  {x.body}
                </WsText>
              </View>
            </Pressable>
          ))}
        </View>
      </WsSection>
    </View>
  );
}

const s = StyleSheet.create({
  list: { gap: space[4] },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[8],
    minHeight: size.target,
    paddingVertical: space[8],
    paddingHorizontal: space[12],
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.borderSubtle,
    borderRadius: radius.ctl,
    backgroundColor: c.surfaceCard,
  },
  now: { borderColor: c.borderSelected },
  flex: { flex: 1, gap: space[2] },
});
