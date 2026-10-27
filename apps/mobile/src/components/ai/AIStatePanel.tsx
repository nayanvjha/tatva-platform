import {
  Bell,
  CircleAlert,
  CirclePause,
  Clock,
  Eraser,
  Gauge,
  ImageOff,
  Info,
  Scan,
  Shield,
  ShieldAlert,
  TextCursorInput,
  Upload,
  UserRoundX,
  Wand,
  WifiOff,
  X,
  type LucideIcon,
} from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';
import { color, radius, size, space, toneColor } from '@/theme';
import { Button } from '../Button';
import { Text } from '../Text';
import {
  AI_ACTION_LABEL,
  aiStateCopy,
  type AiRole,
  type AiStateAction,
  type AiStateIcon,
  type AiStateName,
  type AiStateVars,
} from './copy';

const ICON: Record<AiStateIcon, LucideIcon> = {
  consent: Shield,
  info: Info,
  upload: Upload,
  scan: Scan,
  'image-off': ImageOff,
  shield: Shield,
  progress: Wand,
  clock: Clock,
  bell: Bell,
  'circle-alert': CircleAlert,
  x: X,
  'shield-alert': ShieldAlert,
  eraser: Eraser,
  gauge: Gauge,
  'wifi-off': WifiOff,
  'pause-circle': CirclePause,
  field: TextCursorInput,
  restricted: UserRoundX,
};

/**
 * AI-11 state panel (prompt 68.2): one component for all 23 states, by name, with the table's exact
 * title, body, icon, tone and actions. It sits inside the host screen where the result would be,
 * never as a page of its own, so back always returns to the host's previous step. Icon plus text,
 * never colour alone; neutral for refusals and limits (a refusal is not the person's error). The
 * panel is a polite status region; a reader meets the title (a heading), the body, then the
 * actions, stacked full width, at most two.
 */
export function AIStatePanel({
  state,
  vars,
  role = 'homeowner',
  onAction,
  busy,
}: {
  state: AiStateName;
  vars?: AiStateVars;
  role?: AiRole;
  onAction?: (action: AiStateAction) => void;
  /** The action that is running, shown loading. */
  busy?: AiStateAction | null;
}) {
  const copy = aiStateCopy(state, vars, role);
  const Icon = ICON[copy.icon];
  const tone = toneColor[copy.tone];
  const neutral = copy.tone === 'neutral';
  return (
    <View
      testID={`ai-state-${state}`}
      accessibilityRole="summary"
      accessibilityLiveRegion="polite"
      style={[styles.panel, !neutral && { backgroundColor: tone.bg }]}
    >
      <View style={styles.text}>
        <View style={styles.head}>
          <Icon
            accessibilityElementsHidden
            size={size.iconLg}
            strokeWidth={size.iconStroke}
            absoluteStrokeWidth
            color={neutral ? color.textSecondary : tone.text}
          />
          {copy.title ? (
            <Text variant="title3" accessibilityRole="header" style={styles.flex}>
              {copy.title}
            </Text>
          ) : null}
        </View>
        {copy.body ? (
          <Text variant="body" tone="secondary">
            {copy.body}
          </Text>
        ) : null}
      </View>
      {copy.actions.length > 0 ? (
        <View style={styles.actions}>
          {copy.actions.slice(0, 2).map((a, i) => (
            <Button
              key={a}
              label={AI_ACTION_LABEL[a]}
              variant={i === 0 ? 'primary' : 'secondary'}
              size="md"
              loading={busy === a}
              onPress={() => onAction?.(a)}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  panel: {
    width: '100%',
    maxWidth: size.readingMax,
    alignSelf: 'center',
    padding: space[24],
    borderRadius: radius.card,
    backgroundColor: color.bgSubtle,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
  },
  text: { gap: space[12] },
  head: { flexDirection: 'row', alignItems: 'center', gap: space[12] },
  actions: { gap: space[12], paddingTop: space[24] },
});
