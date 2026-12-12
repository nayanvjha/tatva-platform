import {
  AI_TERMINAL_STATUSES,
  REDESIGN_VARIATIONS_DEFAULT,
  REDESIGN_VARIATIONS_MAX,
  RedesignArea,
  RedesignBudget,
  RedesignKeep,
  type AiRunStatus,
  type RedesignRoom,
  type RoomRedesign as Redesign,
  type Style,
} from '@tatva/contracts';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { AppState, Pressable, StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { ChoiceCard } from '@/components/Choice';
import { FilterChip, Tag } from '@/components/Display';
import { NotSetUp } from '@/components/NotSetUp';
import { BottomSheet } from '@/components/Overlays';
import { Banner, ErrorState, Skeleton } from '@/components/States';
import { Stepper } from '@/components/Stepper';
import { TaskScreen } from '@/components/TaskScreen';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { RUN_POLL_MS } from '@/lib/ai';
import { ApiError } from '@/lib/api';
import { featureState, useFeatures } from '@/lib/features';
import { ideasApi } from '@/lib/ideas';
import { redesignApi } from '@/lib/redesign';
import { color, radius, size, space } from '@/theme';
import { AiFeedbackSheet } from './AiFeedbackSheet';
import { BeforeAfter } from './BeforeAfter';
import { FEEDBACK } from './copy';
import { PrivateImage } from './PrivateImage';
import { ProductShortlist } from './RedesignProducts';
import {
  AREA_LABEL,
  BUDGET_LABEL,
  BUDGET_SUB,
  KEEP_LABEL,
  REDESIGN,
  PRODUCTS,
  VERSIONS,
} from './redesign-copy';

/** ARD 04B: the automatic retries of a failed read (2, 4 and 8 s), then "Try again". */
export const READ_RETRIES_MS = [2_000, 4_000, 8_000] as const;
const REDESIGN_READ_FAILED = 'Check your connection, then try again. Your design is safe.';

const ended = (s: AiRunStatus) => (AI_TERMINAL_STATUSES as readonly AiRunStatus[]).includes(s);
const toggle = <T,>(list: T[], v: T) =>
  list.includes(v) ? list.filter((x) => x !== v) : [...list, v];

/**
 * EC-009 AI room redesign (spec EC-R-05 setup, EC-R-06 generating, EC-R-07 results). Starts from a
 * saved room (`setId`) or opens an existing redesign (`runId`). Without a provider key the "Not set
 * up yet" panel replaces generating and results (spec 7.5); nothing pretends to be a design.
 */
export function RoomRedesign({ setId, runId }: { setId?: string; runId?: string }) {
  const features = useFeatures();
  const state = featureState(features, 'ai_redesign');
  const [id, setId_] = useState<string | null>(runId ?? null);
  const [notSetUp, setNotSetUp] = useState(state === 'not_set_up');

  if (state === 'off') {
    return (
      <TaskScreen title={REDESIGN.appBar}>
        <Banner tone="neutral" title={REDESIGN.setupTitle} message={REDESIGN.startFailed} />
      </TaskScreen>
    );
  }
  // A new run remounts the screen, so nothing from the earlier one is shown.
  if (id) return <RedesignRun key={id} runId={id} onNewRun={setId_} />;
  return (
    <RedesignSetup
      setId={setId ?? null}
      notSetUp={notSetUp || state === 'not_set_up'}
      onNotSetUp={() => setNotSetUp(true)}
      onStarted={setId_}
    />
  );
}

function RedesignSetup({
  setId,
  notSetUp,
  onNotSetUp,
  onStarted,
}: {
  setId: string | null;
  notSetUp: boolean;
  onNotSetUp: () => void;
  onStarted: (runId: string) => void;
}) {
  const [styles_, setStyles] = useState<Style[] | null>(null);
  const [styleId, setStyleId] = useState<string | null>(null);
  const [budget, setBudget] = useState<RedesignBudget>('refresh');
  const [keep, setKeep] = useState<RedesignKeep[]>([]);
  const [note, setNote] = useState('');
  const [count, setCount] = useState<number | null>(REDESIGN_VARIATIONS_DEFAULT);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // EC-010 (EC-R-05b): real products for the room, only while product matching is on.
  const matching = featureState(useFeatures(), 'product_matching') !== 'off';
  const [productIds, setProductIds] = useState<string[]>([]);
  const [room, setRoom] = useState<RedesignRoom | null>(null);

  useEffect(() => {
    let active = true;
    ideasApi
      .styles()
      .then((s) => active && setStyles(s.data))
      .catch(() => active && setStyles([]));
    return () => {
      active = false;
    };
  }, []);

  const variations =
    count !== null && count >= 1 && count <= REDESIGN_VARIATIONS_MAX ? count : null;

  async function start() {
    if (!setId || variations === null) return;
    setBusy(true);
    setError(null);
    try {
      const r = await redesignApi.create({
        set_id: setId,
        description: note.trim(),
        ...(styleId ? { style_id: styleId } : {}),
        budget,
        keep,
        variations,
        ...(matching ? { product_ids: productIds, ...(room ? { room } : {}) } : {}),
      });
      onStarted(r.run.id);
    } catch (err) {
      if (
        err instanceof ApiError &&
        err.code === 'AI_DISABLED' &&
        err.details.reason === 'not_set_up'
      ) {
        onNotSetUp();
      } else if (err instanceof ApiError && err.code === 'AI_LIMIT_REACHED') {
        setError(REDESIGN.limit);
      } else {
        setError(REDESIGN.startFailed);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <TaskScreen
      title={REDESIGN.setupTitle}
      lede={REDESIGN.setupLede}
      footer={
        notSetUp ? (
          <Button label={REDESIGN.cancel} variant="secondary" onPress={() => router.back()} />
        ) : (
          <Button
            label={
              busy ? REDESIGN.starting : REDESIGN.make(variations ?? REDESIGN_VARIATIONS_DEFAULT)
            }
            loading={busy}
            disabled={!setId || variations === null}
            onPress={() => void start()}
          />
        )
      }
    >
      {notSetUp ? <NotSetUp need="ai_key" /> : null}
      {error ? <Banner tone="danger" title={error} /> : null}

      <View style={s.section}>
        <Text variant="label">{REDESIGN.style}</Text>
        {styles_ === null ? (
          <Skeleton lines={1} />
        ) : (
          <View style={s.chips}>
            <FilterChip
              label={REDESIGN.anyStyle}
              selected={styleId === null}
              onPress={() => setStyleId(null)}
              single
            />
            {styles_.map((st) => (
              <FilterChip
                key={st.id}
                label={st.name}
                selected={styleId === st.id}
                onPress={() => setStyleId(st.id)}
                single
              />
            ))}
          </View>
        )}
      </View>

      <View style={s.section}>
        <Text variant="label">{REDESIGN.change}</Text>
        {RedesignBudget.options.map((b) => (
          <ChoiceCard
            key={b}
            title={BUDGET_LABEL[b]}
            description={BUDGET_SUB[b]}
            selected={budget === b}
            onSelect={() => setBudget(b)}
          />
        ))}
      </View>

      <View style={s.section}>
        <Text variant="label">{REDESIGN.keep}</Text>
        <View style={s.chips}>
          {RedesignKeep.options.map((k) => (
            <FilterChip
              key={k}
              label={KEEP_LABEL[k]}
              selected={keep.includes(k)}
              onPress={() => setKeep(toggle(keep, k))}
            />
          ))}
        </View>
      </View>

      {matching && setId ? (
        <ProductShortlist
          params={{
            set_id: setId,
            ...(room ? { room } : {}),
            ...(styleId ? { style_id: styleId } : {}),
            budget,
            keep_furniture: keep.includes('existing_furniture'),
          }}
          chosen={productIds}
          onChange={setProductIds}
          room={room}
          onRoom={setRoom}
        />
      ) : null}

      <TextField
        label={REDESIGN.note}
        placeholder={REDESIGN.notePlaceholder}
        value={note}
        onChangeText={setNote}
        maxLength={200}
        showCounter
        optional
      />

      <Stepper
        label={REDESIGN.howMany}
        value={count}
        onChange={setCount}
        min={1}
        max={REDESIGN_VARIATIONS_MAX}
        noun={REDESIGN.designNoun}
      />
    </TaskScreen>
  );
}

function RedesignRun({ runId, onNewRun }: { runId: string; onNewRun: (id: string) => void }) {
  const matching = featureState(useFeatures(), 'product_matching') !== 'off';
  const [r, setR] = useState<Redesign | null>(null);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState(0);
  const [sheet, setSheet] = useState<'part' | 'whole' | null>(null);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [area, setArea] = useState<RedesignArea>('centre');
  const [words, setWords] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // ARD 04B (front-end audit 8.1): one failed read no longer ends the screen for good. A failed
  // read is tried again automatically up to 3 times (after 2, 4 and 8 s), then "Try again" shows.
  // The poll sleeps while the app is in the background and reads at once on return.
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    let sleeping = AppState.currentState === 'background' || AppState.currentState === 'inactive';
    let busyRead = false;
    let misses = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const later = (ms: number) => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void tick(), ms);
    };
    const tick = async () => {
      timer = null;
      if (!active || sleeping || busyRead) return;
      busyRead = true;
      try {
        const next = await redesignApi.get(runId);
        busyRead = false;
        if (!active) return;
        misses = 0;
        setR(next);
        if (!ended(next.run.status) && !sleeping) later(RUN_POLL_MS);
      } catch {
        busyRead = false;
        if (!active) return;
        misses += 1;
        if (misses > READ_RETRIES_MS.length) return setFailed(true);
        if (!sleeping) later(READ_RETRIES_MS[misses - 1]!);
      }
    };
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        if (!sleeping) return;
        sleeping = false;
        void tick();
      } else if (state === 'background' || state === 'inactive') {
        sleeping = true;
        if (timer) clearTimeout(timer);
        timer = null;
      }
    });
    void tick();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
      sub.remove();
    };
  }, [runId, attempt]);

  if (failed) {
    return (
      <TaskScreen title={REDESIGN.appBar}>
        <ErrorState
          title={REDESIGN.startFailed}
          message={REDESIGN_READ_FAILED}
          onRetry={() => {
            setFailed(false);
            setAttempt((a) => a + 1);
          }}
        />
      </TaskScreen>
    );
  }
  if (!r) {
    return (
      <TaskScreen title={REDESIGN.appBar}>
        <Skeleton lines={3} />
      </TaskScreen>
    );
  }

  const outputs = r.run.outputs
    .filter((o): o is typeof o & { file_id: string } => o.file_id !== null)
    .sort((a, b) => a.variant_index - b.variant_index);
  const working = !ended(r.run.status);

  if (working && outputs.length === 0) {
    const p = r.run.progress;
    const line =
      p.stage === 'concept' && p.concept && p.of
        ? REDESIGN.stage.concept(p.concept, p.of)
        : p.stage === 'storing' && p.concept && p.of
          ? REDESIGN.stage.storing(p.concept, p.of)
          : REDESIGN.stage.queued;
    return (
      <TaskScreen title={REDESIGN.generatingTitle} lede={REDESIGN.notify}>
        <Text variant="body" accessibilityLiveRegion="polite">
          {line}
        </Text>
      </TaskScreen>
    );
  }

  const current = outputs[Math.min(selected, Math.max(0, outputs.length - 1))];
  const kept = current && r.saved_file_id === current.file_id;

  async function keepIt() {
    if (!current) return;
    setError(null);
    try {
      setR(await redesignApi.save(runId, current.file_id));
    } catch {
      setError(REDESIGN.saveFailed);
    }
  }

  async function revise() {
    if (!current || words.trim().length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const next = await redesignApi.revise(runId, {
        from_file_id: current.file_id,
        description: words.trim(),
        ...(sheet === 'part' ? { area } : {}),
        keep: r!.request.keep,
        ...(r!.request.budget ? { budget: r!.request.budget } : {}),
        ...(r!.request.style_id ? { style_id: r!.request.style_id } : {}),
      });
      setSheet(null);
      setWords('');
      onNewRun(next.run.id);
    } catch (err) {
      setError(
        err instanceof ApiError && err.code === 'AI_LIMIT_REACHED'
          ? REDESIGN.limit
          : REDESIGN.startFailed,
      );
    } finally {
      setBusy(false);
    }
  }

  const status = r.run.status;
  return (
    <TaskScreen
      title={REDESIGN.resultsTitle}
      lede={REDESIGN.project(r.project_title)}
      footer={
        current ? (
          <View style={s.footer}>
            <Button
              label={kept ? REDESIGN.kept : REDESIGN.keepThis}
              disabled={kept}
              onPress={() => void keepIt()}
            />
            <Button
              label={REDESIGN.changePart}
              variant="secondary"
              onPress={() => setSheet('part')}
            />
            <Button
              label={REDESIGN.tryAgain}
              variant="tertiary"
              onPress={() => setSheet('whole')}
            />
          </View>
        ) : null
      }
    >
      {working ? (
        <Text variant="small" tone="secondary" accessibilityLiveRegion="polite">
          {REDESIGN.stage.concept(
            Math.min(outputs.length + 1, r.request.variations),
            r.request.variations,
          )}
        </Text>
      ) : outputs.length > 0 && outputs.length < r.request.variations ? (
        <Banner tone="neutral" title={REDESIGN.partial(outputs.length, r.request.variations)} />
      ) : null}
      {outputs.length === 0 && (status === 'failed' || status === 'blocked_policy') ? (
        <Banner tone="danger" title={REDESIGN.failed} />
      ) : null}
      {status === 'cancelled' && outputs.length === 0 ? (
        <Banner tone="neutral" title={REDESIGN.cancelled} />
      ) : null}
      {error ? <Banner tone="danger" title={error} /> : null}
      {r.parent_run_id ? (
        <Text variant="caption" tone="tertiary">
          {REDESIGN.fromParent}
        </Text>
      ) : null}

      {current ? (
        <>
          <BeforeAfter
            beforeId={r.source_file_id}
            afterId={current.file_id}
            afterLabel={REDESIGN.design(selected + 1)}
          />
          <View style={s.tags}>
            <Tag label={REDESIGN.madeWithAi} />
          </View>
          <Text variant="caption" tone="secondary">
            {REDESIGN.notAPlan}
          </Text>
          {/* P2.8 (screen 052): what is wrong with this design, on the output itself. */}
          {!working ? (
            <Button
              label={current.feedback ? FEEDBACK.sentLine : FEEDBACK.problemTitle}
              icon="help"
              variant="tertiary"
              size="sm"
              fullWidth={false}
              onPress={() => setFeedbackOpen(true)}
            />
          ) : null}
          {matching ? (
            <Button
              label={PRODUCTS.open}
              variant="tertiary"
              size="sm"
              fullWidth={false}
              onPress={() => router.push(`/ai/redesign/products/${r.run.id}`)}
            />
          ) : null}
          {r.saved_file_id ? (
            <Button
              label={VERSIONS.open}
              variant="tertiary"
              size="sm"
              fullWidth={false}
              onPress={() => router.push(`/ai/versions/${r.project_id}`)}
            />
          ) : null}
          <View style={s.thumbs}>
            {outputs.map((o, i) => (
              <Pressable
                key={o.id}
                onPress={() => setSelected(i)}
                accessibilityRole="button"
                accessibilityLabel={
                  i === selected ? `${REDESIGN.design(i + 1)}, selected` : REDESIGN.design(i + 1)
                }
                style={[s.thumbWrap, i === selected && s.thumbOn]}
              >
                <PrivateImage
                  fileId={o.file_id}
                  variant="thumb"
                  style={s.thumb}
                  label={REDESIGN.design(i + 1)}
                />
              </Pressable>
            ))}
          </View>
        </>
      ) : null}

      {current && feedbackOpen ? (
        <AiFeedbackSheet
          key={current.id}
          visible
          onClose={() => setFeedbackOpen(false)}
          runId={r.run.id}
          outputId={current.id}
          mode="problem"
          initial={current}
          onSent={(out) =>
            setR((prev) =>
              prev
                ? {
                    ...prev,
                    run: {
                      ...prev.run,
                      outputs: prev.run.outputs.map((o) => (o.id === out.id ? out : o)),
                    },
                  }
                : prev,
            )
          }
        />
      ) : null}
      <BottomSheet
        visible={sheet !== null}
        onClose={() => setSheet(null)}
        title={sheet === 'part' ? REDESIGN.partTitle : REDESIGN.wholeNote}
        footer={
          <View style={s.footer}>
            <Button
              label={REDESIGN.send}
              loading={busy}
              disabled={words.trim().length === 0}
              onPress={() => void revise()}
            />
            <Button label={REDESIGN.cancel} variant="tertiary" onPress={() => setSheet(null)} />
          </View>
        }
      >
        {sheet === 'part' ? (
          <>
            <View style={s.grid} accessibilityRole="radiogroup">
              {RedesignArea.options.map((a) => (
                <Pressable
                  key={a}
                  onPress={() => setArea(a)}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: area === a }}
                  accessibilityLabel={AREA_LABEL[a]}
                  style={[s.cell, area === a && s.cellOn]}
                >
                  <Text variant="caption" tone={area === a ? 'primary' : 'secondary'}>
                    {AREA_LABEL[a]}
                  </Text>
                </Pressable>
              ))}
            </View>
            <Text variant="caption" tone="tertiary">
              {REDESIGN.partHint}
            </Text>
          </>
        ) : null}
        <TextField
          label={sheet === 'part' ? REDESIGN.partNote : REDESIGN.wholeNote}
          value={words}
          onChangeText={setWords}
          maxLength={200}
          showCounter
        />
      </BottomSheet>
    </TaskScreen>
  );
}

const s = StyleSheet.create({
  section: { gap: space[8] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
  footer: { gap: space[8] },
  tags: { flexDirection: 'row', gap: space[8] },
  thumbs: { flexDirection: 'row', gap: space[8], flexWrap: 'wrap' },
  thumbWrap: { borderRadius: radius.ctl, borderWidth: 2, borderColor: 'transparent' },
  thumbOn: { borderColor: color.actionPrimary },
  thumb: { width: space[64], height: space[48], borderRadius: radius.ctl },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space[4] },
  cell: {
    width: '32%',
    minHeight: size.target,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.ctl,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
  },
  cellOn: { borderColor: color.actionPrimary, backgroundColor: color.surfaceSelected },
});
