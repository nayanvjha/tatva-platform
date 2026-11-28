import { ECOSYSTEM_HELP } from '@tatva/contracts';
import { StyleSheet, View } from 'react-native';
import { Divider } from '@/components/Display';
import { PushedScreen } from '@/components/PushedScreen';
import { Text } from '@/components/Text';
import { space } from '@/theme';

/**
 * EC-X-05 Help (EC-003): "How Tatva AI works" and "What the labels mean", the same words as the web
 * help page (`ECOSYSTEM_HELP` in `@tatva/contracts`). Reached from Account; works offline (static).
 */
export default function HelpScreen() {
  const { ai, labels } = ECOSYSTEM_HELP;
  return (
    <PushedScreen title={ECOSYSTEM_HELP.title}>
      <View style={styles.section}>
        <Text variant="title2" accessibilityRole="header">
          {ai.title}
        </Text>
        {ai.lines.map((l) => (
          <Text key={l} variant="body">
            {l}
          </Text>
        ))}
      </View>
      <View style={styles.section}>
        <Text variant="title2" accessibilityRole="header">
          {labels.title}
        </Text>
        {labels.sections.map((s) => (
          <View key={s.title} style={styles.group}>
            <Text variant="title3" accessibilityRole="header">
              {s.title}
            </Text>
            {s.intro ? <Text variant="small">{s.intro}</Text> : null}
            {s.terms.map((t) => (
              <View
                key={t.term}
                style={styles.term}
                accessible
                accessibilityLabel={`${t.term}. ${t.meaning}`}
              >
                <Text variant="label">{t.term}</Text>
                <Text variant="small" tone="secondary">
                  {t.meaning}
                </Text>
              </View>
            ))}
            {s.footer ? (
              <Text variant="small" tone="secondary">
                {s.footer}
              </Text>
            ) : null}
            <Divider />
          </View>
        ))}
      </View>
    </PushedScreen>
  );
}

const styles = StyleSheet.create({
  section: { gap: space[12], paddingBottom: space[24] },
  group: { gap: space[8] },
  term: { gap: space[4], paddingVertical: space[4] },
});
