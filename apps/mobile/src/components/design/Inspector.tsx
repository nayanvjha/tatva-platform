import type { SceneObject } from '@tatva/contracts';
import {
  benchSpanFinding,
  DEMO_LIBRARY,
  DEMO_MATERIALS,
  formatMm,
  libraryItem,
  parseEdit,
  parseLength,
  type DesignCommand,
} from '@tatva/design';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { FilterChip } from '@/components/Display';
import { TextField } from '@/components/TextField';
import { Text } from '@/components/Text';
import { color, radius, size, space } from '@/theme';
import { DS } from './copy';

const NUDGE = 50;

function SizeField({
  label,
  value,
  disabled,
  onCommit,
}: {
  label: string;
  value: number;
  disabled: boolean;
  onCommit: (mm: number) => void;
}) {
  const [text, setText] = useState(String(value));
  const [error, setError] = useState<string | null>(null);
  const commit = () => {
    const mm = parseLength(text);
    if (mm === null || mm < 10 || mm > 20_000) {
      setError('Enter a size like 1200, 120 cm or 4 ft');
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
      disabled={disabled}
      returnKeyType="done"
      testID={`size-${label.toLowerCase()}`}
    />
  );
}

/** EC-012 stage 3 (D-EC-1210): a free angle, behind "More options". Whole degrees, 0 to 359. */
function AngleField({
  value,
  disabled,
  onCommit,
}: {
  value: number;
  disabled: boolean;
  onCommit: (deg: number) => void;
}) {
  const [text, setText] = useState(String(Math.round(value)));
  const [error, setError] = useState<string | null>(null);
  const commit = () => {
    const t = text.trim();
    const deg = /^\d{1,3}$/.test(t) ? Number(t) : NaN;
    if (!Number.isInteger(deg) || deg < 0 || deg > 359) {
      setError(DS.angleError);
      return;
    }
    setError(null);
    if (deg !== Math.round(value)) onCommit(deg);
  };
  return (
    <TextField
      label={DS.angle}
      value={text}
      onChangeText={setText}
      onBlur={commit}
      onSubmitEditing={commit}
      helper={DS.angleHint}
      error={error}
      disabled={disabled}
      keyboardType="number-pad"
      returnKeyType="done"
      testID="angle-field"
    />
  );
}

/**
 * Properties of the selected object (master prompt §10): size in millimetres (feet accepted),
 * nudges and turns, finish, swap within the same kind, duplicate, lock and remove, and a typed
 * edit read by the fixed grammar in `@tatva/design` (not a language model). Every action is a
 * `DesignCommand`; the editor applies it, revalidates and records it for undo.
 */
export function Inspector({
  object,
  onCommand,
}: {
  object: SceneObject;
  onCommand: (cmd: DesignCommand) => void;
}) {
  const [typed, setTyped] = useState('');
  const [span, setSpan] = useState<string | null>(null);
  const [typedError, setTypedError] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const item = libraryItem(object.catalog_id);
  const locked = object.locked;
  const swaps = DEMO_LIBRARY.filter(
    (i) => i.category === object.category && i.id !== object.catalog_id,
  );
  const finishes = DEMO_MATERIALS.filter((m) => (item?.material_ids ?? []).includes(m.id));

  const apply = () => {
    const parsed = parseEdit(typed, object);
    if (!parsed.ok) {
      setTypedError(parsed.reason);
      return;
    }
    setTypedError(null);
    setTyped('');
    for (const c of parsed.commands) onCommand(c);
  };

  return (
    <View style={styles.wrap} testID="inspector">
      <View style={styles.head}>
        <Text variant="title3">{object.label}</Text>
        {item?.verification === 'demo_template' ? (
          <Text variant="caption" tone="tertiary">
            {DS.demoSize}
          </Text>
        ) : null}
      </View>

      <View style={styles.row}>
        <View style={styles.flex}>
          <SizeField
            key={`width-${object.id}-${object.width_mm}`}
            label="Width"
            value={object.width_mm}
            disabled={locked}
            onCommit={(mm) => onCommand({ type: 'resize', id: object.id, width_mm: mm })}
          />
        </View>
        <View style={styles.flex}>
          <SizeField
            key={`depth-${object.id}-${object.depth_mm}`}
            label="Depth"
            value={object.depth_mm}
            disabled={locked}
            onCommit={(mm) => onCommand({ type: 'resize', id: object.id, depth_mm: mm })}
          />
        </View>
      </View>
      <SizeField
        key={`height-${object.id}-${object.height_mm}`}
        label="Height"
        value={object.height_mm}
        disabled={locked}
        onCommit={(mm) => onCommand({ type: 'resize', id: object.id, height_mm: mm })}
      />

      <View style={styles.actions}>
        <Button
          label="←"
          accessibilityLabel="Move left 50 mm"
          variant="secondary"
          size="sm"
          fullWidth={false}
          disabled={locked}
          onPress={() =>
            onCommand({ type: 'move', id: object.id, x_mm: object.x_mm - NUDGE, y_mm: object.y_mm })
          }
        />
        <Button
          label="→"
          accessibilityLabel="Move right 50 mm"
          variant="secondary"
          size="sm"
          fullWidth={false}
          disabled={locked}
          onPress={() =>
            onCommand({ type: 'move', id: object.id, x_mm: object.x_mm + NUDGE, y_mm: object.y_mm })
          }
        />
        <Button
          label="↑"
          accessibilityLabel="Move up 50 mm"
          variant="secondary"
          size="sm"
          fullWidth={false}
          disabled={locked}
          onPress={() =>
            onCommand({ type: 'move', id: object.id, x_mm: object.x_mm, y_mm: object.y_mm - NUDGE })
          }
        />
        <Button
          label="↓"
          accessibilityLabel="Move down 50 mm"
          variant="secondary"
          size="sm"
          fullWidth={false}
          disabled={locked}
          onPress={() =>
            onCommand({ type: 'move', id: object.id, x_mm: object.x_mm, y_mm: object.y_mm + NUDGE })
          }
        />
        <Button
          label={DS.rotate}
          variant="secondary"
          size="sm"
          fullWidth={false}
          disabled={locked}
          onPress={() =>
            onCommand({ type: 'rotate', id: object.id, rotation_deg: object.rotation_deg + 90 })
          }
        />
      </View>

      <Button
        label={more ? DS.fewerOptions : DS.moreOptions}
        variant="tertiary"
        size="sm"
        fullWidth={false}
        onPress={() => setMore((m) => !m)}
        testID="more-options"
      />
      {more ? (
        <View style={styles.group} testID="more-options-panel">
          <AngleField
            key={`angle-${object.id}-${object.rotation_deg}`}
            value={object.rotation_deg}
            disabled={locked}
            onCommit={(deg) => onCommand({ type: 'rotate', id: object.id, rotation_deg: deg })}
          />
          <View style={styles.row}>
            <Button
              label={DS.turnLeft15}
              variant="secondary"
              size="sm"
              fullWidth={false}
              disabled={locked}
              onPress={() =>
                onCommand({ type: 'rotate', id: object.id, rotation_deg: object.rotation_deg - 15 })
              }
            />
            <Button
              label={DS.turnRight15}
              variant="secondary"
              size="sm"
              fullWidth={false}
              disabled={locked}
              onPress={() =>
                onCommand({ type: 'rotate', id: object.id, rotation_deg: object.rotation_deg + 15 })
              }
            />
          </View>
        </View>
      ) : null}

      {finishes.length ? (
        <View style={styles.group}>
          <Text variant="label">{DS.finish}</Text>
          <View style={styles.swatches}>
            {finishes.map((m) => {
              const on = m.id === object.material_id;
              return (
                <Pressable
                  key={m.id}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: on, disabled: locked }}
                  accessibilityLabel={m.label}
                  disabled={locked}
                  onPress={() => {
                    // TB-7 (D-TB-49, AC-16): a bench reruns its span check on a new material.
                    setSpan(benchSpanFinding(object, object.material_id, m.id)?.message ?? null);
                    onCommand({ type: 'set_material', id: object.id, material_id: m.id });
                  }}
                  style={[styles.swatch, { backgroundColor: m.swatch_hex }, on && styles.swatchOn]}
                  testID={`finish-${m.id}`}
                />
              );
            })}
          </View>
          <Text variant="caption" tone="tertiary">
            {DEMO_MATERIALS.find((m) => m.id === object.material_id)?.label ?? ''}
          </Text>
          {span && object.category === 'bench' ? (
            <Text variant="small" tone="secondary" testID="bench-span-change">
              {span}
            </Text>
          ) : null}
        </View>
      ) : null}

      {swaps.length ? (
        <View style={styles.group}>
          <Text variant="label">{DS.replace}</Text>
          <View style={styles.chips}>
            {swaps.map((s) => (
              <FilterChip
                key={s.id}
                label={s.label}
                selected={false}
                onPress={() => onCommand({ type: 'replace_item', id: object.id, catalog_id: s.id })}
              />
            ))}
          </View>
        </View>
      ) : null}

      <TextField
        label={DS.typeEdit}
        value={typed}
        onChangeText={setTyped}
        onSubmitEditing={apply}
        helper={DS.typeHint}
        error={typedError}
        disabled={locked}
        returnKeyType="done"
        testID="typed-edit"
      />
      <Button
        label={DS.apply}
        variant="secondary"
        size="md"
        disabled={locked || !typed.trim()}
        onPress={apply}
      />

      <View style={styles.actions}>
        <Button
          label={DS.duplicate}
          variant="tertiary"
          size="sm"
          fullWidth={false}
          onPress={() => onCommand({ type: 'duplicate', id: object.id })}
        />
        <Button
          label={locked ? DS.unlock : DS.lock}
          variant="tertiary"
          size="sm"
          fullWidth={false}
          onPress={() => onCommand({ type: 'set_locked', id: object.id, locked: !locked })}
        />
        <Button
          label={DS.remove}
          variant="destructive"
          size="sm"
          fullWidth={false}
          disabled={locked}
          onPress={() => onCommand({ type: 'remove', id: object.id })}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space[12] },
  head: { gap: space[4] },
  row: { flexDirection: 'row', gap: space[12] },
  flex: { flex: 1 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
  group: { gap: space[8] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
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
