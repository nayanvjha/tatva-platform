import {
  ROOM_PHOTOS_MAX,
  type PatchRoomFindings,
  type RoomOpeningKind,
  type RoomReadingFindings,
  type WallsVisible,
} from '@tatva/contracts';
import { Minus, Plus, X } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { IconButton } from '@/components/IconButton';
import { BottomSheet } from '@/components/Overlays';
import { Text } from '@/components/Text';
import { roomsApi } from '@/lib/rooms';
import { color, size, space } from '@/theme';
import { FINDINGS } from './room-copy';

type Editing = 'walls' | 'openings' | 'materials' | null;
const OPENINGS = Object.keys(FINDINGS.opening) as RoomOpeningKind[];
const WALLS = Object.keys(FINDINGS.wallsValue) as WallsVisible[];

/** The person's correction wins over what the model said (D-EC-0806). */
export function effectiveFindings(f: RoomReadingFindings) {
  const d = f.details!;
  return {
    walls: f.edits.walls_visible ?? d.walls_visible,
    wallsEdited: f.edits.walls_visible !== undefined,
    openings: f.edits.openings
      ? f.edits.openings.map((o) => ({ kind: o.kind, confidence: null }))
      : d.openings,
    openingsEdited: f.edits.openings !== undefined,
    materials: f.edits.materials
      ? f.edits.materials.map((m) => ({ ...m, confidence: null }))
      : d.materials,
    materialsEdited: f.edits.materials !== undefined,
  };
}

/** "Window 2" style counts per kind, in a fixed order. */
function counted(list: { kind: RoomOpeningKind }[]): [RoomOpeningKind, number][] {
  return OPENINGS.map(
    (k) => [k, list.filter((o) => o.kind === k).length] as [RoomOpeningKind, number],
  ).filter(([, n]) => n > 0);
}

/**
 * EC-008 findings on AI-03 (D-EC-0803 to D-EC-0806): walls in view, doors and windows and surfaces,
 * each with a confidence word, and "Not right?" to correct them. Nothing here is a size. A reading
 * made before EC-008 has no findings, and the block is not shown.
 */
export function RoomFindings({
  runId,
  onLoaded,
}: {
  runId: string;
  /** EC-009: the reading's findings once loaded (the saved room it came from). */
  onLoaded?: (f: RoomReadingFindings) => void;
}) {
  const [found, setFound] = useState<RoomReadingFindings | null>(null);
  const [editing, setEditing] = useState<Editing>(null);
  const [draft, setDraft] = useState<PatchRoomFindings | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    roomsApi
      .findings(runId)
      .then((f) => {
        if (!active) return;
        setFound(f);
        onLoaded?.(f);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [runId, onLoaded]);

  if (!found?.details) return null;
  const eff = effectiveFindings(found);
  const word = (c: 'high' | 'medium' | 'low' | null) =>
    c === null ? FINDINGS.editedByYou : FINDINGS.confidence[c];

  function open(which: Exclude<Editing, null>) {
    setError(false);
    setDraft(
      which === 'walls'
        ? { walls_visible: eff.walls }
        : which === 'openings'
          ? { openings: eff.openings.map((o) => ({ kind: o.kind })) }
          : { materials: eff.materials.map((m) => ({ surface: m.surface, material: m.material })) },
    );
    setEditing(which);
  }

  async function save() {
    if (!draft) return;
    try {
      setFound(await roomsApi.correct(runId, draft));
      setEditing(null);
    } catch {
      setError(true);
    }
  }

  const notRight = (which: Exclude<Editing, null>, what: string) => (
    <Button
      label={FINDINGS.notRight}
      accessibilityLabel={`${FINDINGS.notRight} ${what}`}
      variant="tertiary"
      size="sm"
      fullWidth={false}
      onPress={() => open(which)}
    />
  );

  const openings = draft?.openings ?? [];
  const setCount = (kind: RoomOpeningKind, delta: number) => {
    if (delta > 0 && openings.length >= 10) return;
    const i = openings.findIndex((o) => o.kind === kind);
    const next = delta > 0 ? [...openings, { kind }] : openings.filter((_, j) => j !== i || i < 0);
    setDraft({ openings: next });
  };

  return (
    <View style={styles.block} testID="room-findings">
      <Text variant="title3" accessibilityRole="header">
        {FINDINGS.title}
      </Text>

      <View style={styles.section}>
        <View style={styles.head}>
          <Text variant="label">{FINDINGS.walls}</Text>
          {notRight('walls', FINDINGS.walls)}
        </View>
        <Text variant="body">
          {eff.wallsEdited
            ? `${FINDINGS.wallsValue[eff.walls]} · ${FINDINGS.editedByYou}`
            : FINDINGS.wallsValue[eff.walls]}
        </Text>
      </View>

      <View style={styles.section}>
        <View style={styles.head}>
          <Text variant="label">{FINDINGS.openings}</Text>
          {notRight('openings', FINDINGS.openings)}
        </View>
        {eff.openings.length === 0 ? (
          <Text variant="small" tone="secondary">
            {FINDINGS.none}
          </Text>
        ) : (
          eff.openings.map((o, i) => (
            <Text key={`${o.kind}-${i}`} variant="small">
              {`${FINDINGS.opening[o.kind]} · ${word(o.confidence)}`}
            </Text>
          ))
        )}
      </View>

      <View style={styles.section}>
        <View style={styles.head}>
          <Text variant="label">{FINDINGS.materials}</Text>
          {notRight('materials', FINDINGS.materials)}
        </View>
        {eff.materials.length === 0 ? (
          <Text variant="small" tone="secondary">
            {FINDINGS.none}
          </Text>
        ) : (
          eff.materials.map((m, i) => (
            <Text key={`${m.surface}-${m.material}-${i}`} variant="small">
              {`${FINDINGS.surface[m.surface]}: ${m.material.replace(/-/g, ' ')} · ${word(m.confidence)}`}
            </Text>
          ))
        )}
      </View>

      <Text variant="caption" tone="tertiary">
        {FINDINGS.provenance(
          Math.min(found.provenance?.photo_count ?? found.photo_file_ids.length, ROOM_PHOTOS_MAX) ||
            1,
        )}
      </Text>

      <BottomSheet
        visible={editing !== null}
        onClose={() => setEditing(null)}
        title={
          editing === 'walls'
            ? FINDINGS.walls
            : editing === 'openings'
              ? FINDINGS.openings
              : FINDINGS.materials
        }
        footer={
          <View style={styles.footer}>
            <Button label={FINDINGS.save} onPress={() => void save()} />
            <Button label={FINDINGS.cancel} variant="tertiary" onPress={() => setEditing(null)} />
          </View>
        }
      >
        {error ? (
          <Text variant="small" tone="danger">
            {FINDINGS.saveFailed}
          </Text>
        ) : null}
        {editing === 'walls'
          ? WALLS.map((w) => (
              <Button
                key={w}
                label={FINDINGS.wallsValue[w]}
                variant={draft?.walls_visible === w ? 'primary' : 'secondary'}
                size="md"
                accessibilityLabel={
                  draft?.walls_visible === w
                    ? `${FINDINGS.wallsValue[w]}, selected`
                    : FINDINGS.wallsValue[w]
                }
                onPress={() => setDraft({ walls_visible: w })}
              />
            ))
          : null}
        {editing === 'openings'
          ? OPENINGS.map((k) => {
              const n = counted(openings).find(([kind]) => kind === k)?.[1] ?? 0;
              return (
                <View key={k} style={styles.stepper}>
                  <Text variant="body" style={styles.grow}>
                    {`${FINDINGS.opening[k]}: ${n}`}
                  </Text>
                  <IconButton
                    icon={Minus}
                    label={FINDINGS.lessOne(FINDINGS.opening[k])}
                    disabled={n === 0}
                    onPress={() => setCount(k, -1)}
                  />
                  <IconButton
                    icon={Plus}
                    label={FINDINGS.addOne(FINDINGS.opening[k])}
                    onPress={() => setCount(k, 1)}
                  />
                </View>
              );
            })
          : null}
        {editing === 'materials'
          ? (draft?.materials ?? []).map((m, i) => {
              const label = `${FINDINGS.surface[m.surface]}: ${m.material.replace(/-/g, ' ')}`;
              return (
                <View key={`${m.surface}-${m.material}`} style={styles.stepper}>
                  <Text variant="body" style={styles.grow}>
                    {label}
                  </Text>
                  <IconButton
                    icon={X}
                    label={FINDINGS.removeItem(label)}
                    onPress={() =>
                      setDraft({ materials: (draft?.materials ?? []).filter((_, j) => j !== i) })
                    }
                  />
                </View>
              );
            })
          : null}
      </BottomSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  block: {
    gap: space[12],
    paddingTop: space[12],
    borderTopWidth: size.hairline,
    borderTopColor: color.borderSubtle,
  },
  section: { gap: space[4] },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: space[8], minHeight: size.target },
  grow: { flex: 1 },
  footer: { gap: space[8] },
});
