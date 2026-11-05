import type { CeilingStyle, DesignProject } from '@tatva/contracts';
import {
  CommandError,
  DEMO_LIBRARY,
  redo,
  run,
  snapPosition,
  startHistory,
  undo,
  validateScene,
  type DesignCommand,
  type History,
} from '@tatva/design';
import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { Divider, FilterChip, Tabs } from '@/components/Display';
import { PushedScreen } from '@/components/PushedScreen';
import { Banner } from '@/components/States';
import { Text } from '@/components/Text';
import { ApiError } from '@/lib/api';
import { designApi } from '@/lib/design';
import { space } from '@/theme';
import { DS } from './copy';
import { Findings } from './Findings';
import { BenchSizer } from './BenchSizer';
import { Inspector } from './Inspector';
import { IsoView } from './IsoView';
import { PlanView } from './PlanView';

const CEILINGS: { key: CeilingStyle; label: string }[] = [
  { key: 'none', label: 'None' },
  { key: 'rectangular', label: 'Rectangular' },
  { key: 'rounded_corners', label: 'Soft corners' },
  { key: 'cove', label: 'Cove light' },
  { key: 'layered', label: 'Layered' },
];

/**
 * The room editor (master prompt §10, doc 06): one canonical scene graph drawn as a plan and as a
 * 3D massing view. Every edit is a command run through `@tatva/design`, revalidated at once with
 * the same deterministic rules the server runs, and kept for undo and redo. Save sends the scene
 * with the version it was based on; the server validates again and keeps its own report.
 */
export function DesignEditor({
  project,
  onSaved,
}: {
  project: DesignProject;
  onSaved: (p: DesignProject) => void;
}) {
  const [history, setHistory] = useState<History>(() => startHistory(project.scene!));
  const [base, setBase] = useState(project.version);
  const [selected, setSelected] = useState<string | null>(null);
  const [view, setView] = useState<'plan' | '3d'>('plan');
  const [turn, setTurn] = useState(0);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{
    tone: 'danger' | 'success' | 'warning';
    text: string;
  } | null>(null);
  const [savedScene, setSavedScene] = useState(project.scene);
  const scene = history.present;
  const report = useMemo(() => validateScene(scene), [scene]);
  const object = scene.objects.find((o) => o.id === selected) ?? null;
  const dirty = scene !== savedScene;

  const exec = (cmd: DesignCommand) => {
    try {
      setHistory((h) => run(h, cmd));
      setMessage(null);
      if (cmd.type === 'remove') setSelected(null);
    } catch (e) {
      setMessage({
        tone: 'warning',
        text: e instanceof CommandError ? e.message : 'That change could not be made.',
      });
    }
  };

  const onMove = (id: string, x: number, y: number) => {
    const o = scene.objects.find((p) => p.id === id);
    if (!o) return;
    const s = snapPosition(scene, o, x, y);
    exec({ type: 'move', id, ...s });
  };

  const save = async () => {
    setSaving(true);
    try {
      const saved = await designApi.save(project.id, base, scene);
      setBase(saved.version);
      setSavedScene(scene);
      setMessage({ tone: 'success', text: DS.saved });
      onSaved(saved);
    } catch (e) {
      const code = e instanceof ApiError ? e.code : null;
      setMessage({
        tone: 'danger',
        text: code === 'DESIGN_VERSION_CONFLICT' ? DS.conflict : "Couldn't save. Try again.",
      });
    } finally {
      setSaving(false);
    }
  };

  // TB-7 (D-TB-52): a living room also offers the sofa, coffee table and TV unit.
  const living = scene.room.room_type === 'living';
  const addable = DEMO_LIBRARY.filter((i) =>
    [
      'bed',
      'wardrobe',
      'side_table',
      'desk',
      'chair',
      'dresser',
      'bench',
      'rug',
      ...(living ? ['sofa', 'coffee_table', 'tv_unit'] : []),
    ].includes(i.category),
  );

  return (
    <PushedScreen
      title={project.title}
      footer={
        <View style={styles.footer}>
          <Button
            label={DS.undo}
            variant="secondary"
            size="md"
            fullWidth={false}
            disabled={!history.past.length}
            onPress={() => setHistory(undo)}
          />
          <Button
            label={DS.redo}
            variant="secondary"
            size="md"
            fullWidth={false}
            disabled={!history.future.length}
            onPress={() => setHistory(redo)}
          />
          <View style={styles.flex}>
            <Button
              label={DS.save}
              size="md"
              loading={saving}
              loadingLabel="Saving"
              disabled={!dirty}
              onPress={() => void save()}
            />
          </View>
        </View>
      }
    >
      {message ? <Banner tone={message.tone} title={message.text} /> : null}
      <Tabs
        tabs={[
          { key: 'plan', label: DS.view2d },
          { key: '3d', label: DS.view3d },
        ]}
        value={view}
        onChange={setView}
      />
      {view === 'plan' ? (
        <PlanView
          scene={scene}
          report={report}
          selectedId={selected}
          onSelect={setSelected}
          onMove={onMove}
        />
      ) : (
        <View style={styles.group}>
          <IsoView scene={scene} turn={turn} selectedId={selected} />
          <Button
            label="Turn the view"
            variant="tertiary"
            size="sm"
            fullWidth={false}
            onPress={() => setTurn((t) => (t + 1) % 4)}
          />
          <Text variant="caption" tone="tertiary">
            {DS.massing}
          </Text>
        </View>
      )}

      <View style={styles.chips} accessibilityLabel="Pieces in the room">
        {scene.objects.map((o) => (
          <FilterChip
            key={o.id}
            label={o.label}
            selected={o.id === selected}
            onPress={() => setSelected(o.id === selected ? null : o.id)}
          />
        ))}
      </View>

      {object ? <Inspector object={object} onCommand={exec} /> : null}

      <Divider />
      <Findings report={report} onSelect={setSelected} />

      <Divider />
      <View style={styles.group}>
        <Text variant="label">{DS.ceiling}</Text>
        <View style={styles.chips}>
          {CEILINGS.map((c) => (
            <FilterChip
              key={c.key}
              single
              label={c.label}
              selected={scene.ceiling.style === c.key}
              onPress={() =>
                exec({
                  type: 'set_ceiling',
                  ceiling:
                    c.key === 'none'
                      ? { style: 'none', drop_mm: 0, band_mm: 0, corner_radius_mm: 0 }
                      : {
                          style: c.key,
                          drop_mm: scene.ceiling.drop_mm || 150,
                          band_mm: scene.ceiling.band_mm || 600,
                          corner_radius_mm: c.key === 'rounded_corners' ? 300 : 0,
                          material_id: 'gypsum-white',
                        },
                })
              }
            />
          ))}
        </View>
        {scene.ceiling.style !== 'none' ? (
          <Text variant="caption" tone="tertiary">
            Drop {scene.ceiling.drop_mm} mm, band {scene.ceiling.band_mm} mm. Finished height{' '}
            {scene.room.ceiling_height.value_mm - scene.ceiling.drop_mm} mm. These starting values
            are yours to change with a professional.
          </Text>
        ) : null}
        {scene.ceiling.style !== 'none' ? (
          <View style={styles.chips}>
            {[100, 150, 200, 300].map((d) => (
              <FilterChip
                key={d}
                single
                label={`${d} mm drop`}
                selected={scene.ceiling.drop_mm === d}
                onPress={() => exec({ type: 'set_ceiling', ceiling: { drop_mm: d } })}
              />
            ))}
          </View>
        ) : null}
      </View>

      <Divider />
      <BenchSizer
        projectId={project.id}
        dirty={dirty}
        onPlace={(obj) => {
          const id = scene.objects.some((o) => o.id === obj.id)
            ? `${obj.id}-${scene.objects.length + 1}`
            : obj.id;
          exec({ type: 'place', object: { ...obj, id } });
          setSelected(id);
        }}
      />

      <Divider />
      <View style={styles.group}>
        <Text variant="label">{DS.addPiece}</Text>
        <View style={styles.chips}>
          {addable.map((i) => (
            <FilterChip
              key={i.id}
              label={i.label}
              selected={false}
              onPress={() => exec({ type: 'add_item', catalog_id: i.id })}
            />
          ))}
        </View>
      </View>
    </PushedScreen>
  );
}

const styles = StyleSheet.create({
  footer: { flexDirection: 'row', gap: space[8], alignItems: 'center' },
  flex: { flex: 1 },
  group: { gap: space[8] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
});
