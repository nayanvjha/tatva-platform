import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { color, size, space } from '@/theme';
import { ListRow } from '../Display';
import { BottomSheet } from '../Overlays';
import { TabIcon, TabLabel } from '../TabBar';
import {
  MODE_COPY,
  PROJECT_MODES,
  resolveModes,
  type ProjectMode,
  type ProjectModeContext,
  type ProjectModeKey,
  type ResolvedMode,
} from './project-modes';

/**
 * P0.3 (design parity 006, 007): the project hub's mode bar. The modes come from `PROJECT_MODES`;
 * an inline mode is selected in the hub (`active`), a route mode opens its existing screen. The
 * modes placed in "more" sit in a More sheet (007). Pressing the selected inline mode again goes
 * back to the hub's overview. Nothing is drawn when the project has no mode to open.
 */
export function ProjectModeBar({
  ctx,
  active,
  onInline,
  modes = PROJECT_MODES,
}: {
  ctx: ProjectModeContext;
  active: ProjectModeKey | null;
  onInline: (key: ProjectModeKey | null) => void;
  modes?: readonly ProjectMode[];
}) {
  const [moreOpen, setMoreOpen] = useState(false);
  const { bar, more } = resolveModes(ctx, modes);
  if (bar.length === 0 && more.length === 0) return null;

  const open = (r: ResolvedMode) => {
    if (r.target.kind === 'route') {
      router.push(r.target.href as never);
      return;
    }
    onInline(active === r.mode.key ? null : r.mode.key);
  };
  const moreActive = more.some((r) => r.mode.key === active);

  return (
    <View accessibilityRole="tablist" accessibilityLabel={MODE_COPY.barLabel} style={styles.bar}>
      {bar.map((r) => (
        <ModeItem
          key={r.mode.key}
          label={r.mode.label}
          icon={r.mode.icon}
          selected={active === r.mode.key}
          onPress={() => open(r)}
          testID={`mode-${r.mode.key}`}
        />
      ))}
      {more.length > 0 ? (
        <ModeItem
          label={MODE_COPY.more}
          icon="more"
          selected={moreActive}
          onPress={() => setMoreOpen(true)}
          testID="mode-more"
        />
      ) : null}
      {more.length > 0 ? (
        <BottomSheet visible={moreOpen} onClose={() => setMoreOpen(false)} title={MODE_COPY.more}>
          <View testID="mode-more-sheet">
            {more.map((r) => (
              <ListRow
                key={r.mode.key}
                icon={r.mode.icon}
                title={r.mode.label}
                supporting={r.mode.sub(ctx)}
                onPress={() => {
                  setMoreOpen(false);
                  open(r);
                }}
                testID={`mode-more-${r.mode.key}`}
              />
            ))}
          </View>
        </BottomSheet>
      ) : null}
    </View>
  );
}

function ModeItem({
  label,
  icon,
  selected,
  onPress,
  testID,
}: {
  label: string;
  icon: ProjectMode['icon'];
  selected: boolean;
  onPress: () => void;
  testID: string;
}) {
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [styles.item, pressed && styles.pressed]}
    >
      <View style={[styles.line, selected && styles.lineOn]} />
      <TabIcon icon={icon} focused={selected} />
      <TabLabel focused={selected}>{label}</TabLabel>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', minHeight: size.bottomNav },
  item: {
    flex: 1,
    minHeight: size.target,
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: space[2],
    paddingHorizontal: space[2],
    paddingBottom: space[4],
  },
  line: {
    alignSelf: 'stretch',
    marginHorizontal: space[8],
    height: size.indicator,
    marginBottom: space[4],
    backgroundColor: 'transparent',
  },
  lineOn: { backgroundColor: color.actionPrimary },
  pressed: { opacity: 0.6 },
});
