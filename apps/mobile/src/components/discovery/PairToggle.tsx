import { Pressable, StyleSheet, View } from 'react-native';
import { color, radius, size, space } from '@/theme';
import { Text } from '../Text';
import { PAIR } from './copy';

export type PairSide = 'before' | 'after';

/**
 * Before and after (H-34): a two-segment pill working as two tabs; the selected segment is soft
 * bronze with the weight. Shown only when the project has a before and after pair.
 */
export function PairToggle({
  value,
  onChange,
}: {
  value: PairSide;
  onChange: (side: PairSide) => void;
}) {
  return (
    <View accessibilityRole="tablist" style={styles.track}>
      {(['before', 'after'] as const).map((side) => {
        const on = side === value;
        return (
          <Pressable
            key={side}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            onPress={() => onChange(side)}
            style={[styles.segment, on && styles.on]}
          >
            <Text variant="label" style={{ color: on ? color.textPrimary : color.textSecondary }}>
              {PAIR[side]}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    flexDirection: 'row',
    alignSelf: 'flex-start',
    padding: space[2],
    borderRadius: radius.ctl,
    borderWidth: size.hairline,
    borderColor: color.borderDefault,
    backgroundColor: color.surfaceRaised,
  },
  segment: {
    minHeight: size.target,
    minWidth: size.target * 2,
    paddingHorizontal: space[16],
    borderRadius: radius.ctl,
    alignItems: 'center',
    justifyContent: 'center',
  },
  on: { backgroundColor: color.surfaceSelected },
});
