import type { Estimate, EstimateStaleness, Project } from '@tatva/contracts';
import { router, type Href } from 'expo-router';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppBar } from '@/components/AppBar';
import { Button } from '@/components/Button';
import { requestComposerText } from '@/components/messaging/Composer';
import { Dialog, useToast } from '@/components/Overlays';
import { OverflowMenu } from '@/components/safety/OverflowMenu';
import { Banner, ErrorState, Skeleton } from '@/components/States';
import { Text } from '@/components/Text';
import { useIsOffline } from '@/lib/connection';
import {
  firstOf,
  projectRecordApi,
  RECORD_SCREEN,
  recordProblemOf,
  type RecordProblem,
} from '@/lib/project-record';
import { color, size, space } from '@/theme';
import { ESTIMATE, HEAD, HOME_SCREEN } from './copy';
import { MilestoneTerms } from './MilestoneParts';
import { counterpartOf } from './ProjectHomeScreen';
import {
  AcceptSheet,
  dayOf,
  EstimateStamp,
  ProjectHead,
  projectPill,
  RoomGroups,
  TermsBox,
  totalsOf,
  TotalsBand,
} from './parts';

type Load =
  | { kind: 'loading' }
  | { kind: 'problem'; problem: RecordProblem }
  | { kind: 'ready'; project: Project; estimate: Estimate };

/** The newest version that replaced the one on screen, when a refresh or a refusal finds it. */
type Stale = { newest: number | null } | null;

/** "Ask for changes" (PR-02, PR-03): the chat composer with the prefix filled in; declines nothing. */
export function askForChanges(conversationId: string) {
  requestComposerText(conversationId, ESTIMATE.askPrefill);
  router.push(`/messages/${conversationId}` as Href);
}

/**
 * PR-02 Estimate (sheet "PR-02"): lines grouped by room, each with quantity, unit, rate, amount and its
 * spec; subtotal, GST when set, Estimate total; the professional's payment terms; Accept and Ask for
 * changes in the bottom bar while the version waits on the homeowner. Accept opens one sheet with the
 * fixed line and carries the version and total seen (D-PR1-12); ESTIMATE_STALE turns the page into "A
 * newer estimate arrived" with the bar disabled. Decline sits in the overflow menu with a confirm and is
 * a record entry, not a cancellation. The professional reads the same page with no actions.
 */
export function EstimateScreen({ id, version }: { id: string; version: number }) {
  const offline = useIsOffline();
  const toast = useToast();
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [stale, setStale] = useState<Stale>(null);
  const [sheet, setSheet] = useState<null | 'accept' | 'decline'>(null);
  const [menu, setMenu] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [accepted, setAccepted] = useState(false);
  // Scenario 2 W3.07: the plan staleness report (null until read, or when it cannot be read).
  const [planStale, setPlanStale] = useState<EstimateStaleness | null>(null);
  useEffect(() => {
    let live = true;
    projectRecordApi.staleness(id, version).then(
      (r) => {
        if (live) setPlanStale(r);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [id, version, attempt]);

  useEffect(() => {
    let live = true;
    Promise.all([
      projectRecordApi.get(id),
      projectRecordApi.estimate(id, version, RECORD_SCREEN.estimate),
    ]).then(
      ([project, estimate]) => {
        if (!live) return;
        setLoad({ kind: 'ready', project, estimate });
        // A refresh that finds a newer sent version shows the stale frame too.
        const cur = project.current_estimate;
        if (estimate.status === 'withdrawn' && cur && cur.version > version)
          setStale({ newest: cur.version });
      },
      (err: unknown) => {
        if (live)
          setLoad((prev) =>
            prev.kind === 'ready' ? prev : { kind: 'problem', problem: recordProblemOf(err) },
          );
      },
    );
    return () => {
      live = false;
    };
  }, [id, version, attempt]);
  const reload = useCallback(() => setAttempt((a) => a + 1), []);
  const back = () => (router.canGoBack() ? router.back() : router.replace(`/record/${id}` as Href));

  if (load.kind !== 'ready') {
    return (
      <SafeAreaView style={styles.safe}>
        <AppBar variant="back" title={ESTIMATE.title} onBack={back} />
        <View style={load.kind === 'loading' ? styles.pad : styles.center}>
          {load.kind === 'loading' ? (
            <Skeleton preset="lines" lines={8} />
          ) : load.problem.kind === 'not_found' ? (
            <ErrorState
              variant="not-available"
              title={ESTIMATE.notFoundTitle}
              message={HOME_SCREEN.notFoundBody}
              action={
                <Button
                  label={HOME_SCREEN.goToMessages}
                  variant="secondary"
                  fullWidth={false}
                  onPress={() => router.replace('/messages')}
                />
              }
            />
          ) : (
            <ErrorState
              title={HOME_SCREEN.failedTitle}
              message={HOME_SCREEN.failedBody}
              onRetry={reload}
            />
          )}
        </View>
      </SafeAreaView>
    );
  }

  const { project: p, estimate: e } = load;
  const name = counterpartOf(p);
  const first = firstOf(name);
  const homeowner = p.my_side === 'homeowner';
  const waiting =
    homeowner &&
    e.status === 'sent' &&
    !p.frozen &&
    (p.needs_me.includes('review_estimate') || p.needs_me.includes('review_change'));
  const canAct = waiting && !stale && !accepted && !planStale?.stale;

  const meta =
    e.status === 'accepted' && e.decided_at
      ? homeowner
        ? HEAD.versionAccepted(e.version, dayOf(e.decided_at))
        : HEAD.versionAcceptedPro(e.version, dayOf(e.decided_at))
      : HEAD.version(e.version, e.sent_at ? dayOf(e.sent_at) : null);

  const onStale = (err: RecordProblem) => {
    if (err.kind === 'stale' || (err.kind === 'state' && err.reason === 'nothing_waiting')) {
      setSheet(null);
      setStale({ newest: null });
      // Find the newest version so "See the changes" can open it.
      projectRecordApi.get(id).then(
        (next) => setStale({ newest: next.current_estimate?.version ?? null }),
        () => undefined,
      );
      return true;
    }
    return false;
  };

  const accept = async () => {
    setBusy(true);
    setError(null);
    try {
      const next = await projectRecordApi.accept(
        id,
        e.version,
        e.total_paise,
        RECORD_SCREEN.estimate,
      );
      setSheet(null);
      setAccepted(true);
      toast(ESTIMATE.acceptedToast);
      setLoad({
        kind: 'ready',
        project: next,
        estimate: { ...e, status: 'accepted', decided_at: new Date().toISOString() },
      });
      reload();
    } catch (err) {
      const problem = recordProblemOf(err);
      if (problem.kind === 'state' && problem.reason === 'professional_not_verified')
        setError(ESTIMATE.notVerified(first));
      else if (!onStale(problem))
        setError(problem.kind === 'offline' ? ESTIMATE.offline : ESTIMATE.failed);
    } finally {
      setBusy(false);
    }
  };

  const decline = async () => {
    setBusy(true);
    setError(null);
    try {
      const next = await projectRecordApi.decline(id, e.version, e.total_paise);
      setSheet(null);
      setLoad({ kind: 'ready', project: next, estimate: { ...e, status: 'declined' } });
      reload();
    } catch (err) {
      const problem = recordProblemOf(err);
      if (!onStale(problem))
        setError(problem.kind === 'offline' ? ESTIMATE.offline : ESTIMATE.failed);
    } finally {
      setBusy(false);
    }
  };

  const seeNewest = () => {
    const v = stale?.newest;
    if (!v) return router.replace(`/record/${id}` as Href);
    return router.replace(
      p.accepted_estimate_version ? `/record/${id}/changes/${v}` : `/record/${id}/estimate/${v}`,
    );
  };

  let top: ReactNode = null;
  if (stale) {
    top = (
      <Banner
        tone="warning"
        title={ESTIMATE.staleTitle}
        message={
          stale.newest ? ESTIMATE.staleBody(first, stale.newest) : ESTIMATE.staleBodyUnknown(first)
        }
        action={
          <Button
            label={ESTIMATE.seeChanges}
            variant="secondary"
            size="sm"
            fullWidth={false}
            onPress={seeNewest}
          />
        }
      />
    );
  } else if (accepted) {
    top = (
      <Banner
        tone="success"
        title={ESTIMATE.acceptedTitle}
        message={ESTIMATE.acceptedBody(first)}
        onDismiss={() => setAccepted(false)}
      />
    );
  } else if (e.status === 'declined') {
    top = (
      <Banner
        tone="neutral"
        title={homeowner ? ESTIMATE.declinedTitle : HOME_SCREEN.needsSendDeclinedTitle(first)}
        message={homeowner ? ESTIMATE.declinedBody(first) : HOME_SCREEN.needsSendDeclinedBody}
      />
    );
  } else if (e.status === 'withdrawn' || e.status === 'superseded') {
    top = (
      <Banner
        tone="neutral"
        title={ESTIMATE.withdrawnTitle}
        action={
          <Button
            label={ESTIMATE.seeNewest}
            variant="secondary"
            size="sm"
            fullWidth={false}
            onPress={() => router.replace(`/record/${id}` as Href)}
          />
        }
      />
    );
  }

  const showBar = waiting && !accepted;
  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom', 'left', 'right']}>
      <AppBar
        variant="back"
        title={ESTIMATE.title}
        onBack={back}
        actions={
          canAct ? [{ icon: 'more', label: HOME_SCREEN.more, onPress: () => setMenu(true) }] : []
        }
      />
      <ScrollView contentContainerStyle={styles.scroll} testID="estimate-scroll">
        <ProjectHead
          title={p.title}
          seat={p.my_side}
          name={name}
          first={first}
          pill={accepted ? 'active' : projectPill(p)}
          meta={meta}
        />
        {top ? <View style={styles.block}>{top}</View> : null}
        {e.status === 'accepted' && e.decided_at ? (
          <EstimateStamp
            by={homeowner ? ESTIMATE.stampByYou : ESTIMATE.stampByHomeowner(name)}
            day={dayOf(e.decided_at)}
          />
        ) : null}
        {planStale?.stale ? (
          <View style={styles.block} testID="plan-stale">
            <Text variant="label">{ESTIMATE.planChangedTitle}</Text>
            <Text variant="body">
              {homeowner ? ESTIMATE.planChangedBody(first) : ESTIMATE.planChangedPro}
            </Text>
            {[...planStale.changed, ...planStale.removed].map((c) => (
              <Text key={c.boq_line_id} variant="caption" tone="secondary">
                {ESTIMATE.planLineChange(c.label, c.old_quantity, c.new_quantity, c.unit)}
              </Text>
            ))}
            {planStale.spec_changed.map((c) => (
              <Text key={`spec-${c.boq_line_id}`} variant="caption" tone="secondary">
                {ESTIMATE.planCodeChange(c.label, c.old_code, c.new_code)}
              </Text>
            ))}
          </View>
        ) : null}
        <RoomGroups lines={e.lines} />
        <TotalsBand totals={totalsOf(e)} gst={e} by={homeowner ? first : ESTIMATE.byYou} />
        <TermsBox terms={e.payment_terms} by={homeowner ? name : undefined} />
        <MilestoneTerms milestones={e.milestones} />
      </ScrollView>
      {showBar ? (
        <View style={styles.footer} testID="accept-bar">
          {offline ? (
            <Text variant="caption" tone="secondary">
              {HOME_SCREEN.offlineAccept}
            </Text>
          ) : null}
          <Button
            label={ESTIMATE.accept}
            disabled={!canAct || offline}
            onPress={() => {
              setError(null);
              setSheet('accept');
            }}
          />
          <Button
            label={ESTIMATE.askChanges}
            variant="secondary"
            disabled={!canAct}
            onPress={() => askForChanges(p.conversation_id)}
          />
        </View>
      ) : null}
      <AcceptSheet
        visible={sheet === 'accept'}
        title={ESTIMATE.acceptTitle}
        body={ESTIMATE.acceptBody(e.version, name)}
        professional={name}
        confirm={ESTIMATE.accept}
        busy={busy}
        error={error}
        onConfirm={() => void accept()}
        onClose={() => setSheet(null)}
        approval={{
          subject: ESTIMATE.approvalSubject(p.title),
          version: e.version,
          pins: p.design ? [ESTIMATE.approvalDesignPin(p.design.version)] : [],
        }}
      >
        <TotalsBand totals={totalsOf(e)} gst={e} by={first} />
      </AcceptSheet>
      <OverflowMenu
        visible={menu}
        title={HOME_SCREEN.more}
        onClose={() => setMenu(false)}
        items={[
          {
            label: ESTIMATE.declineMenu,
            destructive: true,
            onPress: () => {
              setError(null);
              setSheet('decline');
            },
          },
        ]}
      />
      <Dialog
        visible={sheet === 'decline'}
        title={ESTIMATE.declineTitle(e.version)}
        body={ESTIMATE.declineBody(first)}
        confirmLabel={ESTIMATE.declineConfirm}
        cancelLabel={ESTIMATE.declineKeep}
        submittingLabel={ESTIMATE.declining}
        destructive
        submitting={busy}
        error={error}
        onConfirm={() => void decline()}
        onCancel={() => setSheet(null)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: color.bgPage },
  pad: { padding: size.gutter },
  center: { flex: 1, justifyContent: 'center', padding: size.gutter },
  scroll: { paddingHorizontal: size.gutter, paddingTop: space[8], paddingBottom: space[32] },
  block: { marginTop: space[12] },
  footer: {
    gap: space[8],
    paddingHorizontal: size.gutter,
    paddingTop: space[12],
    paddingBottom: space[16],
    borderTopWidth: size.hairline,
    borderTopColor: color.borderSubtle,
    backgroundColor: color.bgPage,
  },
});
