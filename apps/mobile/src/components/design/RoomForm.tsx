import type {
  DesignSceneV2,
  MeasurementSource,
  Opening,
  RoomCorner,
  RoomNotch,
  RoomType,
  WallSide,
} from '@tatva/contracts';
import { createBlankScene, formatMm, measurement, parseLength, upgradeScene } from '@tatva/design';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { ChoiceCard, Switch } from '@/components/Choice';
import { FilterChip } from '@/components/Display';
import { Banner } from '@/components/States';
import { TextField } from '@/components/TextField';
import { Text } from '@/components/Text';
import { space } from '@/theme';
import { CORNER_LABEL, DS, STATE_HELP, STATE_LABEL } from './copy';

/** How the person got the numbers; the state follows (24/08 D-3). */
const SOURCES: { source: MeasurementSource; title: string }[] = [
  { source: 'tape', title: 'I measured the room with a tape or laser' },
  { source: 'pdf_scaled', title: 'I read them off a dimensioned floor plan' },
  { source: 'photo_estimate', title: 'I am estimating (from a photo or memory)' },
];
const WALLS: WallSide[] = ['north', 'east', 'south', 'west'];
const CORNERS: RoomCorner[] = ['nw', 'ne', 'sw', 'se'];
const WALL_LABEL: Record<WallSide, string> = {
  north: 'Top',
  east: 'Right',
  south: 'Bottom',
  west: 'Left',
};

interface Values {
  width: string;
  depth: string;
  height: string;
  doorWall: WallSide;
  doorOffset: string;
  doorWidth: string;
  doorSwing: Opening['swing'];
  windowOn: boolean;
  windowWall: WallSide;
  windowOffset: string;
  windowWidth: string;
  windowSill: string;
  lShape: boolean;
  corner: RoomCorner;
  cutWidth: string;
  cutDepth: string;
  wall: string;
}

function initial(scene: DesignSceneV2 | null): Values {
  const door = scene?.room.openings.find((o) => o.kind === 'door');
  const win = scene?.room.openings.find((o) => o.kind === 'window');
  const notch = scene?.room.notches[0];
  return {
    lShape: scene?.room.shape === 'l_shape',
    corner: notch?.corner ?? 'ne',
    cutWidth: notch ? String(notch.width.value_mm) : '',
    cutDepth: notch ? String(notch.depth.value_mm) : '',
    wall: scene?.room.wall_thickness_mm ? String(scene.room.wall_thickness_mm) : '',
    width: scene ? String(scene.room.width.value_mm) : '',
    depth: scene ? String(scene.room.depth.value_mm) : '',
    height: scene ? String(scene.room.ceiling_height.value_mm) : '',
    doorWall: door?.wall ?? 'south',
    doorOffset: door ? String(door.offset_mm) : '',
    doorWidth: door ? String(door.width.value_mm) : '',
    doorSwing: door?.swing ?? 'in_right',
    windowOn: Boolean(win) || !scene,
    windowWall: win?.wall ?? 'north',
    windowOffset: win ? String(win.offset_mm) : '',
    windowWidth: win ? String(win.width.value_mm) : '',
    windowSill: win ? String(win.sill_mm) : '',
  };
}

/**
 * Stage 2 of the design workflow, the manual path (master prompt §6): room size, ceiling height,
 * one door and an optional window, each length read in mm, cm, m or feet. The person says how they
 * got the numbers, and every value carries that state and source; nothing is guessed for them.
 * Saving keeps every placed object (the validator then says what no longer fits).
 */
export function RoomForm({
  scene,
  name,
  roomType,
  saving,
  onSave,
}: {
  scene: DesignSceneV2 | null;
  name: string;
  roomType: RoomType;
  saving: boolean;
  onSave: (scene: DesignSceneV2) => void;
}) {
  const [v, setV] = useState<Values>(() => initial(scene));
  const [source, setSource] = useState<MeasurementSource>(scene?.room.width.source ?? 'tape');
  const [ac, setAc] = useState(scene?.room.air_conditioned ?? false);
  // TB-7 (D-TB-51, AC-18): a photo estimate asks for one wall measured with a tape.
  const [scale, setScale] = useState('');
  const [errors, setErrors] = useState<Partial<Record<keyof Values, string>>>({});
  const set = (k: keyof Values) => (text: string) => setV((p) => ({ ...p, [k]: text }));
  // The tape choice reads "I measured the room with a tape or laser": that is the on-site
  // confirmation, so its measurements are site verified (D-TB-03).
  const onSite = source === 'tape';
  const state = measurement(1, source, { onSite }).state;

  const submit = () => {
    const need: (keyof Values)[] = ['width', 'depth', 'height', 'doorOffset', 'doorWidth'];
    if (v.windowOn) need.push('windowOffset', 'windowWidth', 'windowSill');
    // TB-8 (D-TB-55, D-TB-59): an L-shaped room is the rectangle with one corner cut out.
    if (v.lShape) need.push('cutWidth', 'cutDepth');
    const next: Partial<Record<keyof Values, string>> = {};
    const mm: Partial<Record<keyof Values, number>> = {};
    for (const k of need) {
      const n = parseLength(String(v[k]));
      const min = k === 'doorOffset' || k === 'windowOffset' || k === 'windowSill' ? 0 : 300;
      if (n === null || n < min || n > 30_000)
        next[k] = 'Enter a length like 3600, 360 cm or 11 ft 10 in';
      else mm[k] = n;
    }
    if (v.lShape && mm.cutWidth !== undefined && mm.width !== undefined && mm.cutWidth >= mm.width)
      next.cutWidth = 'The cut-out must be narrower than the room';
    if (v.lShape && mm.cutDepth !== undefined && mm.depth !== undefined && mm.cutDepth >= mm.depth)
      next.cutDepth = 'The cut-out must be shallower than the room';
    let wallMm: number | null = null;
    if (v.wall.trim()) {
      wallMm = parseLength(v.wall);
      if (wallMm === null || wallMm < 50 || wallMm > 1_000) {
        next.wall = 'Enter a thickness like 230, 23 cm or 9 in';
        wallMm = null;
      }
    }
    setErrors(next);
    if (Object.keys(next).length) return;
    // The scale reference counts only for a photo estimate and only when it reads as a length.
    const scaleMm = source === 'photo_estimate' ? parseLength(scale) : null;
    const base = createBlankScene({
      name,
      roomType,
      width:
        scaleMm !== null
          ? measurement(scaleMm, 'tape', { onSite: true, note: 'Scale reference: one wall taped' })
          : measurement(mm.width!, source, { onSite }),
      depth: measurement(mm.depth!, source, { onSite }),
      ceilingHeight: measurement(mm.height!, source, { onSite }),
      airConditioned: ac,
    });
    const openings: Opening[] = [
      {
        id: 'door-1',
        kind: 'door',
        wall: v.doorWall,
        offset_mm: mm.doorOffset!,
        width: measurement(mm.doorWidth!, source, { onSite }),
        height_mm: 2_100,
        sill_mm: 0,
        swing: v.doorSwing,
      },
    ];
    if (v.windowOn) {
      openings.push({
        id: 'window-1',
        kind: 'window',
        wall: v.windowWall,
        offset_mm: mm.windowOffset!,
        width: measurement(mm.windowWidth!, source, { onSite }),
        height_mm: 1_200,
        sill_mm: mm.windowSill!,
        swing: null,
      });
    }
    const notches: RoomNotch[] = v.lShape
      ? [
          {
            corner: v.corner,
            width: measurement(mm.cutWidth!, source, { onSite }),
            depth: measurement(mm.cutDepth!, source, { onSite }),
          },
        ]
      : [];
    const blank = upgradeScene(base);
    const room = {
      ...blank.room,
      openings,
      floor_material_id: scene?.room.floor_material_id ?? null,
      wall_material_id: scene?.room.wall_material_id ?? base.room.wall_material_id,
      shape: v.lShape ? ('l_shape' as const) : ('rectangle' as const),
      notches,
      wall_thickness_mm: wallMm,
    };
    // Every object, column, beam, service point and override is kept; the validator then says
    // what no longer fits.
    onSave(scene ? { ...scene, room } : { ...blank, room });
  };

  const hint = (k: keyof Values) => {
    const n = parseLength(String(v[k]));
    return n === null ? undefined : formatMm(n, true);
  };

  return (
    <View style={styles.wrap} testID="room-form">
      <Text variant="body" tone="secondary">
        Top of the plan is the wall you face from the door. Offsets run from the left end (top and
        bottom walls) or the top end (left and right walls).
      </Text>
      <View style={styles.group}>
        <Text variant="label">How did you get these sizes?</Text>
        {SOURCES.map((s) => (
          <ChoiceCard
            key={s.source}
            title={s.title}
            selected={source === s.source}
            onSelect={() => setSource(s.source)}
          />
        ))}
        <Text variant="caption" tone="tertiary" testID="state-help">
          {STATE_LABEL[state]}: {STATE_HELP[state]}
        </Text>
      </View>

      {source === 'photo_estimate' ? (
        <View style={styles.group} testID="scale-reference">
          <Banner
            tone="neutral"
            title="Measure one wall with a tape"
            message="Sizes from a photo stay estimates. One wall measured with a tape gives the plan a true scale; until then everything stays a concept."
          />
          <TextField
            label="Width measured with a tape (optional)"
            value={scale}
            onChangeText={setScale}
            helper={parseLength(scale) !== null ? formatMm(parseLength(scale)!, true) : undefined}
            testID="room-scale"
          />
        </View>
      ) : null}
      <TextField
        label="Width (left to right)"
        value={v.width}
        onChangeText={set('width')}
        helper={hint('width')}
        error={errors.width}
        testID="room-width"
      />
      <TextField
        label="Depth (top to bottom)"
        value={v.depth}
        onChangeText={set('depth')}
        helper={hint('depth')}
        error={errors.depth}
        testID="room-depth"
      />
      <TextField
        label="Ceiling height"
        value={v.height}
        onChangeText={set('height')}
        helper={hint('height')}
        error={errors.height}
        testID="room-height"
      />
      <Switch label="The room has air conditioning" value={ac} onChange={setAc} />

      <View style={styles.group} testID="room-shape">
        <Text variant="label">{DS.roomShape}</Text>
        <View style={styles.chips}>
          <FilterChip
            single
            label={DS.rectangle}
            selected={!v.lShape}
            onPress={() => setV((p) => ({ ...p, lShape: false }))}
          />
          <FilterChip
            single
            label={DS.lShape}
            selected={v.lShape}
            onPress={() => setV((p) => ({ ...p, lShape: true }))}
          />
        </View>
        {v.lShape ? (
          <>
            <Text variant="small" tone="secondary">
              {DS.cutCorner}
            </Text>
            <View style={styles.chips}>
              {CORNERS.map((c) => (
                <FilterChip
                  key={c}
                  single
                  label={CORNER_LABEL[c]}
                  selected={v.corner === c}
                  onPress={() => setV((p) => ({ ...p, corner: c }))}
                />
              ))}
            </View>
            <Text variant="caption" tone="tertiary">
              {DS.cutHint}
            </Text>
            <TextField
              label={DS.cutWidth}
              value={v.cutWidth}
              onChangeText={set('cutWidth')}
              helper={hint('cutWidth')}
              error={errors.cutWidth}
              testID="cut-width"
            />
            <TextField
              label={DS.cutDepth}
              value={v.cutDepth}
              onChangeText={set('cutDepth')}
              helper={hint('cutDepth')}
              error={errors.cutDepth}
              testID="cut-depth"
            />
          </>
        ) : null}
        <TextField
          label={DS.wallThickness}
          value={v.wall}
          onChangeText={set('wall')}
          helper={hint('wall') ?? DS.wallThicknessHint}
          error={errors.wall}
          testID="wall-thickness"
        />
      </View>

      <View style={styles.group}>
        <Text variant="label">Door</Text>
        <View style={styles.chips}>
          {WALLS.map((w) => (
            <FilterChip
              key={w}
              single
              label={WALL_LABEL[w]}
              selected={v.doorWall === w}
              onPress={() => setV((p) => ({ ...p, doorWall: w }))}
            />
          ))}
        </View>
        <TextField
          label="Door: distance from the wall's start"
          value={v.doorOffset}
          onChangeText={set('doorOffset')}
          helper={hint('doorOffset')}
          error={errors.doorOffset}
          testID="door-offset"
        />
        <TextField
          label="Door width"
          value={v.doorWidth}
          onChangeText={set('doorWidth')}
          helper={hint('doorWidth')}
          error={errors.doorWidth}
          testID="door-width"
        />
        <View style={styles.chips}>
          {(
            [
              ['in_left', 'Opens in, hinge at start'],
              ['in_right', 'Opens in, hinge at end'],
              ['out', 'Opens out'],
              ['sliding', 'Sliding'],
            ] as const
          ).map(([k, label]) => (
            <FilterChip
              key={k}
              single
              label={label}
              selected={v.doorSwing === k}
              onPress={() => setV((p) => ({ ...p, doorSwing: k }))}
            />
          ))}
        </View>
      </View>

      <View style={styles.group}>
        <Switch
          label="There is a window"
          value={v.windowOn}
          onChange={(on) => setV((p) => ({ ...p, windowOn: on }))}
        />
        {v.windowOn ? (
          <>
            <View style={styles.chips}>
              {WALLS.map((w) => (
                <FilterChip
                  key={w}
                  single
                  label={WALL_LABEL[w]}
                  selected={v.windowWall === w}
                  onPress={() => setV((p) => ({ ...p, windowWall: w }))}
                />
              ))}
            </View>
            <TextField
              label="Window: distance from the wall's start"
              value={v.windowOffset}
              onChangeText={set('windowOffset')}
              helper={hint('windowOffset')}
              error={errors.windowOffset}
              testID="window-offset"
            />
            <TextField
              label="Window width"
              value={v.windowWidth}
              onChangeText={set('windowWidth')}
              helper={hint('windowWidth')}
              error={errors.windowWidth}
              testID="window-width"
            />
            <TextField
              label="Sill height from the floor"
              value={v.windowSill}
              onChangeText={set('windowSill')}
              helper={hint('windowSill')}
              error={errors.windowSill}
              testID="window-sill"
            />
          </>
        ) : null}
      </View>

      <Button label="Save room" loading={saving} loadingLabel="Saving" onPress={submit} />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space[16] },
  group: { gap: space[8] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
});
