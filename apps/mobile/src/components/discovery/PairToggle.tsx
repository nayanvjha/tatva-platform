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
  tone = 'page',
}: {
  value: PairSide;
  onChange: (side: PairSide) => void;
  /** On the viewer: the selected segment filled in viewer text, the other outlined. */
  tone?: 'page' | 'viewer';
}) {
  const viewer = tone === 'viewer';
  return (
    <View accessibilityRole="tablist" style={[styles.track, viewer && styles.trackViewer]}>
      {(['before', 'after'] as const).map((side) => {
        const on = side === value;
        return (
          <Pressable
            key={side}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            onPress={() => onChange(side)}
            style={[styles.segment, on && (viewer ? styles.onViewer : styles.on)]}
          >
            <Text
              variant="label"
              style={{
                color: viewer
                  ? on
                    ? color.viewerBg
                    : color.viewerText
                  : on
                    ? color.textPrimary
                    : color.textSecondary,
              }}
            >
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
  trackViewer: { backgroundColor: color.viewerBg, borderColor: color.viewerTextSecondary },
  onViewer: { backgroundColor: color.viewerText },
});
