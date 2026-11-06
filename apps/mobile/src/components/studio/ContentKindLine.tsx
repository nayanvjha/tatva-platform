import type { LibraryDesignLabel } from '@tatva/contracts';
import { StyleSheet, View } from 'react-native';
import { space } from '@/theme';
import { Tag } from '../Display';
import { Text } from '../Text';
import { STUDIO } from './copy';

/**
 * ContentKindLine (TC3.3, D-TC-48): a library design's kind tag and its source, in place of the
 * maker card ("Tatva editorial", "From Tatva editorial"). Read as one line: "{kind}, from {source}".
 */
export function ContentKindLine({
  label,
  source,
}: {
  /** The tile's frozen label, or "concept" once the detail's attribution says so (D-TC-77). */
  label: LibraryDesignLabel | 'concept';
  source: string;
}) {
  const kind = STUDIO.kind[label];
  return (
    <View
      style={styles.row}
      accessible
      accessibilityLabel={STUDIO.kindLine(kind, source)}
      testID="content-kind-line"
    >
      <Tag label={kind} />
      <Text variant="small" tone="secondary" style={styles.flex} numberOfLines={2}>
        {STUDIO.fromSource(source)}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space[8] },
  flex: { flexShrink: 1 },
});
