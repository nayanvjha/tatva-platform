import { Pressable, StyleSheet, View } from 'react-native';
import { color, radius, size, space } from '@/theme';
import { Text } from '../Text';
import { BOARDS } from './copy';

export type CanvasSegment = 'ideas' | 'boards';

/**
 * The segment the Canvas tab opens on next, once (tatva-boards "B-01 / Guest signed in, returns":
 * a guest who signs in from Boards lands back on Boards, not on Ideas).
 */
let nextSegment: CanvasSegment | null = null;

export function openCanvasOn(segment: CanvasSegment): void {
  nextSegment = segment;
}

export function takeCanvasSegment(): CanvasSegment | null {
  const s = nextSegment;
  nextSegment = null;
  return s;
}

/** The Canvas segmented control, Ideas | Boards, exposed as tabs (prompt 61.1 accessibility). */
export function CanvasSegments({
  value,
  onChange,
}: {
  value: CanvasSegment;
  onChange: (v: CanvasSegment) => void;
}) {
  const items: { id: CanvasSegment; label: string }[] = [
    { id: 'ideas', label: BOARDS.segIdeas },
    { id: 'boards', label: BOARDS.segBoards },
  ];
  return (
    <View style={styles.row} accessibilityRole="tablist">
      {items.map((it, i) => {
        const on = it.id === value;
        return (
          <Pressable
            key={it.id}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            accessibilityLabel={`${it.label}, ${i + 1} of ${items.length}`}
            onPress={() => onChange(it.id)}
            style={[styles.seg, on && styles.on]}
          >
            <Text variant="label" tone={on ? 'primary' : 'secondary'}>
              {it.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    gap: space[4],
    padding: space[4],
    borderRadius: radius.ctl,
    backgroundColor: color.bgSubtle,
  },
  seg: {
    flex: 1,
    minHeight: size.target,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.ctl,
  },
  on: {
    backgroundColor: color.bgPage,
    borderWidth: size.hairline,
    borderColor: color.borderDefault,
  },
});
