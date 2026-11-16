import type { DesignSceneV2 } from '@tatva/contracts';
import { DEMO_MATERIALS, libraryMaterial, type DesignCommand } from '@tatva/design';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from '@/components/Text';
import { color, radius, size, space } from '@/theme';
import { DS } from './copy';

type Surface = 'wall' | 'floor';

/**
 * EC-012 stage 3 (D-EC-1212): wall colour and floor finish for the whole room, through the
 * existing `set_surface_material` command (it was in the engine but had no control on the phone).
 * Only finishes that suit the surface are offered, from the same demo library the pieces use; the
 * 3D view and the plan already read `room.wall_material_id` and `room.floor_material_id`.
 */
export const SURFACE_FAMILIES: Record<Surface, readonly string[]> = {
  wall: ['paint', 'gypsum', 'tile', 'stone', 'wood', 'veneer'],
  floor: ['wood', 'tile', 'stone', 'laminate'],
};

export const surfaceFinishes = (surface: Surface) =>
  DEMO_MATERIALS.filter((m) => SURFACE_FAMILIES[surface].includes(m.family));

function SurfaceRow({
  surface,
  label,
  current,
  disabled,
  onCommand,
}: {
  surface: Surface;
  label: string;
  current: string | null | undefined;
  disabled: boolean;
  onCommand: (cmd: DesignCommand) => void;
}) {
  const options = surfaceFinishes(surface);
  return (
    <View style={styles.group} accessibilityRole="radiogroup" accessibilityLabel={label}>
      <Text variant="label">{label}</Text>
      <View style={styles.swatches}>
        {options.map((m) => {
          const on = m.id === current;
          return (
            <Pressable
              key={m.id}
              accessibilityRole="radio"
              accessibilityState={{ checked: on, disabled }}
              accessibilityLabel={`${label}: ${m.label}`}
              disabled={disabled}
              onPress={() =>
                onCommand({ type: 'set_surface_material', surface, material_id: on ? null : m.id })
              }
              style={[styles.swatch, { backgroundColor: m.swatch_hex }, on && styles.swatchOn]}
              testID={`${surface}-finish-${m.id}`}
            />
          );
        })}
      </View>
      <Text variant="caption" tone="tertiary" testID={`${surface}-finish-label`}>
        {libraryMaterial(current)?.label ?? DS.finishDefault}
      </Text>
    </View>
  );
}

export function RoomFinishes({
  scene,
  disabled = false,
  onCommand,
}: {
  scene: DesignSceneV2;
  disabled?: boolean;
  onCommand: (cmd: DesignCommand) => void;
}) {
  return (
    <View style={styles.wrap} testID="room-finishes">
      <Text variant="title3">{DS.finishesTitle}</Text>
      <SurfaceRow
        surface="wall"
        label={DS.walls}
        current={scene.room.wall_material_id}
        disabled={disabled}
        onCommand={onCommand}
      />
      <SurfaceRow
        surface="floor"
        label={DS.floor}
        current={scene.room.floor_material_id}
        disabled={disabled}
        onCommand={onCommand}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space[12] },
  group: { gap: space[8] },
  swatches: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
  swatch: {
    width: size.target,
    height: size.target,
    borderRadius: radius.ctl,
    borderWidth: size.hairline,
    borderColor: color.borderStrong,
  },
  swatchOn: { borderWidth: space[2] + space[2], borderColor: color.actionPrimary },
});
