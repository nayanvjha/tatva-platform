import {
  AI_TERMINAL_STATUSES,
  AiRun,
  RoomAnalysis,
  RoomAnalysisEdits,
  type AiRunStatus,
  type PatchRoomAnalysis,
  type RoomType,
} from '@tatva/contracts';
import { router } from 'expo-router';
import { Icon } from '@tatva/icons/native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Image, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Button } from '@/components/Button';
import { FilterChip, ListRow, Tag } from '@/components/Display';
import { BottomSheet, Dialog, useToast } from '@/components/Overlays';
import { Banner, Skeleton } from '@/components/States';
import { TaskScreen } from '@/components/TaskScreen';
import { Text } from '@/components/Text';
import { AI_UNDO_MS, aiApi, isTestAnswer, roomRunCacheKey, useAiStatus } from '@/lib/ai';
import { useIsOffline } from '@/lib/connection';
import { featureState, useFeatures } from '@/lib/features';
import { readCache, writeCache } from '@/lib/offline-cache';
import { workspaceApi } from '@/lib/workspace';
import { color, radius, size, space } from '@/theme';
import { aiFailureLine, runErrorText } from './copy';
import { GENERATE_FROM_READING } from './redesign-copy';
import { RoomFindings } from './RoomFindings';
import { AITag } from './AITag';
import { READING, ROOMS, roomName, slugName, TEST_ANSWER } from './room-copy';
import { RelatedIdeasRail } from './RelatedIdeasRail';
import { READ_POLL_MS } from './RoomPhoto';

/** Chips shown before "Show n more" (sheet "Long furniture list": eight, then the rest). */
export const FURNITURE_SHOWN = 8;
/** Below this width the label column stacks above the chips (sheet "AI-03 / 360"). */
const STACK_BELOW = 375;

/** Furniture the person can add by hand: the first words of the `furniture` vocabulary (seed 007). */
export const FURNITURE_CHOICES = [
  'sofa',
  'sectional',
  'armchair',
  'coffee-table',
  'side-table',
  'dining-table',
  'dining-chair',
  'bed',
  'wardrobe',
  'bookshelf',
  'tv-unit',
  'study-desk',
  'bench',
  'console',
  'mandir-unit',
  'shoe-cabinet',
  'crockery-unit',
];

type Load = { k: 'loading' } | { k: 'ready'; run: AiRun; cached: boolean } | { k: 'failed' };

function Row({
  label,
  stacked,
  note,
  children,
}: {
  label: string;
  stacked: boolean;
  note?: string | null;
  children: React.ReactNode;
}) {
  return (
    <View
      testID={`ai-room-row-${label}`}
      accessibilityRole="none"
      accessibilityLabel={label}
      style={[styles.row, stacked && styles.rowStacked]}
    >
      <Text variant="small" tone="secondary" style={stacked ? undefined : styles.rowLabel}>
        {label}
      </Text>
      <View style={styles.chips}>
        {children}
        {note ? (
          <Text variant="caption" tone="tertiary">
            {note}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

function AddChip({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={styles.add}
    >
      <Icon name="add" size={16} color={color.textSecondary} />
      <Text variant="label" tone="secondary">
        {label}
      </Text>
    </Pressable>
  );
}

/**
 * AI-03 "Your room" (sheet B03; prompt 66.3). The reading of one photo, correctable: room, visible
 * furniture, palette and the style as it is now, with one AITag for the whole reading and the
 * no-measurements line above the fold. Nothing on this screen states a size; the model's free
 * notes are not shown. Corrections go to `PATCH /ai/room-analysis/{runId}` (kept as
 * `output.user_edits`); a removal waits 4 s for Undo. Offline, the last copy opens and changes
 * wait on the phone. "Test answer" sits beside the tag while every route is the fake (D-TB-17).
 */
export function RoomReading({ id, fileId, uri }: { id: string; fileId?: string; uri?: string }) {
  const offline = useIsOffline();
  const toast = useToast();
  const { status } = useAiStatus();
  const readingFeatures = useFeatures();
  const redesignOn = featureState(readingFeatures, 'ai_redesign') !== 'off';
  const workspaceOn = featureState(readingFeatures, 'ai_workspace') !== 'off';
  const [opening, setOpening] = useState(false);
  // EC-009: the saved room this reading came from, once its findings say (EC-008).
  const [roomSet, setRoomSet] = useState<string | null>(null);
  const onFindings = useCallback((f: { set_id: string | null }) => setRoomSet(f.set_id), []);
  const { width } = useWindowDimensions();
  const stacked = width < STACK_BELOW;

  const [load, setLoad] = useState<Load>({ k: 'loading' });
  const [edits, setEdits] = useState<Partial<RoomAnalysisEdits>>({});
  const queued = useRef<PatchRoomAnalysis | null>(null);
  const [manual, setManual] = useState(false);
  const [photoGone, setPhotoGone] = useState(false);
  const [moodboardFailed, setMoodboardFailed] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [roomSheet, setRoomSheet] = useState(false);
  const [addSheet, setAddSheet] = useState(false);
  const [more, setMore] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const undo = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let active = true;
    const fetchRun = async () => {
      try {
        let run = await aiApi.run(id);
        while (active && !(AI_TERMINAL_STATUSES as readonly AiRunStatus[]).includes(run.status)) {
          setLoad({ k: 'ready', run, cached: false });
          await new Promise((r) => setTimeout(r, READ_POLL_MS));
          if (!active) return;
          run = await aiApi.run(id);
        }
        if (!active) return;
        writeCache(roomRunCacheKey(id), run);
        setLoad({ k: 'ready', run, cached: false });
      } catch {
        const copy = await readCache(roomRunCacheKey(id), AiRun);
        if (!active) return;
        setLoad(copy ? { k: 'ready', run: copy.value, cached: true } : { k: 'failed' });
      }
    };
    void fetchRun();
    return () => {
      active = false;
    };
  }, [id]);

  useEffect(() => {
    if (!fileId) return;
    let active = true;
    aiApi
      .fileGone(fileId)
      .then((gone) => active && setPhotoGone(gone))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [fileId]);

  useEffect(() => () => clearTimeout(undo.current ?? undefined), []);

  const run = load.k === 'ready' ? load.run : null;
  // The corrections sit beside the reading in the same output; the reading is parsed without them.
  const { user_edits: _edits, ...modelOutput } = run?.output ?? {};
  const parsed = run?.output ? RoomAnalysis.safeParse(modelOutput) : null;
  const reading = parsed?.success ? parsed.data : null;
  const saved = RoomAnalysisEdits.partial().safeParse(run?.output?.user_edits ?? {});
  const allEdits = { ...(saved.success ? saved.data : {}), ...edits };

  const send = useCallback(
    async (patch: PatchRoomAnalysis) => {
      if (offline) {
        queued.current = { ...(queued.current ?? {}), ...patch };
        return;
      }
      try {
        setSaveError(false);
        const next = await aiApi.correctRoom(id, patch);
        writeCache(roomRunCacheKey(id), next);
      } catch {
        setSaveError(true);
      }
    },
    [id, offline],
  );

  // Back online: the changes made offline save now.
  useEffect(() => {
    if (offline || !queued.current) return;
    const patch = queued.current;
    queued.current = null;
    void send(patch);
  }, [offline, send]);

  const finished =
    run?.status === 'done' || run?.status === 'unclear_photo' || run?.status === 'partial';
  const working =
    run !== null && !(AI_TERMINAL_STATUSES as readonly AiRunStatus[]).includes(run.status);
  const failed = load.k === 'failed' || run?.status === 'failed' || run?.status === 'cancelled';
  const blocked = run?.status === 'blocked_policy';

  const roomType: RoomType | null = allEdits.room_type ?? reading?.room_type ?? null;
  const furniture = allEdits.furniture ?? reading?.visible_furniture ?? [];
  const unclear =
    !allEdits.room_type && (reading?.room_type == null || reading.room_type_confidence === 'low');

  function chooseRoom(value: RoomType) {
    setEdits((e) => ({ ...e, room_type: value }));
    setRoomSheet(false);
    if (!manual) void send({ room_type: value });
  }

  function removeFurniture(slug: string) {
    const before = furniture;
    const next = furniture.filter((f) => f !== slug);
    setEdits((e) => ({ ...e, furniture: next }));
    clearTimeout(undo.current ?? undefined);
    toast(READING.removed(slugName(slug)), {
      label: READING.undo,
      onPress: () => {
        clearTimeout(undo.current ?? undefined);
        setEdits((e) => ({ ...e, furniture: before }));
      },
    });
    if (manual) return;
    undo.current = setTimeout(() => void send({ furniture: next }), AI_UNDO_MS);
  }

  function addFurniture(slug: string) {
    setAddSheet(false);
    if (furniture.includes(slug) || furniture.length >= 12) return;
    const next = [...furniture, slug];
    setEdits((e) => ({ ...e, furniture: next }));
    if (!manual) void send({ furniture: next });
  }

  async function deleteReading() {
    setConfirmDelete(false);
    await aiApi.remove(id).catch(() => undefined);
    router.replace('/ai');
  }

  const photo = photoGone ? (
    <View
      testID="ai-room-photo-deleted"
      style={styles.photo}
      accessible
      accessibilityLabel={READING.photoDeleted}
    >
      <Icon name="image-missing" size={24} color={color.textSecondary} />
      <Text variant="small" tone="secondary">
        {READING.photoDeleted}
      </Text>
    </View>
  ) : (
    <View style={styles.photo}>
      {uri ? (
        <Image
          testID="ai-room-photo"
          accessibilityLabel={READING.photoLabel}
          source={{ uri }}
          resizeMode="cover"
          style={styles.image}
        />
      ) : null}
    </View>
  );

  const heading = (tag: boolean) => (
    <>
      <View style={styles.heading}>
        <Text variant="title2" accessibilityRole="header">
          {READING.heading}
        </Text>
        {tag ? (
          <View style={styles.tags}>
            <AITag />
            {isTestAnswer(status) ? <Tag label={TEST_ANSWER} /> : null}
          </View>
        ) : null}
      </View>
      <Text variant="small" tone="secondary">
        {READING.noSize}
      </Text>
    </>
  );

  const shown = showAll ? furniture : furniture.slice(0, FURNITURE_SHOWN);
  const hidden = furniture.length - shown.length;
  const ledger = (fromAi: boolean) => (
    <View style={styles.ledger}>
      <Row
        label={READING.room}
        stacked={stacked}
        note={allEdits.room_type && fromAi ? READING.editedByYou : null}
      >
        {unclear && fromAi ? (
          <>
            <Banner tone="info" title={READING.unclearTitle} message={READING.unclearMessage} />
            {ROOMS.filter((r) =>
              ['living', 'bedroom', 'kitchen', 'dining', 'study', 'other'].includes(r.value),
            ).map((r) => (
              <FilterChip
                key={r.value}
                label={r.label}
                selected={false}
                single
                onPress={() => chooseRoom(r.value)}
              />
            ))}
          </>
        ) : roomType ? (
          <FilterChip
            label={roomName(roomType)}
            selected
            single
            onPress={() => setRoomSheet(true)}
          />
        ) : (
          <AddChip label={READING.add} onPress={() => setRoomSheet(true)} />
        )}
      </Row>
      <Row
        label={READING.furniture}
        stacked={stacked}
        note={allEdits.furniture && fromAi ? READING.editedByYou : null}
      >
        {shown.map((slug) => (
          <FilterChip
            key={slug}
            label={slugName(slug)}
            selected={false}
            onPress={() => removeFurniture(slug)}
          />
        ))}
        {hidden > 0 ? (
          <FilterChip
            label={READING.showMore(hidden)}
            selected={false}
            onPress={() => setShowAll(true)}
          />
        ) : null}
        <AddChip label={READING.add} onPress={() => setAddSheet(true)} />
      </Row>
      <Row label={READING.palette} stacked={stacked}>
        {fromAi && reading && reading.palette.length > 0 ? (
          reading.palette.map((hex) => (
            <View
              key={hex}
              style={styles.swatch}
              accessible
              accessibilityLabel={`${hex.toUpperCase()}, colour`}
            >
              <View style={[styles.dot, { backgroundColor: hex }]} />
              <Text variant="label" tone="secondary">
                {hex.toUpperCase()}
              </Text>
            </View>
          ))
        ) : (
          <Text variant="small" tone="secondary">
            {fromAi ? READING.coloursUnclear : ''}
          </Text>
        )}
      </Row>
      <Row label={READING.style} stacked={stacked}>
        {fromAi && reading && reading.current_style.length > 0 ? (
          reading.current_style.map((s) => (
            <FilterChip key={s} label={slugName(s)} selected onPress={() => undefined} />
          ))
        ) : (
          <Text variant="small" tone="secondary">
            {fromAi ? READING.styleUnclear : ''}
          </Text>
        )}
      </Row>
    </View>
  );

  // T2-1: the design is the main action, not a row among four. With the workspace on, the saved
  // room becomes a workspace project (as from the photo step); otherwise the redesign setup opens.
  const canGenerate = !!roomSet && (workspaceOn || redesignOn) && finished && !unclear;
  function generate() {
    if (!roomSet || opening) return;
    const legacy = () =>
      router.push({ pathname: '/ai/redesign/[id]', params: { id: 'new', set: roomSet } });
    if (!workspaceOn) return legacy();
    setOpening(true);
    void workspaceApi
      .create({ source_photo_set_id: roomSet })
      .then((r) => {
        if (r.ok)
          router.push({ pathname: '/ai/workspace/[projectId]', params: { projectId: r.data.id } });
        else if (redesignOn) legacy();
      })
      .finally(() => setOpening(false));
  }
  const whatNext = (
    <View>
      {canGenerate ? (
        <View style={{ gap: space[8], paddingBottom: space[16] }}>
          <Button
            testID="reading-generate-design"
            label={GENERATE_FROM_READING.label}
            loading={opening}
            onPress={generate}
          />
          <Text variant="small" tone="secondary">
            {GENERATE_FROM_READING.sub}
          </Text>
        </View>
      ) : null}
      <Text variant="eyebrow" tone="tertiary">
        {READING.whatNext}
      </Text>
      <ListRow
        icon="people"
        title={READING.findPros}
        supporting={READING.findProsSub}
        onPress={() => router.push('/discover/results')}
      />
      {/* TB-3: a brief and a moodboard start from this reading while their switches are on. */}
      {status?.capabilities.design_brief?.enabled && finished && !unclear ? (
        <ListRow
          icon="document"
          title={READING.buildBrief}
          onPress={() =>
            router.push({
              pathname: '/ai/brief/new',
              params: {
                ...(roomType ? { room: roomType } : {}),
                analysis: id,
                keep: furniture.map(slugName).join(','),
              },
            })
          }
        />
      ) : null}
      {status?.capabilities.moodboard?.enabled && finished && !unclear ? (
        <ListRow
          icon="palette"
          title={READING.makeMoodboard}
          supporting={moodboardFailed ?? undefined}
          onPress={() => {
            setMoodboardFailed(null);
            void aiApi
              .createMoodboard({ from: { analysis_run_id: id } })
              .then((m) =>
                router.push({
                  pathname: '/ai/moodboard/[id]',
                  params: { id: m.id, ...(roomType ? { room: roomType } : {}) },
                }),
              )
              .catch((err: unknown) =>
                setMoodboardFailed(aiFailureLine(err) ?? READING.moodboardFailed),
              );
          }}
        />
      ) : null}
      {/* TB-6 (D-TB-43): real ideas for this room and style, never an AI image. */}
      {finished && !unclear ? (
        <RelatedIdeasRail room={roomType} style={reading?.current_style[0] ?? null} />
      ) : null}
    </View>
  );

  // EC-003 (spec 7.7, 001 section 4): no "Redesign" button. Nothing starts a redesign yet
  // (`ai_redesign` is not built, Prompt 009), so a button here would do nothing.
  let body: React.ReactNode;
  let footer: React.ReactNode = undefined;
  if (manual) {
    body = (
      <>
        {heading(false)}
        {ledger(false)}
        <Text variant="caption" tone="tertiary">
          {READING.manualCaption}
        </Text>
      </>
    );
  } else if (load.k === 'loading' || working) {
    body = (
      <>
        {heading(false)}
        <View testID="ai-room-loading" aria-busy style={styles.ledger}>
          {[READING.room, READING.furniture, READING.palette, READING.style].map((l) => (
            <Row key={l} label={l} stacked={stacked}>
              <Skeleton lines={1} />
            </Row>
          ))}
        </View>
        <Text variant="caption" tone="tertiary">
          {READING.loading}
        </Text>
      </>
    );
  } else if (blocked) {
    body = (
      <Banner
        tone="danger"
        icon="status-scan-blocked"
        title={READING.blockedTitle}
        message={READING.blockedMessage}
      />
    );
    footer = (
      <Button label={READING.chooseAnother} onPress={() => router.replace('/ai/room-photo')} />
    );
  } else if (failed || !reading) {
    body = (
      <Banner
        tone="danger"
        icon="status-attention"
        title={READING.readingFailedTitle}
        message={runErrorText(run?.error_code) ?? READING.readingFailedMessage}
        action={
          <Button
            label={READING.tellUs}
            variant="tertiary"
            size="sm"
            fullWidth={false}
            onPress={() => setManual(true)}
          />
        }
      />
    );
    footer = <Button label={READING.tryAgain} onPress={() => router.replace('/ai/room-photo')} />;
  } else {
    body = (
      <>
        {heading(true)}
        {ledger(true)}
        <RoomFindings runId={id} onLoaded={onFindings} />
        {saveError ? <Banner tone="danger" title={READING.saveFailed} /> : null}
        {whatNext}
      </>
    );
  }

  return (
    <TaskScreen
      title={READING.appBar}
      progress={{ step: 2, total: 3, label: READING.step }}
      appBarActions={[{ icon: 'more', label: READING.more, onPress: () => setMore(true) }]}
      banner={
        offline && load.k === 'ready' ? (
          <Banner tone="neutral" global title="You're offline" message={READING.offlineBanner} />
        ) : null
      }
      footerEdge
      footer={footer}
    >
      {photo}
      {body}

      <BottomSheet
        visible={roomSheet}
        onClose={() => setRoomSheet(false)}
        title={READING.roomSheet}
        footer={<Button label={READING.done} onPress={() => setRoomSheet(false)} />}
      >
        <Text variant="label">{READING.roomQuestion}</Text>
        <View style={styles.chips}>
          {ROOMS.map((r) => (
            <FilterChip
              key={r.value}
              label={r.label}
              single
              selected={roomType === r.value}
              onPress={() => chooseRoom(r.value)}
            />
          ))}
        </View>
        <Text variant="caption" tone="tertiary">
          {READING.roomCaption}
        </Text>
      </BottomSheet>
      <BottomSheet visible={addSheet} onClose={() => setAddSheet(false)} title={READING.furniture}>
        <View style={styles.chips}>
          {FURNITURE_CHOICES.filter((f) => !furniture.includes(f)).map((f) => (
            <FilterChip
              key={f}
              label={slugName(f)}
              selected={false}
              onPress={() => addFurniture(f)}
            />
          ))}
        </View>
      </BottomSheet>
      <BottomSheet visible={more} onClose={() => setMore(false)} title={READING.appBar}>
        <ListRow title={READING.differentPhoto} onPress={() => router.replace('/ai/room-photo')} />
        <ListRow
          title={READING.deleteReading}
          onPress={() => {
            setMore(false);
            setConfirmDelete(true);
          }}
        />
      </BottomSheet>
      <Dialog
        visible={confirmDelete}
        title={READING.deleteTitle}
        body={READING.deleteBody}
        confirmLabel={READING.delete}
        cancelLabel={READING.cancel}
        destructive
        onConfirm={() => void deleteReading()}
        onCancel={() => setConfirmDelete(false)}
      />
    </TaskScreen>
  );
}

const styles = StyleSheet.create({
  photo: {
    aspectRatio: 4 / 3,
    borderRadius: radius.img,
    backgroundColor: color.bgSunken,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space[8],
    overflow: 'hidden',
  },
  image: { width: '100%', height: '100%' },
  heading: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space[8],
    flexWrap: 'wrap',
  },
  tags: { flexDirection: 'row', gap: space[8] },
  ledger: { gap: space[16] },
  row: { flexDirection: 'row', gap: space[12], alignItems: 'flex-start' },
  rowStacked: { flexDirection: 'column', gap: space[8] },
  rowLabel: { width: 112, paddingTop: space[12] },
  chips: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: space[8], alignItems: 'center' },
  add: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[4],
    minHeight: size.target,
    paddingHorizontal: size.chipPadX,
    borderRadius: radius.ctl,
    borderWidth: size.hairline,
    borderStyle: 'dashed',
    borderColor: color.borderDefault,
  },
  swatch: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[8],
    minHeight: size.target,
    paddingHorizontal: size.chipPadX,
    borderRadius: radius.ctl,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
  },
  dot: {
    width: 16,
    height: 16,
    borderRadius: radius.ctl,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
  },
});
