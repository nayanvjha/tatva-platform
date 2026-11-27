/*
 * ARD 11 (prompt 11 E "Frontend app" 1, G): "Make an approximate room" on the phone, the same
 * steps as the web sheet. Room type and name; width, depth and ceiling height on numeric keypads
 * with a unit switch (m, cm, feet and inches), converted to whole millimetres with the rounded
 * value shown; "Which wall is the camera facing?" on a plan square with four wall buttons; each
 * window and door from the reading with a wall picker and an include toggle; a furniture checklist
 * (ticked by default); "I measured this room on site" (off by default); Create.
 *
 * States: no done reading ("Read the room first", entry disabled), sizes missing or outside the
 * sanity bounds (Create disabled with the reason), offline (Create disabled), creating, failed with
 * the reason, created ("Approximate layout from a photo", placed and not placed, "Open in room
 * designer"). The entry is hidden while `scene_state` is not `on`. Sizes are only what the member
 * typed; nothing here reads a number from the reading.
 */

import type {
  ApproximateSceneCheck,
  ApproximateSceneRequest,
  ApproximateSceneResult,
  RoomReadingV3,
  RoomType,
  WorkspaceProject,
} from '@tatva/contracts';
import { ROOM_LABEL } from '@tatva/core';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { Checkbox, Switch } from '@/components/Choice';
import { Card, FilterChip } from '@/components/Display';
import { BottomSheet } from '@/components/Overlays';
import { Banner } from '@/components/States';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { workspaceApi, type WsResult } from '@/lib/workspace';
import { color, radius, size, space } from '@/theme';
import {
  EMPTY_SIZE,
  OPENING_WALLS,
  SCENE_ROOMS,
  SCENE_UNITS,
  SIZE_ISSUE_KEY,
  SIZE_KEYS,
  furnitureRows,
  furnitureWord,
  openingRows,
  openingValue,
  sceneFailureText,
  sceneReading,
  sceneRequest,
  sceneVersionId,
  sizeIn,
  sizeIssue,
  typedMm,
  type OpeningChoice,
  type OpeningWall,
  type PlanWall,
  type SceneUnit,
  type SizeKey,
  type TypedSize,
} from './approximate-model';
import { FromThisDesignLinks, SceneCheckPanel } from './Plan3d';
import { t, type WsKey } from './workspace-copy';
import { WsButton, WsSection, WsText } from './ws-kit';

type CreateScene = (body: ApproximateSceneRequest) => Promise<WsResult<ApproximateSceneResult>>;

const SIZE_LABEL: Record<SizeKey, WsKey> = {
  width: 'ws.scene.width',
  depth: 'ws.scene.depth',
  height: 'ws.scene.height',
};
const UNIT_LABEL: Record<SceneUnit, WsKey> = {
  m: 'ws.scene.unit.m',
  cm: 'ws.scene.unit.cm',
  ft_in: 'ws.scene.unit.ft_in',
};
const wallLabel = (w: OpeningWall) => t(`ws.scene.wall.${w}` as WsKey);
const roomLabel = (r: RoomType) => ROOM_LABEL[r] ?? r;

/** The size as the member typed it, with its unit ("3.6 m", "11 ft 10 in"). */
function typedText(unit: SceneUnit, s: TypedSize): string {
  if (unit !== 'ft_in') return `${s.main.trim()} ${t(UNIT_LABEL[unit])}`;
  const inches = s.inches.trim() || '0';
  return `${s.main.trim() || '0'} ft ${inches} in`;
}

/** The workspace sheet entry: "Make an approximate room", the rooms made so far and the sheet. */
export function ApproximateRoomEntry({
  project,
  offline,
  create,
}: {
  project: WorkspaceProject;
  offline: boolean;
  create: CreateScene;
}) {
  const [open, setOpen] = useState(false);
  if (project.scene_state !== 'on') return null;
  const reading = sceneReading(project);
  const versionId = sceneVersionId(project);
  const ready = !!reading;
  const rooms = project.scene_projects ?? [];
  const openDesigner = (id: string) => {
    setOpen(false);
    router.push(`/design/${id}`);
  };
  return (
    <WsSection title={t('ws.scene.title')}>
      <WsText variant="small" tone="secondary">
        {t('ws.scene.intro')}
      </WsText>
      <WsButton
        testID="scene-entry"
        label={t('ws.scene.entry')}
        variant="secondary"
        disabled={!ready}
        hint={ready ? undefined : t('ws.scene.read_first')}
        onPress={() => setOpen(true)}
      />
      {ready ? null : (
        <WsText variant="small" tone="secondary" testID="scene-read-first">
          {t('ws.scene.read_first')}
        </WsText>
      )}
      {rooms.length ? (
        <View style={st.list} testID="scene-projects">
          <WsText variant="label" header>
            {t('ws.scene.yours')}
          </WsText>
          {rooms.map((r) => (
            <Pressable
              key={r.id}
              testID={`scene-project-${r.id}`}
              accessibilityRole="button"
              accessibilityLabel={`${r.title}, ${t('ws.scene.title')}`}
              accessibilityHint={t('ws.scene.open_designer')}
              onPress={() => router.push(`/design/${r.id}`)}
              style={st.projectRow}
            >
              <WsText variant="body">{r.title}</WsText>
              <SceneBadge />
            </Pressable>
          ))}
        </View>
      ) : null}
      {ready ? (
        <BottomSheet
          visible={open}
          onClose={() => setOpen(false)}
          title={t('ws.scene.title')}
          tabletPanel
        >
          <ApproximateRoomSheet
            reading={reading}
            versionId={versionId}
            roomGuess={reading.room_type_guess}
            offline={offline}
            create={create}
            onOpenDesigner={openDesigner}
            loadCheck={(designId) => workspaceApi.sceneCheck(project.id, designId)}
          />
        </BottomSheet>
      ) : null}
    </WsSection>
  );
}

/** "Approximate layout from a photo" as a small badge. */
export function SceneBadge() {
  return (
    <View style={st.badge} testID="scene-badge">
      <Text variant="caption" style={st.badgeText}>
        {t('ws.scene.title')}
      </Text>
    </View>
  );
}

type Phase =
  | { kind: 'form' }
  | { kind: 'creating' }
  | { kind: 'failed'; text: string }
  | { kind: 'created'; result: ApproximateSceneResult; sizes: string[] };

export interface ApproximateRoomSheetProps {
  /** The done v3 reading with the member's corrections applied. */
  reading: RoomReadingV3;
  /** Null before any version exists: the reading is then of the project photo itself. */
  versionId: string | null;
  roomGuess: RoomType | null;
  offline: boolean;
  create: CreateScene;
  onOpenDesigner: (designProjectId: string) => void;
  /** T2-7b: the design (a workspace output) whose furniture goes into the room. */
  sourceOutputId?: string;
  /** T2-7a: the sizes typed for the last room of this project, already in the sheet's unit (m). */
  initialSizes?: Record<SizeKey, TypedSize> | null;
  initialOnSite?: boolean;
  /** T2-7c: the room's pieces and clearance lines, read once the room is made. */
  loadCheck?: (designProjectId: string) => Promise<WsResult<ApproximateSceneCheck>>;
  /** T2-7d: closes the sheet before "From this design" opens another screen. */
  onLeave?: () => void;
}

/** The steps and the result, inside the bottom sheet. */
export function ApproximateRoomSheet({
  reading,
  versionId,
  roomGuess,
  offline,
  create,
  onOpenDesigner,
  sourceOutputId,
  initialSizes,
  initialOnSite = false,
  loadCheck,
  onLeave,
}: ApproximateRoomSheetProps) {
  const rooms = useMemo(
    () =>
      roomGuess && !SCENE_ROOMS.includes(roomGuess) ? [roomGuess, ...SCENE_ROOMS] : SCENE_ROOMS,
    [roomGuess],
  );
  const [roomType, setRoomType] = useState<RoomType>(roomGuess ?? 'bedroom');
  const [name, setName] = useState<string | null>(null);
  const [unit, setUnit] = useState<SceneUnit>('m');
  const [sizes, setSizes] = useState<Record<SizeKey, TypedSize>>(
    () => initialSizes ?? { width: EMPTY_SIZE, depth: EMPTY_SIZE, height: EMPTY_SIZE },
  );
  const [camera, setCamera] = useState<PlanWall>('north');
  const [choices, setChoices] = useState<Record<string, OpeningChoice>>({});
  const [furnitureOff, setFurnitureOff] = useState<Set<string>>(() => new Set());
  const [onSite, setOnSite] = useState(initialOnSite);
  const [phase, setPhase] = useState<Phase>({ kind: 'form' });

  const openings = useMemo(() => openingRows(reading), [reading]);
  const furniture = useMemo(() => furnitureRows(reading), [reading]);
  const shownName = name ?? t('ws.scene.default_name', { room: roomLabel(roomType) });

  const mm = {
    width: typedMm(unit, sizes.width),
    depth: typedMm(unit, sizes.depth),
    height: typedMm(unit, sizes.height),
  };
  const issue = sizeIssue(mm);
  const creating = phase.kind === 'creating';
  const reason = offline
    ? t('ws.scene.offline')
    : issue
      ? t(SIZE_ISSUE_KEY[issue])
      : shownName.trim() === ''
        ? t('ws.scene.name_help')
        : undefined;

  const switchUnit = (next: SceneUnit) => {
    if (next === unit) return;
    setSizes({
      width: sizeIn(next, mm.width),
      depth: sizeIn(next, mm.depth),
      height: sizeIn(next, mm.height),
    });
    setUnit(next);
  };

  const submit = async () => {
    if (reason || issue) return;
    const base = sceneRequest({
      versionId,
      roomType,
      name: shownName,
      unit,
      mm: { width: mm.width!, depth: mm.depth!, height: mm.height! },
      camera,
      openings,
      openingChoices: choices,
      furniture,
      furnitureOff,
      onSite,
    });
    const body: ApproximateSceneRequest = sourceOutputId
      ? { ...base, source_output_id: sourceOutputId }
      : base;
    setPhase({ kind: 'creating' });
    const r = await create(body);
    if (r.ok) {
      const tail = onSite ? '' : `, ${t('ws.scene.estimated')}`;
      setPhase({
        kind: 'created',
        result: r.data,
        sizes: SIZE_KEYS.map((k) =>
          t('ws.scene.typed_size', {
            label: t(SIZE_LABEL[k]),
            value: `${typedText(unit, sizes[k])}${tail}`,
          }),
        ),
      });
    } else setPhase({ kind: 'failed', text: sceneFailureText(r) });
  };

  if (phase.kind === 'created') {
    const res = phase.result;
    return (
      <View style={st.body} testID="scene-result">
        <SceneBadge />
        <Text variant="title3" accessibilityLiveRegion="polite">
          {t('ws.scene.created')}
        </Text>
        <Text variant="small" tone="secondary">
          {t('ws.scene.banner')}
        </Text>
        {phase.sizes.map((line) => (
          <Text key={line} variant="small">
            {line}
          </Text>
        ))}
        <Text variant="label" accessibilityRole="header">
          {t('ws.scene.placed')}
        </Text>
        {res.placed.length ? (
          res.placed.map((ref) => (
            <Text key={ref} variant="small" testID={`scene-placed-${ref}`}>
              {furnitureWord(furniture, ref)}
            </Text>
          ))
        ) : sourceOutputId ? null : (
          <Text variant="small" tone="secondary">
            {t('ws.scene.nothing_placed')}
          </Text>
        )}
        {res.not_placed.length ? (
          <>
            <Text variant="label" accessibilityRole="header">
              {t('ws.scene.not_placed_heading')}
            </Text>
            {res.not_placed.map((ref) => (
              <Text key={ref} variant="small" testID={`scene-not-placed-${ref}`}>
                {t('ws.scene.not_placed', { item: furnitureWord(furniture, ref) })}
              </Text>
            ))}
          </>
        ) : null}
        {loadCheck ? <SceneCheckPanel load={() => loadCheck(res.design_project_id)} /> : null}
        {sourceOutputId ? (
          <FromThisDesignLinks
            by={{ design_project_id: res.design_project_id }}
            self={res.design_project_id}
            onLeave={onLeave}
          />
        ) : null}
        <Button
          testID="scene-open-designer"
          label={t('ws.scene.open_designer')}
          onPress={() => onOpenDesigner(res.design_project_id)}
        />
      </View>
    );
  }

  return (
    <View style={st.body} testID="scene-form">
      <Text variant="small" tone="secondary">
        {sourceOutputId ? t('ws.plan3d.intro') : t('ws.scene.intro')}
      </Text>

      <Text variant="label" accessibilityRole="header">
        {t('ws.scene.room_type')}
      </Text>
      <View
        style={st.chips}
        accessibilityRole="radiogroup"
        accessibilityLabel={t('ws.scene.room_type')}
      >
        {rooms.map((r) => (
          <FilterChip
            key={r}
            single
            label={roomLabel(r)}
            selected={r === roomType}
            onPress={() => setRoomType(r)}
          />
        ))}
      </View>
      <TextField
        testID="scene-name"
        label={t('ws.scene.name')}
        helper={t('ws.scene.name_help')}
        value={shownName}
        maxLength={80}
        onChangeText={setName}
      />

      <Text variant="label" accessibilityRole="header">
        {t('ws.scene.sizes')}
      </Text>
      <Text variant="small" tone="secondary">
        {t('ws.scene.sizes_help')}
      </Text>
      {initialSizes ? (
        <Text variant="caption" tone="secondary" testID="scene-prefilled">
          {t('ws.plan3d.prefilled')}
        </Text>
      ) : null}
      <View style={st.chips} accessibilityRole="radiogroup" accessibilityLabel={t('ws.scene.unit')}>
        {SCENE_UNITS.map((u) => (
          <FilterChip
            key={u}
            single
            testID={`scene-unit-${u}`}
            label={t(UNIT_LABEL[u])}
            selected={u === unit}
            onPress={() => switchUnit(u)}
          />
        ))}
      </View>
      {SIZE_KEYS.map((k) => {
        const label = t(SIZE_LABEL[k]);
        const set = (part: keyof TypedSize) => (v: string) =>
          setSizes((s) => ({ ...s, [k]: { ...s[k], [part]: v } }));
        return (
          <View key={k} style={st.sizeBlock}>
            {unit === 'ft_in' ? (
              <View style={st.row}>
                <View style={st.flex}>
                  <TextField
                    testID={`scene-${k}`}
                    label={t('ws.scene.feet', { size: label })}
                    keyboardType="decimal-pad"
                    value={sizes[k].main}
                    onChangeText={set('main')}
                  />
                </View>
                <View style={st.flex}>
                  <TextField
                    testID={`scene-${k}-in`}
                    label={t('ws.scene.inches', { size: label })}
                    keyboardType="decimal-pad"
                    value={sizes[k].inches}
                    onChangeText={set('inches')}
                  />
                </View>
              </View>
            ) : (
              <TextField
                testID={`scene-${k}`}
                label={`${label} (${t(UNIT_LABEL[unit])})`}
                keyboardType="decimal-pad"
                value={sizes[k].main}
                onChangeText={set('main')}
              />
            )}
            {mm[k] !== null ? (
              <Text variant="caption" tone="secondary" testID={`scene-${k}-mm`}>
                {t('ws.scene.in_mm', { mm: mm[k] })}
              </Text>
            ) : null}
          </View>
        );
      })}

      <Text variant="label" accessibilityRole="header">
        {t('ws.scene.camera_wall')}
      </Text>
      <Text variant="small" tone="secondary">
        {t('ws.scene.camera_help')}
      </Text>
      <CameraWallPicker value={camera} onChange={setCamera} />

      <Text variant="label" accessibilityRole="header">
        {t('ws.scene.openings')}
      </Text>
      <Text variant="small" tone="secondary">
        {openings.length ? t('ws.scene.openings_help') : t('ws.scene.openings_none')}
      </Text>
      {openings.map((o) => {
        const v = openingValue(o, camera, choices[o.ref]);
        const pick = (next: OpeningChoice) =>
          setChoices((c) => ({ ...c, [o.ref]: { ...c[o.ref], ...next } }));
        return (
          <Card key={o.ref} style={st.card} testID={`scene-opening-${o.ref}`}>
            <Text variant="label">{o.label}</Text>
            <Text variant="caption" tone="secondary">
              {t(`ws.scene.seen.${o.seen}` as WsKey)}. {t('ws.scene.typical_size')},{' '}
              {t('ws.scene.position_guess')}.
            </Text>
            <View
              style={st.chips}
              accessibilityRole="radiogroup"
              accessibilityLabel={t('ws.scene.wall_for', { item: o.label })}
            >
              {OPENING_WALLS.map((w) => (
                <FilterChip
                  key={w}
                  single
                  testID={`scene-opening-${o.ref}-${w}`}
                  label={wallLabel(w)}
                  selected={v.wall === w}
                  onPress={() => pick({ wall: w, include: w !== 'not_in_room' })}
                />
              ))}
            </View>
            <Checkbox
              label={t('ws.scene.include', { item: o.label })}
              checked={v.include}
              onChange={(include) => pick({ include })}
            />
          </Card>
        );
      })}

      <Text variant="label" accessibilityRole="header">
        {t('ws.scene.furniture')}
      </Text>
      <Text variant="small" tone="secondary">
        {furniture.length ? t('ws.scene.furniture_help') : t('ws.scene.furniture_none')}
      </Text>
      {furniture.map((f) => (
        <Checkbox
          key={f.ref}
          label={f.word[0]!.toUpperCase() + f.word.slice(1)}
          checked={!furnitureOff.has(f.ref)}
          onChange={(on) =>
            setFurnitureOff((s) => {
              const next = new Set(s);
              if (on) next.delete(f.ref);
              else next.add(f.ref);
              return next;
            })
          }
        />
      ))}

      <Switch label={t('ws.scene.on_site')} value={onSite} onChange={setOnSite} />
      <Text variant="caption" tone="secondary">
        {t('ws.scene.on_site_help')}
      </Text>

      {phase.kind === 'failed' ? (
        <Banner tone="danger" title={t('ws.scene.failed')} message={phase.text} urgent />
      ) : null}
      <Button
        testID="scene-create"
        label={t('ws.scene.create')}
        loading={creating}
        loadingLabel={t('ws.scene.creating')}
        disabled={!!reason}
        reason={reason}
        onPress={() => void submit()}
      />
    </View>
  );
}

/** A plan square seen from above with a button on each wall (the wall the photo looks at). */
function CameraWallPicker({
  value,
  onChange,
}: {
  value: PlanWall;
  onChange: (w: PlanWall) => void;
}) {
  const wall = (w: PlanWall) => (
    <Pressable
      testID={`scene-camera-${w}`}
      accessibilityRole="radio"
      accessibilityLabel={wallLabel(w)}
      accessibilityState={{ checked: value === w }}
      onPress={() => onChange(w)}
      style={[st.wallButton, value === w && st.wallOn]}
    >
      <Text variant="caption" style={value === w ? st.wallOnText : undefined}>
        {wallLabel(w)}
      </Text>
    </Pressable>
  );
  return (
    <View
      style={st.plan}
      accessibilityRole="radiogroup"
      accessibilityLabel={t('ws.scene.plan_label', { wall: wallLabel(value).toLowerCase() })}
    >
      {wall('north')}
      <View style={st.planMiddle}>
        {wall('west')}
        <View style={st.square} />
        {wall('east')}
      </View>
      {wall('south')}
    </View>
  );
}

const st = StyleSheet.create({
  body: { gap: space[12] },
  list: { gap: space[8] },
  projectRow: {
    minHeight: size.target,
    gap: space[4],
    paddingVertical: space[8],
  },
  badge: {
    alignSelf: 'flex-start',
    backgroundColor: color.infoBg,
    borderRadius: radius.ctl,
    paddingHorizontal: space[8],
    paddingVertical: space[4],
  },
  badgeText: { color: color.infoText },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
  sizeBlock: { gap: space[4] },
  row: { flexDirection: 'row', gap: space[8] },
  flex: { flex: 1 },
  card: { gap: space[8] },
  plan: { alignItems: 'center', gap: space[4] },
  planMiddle: { flexDirection: 'row', alignItems: 'center', gap: space[4] },
  square: {
    width: space[80],
    height: space[80],
    borderWidth: size.hairline,
    borderColor: color.borderStrong,
    backgroundColor: color.bgSubtle,
  },
  wallButton: {
    minHeight: size.target,
    minWidth: size.target,
    paddingHorizontal: space[8],
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.ctl,
    borderWidth: size.hairline,
    borderColor: color.borderControl,
  },
  wallOn: { backgroundColor: color.selectedBg, borderColor: color.borderSelected },
  wallOnText: { color: color.selectedText },
});
