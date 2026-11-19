import type { PlanFinding, PlanScene } from '@tatva/contracts';
import {
  CHECK_STATUS_WORDS,
  CHECKS_SCREENING_LINE,
  checksView,
  VERIFIED_WORDS,
} from '@tatva/design';
import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Banner } from '@/components/States';
import { Text } from '@/components/Text';
import { color, radius, space } from '@/theme';
import { PLAN_APP } from './copy';

/**
 * BF-151 section 7 item 3: the BF-120 finding cards, read-only. The screening line sits at the
 * top; every card shows its status in words, where, why, the rule and its source, and the next
 * step. No card has an action: changes are made on a laptop or tablet.
 */
export function PlanChecks({
  plan,
  findings,
}: {
  plan: PlanScene;
  findings: readonly PlanFinding[];
}) {
  const view = useMemo(() => checksView(plan, findings), [plan, findings]);
  return (
    <View style={styles.list} testID="plan-checks">
      <Banner tone="info" title={CHECKS_SCREENING_LINE} />
      {view.empty ? (
        <Text variant="bodyLg" tone="secondary">
          {PLAN_APP.checksEmpty}
        </Text>
      ) : null}
      {!view.empty && !view.cards.length && !view.not_checked.length ? (
        <Text variant="bodyLg" tone="secondary">
          {PLAN_APP.checksNone}
        </Text>
      ) : null}
      {view.cards.map((c) => (
        <View
          key={c.key}
          style={styles.card}
          accessible
          accessibilityLabel={`${CHECK_STATUS_WORDS[c.status]}. ${c.title}`}
        >
          <Text variant="label" tone="secondary">
            {CHECK_STATUS_WORDS[c.status]}
          </Text>
          <Text variant="title3">{c.title}</Text>
          {c.where ? (
            <Text variant="bodyLg" tone="secondary">
              {c.where}
            </Text>
          ) : null}
          <Text variant="bodyLg">{c.why}</Text>
          <Text variant="small" tone="tertiary">
            {c.rule_line}
            {c.verified === null ? '' : ` (${c.verified ? VERIFIED_WORDS.yes : VERIFIED_WORDS.no})`}
          </Text>
          <Text variant="bodyLg">{c.next_step}</Text>
        </View>
      ))}
      {view.not_checked.map((n) => (
        <View key={n.key} style={styles.card}>
          <Text variant="label" tone="secondary">
            {CHECK_STATUS_WORDS.not_checked}
          </Text>
          <Text variant="title3">{n.title}</Text>
          <Text variant="bodyLg">{n.why}</Text>
          <Text variant="bodyLg">{n.next_step}</Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: space[8] },
  card: {
    gap: space[4],
    padding: space[12],
    borderRadius: radius.tile,
    borderWidth: 1,
    borderColor: color.borderSubtle,
    backgroundColor: color.surfaceCard,
  },
});
