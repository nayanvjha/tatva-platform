import type { AssistantNumber, BriefConflict } from '@tatva/contracts';
import { DEFAULT_RULES, ruleKeyFor } from '@tatva/design';
import { TriangleAlert } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { Text } from '@/components/Text';
import { color, radius, size, space } from '@/theme';
import { CLASH_LABEL, DS } from '../copy';

const UNIT: Record<AssistantNumber['unit'], string> = {
  mm: 'mm',
  m: 'm',
  m2: 'm²',
  nos: '',
  pct: '%',
};

/** One engine number as drawn: "1,830 mm (bed width)". */
export function numberLine(n: AssistantNumber): string {
  const unit = UNIT[n.unit];
  const value = n.value.toLocaleString('en-IN');
  return `${unit ? `${value} ${unit}` : value} (${n.source})`;
}

/** The rule's title from the rule table, or a short name for the clash kind. */
export function clashRuleName(c: BriefConflict): string {
  const key = ruleKeyFor(c.rule_id);
  return key ? DEFAULT_RULES[key].title : CLASH_LABEL[c.kind];
}

/**
 * A clash between the brief and the room (D-TB-77; 03 "Findings.tsx warning style"): amber, with
 * what clashes, the rule id and name, and the engine's numbers with where each came from.
 * "Change the brief" puts the cursor in the message box.
 */
export function ClashCard({
  conflict,
  onChangeBrief,
}: {
  conflict: BriefConflict;
  onChangeBrief: () => void;
}) {
  return (
    <View style={styles.card} testID={`clash-${conflict.id}`} accessibilityRole="summary">
      <View style={styles.head}>
        <TriangleAlert
          size={size.iconSm}
          strokeWidth={size.iconStroke}
          absoluteStrokeWidth
          color={color.warningText}
        />
        <Text variant="small" style={styles.text}>
          {conflict.message}
        </Text>
      </View>
      <Text variant="caption" style={styles.text}>
        {conflict.rule_id} · {clashRuleName(conflict)}
      </Text>
      {conflict.numbers.map((n, i) => (
        <Text
          key={`${n.source}-${i}`}
          variant="caption"
          style={styles.text}
          testID={`clash-${conflict.id}-number-${i}`}
        >
          {numberLine(n)}
        </Text>
      ))}
      <Button
        label={DS.changeBrief}
        variant="tertiary"
        size="sm"
        fullWidth={false}
        onPress={onChangeBrief}
        accessibilityLabel={`${DS.changeBrief}: ${conflict.rule_id}`}
        testID={`clash-${conflict.id}-change`}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: space[4],
    padding: space[12],
    borderRadius: radius.tile,
    backgroundColor: color.warningBg,
  },
  head: { flexDirection: 'row', gap: space[8], alignItems: 'flex-start' },
  text: { color: color.warningText, flexShrink: 1 },
});
