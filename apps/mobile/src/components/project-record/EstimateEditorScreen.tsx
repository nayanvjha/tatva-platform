import {
  computeTotals,
  ESTIMATE_TERMS_MAX,
  milestoneIssues,
  REASON_MAX,
  REASON_MIN,
  type Estimate,
  type EstimateLineInput,
  type EstimateMilestoneInput,
  type GstMode,
  type ProDocument,
  type Project,
} from '@tatva/contracts';
import { screenText } from '@tatva/core';
import { router, type Href } from 'expo-router';
import { Icon } from '@tatva/icons/native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppBar } from '@/components/AppBar';
import { Button } from '@/components/Button';
import { ChoiceCard } from '@/components/Choice';
import { EmptyState } from '@/components/EmptyState';
import { BottomSheet, useToast } from '@/components/Overlays';
import { OverflowMenu } from '@/components/safety/OverflowMenu';
import { Select } from '@/components/Select';
import { Banner, ErrorState, Skeleton } from '@/components/States';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { ApiError } from '@/lib/api';
import { useIsOffline } from '@/lib/connection';
import { formatTime } from '@/lib/dates';
import { proToolsApi } from '@/lib/pro-tools';
import {
  asLineInput,
  firstOf,
  inr,
  projectRecordApi,
  RECORD_SCREEN,
  recordProblemOf,
  type RecordProblem,
} from '@/lib/project-record';
import { color, radius, size, space } from '@/theme';
import { EDITOR, ESTIMATE, HEAD, HOME_SCREEN } from './copy';
import { LineSheet } from './LineSheet';
import { asMilestoneInput, byDate, todayIst } from './milestone-api';
import { MILESTONE } from './milestone-copy';
import { MilestoneSheet, MilestoneTermRow } from './MilestoneParts';
import { dayOf, ProjectHead, RoomGroups, TotalsBand } from './parts';

/** The draft as the editor holds it. `saved` is whether the server already has this draft version. */
export interface WorkingDraft {
  version: number;
  saved: boolean;
  lines: EstimateLineInput[];
  payment_terms: string;
  gst_mode: GstMode | null;
  gst_rate_percent: number | null;
  /** W4.04: the proposed milestones, in planned-date order, keeping each one's `milestone_key`. */
  milestones: EstimateMilestoneInput[];
}

/** The working draft from the newest version the professional can see (D-PR1-33). */
export function workingDraftFrom(e: Estimate): WorkingDraft {
  const draft = e.status === 'draft';
  return {
    version: draft ? e.version : e.version + 1,
    saved: draft,
    lines: e.lines.map(asLineInput),
    payment_terms: e.payment_terms,
    gst_mode: e.gst_mode,
    gst_rate_percent: e.gst_rate_percent,
    milestones: e.milestones.map(asMilestoneInput),
  };
}

/** The first milestone rule the draft breaks, as a line for the professional, or null. */
export function milestoneProblemOf(d: WorkingDraft): string | null {
  const issues = milestoneIssues(d.milestones, computeTotals(d.lines, d).total_paise);
  if (issues.some((i) => i.rule === 'amounts_over_total')) return MILESTONE.overTotal;
  if (issues.some((i) => i.rule === 'dates_out_of_order')) return MILESTONE.outOfOrder;
  return issues.length > 0 ? MILESTONE.fixMilestones : null;
}

const GST_RATES = [5, 12, 18, 28];
const NO_GST = 'none';
const gstKey = (mode: GstMode | null, rate: number | null) =>
  mode && rate !== null ? `${mode}:${rate}` : NO_GST;

export function gstOptions(current: { gst_mode: GstMode | null; gst_rate_percent: number | null }) {
  const rates = [...GST_RATES];
  if (current.gst_rate_percent !== null && !rates.includes(current.gst_rate_percent))
    rates.push(current.gst_rate_percent);
  return [
    { value: NO_GST, label: EDITOR.gstOptions.none },
    ...rates.map((r) => ({
      value: `exclusive:${r}`,
      label: EDITOR.gstOptions.exclusive(String(r)),
    })),
    ...rates.map((r) => ({
      value: `inclusive:${r}`,
      label: EDITOR.gstOptions.inclusive(String(r)),
    })),
  ];
}

type Load =
  | { kind: 'loading' }
  | { kind: 'problem'; problem: RecordProblem }
  | { kind: 'ready'; project: Project };

type Save =
  { kind: 'idle' } | { kind: 'saving' } | { kind: 'saved'; at: Date } | { kind: 'failed' };

const SAVE_AFTER_MS = 800;

/**
 * PR-11 Estimate editor (sheet "PR-11", professional only): room groups of line rows, Add line, Fill from
 * design (disabled with the reason until the homeowner links one) and Fill from quotation (only when a
 * sent quotation exists), GST, payment terms, totals computed on the phone with the contracts helper and
 * stored by the server. The draft saves itself after each change (PUT draft, debounced). Send asks once;
 * from version 2 a reason is needed. A line at rate 0 stops Send and names the line. BLOCKED_TEXT sits
 * under the field it came from.
 */
export function EstimateEditorScreen({ id }: { id: string }) {
  const offline = useIsOffline();
  const toast = useToast();
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [draft, setDraftState] = useState<WorkingDraft | null>(null);
  const [save, setSave] = useState<Save>({ kind: 'idle' });
  const [quotes, setQuotes] = useState<ProDocument[]>([]);
  const [sheet, setSheet] = useState<
    | null
    | { kind: 'line'; index: number | null }
    | { kind: 'design' }
    | { kind: 'plan' }
    | { kind: 'quotation' }
    | { kind: 'send' }
    | { kind: 'milestone'; index: number | null }
  >(null);
  const [menu, setMenu] = useState(false);
  const [flagged, setFlagged] = useState<Set<number>>(new Set());
  const [blockedLine, setBlockedLine] = useState<number | null>(null);
  const [termsError, setTermsError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  const [agreedTotal, setAgreedTotal] = useState<number | null>(null);

  const draftRef = useRef<WorkingDraft | null>(null);
  const rev = useRef(0);
  const savedRev = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const firstName = useRef('');

  const setDraft = useCallback((next: WorkingDraft) => {
    draftRef.current = next;
    setDraftState(next);
  }, []);

  useEffect(() => {
    let live = true;
    (async () => {
      const project = await projectRecordApi.get(id);
      if (project.my_side !== 'professional') return { project, working: null };
      const cur = project.current_estimate;
      const working = cur
        ? workingDraftFrom(await projectRecordApi.estimate(id, cur.version, RECORD_SCREEN.editor))
        : {
            version: 1,
            saved: false,
            lines: [],
            payment_terms: '',
            gst_mode: null,
            gst_rate_percent: null,
            milestones: [],
          };
      return { project, working };
    })().then(
      ({ project, working }) => {
        if (!live) return;
        if (!working) {
          setLoad({ kind: 'problem', problem: { kind: 'not_found' } });
          return;
        }
        setLoad({ kind: 'ready', project });
        setDraft(working);
        firstName.current = firstOf(project.homeowner.display_name);
        if (project.accepted_estimate_version !== null)
          projectRecordApi.estimates(id).then(
            (l) =>
              live &&
              setAgreedTotal(
                l.data.find((e) => e.version === project.accepted_estimate_version)?.total_paise ??
                  null,
              ),
            () => undefined,
          );
        proToolsApi.list(project.conversation_id).then(
          (l) =>
            live &&
            setQuotes((l?.data ?? []).filter((d) => d.tool === 'quotation' && d.sent_at !== null)),
          () => live && setQuotes([]),
        );
      },
      (err: unknown) => live && setLoad({ kind: 'problem', problem: recordProblemOf(err) }),
    );
    return () => {
      live = false;
    };
  }, [id, attempt, setDraft]);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  /** Where BLOCKED_TEXT came from: the terms first, then a line, read with the same check as the server. */
  const locateBlocked = useCallback((d: WorkingDraft) => {
    if (d.payment_terms && screenText(d.payment_terms)) {
      setTermsError(EDITOR.termsBlocked(firstName.current));
      return;
    }
    const i = d.lines.findIndex((l) =>
      [l.label, l.room, l.spec?.note, l.spec?.finish].some((t) => !!t && !!screenText(t)),
    );
    if (i >= 0) setBlockedLine(i);
    else setTermsError(EDITOR.blockedSave);
  }, []);

  /** PUT the draft now. True when the server holds what is on screen. */
  const saveNow = useCallback(async (): Promise<boolean> => {
    const d = draftRef.current;
    if (!d) return false;
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    const at = rev.current;
    // A milestone list that breaks a rule stays on the phone (absent leaves the server's as it
    // was), so the lines still save; Send waits until it is fixed.
    const keepMilestones = milestoneProblemOf(d) !== null;
    setSave({ kind: 'saving' });
    try {
      const e = await projectRecordApi.putDraft(id, {
        lines: d.lines.map(asLineInput),
        payment_terms: d.payment_terms,
        gst_mode: d.gst_mode,
        gst_rate_percent: d.gst_mode ? d.gst_rate_percent : null,
        ...(keepMilestones ? {} : { milestones: d.milestones.map(asMilestoneInput) }),
      });
      savedRev.current = Math.max(savedRev.current, at);
      // Take the server's keys only if nothing changed meanwhile.
      if (rev.current === at)
        setDraft(
          keepMilestones
            ? { ...workingDraftFrom(e), milestones: d.milestones }
            : workingDraftFrom(e),
        );
      else if (draftRef.current) setDraft({ ...draftRef.current, saved: true, version: e.version });
      setTermsError(null);
      setBlockedLine(null);
      setSave({ kind: 'saved', at: new Date() });
      return rev.current === at;
    } catch (err) {
      const p = recordProblemOf(err);
      if (p.kind === 'blocked_text') locateBlocked(d);
      setSave({ kind: 'failed' });
      return false;
    }
  }, [id, setDraft, locateBlocked]);

  const edit = (next: WorkingDraft) => {
    rev.current += 1;
    setDraft(next);
    setNote(null);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void saveNow(), SAVE_AFTER_MS);
  };

  const back = () => (router.canGoBack() ? router.back() : router.replace(`/record/${id}` as Href));

  if (load.kind !== 'ready' || !draft) {
    return (
      <SafeAreaView style={styles.safe}>
        <AppBar variant="back" title={EDITOR.title} onBack={back} />
        <View style={load.kind === 'problem' ? styles.center : styles.pad}>
          {load.kind === 'problem' ? (
            load.problem.kind === 'not_found' ? (
              <ErrorState
                variant="not-available"
                title={HOME_SCREEN.notFoundTitle}
                message={HOME_SCREEN.notFoundBody}
              />
            ) : (
              <ErrorState
                title={HOME_SCREEN.failedTitle}
                message={HOME_SCREEN.failedBody}
                onRetry={() => setAttempt((a) => a + 1)}
              />
            )
          ) : (
            <Skeleton preset="lines" lines={8} />
          )}
        </View>
      </SafeAreaView>
    );
  }

  const p = load.project;
  const client = p.homeowner.display_name;
  const first = firstOf(client);
  const open = (p.status === 'proposed' || p.status === 'active') && !p.frozen;
  const totals = computeTotals(draft.lines, draft);
  const rooms = [...new Set(draft.lines.map((l) => l.room).filter((r): r is string => !!r))];
  const unpriced = draft.lines.map((l, i) => (l.rate_paise === 0 ? i : -1)).filter((i) => i >= 0);
  const agreed = p.accepted_estimate_version;
  const change = draft.version >= 2;
  const milestoneIssue = milestoneProblemOf(draft);

  if (!open) {
    return (
      <SafeAreaView style={styles.safe}>
        <AppBar variant="back" title={EDITOR.title} onBack={back} />
        <View style={styles.pad}>
          <Banner tone="neutral" title={EDITOR.readOnlyTitle} message={EDITOR.readOnlyBody} />
        </View>
      </SafeAreaView>
    );
  }

  const fill = async (run: () => Promise<Estimate>, notFound: string = EDITOR.fillDesignGone) => {
    setBusy(true);
    try {
      if (draftRef.current && (!draftRef.current.saved || rev.current > savedRev.current)) {
        const ok = await saveNow();
        if (!ok && rev.current > savedRev.current) throw new Error('not saved');
      }
      const before = draftRef.current?.lines.length ?? 0;
      const e = await run();
      rev.current += 1;
      savedRev.current = rev.current;
      setDraft(workingDraftFrom(e));
      setSave({ kind: 'saved', at: new Date() });
      setSheet(null);
      toast(EDITOR.fillAdded(Math.max(0, e.lines.length - before)));
    } catch (err) {
      const prob = recordProblemOf(err);
      toast(prob.kind === 'not_found' ? notFound : EDITOR.fillFailed);
    } finally {
      setBusy(false);
    }
  };

  const trySend = () => {
    if (draft.lines.length === 0) return;
    if (milestoneIssue) {
      setNote(milestoneIssue);
      return;
    }
    // The server refuses a planned date before the send date (W4.04 section D); say so first.
    if (
      milestoneIssues(draft.milestones, totals.total_paise, todayIst()).some(
        (i) => i.rule === 'date_before_send',
      )
    ) {
      setNote(MILESTONE.datePastSend);
      return;
    }
    if (unpriced.length > 0) {
      setFlagged(new Set(unpriced));
      setNote(
        EDITOR.unpricedNamed(
          unpriced
            .slice(0, 3)
            .map((i) => draft.lines[i]!.label)
            .join(', '),
        ),
      );
      return;
    }
    setReason('');
    setReasonError(null);
    setSendError(null);
    setSheet({ kind: 'send' });
  };

  const send = async () => {
    const r = reason.trim();
    if (change && r.length < REASON_MIN) {
      setReasonError(EDITOR.reasonShort);
      return;
    }
    setBusy(true);
    setSendError(null);
    try {
      if (!draftRef.current?.saved || rev.current > savedRev.current) {
        const ok = await saveNow();
        if (!ok && rev.current > savedRev.current) throw new Error('not saved');
      }
      await projectRecordApi.send(id, change ? r : undefined);
      setSheet(null);
      toast(EDITOR.sentToast(first));
      router.replace(`/record/${id}` as Href);
    } catch (err) {
      const prob = recordProblemOf(err);
      if (prob.kind === 'incomplete' && prob.reason === 'unpriced') {
        setSheet(null);
        setFlagged(new Set(prob.lineNos.map((n) => n - 1)));
        setNote(EDITOR.unpricedCount(prob.lineNos.length));
      } else if (prob.kind === 'incomplete' && prob.reason === 'change_reason') {
        setReasonError(EDITOR.reasonShort);
      } else if (prob.kind === 'blocked_text') {
        if (r && screenText(r)) setReasonError(EDITOR.blockedSave);
        else {
          setSheet(null);
          locateBlocked(draft);
        }
      } else if (prob.kind === 'rate_limited') {
        setSendError(EDITOR.rateLimited);
      } else if (prob.kind === 'state' && prob.reason === 'professional_not_verified') {
        setSendError(EDITOR.notVerified);
      } else if (err instanceof ApiError && err.code === 'VALIDATION_FAILED') {
        setSendError(MILESTONE.fixMilestones);
      } else {
        setSendError(EDITOR.sendFailed);
      }
    } finally {
      setBusy(false);
    }
  };

  const errorFor = (_l: EstimateLineInput, i: number) =>
    blockedLine === i
      ? EDITOR.blockedLine
      : flagged.has(i) && draft.lines[i]!.rate_paise === 0
        ? EDITOR.addRate
        : null;

  const barNote = termsError
    ? EDITOR.fixTerms
    : milestoneIssue
      ? MILESTONE.fixMilestones
      : note
        ? note
        : draft.lines.length === 0
          ? EDITOR.sendNeedsLine
          : save.kind === 'saving'
            ? EDITOR.saving
            : save.kind === 'failed'
              ? EDITOR.saveFailed
              : unpriced.length > 0
                ? EDITOR.unpricedCount(unpriced.length)
                : save.kind === 'saved'
                  ? EDITOR.saved(formatTime(save.at))
                  : null;

  const editing = sheet?.kind === 'line' && sheet.index !== null ? draft.lines[sheet.index]! : null;

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom', 'left', 'right']}>
      <AppBar
        variant="back"
        title={EDITOR.title}
        onBack={back}
        actions={[{ icon: 'more', label: EDITOR.more, onPress: () => setMenu(true) }]}
      />
      <ScrollView
        contentContainerStyle={styles.scroll}
        keyboardShouldPersistTaps="handled"
        testID="editor-scroll"
      >
        <ProjectHead
          title={p.title}
          seat="professional"
          name={client}
          first={first}
          pill={p.status === 'active' ? 'active' : 'draft'}
          meta={
            agreed && draft.version > agreed
              ? HEAD.draftChange(draft.version, agreed)
              : HEAD.version(draft.version, null)
          }
        />
        {draft.lines.length === 0 ? (
          <EmptyState icon="add-to-list" title={EDITOR.emptyTitle} body={EDITOR.emptyBody(first)} />
        ) : (
          <RoomGroups
            lines={draft.lines}
            errorFor={errorFor}
            onPressLine={(_l, i) => setSheet({ kind: 'line', index: i })}
          />
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={EDITOR.addLine}
          onPress={() => setSheet({ kind: 'line', index: null })}
          style={({ pressed }) => [styles.addLine, pressed && styles.pressed]}
          testID="add-line"
        >
          <Icon name="add" size={size.iconMd} color={color.textLink} />
          <Text variant="label" style={styles.link}>
            {EDITOR.addLine}
          </Text>
        </Pressable>
        <View style={styles.tools} testID="fill-tools">
          <View style={styles.tool}>
            <Button
              label={EDITOR.fillDesign}
              variant="secondary"
              size="md"
              icon="view-3d"
              disabled={!p.design || offline || busy}
              onPress={() => setSheet({ kind: 'design' })}
              testID="fill-design"
            />
          </View>
          {draft?.lines.some((l) => l.source?.kind === 'plan') ? (
            <View style={styles.tool}>
              <Button
                label={EDITOR.recalculatePlan}
                variant="secondary"
                size="md"
                icon="document"
                disabled={offline || busy}
                onPress={() =>
                  void fill(() => projectRecordApi.recalculateFromPlan(id), EDITOR.fillPlanNone)
                }
                testID="recalculate-plan"
              />
            </View>
          ) : null}
          <View style={styles.tool}>
            <Button
              label={EDITOR.fillPlan}
              variant="secondary"
              size="md"
              icon="document"
              disabled={offline || busy}
              onPress={() => setSheet({ kind: 'plan' })}
              testID="fill-plan"
            />
          </View>
          {quotes.length > 0 ? (
            <View style={styles.tool}>
              <Button
                label={EDITOR.fillQuotation}
                variant="secondary"
                size="md"
                icon="document"
                disabled={offline || busy}
                onPress={() => {
                  setPick(quotes[0]!.id);
                  setSheet({ kind: 'quotation' });
                }}
                testID="fill-quotation"
              />
            </View>
          ) : null}
        </View>
        {!p.design ? (
          <Text variant="caption" tone="secondary" style={styles.gap8}>
            {EDITOR.noDesign(first)}
          </Text>
        ) : null}
        <View style={styles.form}>
          <Select
            label={EDITOR.gst}
            value={gstKey(draft.gst_mode, draft.gst_rate_percent)}
            options={gstOptions(draft)}
            helper={EDITOR.gstHelp(first)}
            onChange={(v) => {
              if (v === NO_GST) edit({ ...draft, gst_mode: null, gst_rate_percent: null });
              else {
                const [mode, rate] = v.split(':');
                edit({ ...draft, gst_mode: mode as GstMode, gst_rate_percent: Number(rate) });
              }
            }}
          />
          <TextField
            label={EDITOR.terms}
            value={draft.payment_terms}
            onChangeText={(t) => {
              setTermsError(null);
              edit({ ...draft, payment_terms: t });
            }}
            multiline
            maxLength={ESTIMATE_TERMS_MAX}
            showCounter
            helper={EDITOR.termsHelp(first)}
            error={termsError}
            testID="terms-field"
          />
        </View>
        <View style={styles.milestones} testID="milestones-section">
          <Text variant="label" accessibilityRole="header">
            {MILESTONE.section}
          </Text>
          <Text variant="caption" tone="secondary">
            {MILESTONE.sectionHelp(first)}
          </Text>
          {draft.milestones.length > 0 ? (
            <View style={styles.milestoneCard}>
              {draft.milestones.map((m, i) => (
                <Pressable
                  key={m.milestone_key ?? `new-${i}`}
                  accessibilityRole="button"
                  accessibilityLabel={`${MILESTONE.edit}: ${m.title}`}
                  onPress={() => setSheet({ kind: 'milestone', index: i })}
                  style={({ pressed }) => pressed && styles.pressed}
                >
                  <MilestoneTermRow m={m} index={i} first={i === 0} />
                </Pressable>
              ))}
            </View>
          ) : null}
          {milestoneIssue ? (
            <Text
              variant="caption"
              tone="danger"
              accessibilityLiveRegion="polite"
              testID="milestone-issue"
            >
              {milestoneIssue}
            </Text>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={MILESTONE.add}
            onPress={() => setSheet({ kind: 'milestone', index: null })}
            style={({ pressed }) => [styles.addLine, pressed && styles.pressed]}
            testID="add-milestone"
          >
            <Icon name="add" size={size.iconMd} color={color.textLink} />
            <Text variant="label" style={styles.link}>
              {MILESTONE.add}
            </Text>
          </Pressable>
        </View>
        <TotalsBand totals={totals} gst={draft} by={ESTIMATE.byYou} />
      </ScrollView>
      <View style={styles.footer} testID="send-bar">
        {barNote ? (
          <Text
            variant="caption"
            tone={
              save.kind === 'failed' || note || termsError || milestoneIssue
                ? 'danger'
                : 'secondary'
            }
            accessibilityLiveRegion="polite"
            testID="send-note"
          >
            {barNote}
          </Text>
        ) : null}
        {save.kind === 'failed' ? (
          <Button
            label={EDITOR.retrySave}
            variant="tertiary"
            size="sm"
            fullWidth={false}
            onPress={() => void saveNow()}
          />
        ) : null}
        <Button
          label={change ? EDITOR.sendChanges : EDITOR.send}
          icon="send"
          disabled={draft.lines.length === 0 || offline || busy || !!termsError}
          onPress={trySend}
          testID="send"
        />
      </View>

      {sheet?.kind === 'line' ? (
        <LineSheet
          key={sheet.index ?? 'new'}
          visible
          initial={editing}
          rooms={rooms}
          onClose={() => setSheet(null)}
          onSave={(line) => {
            const index = sheet?.kind === 'line' ? sheet.index : null;
            const lines =
              index === null
                ? [...draft.lines, line]
                : draft.lines.map((l, i) => (i === index ? line : l));
            if (index !== null && flagged.has(index) && line.rate_paise > 0) {
              const next = new Set(flagged);
              next.delete(index);
              setFlagged(next);
            }
            if (index === blockedLine) setBlockedLine(null);
            setSheet(null);
            edit({ ...draft, lines });
          }}
          onRemove={
            sheet?.kind === 'line' && sheet.index !== null
              ? () => {
                  const index = sheet.index!;
                  setSheet(null);
                  setFlagged(new Set());
                  setBlockedLine(null);
                  edit({ ...draft, lines: draft.lines.filter((_, i) => i !== index) });
                }
              : undefined
          }
        />
      ) : null}
      {sheet?.kind === 'milestone' ? (
        <MilestoneSheet
          key={sheet.index ?? 'new'}
          visible
          initial={sheet.index === null ? null : (draft.milestones[sheet.index] ?? null)}
          onClose={() => setSheet(null)}
          onSave={(m) => {
            const index = sheet.index;
            const list =
              index === null
                ? [...draft.milestones, m]
                : draft.milestones.map((x, i) => (i === index ? m : x));
            setSheet(null);
            edit({ ...draft, milestones: byDate(list) });
          }}
          onRemove={
            sheet.index === null
              ? undefined
              : () => {
                  const index = sheet.index;
                  setSheet(null);
                  edit({ ...draft, milestones: draft.milestones.filter((_, i) => i !== index) });
                }
          }
        />
      ) : null}
      <BottomSheet
        visible={sheet?.kind === 'design'}
        onClose={() => setSheet(null)}
        title={EDITOR.fillDesign}
        dismissible={!busy}
        footer={
          <Button
            label={EDITOR.fillDesignGo}
            loading={busy}
            onPress={() => void fill(() => projectRecordApi.fillFromDesign(id))}
            testID="fill-design-go"
          />
        }
      >
        <Text variant="body">{EDITOR.fillDesignBodyGeneric(first, p.design?.version ?? 1)}</Text>
      </BottomSheet>
      <BottomSheet
        visible={sheet?.kind === 'plan'}
        onClose={() => setSheet(null)}
        title={EDITOR.fillPlan}
        dismissible={!busy}
        footer={
          <Button
            label={EDITOR.fillPlanGo}
            loading={busy}
            onPress={() =>
              void fill(
                () => projectRecordApi.fillFromPlan(id).then((r) => r.estimate),
                EDITOR.fillPlanNone,
              )
            }
            testID="fill-plan-go"
          />
        }
      >
        <Text variant="body">{EDITOR.fillPlanBody}</Text>
      </BottomSheet>
      <BottomSheet
        visible={sheet?.kind === 'quotation'}
        onClose={() => setSheet(null)}
        title={EDITOR.fillQuotation}
        dismissible={!busy}
        footer={(() => {
          const q = quotes.find((d) => d.id === pick);
          const n =
            q && q.tool === 'quotation' ? q.body.groups.reduce((a, g) => a + g.lines.length, 0) : 0;
          return (
            <Button
              label={EDITOR.fillQuotationGo(n)}
              loading={busy}
              disabled={!q}
              onPress={() => q && void fill(() => projectRecordApi.fillFromQuotation(id, q.id))}
              testID="fill-quotation-go"
            />
          );
        })()}
      >
        <View style={styles.sheetBody}>
          <Text variant="body">{EDITOR.fillQuotationBody}</Text>
          {quotes.map((q) => {
            const lines = q.tool === 'quotation' ? q.body.groups.flatMap((g) => g.lines) : [];
            const tbc = lines.filter((l) => l.to_be_confirmed || l.rate_paise === null).length;
            return (
              <ChoiceCard
                key={q.id}
                title={EDITOR.quotationVersion(q.title, q.version)}
                description={EDITOR.quotationSummary(dayOf(q.sent_at), lines.length, tbc)}
                selected={pick === q.id}
                onSelect={() => setPick(q.id)}
              />
            );
          })}
        </View>
      </BottomSheet>
      <BottomSheet
        visible={sheet?.kind === 'send'}
        onClose={() => setSheet(null)}
        title={change ? EDITOR.changeTitle(first) : EDITOR.sendTitle(first)}
        dismissible={!busy}
        footer={
          <View style={styles.sheetBody}>
            <Button
              label={change ? EDITOR.sendChanges : EDITOR.send}
              icon="send"
              loading={busy}
              loadingLabel={EDITOR.sending}
              onPress={() => void send()}
              testID="send-confirm"
            />
            <Button
              label={EDITOR.keepEditing}
              variant="secondary"
              disabled={busy}
              onPress={() => setSheet(null)}
            />
          </View>
        }
      >
        <View style={styles.sheetBody} testID="send-sheet">
          <Text variant="body">
            {!change
              ? EDITOR.sendBody(first, draft.version, inr(totals.total_paise))
              : agreed
                ? EDITOR.changeBody(
                    inr(totals.total_paise),
                    agreedTotal === null ? EDITOR.agreedUnknown : inr(agreedTotal),
                    agreed,
                    first,
                  )
                : EDITOR.changeBodyNoAgreed(first, draft.version, inr(totals.total_paise))}
          </Text>
          {change ? (
            <TextField
              label={EDITOR.reason}
              value={reason}
              onChangeText={(t) => {
                setReason(t);
                setReasonError(null);
              }}
              multiline
              maxLength={REASON_MAX}
              showCounter
              helper={EDITOR.reasonHelp(first)}
              error={reasonError}
              testID="send-reason"
            />
          ) : null}
          {sendError ? (
            <Text variant="small" tone="danger" accessibilityLiveRegion="polite">
              {sendError}
            </Text>
          ) : null}
        </View>
      </BottomSheet>
      <OverflowMenu
        visible={menu}
        title={EDITOR.more}
        onClose={() => setMenu(false)}
        items={[{ label: EDITOR.openProject, onPress: () => router.push(`/record/${id}` as Href) }]}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: color.bgPage },
  pad: { padding: size.gutter },
  center: { flex: 1, justifyContent: 'center', padding: size.gutter },
  scroll: { paddingHorizontal: size.gutter, paddingTop: space[8], paddingBottom: space[32] },
  addLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space[8],
    minHeight: size.target,
    borderWidth: size.hairline,
    borderStyle: 'dashed',
    borderColor: color.borderDefault,
    borderRadius: radius.ctl,
    marginTop: space[8],
  },
  pressed: { backgroundColor: color.bgSunken },
  link: { color: color.textLink },
  tools: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8], marginTop: space[12] },
  tool: { flexGrow: 1, flexBasis: 0, minWidth: space[80] + space[64] },
  gap8: { marginTop: space[8] },
  form: { gap: space[16], marginTop: space[20] },
  milestones: { gap: space[8], marginTop: space[20] },
  milestoneCard: {
    backgroundColor: color.surfaceCard,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
    borderRadius: radius.card,
    overflow: 'hidden',
  },
  footer: {
    gap: space[8],
    paddingHorizontal: size.gutter,
    paddingTop: space[12],
    paddingBottom: space[16],
    borderTopWidth: size.hairline,
    borderTopColor: color.borderSubtle,
    backgroundColor: color.bgPage,
  },
  sheetBody: { gap: space[12] },
});
