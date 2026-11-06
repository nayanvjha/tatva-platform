import type {
  DesignSceneV2,
  Measurement,
  ServiceKind,
  ServicePoint,
  StructureBeam,
  StructureColumn,
  WallSide,
} from '@tatva/contracts';
import {
  columnRect,
  footprint,
  formatMm,
  measurement,
  nextId,
  notchRects,
  overlaps,
  parseLength,
  polygonOnUsableFloor,
  rectPolygon,
  type DesignCommand,
} from '@tatva/design';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { FilterChip } from '@/components/Display';
import { TextField } from '@/components/TextField';
import { Text } from '@/components/Text';
import { space } from '@/theme';
import { DS, SERVICE_LABEL } from './copy';

/**
 * Columns, beams and service points (TB-8, D-TB-55): an add list like "Add a piece" and a small
 * inspector for the one selected. Every change is a `DesignCommand` through the editor's history.
 * New measurements take the room width's source and on-site confirmation, as the room form does,
 * so readiness stays honest: an estimated room gives estimated columns.
 */

const KINDS: ServiceKind[] = ['switch_board', 'water', 'drain', 'ac_drain', 'gas'];
const WALLS: WallSide[] = ['north', 'east', 'south', 'west'];
const WALL_LABEL: Record<WallSide, string> = {
  north: 'Top',
  east: 'Right',
  south: 'Bottom',
  west: 'Left',
};

/** A measurement with the room's own source and confirmation. */
export function likeRoom(scene: DesignSceneV2, mm: number): Measurement {
  const w = scene.room.width;
  return measurement(mm, w.source, { onSite: w.on_site_confirmed === true });
}

/** The same source and confirmation as `m`, at a new value. */
const remeasure = (m: Measurement, mm: number) =>
  measurement(mm, m.source, { onSite: m.on_site_confirmed === true });

/**
 * A column centre at a free corner: each room corner and each inner corner a notch makes, 150 mm
 * in from both walls for a 300 mm column, the first where it stands on usable floor and clear of
 * every piece. The room centre when no corner is free.
 */
export function freeCornerFor(scene: DesignSceneV2, size = 300): { x: number; y: number } {
  const W = scene.room.width.value_mm;
  const D = scene.room.depth.value_mm;
  const h = size / 2;
  const tries = [
    { x: h, y: h },
    { x: W - h, y: h },
    { x: W - h, y: D - h },
    { x: h, y: D - h },
    ...notchRects(scene).flatMap(({ rect }) => [
      { x: rect.maxX + h, y: rect.maxY + h },
      { x: rect.minX - h, y: rect.maxY + h },
      { x: rect.maxX + h, y: rect.minY - h },
      { x: rect.minX - h, y: rect.minY - h },
    ]),
  ];
  const width = likeRoom(scene, size);
  for (const p of tries) {
    const col: StructureColumn = {
      id: 'probe',
      kind: 'column',
      x_mm: p.x,
      y_mm: p.y,
      width,
      depth: width,
    };
    const poly = rectPolygon(columnRect(col));
    if (!polygonOnUsableFloor(poly, scene)) continue;
    if (scene.objects.some((o) => overlaps(poly, footprint(o)))) continue;
    return p;
  }
  return { x: W / 2, y: D / 2 };
}

/** The add list: a column, a beam, or a service point of a chosen kind. */
export function StructureAdd({
  scene,
  onCommand,
  onAdded,
}: {
  scene: DesignSceneV2;
  onCommand: (cmd: DesignCommand) => boolean;
  onAdded: (id: string) => void;
}) {
  const add = (cmd: DesignCommand, id: string) => {
    if (onCommand(cmd)) onAdded(id);
  };
  const column = () => {
    const id = nextId(scene, 'column');
    const at = freeCornerFor(scene);
    add(
      {
        type: 'add_structure',
        element: {
          id,
          kind: 'column',
          x_mm: Math.round(at.x),
          y_mm: Math.round(at.y),
          width: likeRoom(scene, 300),
          depth: likeRoom(scene, 300),
        },
      },
      id,
    );
  };
  const beam = () => {
    const id = nextId(scene, 'beam');
    add(
      {
        type: 'add_structure',
        element: {
          id,
          kind: 'beam',
          axis: 'x',
          offset_mm: Math.round(scene.room.depth.value_mm / 2),
          width_mm: 230,
          depth_below: likeRoom(scene, 300),
        },
      },
      id,
    );
  };
  const service = (kind: ServiceKind) => {
    const id = nextId(scene, 'point');
    add(
      {
        type: 'add_service',
        service: { id, kind, wall: 'north', position: likeRoom(scene, 600), height_mm: 1_200 },
      },
      id,
    );
  };
  return (
    <View style={styles.group} testID="structure-add">
      <Text variant="label">{DS.structure}</Text>
      <Text variant="caption" tone="tertiary">
        {DS.structureLead}
      </Text>
      <View style={styles.chips}>
        <FilterChip label={DS.addColumn} selected={false} onPress={column} />
        <FilterChip label={DS.addBeam} selected={false} onPress={beam} />
      </View>
      <Text variant="small" tone="secondary">
        {DS.addService}
      </Text>
      <View style={styles.chips}>
        {KINDS.map((k) => (
          <FilterChip
            key={k}
            label={SERVICE_LABEL[k]}
            selected={false}
            onPress={() => service(k)}
          />
        ))}
      </View>
    </View>
  );
}

/** A length field read with `parseLength` (mm, cm, m, ft and in), committed on blur or done. */
function LengthField({
  label,
  value,
  min,
  max,
  testID,
  onCommit,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  testID: string;
  onCommit: (mm: number) => void;
}) {
  const [text, setText] = useState(String(value));
  const [error, setError] = useState<string | null>(null);
  const commit = () => {
    const mm = parseLength(text);
    if (mm === null || mm < min || mm > max) {
      setError(DS.sizeHint);
      return;
    }
    setError(null);
    if (mm !== value) onCommit(mm);
  };
  return (
    <TextField
      label={label}
      value={text}
      onChangeText={setText}
      onBlur={commit}
      onSubmitEditing={commit}
      helper={formatMm(value, true)}
      error={error}
      returnKeyType="done"
      testID={testID}
    />
  );
}

/** The inspector for one column, beam or service point. */
export function StructureInspector({
  scene,
  id,
  onCommand,
  onRemoved,
}: {
  scene: DesignSceneV2;
  id: string;
  onCommand: (cmd: DesignCommand) => boolean;
  onRemoved: () => void;
}) {
  const el = scene.structure.find((e) => e.id === id);
  const sp = scene.services.find((e) => e.id === id);
  const W = scene.room.width.value_mm;
  const D = scene.room.depth.value_mm;
  const big = Math.max(W, D) * 2;
  if (el?.kind === 'column')
    return <ColumnFields c={el} big={big} onCommand={onCommand} onRemoved={onRemoved} />;
  if (el?.kind === 'beam')
    return <BeamFields b={el} big={big} onCommand={onCommand} onRemoved={onRemoved} />;
  if (sp) return <ServiceFields sp={sp} big={big} onCommand={onCommand} onRemoved={onRemoved} />;
  return null;
}

type FieldsProps = {
  big: number;
  onCommand: (cmd: DesignCommand) => boolean;
  onRemoved: () => void;
};

function Remove({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Button
      label={DS.remove}
      accessibilityLabel={`Remove ${label.toLowerCase()}`}
      variant="destructive"
      size="sm"
      fullWidth={false}
      onPress={onPress}
    />
  );
}

function ColumnFields({ c, big, onCommand, onRemoved }: FieldsProps & { c: StructureColumn }) {
  const patch = (p: Partial<Omit<StructureColumn, 'id' | 'kind'>>) =>
    onCommand({ type: 'update_structure', id: c.id, patch: p });
  return (
    <View style={styles.wrap} testID="structure-inspector">
      <Text variant="title3">{DS.column}</Text>
      <View style={styles.row}>
        <View style={styles.flex}>
          <LengthField
            key={`cw-${c.id}-${c.width.value_mm}`}
            label="Width"
            value={c.width.value_mm}
            min={50}
            max={3_000}
            testID="column-width"
            onCommit={(mm) => patch({ width: remeasure(c.width, mm) })}
          />
        </View>
        <View style={styles.flex}>
          <LengthField
            key={`cd-${c.id}-${c.depth.value_mm}`}
            label="Depth"
            value={c.depth.value_mm}
            min={50}
            max={3_000}
            testID="column-depth"
            onCommit={(mm) => patch({ depth: remeasure(c.depth, mm) })}
          />
        </View>
      </View>
      <View style={styles.row}>
        <View style={styles.flex}>
          <LengthField
            key={`cx-${c.id}-${c.x_mm}`}
            label="Centre from the left wall"
            value={c.x_mm}
            min={0}
            max={big}
            testID="column-x"
            onCommit={(mm) => patch({ x_mm: mm })}
          />
        </View>
        <View style={styles.flex}>
          <LengthField
            key={`cy-${c.id}-${c.y_mm}`}
            label="Centre from the top wall"
            value={c.y_mm}
            min={0}
            max={big}
            testID="column-y"
            onCommit={(mm) => patch({ y_mm: mm })}
          />
        </View>
      </View>
      <Remove
        label={DS.column}
        onPress={() => {
          if (onCommand({ type: 'remove_structure', id: c.id })) onRemoved();
        }}
      />
    </View>
  );
}

function BeamFields({ b, big, onCommand, onRemoved }: FieldsProps & { b: StructureBeam }) {
  const patch = (p: Partial<Omit<StructureBeam, 'id' | 'kind'>>) =>
    onCommand({ type: 'update_structure', id: b.id, patch: p });
  return (
    <View style={styles.wrap} testID="structure-inspector">
      <Text variant="title3">{DS.beam}</Text>
      <View style={styles.chips}>
        <FilterChip
          single
          label={DS.beamAcross}
          selected={b.axis === 'x'}
          onPress={() => patch({ axis: 'x' })}
        />
        <FilterChip
          single
          label={DS.beamDown}
          selected={b.axis === 'y'}
          onPress={() => patch({ axis: 'y' })}
        />
      </View>
      <LengthField
        key={`bo-${b.id}-${b.offset_mm}-${b.axis}`}
        label={b.axis === 'x' ? 'Centre from the top wall' : 'Centre from the left wall'}
        value={b.offset_mm}
        min={0}
        max={big}
        testID="beam-offset"
        onCommit={(mm) => patch({ offset_mm: mm })}
      />
      <View style={styles.row}>
        <View style={styles.flex}>
          <LengthField
            key={`bw-${b.id}-${b.width_mm}`}
            label="Width"
            value={b.width_mm}
            min={50}
            max={2_000}
            testID="beam-width"
            onCommit={(mm) => patch({ width_mm: mm })}
          />
        </View>
        <View style={styles.flex}>
          <LengthField
            key={`bd-${b.id}-${b.depth_below.value_mm}`}
            label="Hangs below the ceiling"
            value={b.depth_below.value_mm}
            min={10}
            max={2_000}
            testID="beam-depth"
            onCommit={(mm) => patch({ depth_below: remeasure(b.depth_below, mm) })}
          />
        </View>
      </View>
      <Remove
        label={DS.beam}
        onPress={() => {
          if (onCommand({ type: 'remove_structure', id: b.id })) onRemoved();
        }}
      />
    </View>
  );
}

function ServiceFields({ sp, big, onCommand, onRemoved }: FieldsProps & { sp: ServicePoint }) {
  const patch = (p: Partial<Omit<ServicePoint, 'id'>>) =>
    onCommand({ type: 'update_service', id: sp.id, patch: p });
  return (
    <View style={styles.wrap} testID="structure-inspector">
      <Text variant="title3">{SERVICE_LABEL[sp.kind]}</Text>
      <View style={styles.chips}>
        {KINDS.map((k) => (
          <FilterChip
            key={k}
            single
            label={SERVICE_LABEL[k]}
            selected={sp.kind === k}
            onPress={() => patch({ kind: k })}
          />
        ))}
      </View>
      <Text variant="small" tone="secondary">
        Wall
      </Text>
      <View style={styles.chips}>
        {WALLS.map((w) => (
          <FilterChip
            key={w}
            single
            label={WALL_LABEL[w]}
            selected={sp.wall === w}
            onPress={() => patch({ wall: w })}
          />
        ))}
      </View>
      <View style={styles.row}>
        <View style={styles.flex}>
          <LengthField
            key={`sp-${sp.id}-${sp.position.value_mm}`}
            label="Distance from the wall's start"
            value={sp.position.value_mm}
            min={1}
            max={big}
            testID="service-position"
            onCommit={(mm) => patch({ position: remeasure(sp.position, mm) })}
          />
        </View>
        <View style={styles.flex}>
          <LengthField
            key={`sh-${sp.id}-${sp.height_mm}`}
            label="Height from the floor"
            value={sp.height_mm}
            min={0}
            max={10_000}
            testID="service-height"
            onCommit={(mm) => patch({ height_mm: mm })}
          />
        </View>
      </View>
      <Remove
        label={SERVICE_LABEL[sp.kind]}
        onPress={() => {
          if (onCommand({ type: 'remove_service', id: sp.id })) onRemoved();
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space[12] },
  row: { flexDirection: 'row', gap: space[12] },
  flex: { flex: 1 },
  group: { gap: space[8] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
});
