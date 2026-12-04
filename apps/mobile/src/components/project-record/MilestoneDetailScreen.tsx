import type { IssueRoom, MilestoneDetail, MilestoneEvidence, Project } from '@tatva/contracts';
import { milestoneConfirmWording } from '@tatva/core';
import { router, type Href } from 'expo-router';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Image, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppBar } from '@/components/AppBar';
import { ApprovalFacts } from '@/components/ApprovalFacts';
import { Button } from '@/components/Button';
import { BottomSheet, useToast } from '@/components/Overlays';
import { Banner, ErrorState, Skeleton } from '@/components/States';
import { Text } from '@/components/Text';
import { useIsOffline } from '@/lib/connection';
import { formatDay } from '@/lib/dates';
import {
  firstOf,
  inr,
  projectRecordApi,
  recordProblemOf,
  type RecordProblem,
} from '@/lib/project-record';
import { color, radius, size, space } from '@/theme';
import { AddSnagSheet } from './AddSnagSheet';
import { issueApi } from './issue-api';
import { ISSUE } from './issue-copy';
import { milestoneApi, milestoneProblem, photoSource, statusText } from './milestone-api';
import { MILESTONE } from './milestone-copy';
import { MilestonePill } from './MilestoneParts';
import { readOnlyOf } from './MilestonesScreen';
import { MilestoneUpdatePanel, openForUpdates, PhotoAdder } from './MilestoneUpdateScreen';
import { counterpartOf } from './ProjectHomeScreen';

type Load =
  | { kind: 'loading' }
  | { kind: 'problem'; problem: RecordProblem }
  | { kind: 'ready'; project: Project; milestone: MilestoneDetail };

/**
 * PR-04a Milestone (W4.04, both seats): the stage with its status in words, planned and current date
 * in words, the agreed condition and agreed amount, the photos with who added them, the note and the
 * date history ("Moved from 12 December 2026 to 3 January 2027: reason"). The homeowner confirms a
 * submitted milestone in one sheet showing the confirm wording verbatim (core
 * `milestoneConfirmWording`, sent with its wording version) and may add photos. The professional's
 * actions are PR-12 (`MilestoneUpdatePanel`). W4.01: the homeowner may raise an issue on a submitted
 * milestone (the Add snag sheet with this milestone's id); while one is open the page says so and
 * Confirm is not offered.
 */
export function MilestoneDetailScreen({ id, mid }: { id: string; mid: string }) {
  const offline = useIsOffline();
  const toast = useToast();
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [raising, setRaising] = useState(0);
  const [rooms, setRooms] = useState<IssueRoom[]>([]);

  useEffect(() => {
    let live = true;
    Promise.all([projectRecordApi.get(id), milestoneApi.get(id, mid)]).then(
      ([project, milestone]) => {
        if (live) setLoad({ kind: 'ready', project, milestone });
      },
      (err: unknown) => {
        if (!live) return;
        setLoad((prev) =>
          prev.kind === 'ready' ? prev : { kind: 'problem', problem: recordProblemOf(err) },
        );
      },
    );
    return () => {
      live = false;
    };
  }, [id, mid, attempt]);
  const reload = useCallback(() => setAttempt((a) => a + 1), []);

  const back = () =>
    router.canGoBack() ? router.back() : router.replace(`/record/${id}/milestones` as Href);

  if (load.kind !== 'ready') {
    return (
      <SafeAreaView style={styles.safe}>
        <AppBar variant="back" title={MILESTONE.detailTitle} onBack={back} />
        <View style={load.kind === 'loading' ? styles.pad : styles.center}>
          {load.kind === 'loading' ? (
            <Skeleton preset="lines" lines={8} />
          ) : load.problem.kind === 'not_found' ? (
            <ErrorState
              variant="not-available"
              title={MILESTONE.notFoundTitle}
              message={MILESTONE.notFoundBody}
            />
          ) : (
            <ErrorState
              title={MILESTONE.failedTitle}
              message={MILESTONE.failedBody}
              onRetry={reload}
            />
          )}
        </View>
      </SafeAreaView>
    );
  }

  const p = load.project;
  const m = load.milestone;
  const name = counterpartOf(p);
  const first = firstOf(name);
  const homeowner = p.my_side === 'homeowner';
  const readOnly = readOnlyOf(p);
  const status = statusText(m, p.my_side, first);
  const moved = m.slip.moves > 0 || m.due_date !== m.planned_date;
  const project = p;

  const outcome = (next: MilestoneDetail | null, message?: string, again?: boolean) => {
    setNotice(message ?? null);
    if (next) setLoad({ kind: 'ready', project, milestone: next });
    if (again) reload();
  };

  const confirm = async () => {
    setBusy(true);
    setConfirmError(null);
    try {
      const next = await milestoneApi.confirm(id, m.id);
      setConfirming(false);
      toast(MILESTONE.confirmedToast);
      outcome(next);
    } catch (err) {
      const prob = milestoneProblem(err);
      if (prob.reload) {
        setConfirming(false);
        outcome(null, prob.message, true);
      } else setConfirmError(prob.message);
    } finally {
      setBusy(false);
    }
  };

  // The rooms come with the snag list; read them when the sheet opens. A failed read leaves a typed place.
  const raise = () => {
    setRaising((n) => n + 1);
    issueApi.peek(id).then(
      (l) => setRooms(l.rooms),
      () => setRooms([]),
    );
  };

  const when = [
    m.started_at ? MILESTONE.startedOn(formatDay(m.started_at)) : null,
    m.submitted_at ? MILESTONE.submittedOn(formatDay(m.submitted_at)) : null,
    m.confirmed_at ? MILESTONE.confirmedOn(formatDay(m.confirmed_at)) : null,
  ].filter((t): t is string => !!t);

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom', 'left', 'right']}>
      <AppBar variant="back" title={MILESTONE.detailTitle} onBack={back} />
      <ScrollView contentContainerStyle={styles.scroll} testID="milestone-scroll">
        <View style={styles.head}>
          <Text variant="caption" tone="tertiary">
            {MILESTONE.stage(m.seq)}
          </Text>
          <Text variant="title2" accessibilityRole="header">
            {m.title}
          </Text>
          <View style={styles.pillRow}>
            <MilestonePill status={m.status} label={status} />
          </View>
          <Text variant="small" tone="secondary">
            {MILESTONE.planned(m.planned_date)}
          </Text>
          {moved ? (
            <>
              <Text variant="small">{MILESTONE.current(m.due_date)}</Text>
              <Text variant="caption" tone="secondary">
                {MILESTONE.slip(m.slip.moves, m.slip.days)}
              </Text>
            </>
          ) : null}
          {when.length > 0 ? (
            <Text variant="caption" tone="secondary">
              {when.join('. ')}
            </Text>
          ) : null}
        </View>

        {readOnly ? (
          <View style={styles.block}>
            <Banner tone="neutral" title={readOnly.title} message={readOnly.body || undefined} />
          </View>
        ) : null}
        {m.status === 'issue_raised' ? (
          <View style={styles.block} testID="milestone-issue-open">
            <Banner
              tone="warning"
              title={ISSUE.milestoneOpenIssue}
              message={homeowner ? ISSUE.milestoneOpenIssueBody : undefined}
              action={
                <Button
                  label={ISSUE.seeIssues}
                  variant="secondary"
                  size="sm"
                  fullWidth={false}
                  onPress={() => router.push(`/record/${id}/issues` as Href)}
                />
              }
            />
          </View>
        ) : null}
        {notice ? (
          <View style={styles.block} testID="milestone-notice">
            <Banner tone="warning" title={notice} />
          </View>
        ) : null}

        <Section title={MILESTONE.condition}>
          <Text variant="body">{m.agreed_condition.trim() || MILESTONE.conditionNone}</Text>
          {m.agreed_amount_paise !== null ? (
            <View style={styles.amount}>
              <View style={styles.amountRow}>
                <Text variant="small" tone="secondary" style={styles.flex}>
                  {MILESTONE.agreedAmount}
                </Text>
                <Text variant="body" numberOfLines={1} style={styles.tabular}>
                  {inr(m.agreed_amount_paise)}
                </Text>
              </View>
              <Text variant="caption" tone="tertiary">
                {MILESTONE.agreedAmountNote}
              </Text>
            </View>
          ) : null}
        </Section>

        <Section title={MILESTONE.photosTitle}>
          {m.evidence.length === 0 ? (
            <Text variant="small" tone="secondary">
              {MILESTONE.photos(0)}
            </Text>
          ) : (
            <View style={styles.photos} testID="milestone-photos">
              {m.evidence.map((e) => (
                <Photo key={e.id} e={e} mine={e.added_by === p.my_side} first={first} />
              ))}
            </View>
          )}
        </Section>

        {m.note ? (
          <Section title={MILESTONE.noteTitle}>
            <Text variant="body">{m.note}</Text>
          </Section>
        ) : null}

        <Section title={MILESTONE.historyTitle}>
          {m.date_changes.length === 0 ? (
            <Text variant="small" tone="secondary">
              {MILESTONE.historyNone}
            </Text>
          ) : (
            m.date_changes.map((c) => (
              <View key={c.created_at} style={styles.change} testID="date-change">
                <Text variant="small">{MILESTONE.moved(c.from_date, c.to_date, c.reason)}</Text>
                <Text variant="caption" tone="tertiary">
                  {MILESTONE.movedOn(formatDay(c.created_at))}
                </Text>
              </View>
            ))
          )}
        </Section>

        {readOnly ? null : (
          <View style={styles.actions}>
            {homeowner ? (
              <>
                {m.status === 'submitted' ? (
                  <Button
                    label={MILESTONE.confirm}
                    disabled={offline}
                    onPress={() => {
                      setConfirmError(null);
                      setConfirming(true);
                    }}
                    testID="milestone-confirm"
                  />
                ) : null}
                {m.status === 'submitted' ? (
                  <Button
                    label={ISSUE.raiseFromMilestone}
                    variant="secondary"
                    disabled={offline}
                    onPress={raise}
                    testID="milestone-raise-issue"
                  />
                ) : null}
                {openForUpdates(m) ? (
                  <PhotoAdder
                    projectId={id}
                    milestoneId={m.id}
                    disabled={offline}
                    onAdded={reload}
                  />
                ) : null}
              </>
            ) : (
              <MilestoneUpdatePanel
                projectId={id}
                milestone={m}
                first={first}
                offline={offline}
                onOutcome={outcome}
                onReload={reload}
              />
            )}
            {offline ? (
              <Text variant="caption" tone="secondary">
                {MILESTONE.offline}
              </Text>
            ) : null}
          </View>
        )}
      </ScrollView>

      {raising > 0 ? (
        <AddSnagSheet
          key={raising}
          visible
          projectId={id}
          mySide={p.my_side}
          first={first}
          rooms={rooms}
          milestoneId={m.id}
          onClose={() => setRaising(0)}
          onStale={(message) => {
            setRaising(0);
            setNotice(message);
            reload();
          }}
          onAdded={(made) => {
            setRaising(0);
            toast(made.kind === 'snag' ? ISSUE.added : ISSUE.addedIssue);
            reload();
          }}
        />
      ) : null}

      <BottomSheet
        visible={confirming}
        onClose={() => setConfirming(false)}
        title={MILESTONE.confirmTitle}
        dismissible={!busy}
        footer={
          <View style={styles.foot}>
            <Button
              label={MILESTONE.confirm}
              loading={busy}
              loadingLabel={MILESTONE.confirming}
              onPress={() => void confirm()}
              testID="confirm-go"
            />
            <Button
              label={MILESTONE.notYet}
              variant="secondary"
              disabled={busy}
              onPress={() => setConfirming(false)}
            />
          </View>
        }
      >
        <View style={styles.sheetBody} testID="confirm-sheet">
          <Text variant="body">{milestoneConfirmWording(m.title)}</Text>
          {m.agreed_amount_paise !== null ? (
            <Text variant="small" tone="secondary">
              {`${MILESTONE.agreedAmount} ${inr(m.agreed_amount_paise)}`}
            </Text>
          ) : null}
          <Text variant="small" tone="secondary">
            {MILESTONE.photos(m.evidence.length)}
          </Text>
          <ApprovalFacts
            subject={MILESTONE.approvalSubject(m.title)}
            version={m.estimate_version}
            scope="execution"
          />
          {confirmError ? (
            <Text variant="small" tone="danger" accessibilityLiveRegion="polite">
              {confirmError}
            </Text>
          ) : null}
        </View>
      </BottomSheet>
    </SafeAreaView>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <Text variant="eyebrow" tone="tertiary" accessibilityRole="header">
        {title}
      </Text>
      {children}
    </View>
  );
}

/** One photo with who added it; a photo still being checked shows as words. */
function Photo({ e, mine, first }: { e: MilestoneEvidence; mine: boolean; first: string }) {
  const uri = photoSource(e.thumb_path);
  const by = e.added_by === null ? MILESTONE.formerMember : mine ? MILESTONE.byYou : first;
  const label = [e.caption, MILESTONE.photoBy(by)].filter(Boolean).join('. ');
  return (
    <View style={styles.photo} testID="milestone-photo">
      {uri ? (
        <Image source={{ uri }} style={styles.thumb} accessibilityLabel={label} />
      ) : (
        <View style={[styles.thumb, styles.checking]}>
          <Text variant="caption" tone="secondary">
            {MILESTONE.photoChecking}
          </Text>
        </View>
      )}
      {e.caption ? (
        <Text variant="caption" numberOfLines={2}>
          {e.caption}
        </Text>
      ) : null}
      <Text variant="caption" tone="tertiary">
        {MILESTONE.photoBy(by)}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: color.bgPage },
  pad: { padding: size.gutter },
  center: { flex: 1, justifyContent: 'center', padding: size.gutter },
  scroll: { paddingHorizontal: size.gutter, paddingTop: space[8], paddingBottom: space[32] },
  head: {
    gap: space[4],
    paddingBottom: space[16],
    borderBottomWidth: size.hairline,
    borderBottomColor: color.borderSubtle,
  },
  pillRow: { flexDirection: 'row', marginVertical: space[4] },
  block: { marginTop: space[16] },
  section: { gap: space[8], marginTop: space[20] },
  flex: { flex: 1 },
  tabular: { fontVariant: ['tabular-nums', 'lining-nums'], flexShrink: 0 },
  amount: { gap: space[2], marginTop: space[8] },
  amountRow: { flexDirection: 'row', alignItems: 'baseline', gap: space[12] },
  photos: { flexDirection: 'row', flexWrap: 'wrap', gap: space[12] },
  photo: { width: '47%', gap: space[4] },
  thumb: {
    width: '100%',
    aspectRatio: 1,
    borderRadius: radius.img,
    backgroundColor: color.bgSunken,
  },
  checking: { alignItems: 'center', justifyContent: 'center', padding: space[8] },
  change: {
    gap: space[2],
    paddingLeft: space[12],
    borderLeftWidth: size.indicator,
    borderLeftColor: color.borderSubtle,
  },
  actions: { gap: space[8], marginTop: space[24] },
  foot: { gap: space[8] },
  sheetBody: { gap: space[12] },
});
