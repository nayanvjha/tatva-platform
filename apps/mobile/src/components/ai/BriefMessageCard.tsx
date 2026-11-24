import type { BriefCardPayload } from '@tatva/contracts';
import { Icon } from '@tatva/icons/native';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { BottomSheet } from '@/components/Overlays';
import { Text } from '@/components/Text';
import { color, radius, size, space } from '@/theme';
import { AITag } from './AITag';
import { BRIEF_CARD, BRIEF_SECTIONS } from './brief-copy';

/**
 * The `brief` card in M-02 (TB3.5, D-TB-30): the title, the AI tag and "Open brief", which shows the
 * sections from the snapshot frozen at send. The professional reads it even after the homeowner
 * deleted the brief; the homeowner then sees that they deleted it.
 */
export function BriefMessageCard({
  brief,
  mine,
  time,
  hidden,
  onLongPress,
}: {
  brief: BriefCardPayload;
  mine: boolean;
  time: string;
  hidden?: boolean;
  /** The thread's message menu (report, D-TB-32), as a text bubble has it. */
  onLongPress?: () => void;
}) {
  const [open, setOpen] = useState(false);
  if (hidden) {
    return (
      <View style={[styles.card, mine && styles.mine]}>
        <Text variant="small" tone="secondary">
          {BRIEF_CARD.hidden}
        </Text>
      </View>
    );
  }
  return (
    <>
      <Pressable
        testID="brief-card"
        accessibilityRole="button"
        accessibilityLabel={`${BRIEF_CARD.title}: ${brief.title}. ${BRIEF_CARD.open}`}
        onPress={() => setOpen(true)}
        onLongPress={onLongPress}
        style={({ pressed }) => [styles.card, mine && styles.mine, pressed && styles.pressed]}
      >
        <View style={styles.head}>
          <Icon name="document" size={size.iconMd} color={color.textPrimary} />
          <Text variant="label" style={styles.flex}>
            {brief.title}
          </Text>
        </View>
        <AITag />
        <Text variant="small" tone="secondary">
          {mine && brief.run_deleted ? BRIEF_CARD.deleted : BRIEF_CARD.tag}
        </Text>
        <Text variant="small" style={styles.link}>
          {BRIEF_CARD.open}
        </Text>
        <Text variant="caption" tone="tertiary">
          {time}
        </Text>
      </Pressable>
      <BottomSheet visible={open} onClose={() => setOpen(false)} title={brief.title}>
        <ScrollView>
          <View style={styles.sheet} testID="brief-card-sections">
            <AITag />
            {BRIEF_SECTIONS.map(({ key, title }) => {
              const value = brief.sections[key];
              return (
                <View key={key} style={styles.section}>
                  <Text variant="title3" accessibilityRole="header">
                    {title}
                  </Text>
                  {Array.isArray(value) ? (
                    value.map((line) => (
                      <Text key={line} variant="body">
                        {`• ${line}`}
                      </Text>
                    ))
                  ) : (
                    <Text variant="body">{value}</Text>
                  )}
                </View>
              );
            })}
          </View>
        </ScrollView>
      </BottomSheet>
    </>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: space[8],
    padding: space[16],
    borderRadius: radius.card,
    borderWidth: size.hairline,
    borderColor: color.borderControl,
    backgroundColor: color.surfaceRaised,
    maxWidth: 320,
    alignSelf: 'flex-start',
  },
  mine: { alignSelf: 'flex-end' },
  pressed: { backgroundColor: color.bgSunken },
  head: { flexDirection: 'row', gap: space[8], alignItems: 'center' },
  flex: { flex: 1 },
  link: { color: color.textLink },
  sheet: { gap: space[16] },
  section: { gap: space[4] },
});
