import type { CeilingStyle, DesignProject, DesignProjectV2, DesignSceneV2 } from '@tatva/contracts';
import {
  CommandError,
  DEMO_LIBRARY,
  redo,
  run,
  snapPosition,
  startHistory,
  undo,
  upgradeScene,
  rulesForScene,
  validateScene,
  type AlignEdge,
  type DesignCommand,
  type History,
} from '@tatva/design';
import { router } from 'expo-router';
import { useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { Divider, FilterChip, Tabs } from '@/components/Display';
import { PushedScreen } from '@/components/PushedScreen';
import { Banner } from '@/components/States';
import { Text } from '@/components/Text';
import { ApiError } from '@/lib/api';
import { designApi } from '@/lib/design';
import { useAssistantAvailable } from '@/lib/design-assistant';
import { useDesignRules } from '@/lib/design-rules';
import { useActiveRole } from '@/lib/auth';
import { useFeatureSnapshot } from '@/lib/features';
import { space } from '@/theme';
import { DS, SERVICE_LABEL, saveErrorText } from './copy';
import { Findings } from './Findings';
import { BenchSizer } from './BenchSizer';
import { ExportSheet } from './ExportSheet';
import { Inspector } from './Inspector';
import { ApproximateBanner, ApproximateLabel } from './ApproximateBanner';
import { IsoView } from './IsoView';
import { PlanView } from './PlanView';
import { RevisionReasonPicker } from './RevisionReasonPicker';
import { RoomFinishes } from './RoomFinishes';
import { StructureAdd, StructureInspector } from './Structure';

/** The six ways to line up two or more pieces (D-TB-64), in the order shown. */
const ALIGNS: { edge: AlignEdge; label: string; a11y: string }[] = [
  { edge: 'left', label: 'Left', a11y: 'Align left edges' },
  { edge: 'right', label: 'Right', a11y: 'Align right edges' },
  { edge: 'top', label: 'Top', a11y: 'Align top edges' },
  { edge: 'bottom', label: 'Bottom', a11y: 'Align bottom edges' },
  { edge: 'centre_x', label: 'Centre across', a11y: 'Align centres across' },
  { edge: 'centre_y', label: 'Centre down', a11y: 'Align centres down' },
];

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
 *
 * TB-8: the scene is v2 (a v1 scene is upgraded on open, D-TB-58), so the room can be L-shaped
 * and hold columns, beams and service points; the plan zooms and shows dimensions; "Select
 * several" groups and lines up pieces; an assumption check can be changed with a reason.
 */
export function DesignEditor({
  project,
  onSaved,
}: {
  project: DesignProject | DesignProjectV2;
  onSaved: (p: DesignProjectV2) => void;
}) {
  const [opened] = useState<DesignSceneV2>(() => upgradeScene(project.scene!));
  const [history, setHistoryState] = useState<History<DesignSceneV2>>(() => startHistory(opened));
  // The latest history, so several commands from one tap (a typed edit) each build on the last.
  const latest = useRef(history);
  const setHistory = (h: History<DesignSceneV2>) => {
    latest.current = h;
    setHistoryState(h);
  };
  const [base, setBase] = useState(project.version);
  const [selected, setSelected] = useState<string | null>(null);
  const [multi, setMulti] = useState(false);
  const [picks, setPicks] = useState<string[]>([]);
  const [dims, setDims] = useState(true);
  const [view, setView] = useState<'plan' | '3d'>('plan');
  const [turn, setTurn] = useState(0);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [message, setMessage] = useState<{
    tone: 'danger' | 'success' | 'warning';
    text: string;
  } | null>(null);
  const [savedScene, setSavedScene] = useState<DesignSceneV2>(opened);
  // AI3-12: after a professional saves version 2 or later, ask once why it changed (one tap or Skip).
  const role = useActiveRole();
  const [askReason, setAskReason] = useState<number | null>(null);
  // TB-9 (D-TB-82): "Talk it through" only when the assistant answers 200 for this project.
  const assistant = useAssistantAvailable(project.id);
  // EC-012 stage 3 (D-EC-1214): `editor_2d` off opens the room to look at only. A server that does
  // not answer for the switch (older, or offline) leaves editing as it was.
  const features = useFeatureSnapshot();
  const editable = features.editor_2d?.state !== 'off';
  const reasonsOn = features.dataset_signals?.state === 'on' && role === 'professional';
  const scene = history.present;
  // AI3-03: the same active rules the server validates with (compiled defaults until fetched).
  const liveRules = useDesignRules();
  const report = useMemo(
    () => validateScene(scene, { rules: rulesForScene(scene, liveRules) }),
    [scene, liveRules],
  );
  const object = multi ? null : (scene.objects.find((o) => o.id === selected) ?? null);
  const fixture =
    !multi && selected
      ? (scene.structure.find((e) => e.id === selected) ??
        scene.services.find((e) => e.id === selected) ??
        null)
      : null;
  const dirty = scene !== savedScene;
  const pickedObjects = scene.objects.filter((o) => picks.includes(o.id));
  const sharedGroup =
    pickedObjects.length >= 2 &&
    pickedObjects[0]!.group_id &&
    pickedObjects.every((o) => o.group_id === pickedObjects[0]!.group_id)
      ? pickedObjects[0]!.group_id
      : null;

  /** Runs one command through the history; false (with a banner) when the engine refuses it. */
  const exec = (cmd: DesignCommand): boolean => {
    if (!editable) return false;
    try {
      setHistory(run(latest.current, cmd));
      setMessage(null);
      if (cmd.type === 'remove') setSelected(null);
      return true;
    } catch (e) {
      setMessage({
        tone: 'warning',
        text: e instanceof CommandError ? e.message : 'That change could not be made.',
      });
      return false;
    }
  };

  const toggleMulti = () => {
    if (multi) {
      setMulti(false);
      setPicks([]);
    } else {
      setMulti(true);
      setPicks(object ? [object.id] : []);
      setSelected(null);
    }
  };

  /** A tap on the plan or a chip: toggles membership while selecting several. */
  const choose = (id: string | null) => {
    if (!multi) return setSelected(id);
    if (!id || !scene.objects.some((o) => o.id === id)) return;
    setPicks((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  };

  const onMove = (id: string, x: number, y: number) => {
    const o = scene.objects.find((p) => p.id === id);
    if (!o) return;
    const s = snapPosition(scene, o, x, y);
    exec({ type: 'move', id, ...s });
  };

  /** EC-012 stage 3 (D-EC-1211): the corner handle's new size, as one undo step. */
  const onResize = (id: string, width_mm: number, depth_mm: number) => {
    exec({ type: 'resize', id, width_mm, depth_mm });
  };

  const save = async () => {
    setSaving(true);
    try {
      const saved = await designApi.save(project.id, base, scene);
      setBase(saved.version);
      setSavedScene(scene);
      setMessage({ tone: 'success', text: DS.saved });
      setAskReason(reasonsOn && saved.version >= 2 ? saved.version : null);
      onSaved(saved);
    } catch (e) {
      const code = e instanceof ApiError ? e.code : null;
      setMessage({
        tone: 'danger',
        text: saveErrorText(code, e instanceof ApiError ? e.details : {}),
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
        editable ? (
          <View style={styles.footer}>
            <Button
              label={DS.undo}
              variant="secondary"
              size="md"
              fullWidth={false}
              disabled={!history.past.length}
              onPress={() => setHistory(undo(latest.current))}
            />
            <Button
              label={DS.redo}
              variant="secondary"
              size="md"
              fullWidth={false}
              disabled={!history.future.length}
              onPress={() => setHistory(redo(latest.current))}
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
        ) : undefined
      }
    >
      {editable ? null : <Banner tone="info" title={DS.viewOnly} />}
      <ApproximateBanner scene={scene} />
      {message ? <Banner tone={message.tone} title={message.text} /> : null}
      {askReason !== null ? (
        <RevisionReasonPicker
          key={askReason}
          send={(code) => designApi.revisionReason(project.id, askReason, code)}
          onDone={() => setAskReason(null)}
        />
      ) : null}
      <ExportSheet
        projectId={project.id}
        visible={exporting}
        dirty={dirty}
        onClose={() => setExporting(false)}
      />
      <Tabs
        tabs={[
          { key: 'plan', label: DS.view2d },
          { key: '3d', label: DS.view3d },
        ]}
        value={view}
        onChange={setView}
      />
      {view === 'plan' ? (
        <View style={styles.group}>
          <View style={styles.tools}>
            <FilterChip label={DS.dimensions} selected={dims} onPress={() => setDims((d) => !d)} />
            {editable ? (
              <FilterChip label={DS.selectSeveral} selected={multi} onPress={toggleMulti} />
            ) : null}
            {assistant && editable ? (
              <FilterChip
                label={DS.talkItThrough}
                selected={false}
                onPress={() => router.push(`/design/${project.id}/assistant`)}
                testID="talk-it-through"
              />
            ) : null}
            <FilterChip
              label={DS.export}
              selected={false}
              onPress={() => setExporting(true)}
              testID="design-export"
            />
          </View>
          <PlanView
            scene={scene}
            report={report}
            selectedId={multi ? null : selected}
            selectedIds={multi ? picks : undefined}
            onSelect={choose}
            onMove={onMove}
            onResize={onResize}
            canDrag={!multi && editable}
            dimensions={dims}
            zoomable
          />
          <Text variant="caption" tone="tertiary">
            {multi ? DS.selectSeveralHint : object && editable ? DS.zoomHintResize : DS.zoomHint}
          </Text>
        </View>
      ) : (
        <View style={styles.group}>
          <ApproximateLabel scene={scene} />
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
            selected={multi ? picks.includes(o.id) : o.id === selected}
            onPress={() => (multi ? choose(o.id) : setSelected(o.id === selected ? null : o.id))}
          />
        ))}
      </View>
      {scene.structure.length || scene.services.length ? (
        <View style={styles.chips} accessibilityLabel="Columns, beams and points in the room">
          {[...scene.structure, ...scene.services].map((e, i) => (
            <FilterChip
              key={e.id}
              label={
                e.kind === 'column'
                  ? `${DS.column} ${i + 1}`
                  : e.kind === 'beam'
                    ? `${DS.beam} ${i + 1}`
                    : SERVICE_LABEL[e.kind]
              }
              selected={!multi && e.id === selected}
              onPress={() => {
                if (multi) return;
                setSelected(e.id === selected ? null : e.id);
              }}
            />
          ))}
        </View>
      ) : null}

      {multi ? (
        <View style={styles.group} testID="multi-tools">
          <Text variant="small" tone="secondary" testID="multi-count">
            {DS.selectedCount(picks.length)}
          </Text>
          {picks.length >= 2 ? (
            <>
              <View style={styles.tools}>
                <Button
                  label={DS.group}
                  accessibilityLabel="Group the selected pieces"
                  variant="secondary"
                  size="sm"
                  fullWidth={false}
                  onPress={() => exec({ type: 'group', ids: picks })}
                />
                {sharedGroup ? (
                  <Button
                    label={DS.ungroup}
                    accessibilityLabel="Ungroup the selected pieces"
                    variant="secondary"
                    size="sm"
                    fullWidth={false}
                    onPress={() => exec({ type: 'ungroup', group_id: sharedGroup })}
                  />
                ) : null}
              </View>
              <Text variant="label">{DS.alignTitle}</Text>
              <View style={styles.tools}>
                {ALIGNS.map((a) => (
                  <Button
                    key={a.edge}
                    label={a.label}
                    accessibilityLabel={a.a11y}
                    variant="secondary"
                    size="sm"
                    fullWidth={false}
                    onPress={() => exec({ type: 'align', ids: picks, edge: a.edge })}
                  />
                ))}
              </View>
            </>
          ) : null}
        </View>
      ) : null}

      {object?.group_id && editable ? (
        <View style={styles.tools} testID="group-note">
          <Text variant="caption" tone="tertiary">
            {DS.inGroup}
          </Text>
          <Button
            label={DS.ungroup}
            accessibilityLabel="Ungroup this piece's group"
            variant="tertiary"
            size="sm"
            fullWidth={false}
            onPress={() => exec({ type: 'ungroup', group_id: object.group_id! })}
          />
        </View>
      ) : null}
      {object && editable ? <Inspector object={object} onCommand={exec} /> : null}
      {fixture && editable ? (
        <StructureInspector
          scene={scene}
          id={fixture.id}
          onCommand={exec}
          onRemoved={() => setSelected(null)}
        />
      ) : null}

      <Divider />
      <Findings
        report={report}
        onSelect={(id) => {
          if (!multi) setSelected(id);
        }}
        overrides={scene.rule_overrides}
        onSetOverride={(o) => exec({ type: 'set_rule_override', override: o })}
        onRemoveOverride={(ruleId) => exec({ type: 'remove_rule_override', rule_id: ruleId })}
      />

      {editable ? (
        <>
          <Divider />
          <RoomFinishes scene={scene} onCommand={exec} />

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
                {scene.room.ceiling_height.value_mm - scene.ceiling.drop_mm} mm. These starting
                values are yours to change with a professional.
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
          <StructureAdd
            scene={scene}
            onCommand={exec}
            onAdded={(id) => {
              setMulti(false);
              setPicks([]);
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
        </>
      ) : null}
    </PushedScreen>
  );
}

const styles = StyleSheet.create({
  footer: { flexDirection: 'row', gap: space[8], alignItems: 'center' },
  flex: { flex: 1 },
  group: { gap: space[8] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
  tools: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8], alignItems: 'center' },
});
