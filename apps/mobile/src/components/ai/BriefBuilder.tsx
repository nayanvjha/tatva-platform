import type { BoardCard, BriefTimeline, RoomType, Style } from '@tatva/contracts';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { Checkbox, ChoiceCard } from '@/components/Choice';
import { FilterChip, ListRow } from '@/components/Display';
import { Banner } from '@/components/States';
import { TaskScreen } from '@/components/TaskScreen';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { aiApi, useAiStatus } from '@/lib/ai';
import { useAuth } from '@/lib/auth';
import { boardsApi } from '@/lib/boards';
import { useIsOffline } from '@/lib/connection';
import { ideasApi } from '@/lib/ideas';
import { space } from '@/theme';
import { AIConsentSheet } from './AIConsentSheet';
import { BRIEF, BRIEF_NEEDS, BRIEF_ROOMS, BRIEF_TIMES } from './brief-copy';
import { aiFailureLine } from './copy';
import { useAiConsent } from './useAiConsent';

export interface BriefAnswers {
  room: RoomType | null;
  styleIds: string[];
  needs: string[];
  needOwn: string;
  keep: string[];
  keepOwn: string;
  timeline: BriefTimeline | null;
  /** TB-6: one of the person's own boards as context, notes only when ticked. */
  boardId?: string | null;
  includeNotes?: boolean;
}

/** The request body from the answers; empty lists read "Not stated" on the server side. */
export function briefBody(a: BriefAnswers, analysisRunId?: string) {
  const needs = [...a.needs, a.needOwn.trim()].filter(Boolean).join(', ');
  const keep = a.keep.includes(BRIEF.nothing)
    ? ''
    : [...a.keep, a.keepOwn.trim()].filter(Boolean).join(', ');
  return {
    room_type: a.room ?? 'other',
    style_ids: a.styleIds.slice(0, 2),
    needs: needs.slice(0, 600),
    must_keep: keep.slice(0, 300),
    ...(a.timeline ? { timeline: a.timeline } : {}),
    ...(analysisRunId ? { analysis_run_id: analysisRunId } : {}),
    ...(a.boardId ? { board_id: a.boardId, include_notes: a.includeNotes === true } : {}),
  };
}

/** TB-6 (D-TB-44): an optional board step after the five numbered ones, then the review. */
const BOARD_STEP = BRIEF.steps + 1;
const LAST = BRIEF.steps + 2;

/**
 * AI-05 design brief, the questions (TB3.5; prompt 66.5): five steps, because the budget question
 * waits for MVP-D-043 (D-TB-24), then "Here's what we'll use" and "Write my brief". A room reading
 * prefills the room and what must stay. The AI processing consent comes before anything is sent.
 */
export function BriefBuilder({
  room,
  analysisRunId,
  keep,
}: {
  room?: RoomType;
  analysisRunId?: string;
  /** Furniture from the room reading, offered as things that must stay. */
  keep?: string[];
}) {
  const { state: auth } = useAuth();
  const role =
    auth.kind === 'signed_in' && auth.me.active_role === 'professional'
      ? 'professional'
      : 'homeowner';
  const offline = useIsOffline();
  const { status, reload } = useAiStatus();
  const consent = useAiConsent({ status, role, onChanged: reload });
  const [step, setStep] = useState(room ? 2 : 1);
  const [styles, setStyles] = useState<Style[]>([]);
  const [boards, setBoards] = useState<BoardCard[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [a, setA] = useState<BriefAnswers>({
    room: room ?? null,
    styleIds: [],
    needs: [],
    needOwn: '',
    keep: [],
    keepOwn: '',
    timeline: null,
  });

  useEffect(() => {
    let active = true;
    boardsApi
      .list()
      .then((l) => active && setBoards(l.data))
      .catch(() => active && setBoards([]));
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    ideasApi
      .styles()
      .then((s) => active && setStyles(s.data))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const keepChoices = keep && keep.length > 0 ? keep : [];
  const needsConsent = status !== null && (status.consent.required || !status.consent.given_at);
  const toggle = (list: string[], v: string) =>
    list.includes(v) ? list.filter((x) => x !== v) : [...list, v];

  function back() {
    if (step > 1) setStep(step - 1);
    else if (router.canGoBack()) router.back();
    else router.replace('/ai');
  }

  async function write() {
    if (needsConsent) {
      consent.openFirstUse();
      return;
    }
    setBusy(true);
    setFailed(null);
    try {
      const run = await aiApi.createBrief(briefBody(a, analysisRunId));
      router.replace(`/ai/brief/${run.id}`);
    } catch (err) {
      // MVP-T46: cap reached, paused, refused or provider down in the shared words.
      setFailed(aiFailureLine(err) ?? BRIEF.failed);
    } finally {
      setBusy(false);
    }
  }

  let title = '';
  let why: string | null = null;
  let body: React.ReactNode = null;
  let canGo = true;
  let optional = false;
  if (step === 1) {
    title = BRIEF.room;
    canGo = a.room !== null;
    why = canGo ? null : BRIEF.roomWhy;
    body = (
      <View style={styles_.grid} accessibilityRole="radiogroup" accessibilityLabel={BRIEF.room}>
        {BRIEF_ROOMS.map((r) => (
          <ChoiceCard
            key={r.value}
            title={r.label}
            selected={a.room === r.value}
            onSelect={() => setA({ ...a, room: r.value })}
          />
        ))}
        {room ? (
          <Text variant="caption" tone="tertiary">
            {BRIEF.fromReading}
          </Text>
        ) : null}
      </View>
    );
  } else if (step === 2) {
    title = BRIEF.style;
    body = (
      <View style={styles_.chips}>
        {styles.map((s) => (
          <FilterChip
            key={s.id}
            label={s.name}
            selected={a.styleIds.includes(s.id)}
            onPress={() => setA({ ...a, styleIds: toggle(a.styleIds, s.id).slice(-2) })}
          />
        ))}
        <FilterChip
          label={BRIEF.notSure}
          selected={a.styleIds.length === 0}
          onPress={() => setA({ ...a, styleIds: [] })}
        />
      </View>
    );
  } else if (step === 3) {
    title = BRIEF.needs;
    canGo = a.needs.length > 0 || a.needOwn.trim().length > 0;
    why = canGo ? null : BRIEF.needsWhy;
    body = (
      <View style={styles_.stack}>
        <View style={styles_.chips}>
          {BRIEF_NEEDS.map((n) => (
            <FilterChip
              key={n}
              label={n}
              selected={a.needs.includes(n)}
              onPress={() => setA({ ...a, needs: toggle(a.needs, n) })}
            />
          ))}
        </View>
        <TextField
          label={BRIEF.addOwn}
          placeholder={BRIEF.needOwnPlaceholder}
          value={a.needOwn}
          onChangeText={(t) => setA({ ...a, needOwn: t })}
          maxLength={80}
          showCounter
          optional
        />
      </View>
    );
  } else if (step === 4) {
    title = BRIEF.keep;
    canGo = a.keep.length > 0 || a.keepOwn.trim().length > 0;
    why = canGo ? null : BRIEF.keepWhy;
    body = (
      <View style={styles_.stack}>
        <View style={styles_.chips}>
          {[...keepChoices, BRIEF.nothing].map((k) => (
            <FilterChip
              key={k}
              label={k}
              selected={a.keep.includes(k)}
              onPress={() =>
                setA({
                  ...a,
                  keep:
                    k === BRIEF.nothing
                      ? a.keep.includes(k)
                        ? []
                        : [k]
                      : toggle(
                          a.keep.filter((x) => x !== BRIEF.nothing),
                          k,
                        ),
                })
              }
            />
          ))}
        </View>
        <TextField
          label={BRIEF.addOwn}
          placeholder={BRIEF.keepOwnPlaceholder}
          value={a.keepOwn}
          onChangeText={(t) => setA({ ...a, keepOwn: t })}
          maxLength={80}
          showCounter
          optional
        />
        <Text variant="small" tone="secondary">
          {BRIEF.keepLocked}
        </Text>
      </View>
    );
  } else if (step === 5) {
    title = BRIEF.time;
    optional = true;
    body = (
      <View style={styles_.stack} accessibilityRole="radiogroup" accessibilityLabel={BRIEF.time}>
        {BRIEF_TIMES.map((t) => (
          <ChoiceCard
            key={t.value}
            title={t.label}
            selected={a.timeline === t.value}
            onSelect={() => setA({ ...a, timeline: t.value })}
          />
        ))}
      </View>
    );
  } else if (step === BOARD_STEP) {
    title = BRIEF.board;
    optional = true;
    body = (
      <View style={styles_.stack} accessibilityRole="radiogroup" accessibilityLabel={BRIEF.board}>
        <Text variant="small" tone="secondary">
          {BRIEF.boardWhy}
        </Text>
        {boards === null ? null : boards.length === 0 ? (
          <Text variant="small" tone="tertiary">
            {BRIEF.noBoards}
          </Text>
        ) : (
          boards.map((b) => (
            <ChoiceCard
              key={b.id}
              title={b.name}
              selected={a.boardId === b.id}
              onSelect={() => setA({ ...a, boardId: a.boardId === b.id ? null : b.id })}
            />
          ))
        )}
        {a.boardId ? (
          <Checkbox
            label={BRIEF.includeNotes}
            description={BRIEF.includeNotesWhy}
            checked={a.includeNotes === true}
            onChange={(v) => setA({ ...a, includeNotes: v })}
          />
        ) : null}
      </View>
    );
  } else {
    title = BRIEF.review;
    const roomLabel = BRIEF_ROOMS.find((r) => r.value === a.room)?.label ?? 'Other';
    const styleNames = styles.filter((s) => a.styleIds.includes(s.id)).map((s) => s.name);
    const rows: [string, string, number][] = [
      ['Room', roomLabel, 1],
      ['Style', styleNames.join(', ') || BRIEF.notSure, 2],
      ['Needs', [...a.needs, a.needOwn.trim()].filter(Boolean).join(', '), 3],
      ['Must stay', [...a.keep, a.keepOwn.trim()].filter(Boolean).join(', '), 4],
      ['Timeline', BRIEF_TIMES.find((t) => t.value === a.timeline)?.label ?? 'Not stated', 5],
      ['Board', boards?.find((b) => b.id === a.boardId)?.name ?? BRIEF.noBoardChosen, BOARD_STEP],
    ];
    body = (
      <View>
        {rows.map(([label, value, s]) => (
          <ListRow key={label} title={label} supporting={value} onPress={() => setStep(s)} />
        ))}
        {failed ? <Banner tone="danger" title={failed} /> : null}
      </View>
    );
  }

  const footer =
    step < LAST ? (
      <View style={styles_.stack}>
        <Button
          label={BRIEF.continue}
          disabled={!canGo}
          reason={why ?? undefined}
          onPress={() => setStep(step + 1)}
        />
        {optional ? (
          <Button
            label={BRIEF.skip}
            variant="tertiary"
            onPress={() => {
              setA(
                step === BOARD_STEP
                  ? { ...a, boardId: null, includeNotes: false }
                  : { ...a, timeline: null },
              );
              setStep(step + 1);
            }}
          />
        ) : null}
      </View>
    ) : (
      <Button
        label={busy ? BRIEF.writing : BRIEF.write}
        disabled={offline || busy}
        reason={offline ? BRIEF.needsConnection : undefined}
        onPress={() => void write()}
      />
    );

  return (
    <TaskScreen
      title={title}
      appBarTitle={BRIEF.appBar}
      onBack={back}
      lead={
        step < BOARD_STEP ? (
          <Text variant="caption" tone="tertiary" testID="ai-brief-step">
            {`Step ${step} of ${BRIEF.steps}`}
          </Text>
        ) : step === BOARD_STEP ? (
          <Text variant="caption" tone="tertiary" testID="ai-brief-step">
            {BRIEF.optionalStep}
          </Text>
        ) : undefined
      }
      footer={footer}
    >
      {body}
      <AIConsentSheet {...consent.sheet} />
    </TaskScreen>
  );
}

const styles_ = StyleSheet.create({
  grid: { gap: space[12] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
  stack: { gap: space[12] },
});
