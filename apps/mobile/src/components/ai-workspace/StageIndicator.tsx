/*
 * 02-SCREEN-SPECS.md section 4.1 "Stage indicator" (05-DESIGN-SYSTEM section 9): the one stage line
 * over the canvas during a run and a static row of stage marks, in the pattern of
 * `components/ai/GenerationProgress.tsx` (a check per finished stage, a ring for the current one).
 * Driven only by `WorkspaceRun.stage`, `concept` and `of`: no percentage, no timer, no animation.
 * Changes are announced politely.
 */

import type { WorkspaceRun } from '@tatva/contracts';
import { Check, Circle } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';
import { radius, size, space } from '@/theme';
import { workspaceColor as c } from '@/theme/workspace';
import { t } from './workspace-copy';
import { runView, stageLine } from './workspace-model';
import { WsText } from './ws-kit';

const STEPS = [
  { id: 'queued', label: () => t('ws.state.queued') },
  { id: 'generating', label: () => t('ws.state.generating_one') },
  { id: 'saving', label: () => t('ws.state.saving') },
] as const;

function stepIndex(run: WorkspaceRun): number {
  const v = runView(run);
  if (v === 'queued') return 0;
  if (v === 'preparing_brief' || v === 'generating' || v === 'partial') return 1;
  if (v === 'checking' || v === 'saving') return 2;
  return 3;
}

export function StageIndicator({ run, note }: { run: WorkspaceRun; note?: string | null }) {
  const at = stepIndex(run);
  return (
    <View style={s.panel} testID="ws-stage" accessibilityRole="summary">
      <WsText variant="body" live testID="ws-stage-line">
        {stageLine(run)}
      </WsText>
      {note ? (
        <WsText variant="caption" tone="secondary">
          {note}
        </WsText>
      ) : null}
      {at < 3 ? (
        <View
          style={s.steps}
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
        >
          {STEPS.map((step, i) =>
            i < at ? (
              <Check key={step.id} size={size.iconSm} color={c.borderSelected} strokeWidth={2} />
            ) : (
              <Circle
                key={step.id}
                size={size.iconSm}
                color={i === at ? c.textPrimary : c.borderDefault}
                strokeWidth={size.iconStroke}
              />
            ),
          )}
        </View>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  panel: {
    gap: space[4],
    padding: space[12],
    borderRadius: radius.tile,
    backgroundColor: c.surfaceCard,
    borderWidth: size.hairline,
    borderColor: c.borderSubtle,
  },
  steps: { flexDirection: 'row', gap: space[8] },
});
