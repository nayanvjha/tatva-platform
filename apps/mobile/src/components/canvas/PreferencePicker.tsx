import type { CanvasPreferences, RoomType, Style } from '@tatva/contracts';
import { ROOM_LABEL } from '@tatva/core';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { BottomSheet } from '@/components/Overlays';
import { Text } from '@/components/Text';
import { color, radius, size, space } from '@/theme';
import { FilterChips } from './FilterChips';
import { PREFS } from './prefs-copy';

const ROOMS = Object.keys(ROOM_LABEL) as RoomType[];
const MAX = 3;
/** The styles skeleton waits 300 ms (state matrix 44), so a fast answer never flashes it. */
export const SKELETON_DELAY_MS = 300;

/**
 * MB-7 "What are you looking for?" (prompt 08 sections 5.1 and 9): two chip groups, up to 3 rooms
 * and 3 styles, counters, "Show me these" (off until one choice) and "Skip". Built from kit parts
 * only (BottomSheet, FilterChips, Button); a centred panel on tablets. `styles` null means loading;
 * when styles fail the rooms still work. `onClear` adds "Clear" (the Account edit path).
 */
type PickerProps = {
  visible: boolean;
  initial: CanvasPreferences;
  styles: readonly Style[] | null;
  stylesFailed?: boolean;
  saving?: boolean;
  onSave: (next: CanvasPreferences) => void;
  onSkip: () => void;
  onClear?: () => void;
};

/** Each opening starts from the saved choices: the body remounts when the sheet opens. */
export function PreferencePicker(props: PickerProps) {
  return <PickerSheet key={props.visible ? 'open' : 'closed'} {...props} />;
}

function PickerSheet({
  visible,
  initial,
  styles,
  stylesFailed = false,
  saving = false,
  onSave,
  onSkip,
  onClear,
}: PickerProps) {
  const [rooms, setRooms] = useState<RoomType[]>(initial.room_types);
  const [styleIds, setStyleIds] = useState<string[]>(initial.style_ids);
  const [showBones, setShowBones] = useState(false);
  useEffect(() => {
    if (styles !== null || stylesFailed) return;
    const t = setTimeout(() => setShowBones(true), SKELETON_DELAY_MS);
    return () => clearTimeout(t);
  }, [styles, stylesFailed]);

  const toggle = <T extends string>(list: T[], id: T): T[] =>
    list.includes(id) ? list.filter((x) => x !== id) : list.length < MAX ? [...list, id] : list;
  const chosen = rooms.length + styleIds.length;

  let stylesBody;
  if (stylesFailed) {
    stylesBody = (
      <Text variant="small" tone="secondary">
        {PREFS.stylesFailed}
      </Text>
    );
  } else if (styles === null) {
    stylesBody = showBones ? (
      <View
        accessibilityLabel={PREFS.stylesLoading}
        style={sheet.bones}
        testID="prefs-styles-loading"
      >
        <View style={sheet.bone} />
        <View style={sheet.bone} />
      </View>
    ) : null;
  } else {
    stylesBody = (
      <FilterChips
        variant="style"
        chips={styles.map((s) => ({ id: s.id, label: s.name }))}
        selected={styleIds}
        maxSelected={MAX}
        onToggle={(id) => setStyleIds((cur) => toggle(cur, id))}
      />
    );
  }

  return (
    <BottomSheet
      visible={visible}
      onClose={onSkip}
      title={PREFS.title}
      tabletPanel
      footer={
        <View style={sheet.footer}>
          <Button
            label={PREFS.show}
            disabled={chosen === 0 || saving}
            onPress={() => onSave({ room_types: rooms, style_ids: styleIds })}
          />
          <Button label={PREFS.skip} variant="secondary" onPress={onSkip} />
          {onClear ? <Button label={PREFS.clear} variant="tertiary" onPress={onClear} /> : null}
        </View>
      }
    >
      <View style={sheet.body}>
        <Text variant="body" tone="secondary">
          {PREFS.helper}
        </Text>
        <View style={sheet.group}>
          <View style={sheet.groupHead}>
            <Text variant="label">{PREFS.rooms}</Text>
            <Text variant="caption" tone="secondary" accessibilityLiveRegion="polite">
              {PREFS.counter(rooms.length, MAX)}
            </Text>
          </View>
          <FilterChips
            variant="room"
            chips={ROOMS.map((r) => ({ id: r, label: ROOM_LABEL[r] }))}
            selected={rooms}
            maxSelected={MAX}
            onToggle={(id) => setRooms((cur) => toggle(cur, id as RoomType))}
          />
        </View>
        <View style={sheet.group}>
          <View style={sheet.groupHead}>
            <Text variant="label">{PREFS.styles}</Text>
            {styles && !stylesFailed ? (
              <Text variant="caption" tone="secondary" accessibilityLiveRegion="polite">
                {PREFS.counter(styleIds.length, MAX)}
              </Text>
            ) : null}
          </View>
          {stylesBody}
        </View>
      </View>
    </BottomSheet>
  );
}

const sheet = StyleSheet.create({
  body: { gap: space[16] },
  group: { gap: space[8] },
  groupHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  footer: { gap: space[8] },
  bones: { flexDirection: 'row', gap: space[8] },
  bone: {
    width: size.target * 2,
    height: size.target,
    borderRadius: radius.ctl,
    backgroundColor: color.bgSunken,
  },
});
