import { Pressable, StyleSheet, View } from 'react-native';
import { color, radius, size, space } from '@/theme';
import { Text } from '../Text';
import { BOARDS } from './copy';

export type CanvasSegment = 'collections' | 'ideas' | 'products' | 'boards';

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

const LABEL: Record<CanvasSegment, string> = {
  // G-08: Collections, first while both collections switches are on.
  collections: 'Collections',
  ideas: BOARDS.segIdeas,
  products: BOARDS.segProducts,
  boards: BOARDS.segBoards,
};

/**
 * The Ideas tab's segmented control, Ideas | Products | Boards (EC-019, EC-S-07: Products joins
 * while `catalogue` is on), exposed as tabs (prompt 61.1 accessibility). `shown` lists the
 * segments that are on, in that order; the default is today's Ideas | Boards.
 */
export function CanvasSegments({
  value,
  onChange,
  shown = ['ideas', 'boards'],
}: {
  value: CanvasSegment;
  onChange: (v: CanvasSegment) => void;
  shown?: readonly CanvasSegment[];
}) {
  const items = shown.map((id) => ({ id, label: LABEL[id] }));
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
