import type { AiCapability, AiRunSummary } from '@tatva/contracts';
import { router } from 'expo-router';
import { Icon } from '@tatva/icons/native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { FilterChip, StatusPill } from '@/components/Display';
import { EmptyState } from '@/components/EmptyState';
import { IconButton } from '@/components/IconButton';
import { Dialog, useToast } from '@/components/Overlays';
import { PushedScreen } from '@/components/PushedScreen';
import { TextLink } from '@/components/SignInParts';
import { Banner, ErrorState, RestrictedNotice, Skeleton } from '@/components/States';
import { Text } from '@/components/Text';
import {
  AI_UNDO_MS,
  aiApi,
  IMAGE_CAPABILITIES,
  isAiRunReported,
  isTerminalShown,
  keepRun,
  loadAiRuns,
  rememberAiRuns,
  useAiStatus,
  type RunsLoad,
} from '@/lib/ai';
import { useAuth } from '@/lib/auth';
import { useIsOffline } from '@/lib/connection';
import { formatDay } from '@/lib/dates';
import { color, radius, size, space } from '@/theme';
import { AIConsentSheet } from './AIConsentSheet';
import { AiFeedbackSheet } from './AiFeedbackSheet';
import { AITagCorner } from './AITag';
import {
  AI_TAG,
  CAPABILITY_NAME,
  deleteTitle,
  FEEDBACK,
  HISTORY,
  HISTORY_FILTERS,
  type AiRole,
} from './copy';
import { UsageMeter } from './UsageMeter';
import { useAiConsent } from './useAiConsent';

type Filter = AiCapability | 'all';

/** Splits the list into the two AI-10 groups (68.1): "Not kept yet" first, then "Kept". */
export function historyGroups(runs: AiRunSummary[], filter: Filter = 'all') {
  const shown = runs
    .filter(isTerminalShown)
    .filter((r) => filter === 'all' || r.capability === filter);
  const byNewest = (a: AiRunSummary, b: AiRunSummary) => b.created_at.localeCompare(a.created_at);
  return {
    notKept: shown.filter((r) => r.kept_count === 0).sort(byNewest),
    kept: shown.filter((r) => r.kept_count > 0).sort(byNewest),
  };
}

function statusLine(run: AiRunSummary): string {
  const parts: string[] = [run.kept_count > 0 ? HISTORY.kept : HISTORY.notKept];
  if (isAiRunReported(run.id)) parts.push(HISTORY.underReview);
  return parts.join(' · ');
}

/**
 * TB-3: a finished brief, moodboard or room reading opens its own screen from AI-10 (AI-05, AI-06,
 * AI-03). ARD 04B: a finished or partial room redesign opens `/ai/redesign/<runId>`, which hands off
 * into the AI Redesign workspace while `ai_workspace` is on, or shows the old run view while off.
 */
export function openHref(run: AiRunSummary): string | null {
  if (run.capability === 'room_redesign' && (run.status === 'done' || run.status === 'partial'))
    return `/ai/redesign/${run.id}`;
  if (run.status !== 'done') return null;
  if (run.capability === 'design_brief') return `/ai/brief/${run.id}`;
  if (run.capability === 'moodboard') return `/ai/moodboard/${run.id}`;
  if (run.capability === 'room_analysis') return `/ai/room/${run.id}`;
  return null;
}

function HistoryRow({
  run,
  focused = false,
  offline,
  busy,
  onKeep,
  onDiscard,
  onDelete,
  onFeedback,
}: {
  run: AiRunSummary;
  /** Opened from H-11 or a link at this design (A1, D-A1-29): drawn selected. */
  focused?: boolean;
  offline: boolean;
  busy: boolean;
  onKeep: () => void;
  onDiscard: () => void;
  onDelete: () => void;
  /** P2.8 (screen 059): "Was this useful?" on a finished result with an output to note it on. */
  onFeedback?: () => void;
}) {
  const name = CAPABILITY_NAME[run.capability];
  const date = formatDay(run.created_at);
  const image = IMAGE_CAPABILITIES.includes(run.capability);
  const kept = run.kept_count > 0;
  const review = isAiRunReported(run.id);
  const what = `${name.title}, ${date}`;
  return (
    <View
      style={[styles.row, focused && styles.rowFocused]}
      testID={`ai-run-${run.id}`}
      accessibilityState={focused ? { selected: true } : undefined}
    >
      <Pressable
        style={styles.rowMain}
        accessible
        accessibilityRole={openHref(run) ? 'button' : undefined}
        accessibilityLabel={[name.title, AI_TAG.toLowerCase(), date, statusLine(run)].join(', ')}
        disabled={!openHref(run)}
        onPress={() => {
          const href = openHref(run);
          if (href) router.push(href);
        }}
      >
        {image ? (
          <View style={styles.thumb}>
            <Icon name="ai" size={size.iconMd} color={color.textTertiary} />
            <AITagCorner variant="icon" />
          </View>
        ) : (
          <View style={styles.docIcon}>
            <Icon name="document" size={size.iconMd} color={color.textSecondary} />
          </View>
        )}
        <View style={styles.rowText}>
          <Text variant="body" numberOfLines={2}>
            {name.title}
          </Text>
          <Text variant="caption" tone="tertiary">
            {date}
          </Text>
          {review ? (
            <StatusPill tone="neutral" icon="show" label={HISTORY.underReview} />
          ) : (
            <Text variant="caption" tone="secondary">
              {kept ? HISTORY.kept : HISTORY.notKept}
            </Text>
          )}
        </View>
      </Pressable>
      {onFeedback ? (
        <Button
          label={FEEDBACK.useful}
          accessibilityLabel={`${FEEDBACK.usefulTitle} ${what}`}
          variant="tertiary"
          size="sm"
          fullWidth={false}
          disabled={offline}
          onPress={onFeedback}
        />
      ) : null}
      {kept ? (
        <IconButton
          icon="delete"
          label={`${HISTORY.delete} ${what}`}
          disabled={offline || busy}
          onPress={onDelete}
        />
      ) : (
        <View style={styles.rowActions}>
          <Button
            label={HISTORY.keep}
            accessibilityLabel={`${HISTORY.keep} ${what}`}
            variant="tertiary"
            size="sm"
            fullWidth={false}
            disabled={offline}
            loading={busy}
            onPress={onKeep}
          />
          <Button
            label={HISTORY.discard}
            accessibilityLabel={`${HISTORY.discard} ${what}`}
            variant="tertiary"
            size="sm"
            fullWidth={false}
            disabled={offline || busy}
            onPress={onDiscard}
          />
        </View>
      )}
    </View>
  );
}

/**
 * AI-10 My AI designs and drafts (prompt 68.1): everything AI made in the active role, filters per
 * role, the "Not kept yet" group (Keep, Discard with Undo for 4,000 ms) above "Kept" (Delete with a
 * Dialog that says what is removed and what stays). Reported items read "Under review". Offline
 * reads the cached list with changes off; consent withdrawn keeps the list readable and deletable.
 */
export function AiHistory({ focus }: { focus?: string } = {}) {
  const toast = useToast();
  const { state: auth } = useAuth();
  const me = auth.kind === 'signed_in' ? auth.me : null;
  const role: AiRole = me?.active_role === 'professional' ? 'professional' : 'homeowner';
  const offline = useIsOffline();
  const { status, reload: reloadStatus } = useAiStatus();
  const consent = useAiConsent({ status, role, onChanged: reloadStatus });

  const [load, setLoad] = useState<RunsLoad>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [filter, setFilter] = useState<Filter>('all');
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [busyId, setBusyId] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [target, setTarget] = useState<AiRunSummary | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [feedbackFor, setFeedbackFor] = useState<AiRunSummary | null>(null);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  useEffect(() => {
    let active = true;
    void loadAiRuns().then((next) => active && setLoad(next));
    return () => {
      active = false;
    };
  }, [attempt]);
  const retry = useCallback(() => setAttempt((a) => a + 1), []);

  const runs = load.kind === 'ready' ? load.runs : [];
  const setRuns = useCallback((fn: (r: AiRunSummary[]) => AiRunSummary[]) => {
    setLoad((l) => {
      if (l.kind !== 'ready') return l;
      const next = fn(l.runs);
      rememberAiRuns(next);
      return { ...l, runs: next };
    });
  }, []);

  // A discard still reaches the server when the screen closes inside the Undo window.
  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const [id, t] of pending) {
        clearTimeout(t);
        void aiApi.remove(id).catch(() => undefined);
      }
      pending.clear();
    };
  }, []);

  const unhide = (id: string) =>
    setHidden((h) => {
      const next = new Set(h);
      next.delete(id);
      return next;
    });

  async function keep(run: AiRunSummary) {
    setBusyId(run.id);
    setProblem(null);
    try {
      await keepRun(run.id);
      setRuns((all) =>
        all.map((r) => (r.id === run.id ? { ...r, kept_count: Math.max(1, r.kept_count) } : r)),
      );
      toast(HISTORY.keptToast);
    } catch {
      setProblem(HISTORY.keepFailed);
    } finally {
      setBusyId(null);
    }
  }

  function discard(run: AiRunSummary) {
    setProblem(null);
    setHidden((h) => new Set(h).add(run.id));
    const t = setTimeout(() => {
      timers.current.delete(run.id);
      aiApi.remove(run.id).then(
        () => {
          setRuns((all) => all.filter((r) => r.id !== run.id));
          unhide(run.id);
        },
        () => {
          unhide(run.id);
          setProblem(HISTORY.deleteFailed);
        },
      );
    }, AI_UNDO_MS);
    timers.current.set(run.id, t);
    toast(HISTORY.discardedToast, {
      label: HISTORY.undo,
      onPress: () => {
        const pending = timers.current.get(run.id);
        if (pending) clearTimeout(pending);
        timers.current.delete(run.id);
        unhide(run.id);
      },
    });
  }

  async function confirmDelete() {
    if (!target) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await aiApi.remove(target.id);
      const id = target.id;
      setRuns((all) => all.filter((r) => r.id !== id));
      setTarget(null);
      toast(HISTORY.deletedToast);
    } catch {
      setDeleteError(HISTORY.deleteFailed);
    } finally {
      setDeleting(false);
    }
  }

  const title = role === 'professional' ? HISTORY.titleProfessional : HISTORY.titleHomeowner;
  const filters = HISTORY_FILTERS[role];
  const visible = runs.filter((r) => !hidden.has(r.id));
  // The design H-11 or a link opened leads its group, so it is in view without scrolling (D-A1-29).
  const lead = (list: AiRunSummary[]) =>
    focus ? [...list.filter((r) => r.id === focus), ...list.filter((r) => r.id !== focus)] : list;
  const grouped = historyGroups(visible, filter);
  const groups = { notKept: lead(grouped.notKept), kept: lead(grouped.kept) };
  const anyShown = historyGroups(visible).notKept.length + historyGroups(visible).kept.length > 0;
  const suspended = me !== null && (me.status === 'suspended' || me.suspension !== null);
  const withdrawn = status !== null && status.consent.given_at === null && anyShown;
  const filterLabel = filters.find((f) => f.capability === filter)?.label;

  const row = (run: AiRunSummary) => (
    <HistoryRow
      key={run.id}
      run={run}
      focused={run.id === focus}
      offline={offline}
      busy={busyId === run.id}
      onKeep={() => void keep(run)}
      onDiscard={() => discard(run)}
      onDelete={() => {
        setDeleteError(null);
        setTarget(run);
      }}
      onFeedback={
        run.status === 'done' && run.cover_output_id ? () => setFeedbackFor(run) : undefined
      }
    />
  );

  let body;
  if (load.kind === 'loading') {
    body = (
      <View style={styles.group}>
        <Skeleton preset="row" />
        <Skeleton preset="row" />
        <Skeleton preset="row" />
      </View>
    );
  } else if (load.kind === 'failed') {
    body = (
      <ErrorState
        title={HISTORY.loadFailedTitle}
        message={HISTORY.loadFailedBody}
        onRetry={() => {
          setLoad({ kind: 'loading' });
          retry();
        }}
      />
    );
  } else if (!anyShown) {
    const pro = role === 'professional';
    body = (
      <EmptyState
        icon="ai"
        title={HISTORY.emptyTitle}
        body={pro ? HISTORY.emptyProfessional : HISTORY.emptyHomeowner}
        action={
          <Button
            label={pro ? HISTORY.emptyActionProfessional : HISTORY.emptyActionHomeowner}
            onPress={() => router.push(pro ? '/messages' : '/ai')}
          />
        }
      />
    );
  } else if (groups.notKept.length + groups.kept.length === 0) {
    body = (
      <View style={styles.group}>
        <Text variant="body" tone="secondary">
          {HISTORY.filterEmpty(filterLabel ?? HISTORY.filterAll)}
        </Text>
        <Button
          label={HISTORY.showAll}
          variant="secondary"
          size="md"
          fullWidth={false}
          onPress={() => setFilter('all')}
        />
      </View>
    );
  } else {
    body = (
      <>
        {groups.notKept.length > 0 ? (
          <View style={[styles.group, styles.notKept]} testID="ai-group-not-kept">
            <Text variant="eyebrow" tone="tertiary" accessibilityRole="header">
              {HISTORY.notKept}
            </Text>
            {groups.notKept.map(row)}
          </View>
        ) : null}
        {groups.kept.length > 0 ? (
          <View style={styles.group} testID="ai-group-kept">
            <Text variant="eyebrow" tone="tertiary" accessibilityRole="header">
              {HISTORY.kept}
            </Text>
            {groups.kept.map(row)}
          </View>
        ) : null}
      </>
    );
  }

  return (
    <PushedScreen title={title}>
      {suspended ? <RestrictedNotice kind="suspended" /> : null}
      {withdrawn ? (
        <Banner
          tone="info"
          title={HISTORY.withdrawnBanner}
          action={
            <Button
              label={HISTORY.turnOnAgain}
              variant="tertiary"
              size="sm"
              fullWidth={false}
              disabled={offline}
              onPress={consent.openReview}
            />
          }
        />
      ) : null}
      {load.kind === 'ready' && load.cached ? (
        <Banner
          tone="neutral"
          title={HISTORY.cachedBanner}
          action={
            <Button
              label={HISTORY.retry}
              variant="tertiary"
              size="sm"
              fullWidth={false}
              onPress={retry}
            />
          }
        />
      ) : null}
      {offline && load.kind === 'ready' ? (
        <Text variant="small" tone="secondary">
          {HISTORY.offlineReason}
        </Text>
      ) : null}
      {problem ? <Banner tone="danger" title={problem} urgent /> : null}

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chips}
        accessibilityRole="radiogroup"
      >
        <FilterChip
          single
          label={HISTORY.filterAll}
          selected={filter === 'all'}
          onPress={() => setFilter('all')}
        />
        {filters.map((f) => (
          <FilterChip
            key={f.capability}
            single
            label={f.label}
            selected={filter === f.capability}
            onPress={() => setFilter(f.capability)}
          />
        ))}
      </ScrollView>

      {body}

      <View style={styles.foot}>
        <UsageMeter
          status={status?.capabilities.room_redesign}
          kind={role === 'professional' ? 'drafts' : 'designs'}
        />
        <TextLink label={HISTORY.consentLink} onPress={consent.openReview} />
      </View>

      <Dialog
        visible={target !== null}
        title={target ? deleteTitle(CAPABILITY_NAME[target.capability].noun) : ''}
        body={HISTORY.deleteBody}
        confirmLabel={HISTORY.delete}
        cancelLabel={HISTORY.deleteCancel}
        submittingLabel={HISTORY.delete}
        submitting={deleting}
        destructive
        error={deleteError}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setTarget(null)}
      />
      {feedbackFor?.cover_output_id ? (
        <AiFeedbackSheet
          key={feedbackFor.id}
          visible
          onClose={() => setFeedbackFor(null)}
          runId={feedbackFor.id}
          outputId={feedbackFor.cover_output_id}
          mode="useful"
          onSent={() => toast(FEEDBACK.thanks)}
        />
      ) : null}
      <AIConsentSheet {...consent.sheet} />
    </PushedScreen>
  );
}

const styles = StyleSheet.create({
  chips: { gap: space[8], paddingVertical: space[4] },
  group: { gap: space[8] },
  notKept: {
    backgroundColor: color.bgSubtle,
    borderRadius: radius.tile,
    padding: space[12],
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[8],
    minHeight: size.row,
    borderBottomWidth: size.hairline,
    borderBottomColor: color.borderSubtle,
    paddingVertical: space[8],
  },
  rowFocused: { backgroundColor: color.surfaceSelected, borderRadius: radius.tile },
  rowMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space[12] },
  rowText: { flex: 1, gap: space[2], alignItems: 'flex-start' },
  rowActions: { flexDirection: 'row', alignItems: 'center' },
  thumb: {
    width: space[56],
    height: space[56],
    borderRadius: radius.tile,
    backgroundColor: color.bgSunken,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  docIcon: { width: space[40], alignItems: 'center' },
  foot: { gap: space[8], paddingTop: space[16] },
});
