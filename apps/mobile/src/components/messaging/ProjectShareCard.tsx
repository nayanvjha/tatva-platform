import type { ProjectShareCardPayload } from '@tatva/contracts';
import { Icon } from '@tatva/icons/native';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '@/components/Text';
import { color, radius, size, space } from '@/theme';
import { PROJECT_SHARE } from './copy';

/** The card's lines, as the server froze them at send (brief, boards, plans in ticked order). */
export function projectShareLines(card: ProjectShareCardPayload): string[] {
  return card.items.map((i) =>
    i.kind === 'brief'
      ? PROJECT_SHARE.briefRow(card.project_name)
      : i.kind === 'board'
        ? PROJECT_SHARE.boardRow(i.title)
        : PROJECT_SHARE.planRow(i.version, i.title),
  );
}

/**
 * P2.5: the shared-project card in M-02, drawn like the project card (`ProjectEventCard`): the type
 * line, the project name, what was shared, and a link line that opens the Shared project screen.
 */
export function ProjectShareCard({
  card,
  mine,
  counterpartFirst,
  time,
  onOpen,
}: {
  card: ProjectShareCardPayload;
  mine: boolean;
  counterpartFirst: string;
  time: string;
  onOpen?: () => void;
}) {
  const title = mine
    ? PROJECT_SHARE.sharedHeadingMine
    : PROJECT_SHARE.sharedHeading(counterpartFirst);
  return (
    <Pressable
      testID="project-share-card"
      accessibilityRole="button"
      accessibilityLabel={`${PROJECT_SHARE.cardLabel}. ${title}. ${card.project_name}. ${PROJECT_SHARE.cardOpen}`}
      disabled={!onOpen}
      onPress={onOpen}
      style={({ pressed }) => [styles.card, mine && styles.mine, pressed && styles.pressed]}
    >
      <View style={styles.type}>
        <Icon name="home" size={size.iconSm} color={color.textSecondary} />
        <Text variant="caption" tone="secondary">
          {PROJECT_SHARE.cardLabel}
        </Text>
      </View>
      <Text variant="label">{title}</Text>
      <Text variant="small" tone="secondary">
        {card.project_name}
      </Text>
      {projectShareLines(card).map((l) => (
        <Text key={l} variant="small">
          {`• ${l}`}
        </Text>
      ))}
      {onOpen ? (
        <Text variant="small" style={styles.link}>
          {PROJECT_SHARE.cardOpen}
        </Text>
      ) : null}
      <Text variant="caption" tone="tertiary">
        {time}
      </Text>
    </Pressable>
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
  type: { flexDirection: 'row', alignItems: 'center', gap: space[4] },
  link: { color: color.textLink },
});
