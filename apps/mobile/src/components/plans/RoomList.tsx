import { router } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { Text } from '@/components/Text';
import type { RoomRow } from '@/lib/plan-view-model';
import { color, radius, space } from '@/theme';
import { PLAN_APP } from './copy';

/**
 * DS-041 items 7 and 10 (BF-151): every room in words, with its size in the person's units
 * (SD-29 A), its area, where the size came from (`06` section 6 words) and its direction. A room
 * linked to a room design (DS-037) opens it; one that is not says why. Selecting a row selects the
 * room for "this room" in the sheet.
 */
export function RoomList({
  rows,
  selectedRoomId,
  onSelectRoom,
}: {
  rows: readonly RoomRow[];
  selectedRoomId: string | null;
  onSelectRoom: (id: string | null) => void;
}) {
  if (!rows.length)
    return (
      <Text variant="bodyLg" tone="secondary">
        {PLAN_APP.noRooms}
      </Text>
    );
  return (
    <View style={styles.list} accessibilityLabel={PLAN_APP.roomList} testID="room-list">
      {rows.map((r) => {
        const selected = r.id === selectedRoomId;
        return (
          <View key={r.id} style={[styles.row, selected && styles.selected]}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected }}
              accessibilityLabel={r.a11y}
              onPress={() => onSelectRoom(selected ? null : r.id)}
              style={styles.press}
              testID={`room-row-${r.id}`}
            >
              <Text variant="title3">{r.name}</Text>
              <Text variant="bodyLg" tone="secondary">
                {[r.kind, r.size ?? PLAN_APP.roomOpen, r.area].filter(Boolean).join(', ')}
              </Text>
              <Text variant="bodyLg" tone="secondary">
                {[r.provenance, r.zone ?? `Direction: ${PLAN_APP.notKnown}`]
                  .filter(Boolean)
                  .join(', ')}
              </Text>
            </Pressable>
            {r.design_project_id ? (
              <Button
                label={PLAN_APP.openRoom}
                variant="secondary"
                size="md"
                fullWidth={false}
                accessibilityLabel={`${PLAN_APP.openRoom}: ${r.name}`}
                onPress={() => router.push(`/design/${r.design_project_id}`)}
              />
            ) : (
              <Text variant="small" tone="tertiary">
                {PLAN_APP.notLinked}
              </Text>
            )}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: space[8] },
  row: {
    gap: space[8],
    padding: space[12],
    borderRadius: radius.tile,
    borderWidth: 1,
    borderColor: color.borderSubtle,
    backgroundColor: color.surfaceCard,
  },
  selected: { borderColor: color.actionPrimary, backgroundColor: color.surfaceSelected },
  press: { minHeight: 44, gap: space[4] },
});
