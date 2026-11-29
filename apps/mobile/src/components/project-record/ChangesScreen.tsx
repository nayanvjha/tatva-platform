import type { Estimate, EstimateDiff, EstimateLine, Project } from '@tatva/contracts';
import { router, type Href } from 'expo-router';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppBar } from '@/components/AppBar';
import { Button } from '@/components/Button';
import { useToast } from '@/components/Overlays';
import { Banner, ErrorState, Skeleton } from '@/components/States';
import { Text } from '@/components/Text';
import { useIsOffline } from '@/lib/connection';
import {
  firstOf,
  inr,
  projectRecordApi,
  quantityText,
  RECORD_SCREEN,
  recordProblemOf,
  signedInr,
  specText,
  type RecordProblem,
} from '@/lib/project-record';
import { color, size, space } from '@/theme';
import { CHANGES, ESTIMATE, HEAD, HOME_SCREEN } from './copy';
import { askForChanges } from './EstimateScreen';
import { counterpartOf } from './ProjectHomeScreen';
import {
  AcceptSheet,
  dayOf,
  LineRow,
  LinesCard,
  ProjectHead,
  projectPill,
  ReasonQuote,
  RoomHeading,
  TermsBox,
  TotalsBox,
  TotalsRow,
} from './parts';

type Load =
  | { kind: 'loading' }
  | { kind: 'problem'; problem: RecordProblem }
  | { kind: 'ready'; project: Project; diff: EstimateDiff; to: Estimate; from: Estimate };

/** What changed on one line, as facts ("Quantity was 10 running ft"), never judged. */
export function changeCaption(before: EstimateLine, fields: readonly string[]): string | null {
  const parts: string[] = [];
  if (fields.includes('quantity') || fields.includes('unit'))
    parts.push(CHANGES.was.quantity(quantityText(before)));
  if (fields.includes('rate_paise')) parts.push(CHANGES.was.rate(inr(before.rate_paise)));
  if (fields.includes('label')) parts.push(CHANGES.was.label(before.label));
  if (fields.includes('room') && before.room) parts.push(CHANGES.was.room(before.room));
  if (fields.includes('kind')) parts.push(CHANGES.was.kind);
  if (fields.includes('spec')) parts.push(CHANGES.was.spec(specText(before.spec)));
  return parts.length > 0 ? parts.join('. ') : null;
}

const gstLine = (e: Estimate, by: string) =>
  e.gst_mode && e.gst_rate_percent !== null
    ? e.gst_mode === 'exclusive'
      ? ESTIMATE.gstAdded(String(e.gst_rate_percent), by)
      : ESTIMATE.gstIncluded(String(e.gst_rate_percent), by)
    : ESTIMATE.gstNotAdded;

/**
 * PR-03 Changes to accept (sheet "PR-03"): the professional's reason quoted, the totals (agreed and new,
 * the difference computed and signed), then Added, Changed (old struck beside the new, the field named)
 * and Removed, matched on each line's stable key by the server diff; payment terms and GST shown old and
 * new when they changed. Accept changes uses the same sheet and fixed line as the first accept.
 */
export function ChangesScreen({ id, version }: { id: string; version: number }) {
  const offline = useIsOffline();
  const toast = useToast();
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [sheet, setSheet] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);

  useEffect(() => {
    let live = true;
    (async () => {
      const [project, diff, to] = await Promise.all([
        projectRecordApi.get(id),
        projectRecordApi.diff(id, version),
        projectRecordApi.estimate(id, version, RECORD_SCREEN.changes),
      ]);
      const from = await projectRecordApi.estimate(id, diff.from_version, RECORD_SCREEN.changes);
      return { project, diff, to, from };
    })().then(
      (r) => live && setLoad({ kind: 'ready', ...r }),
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
        <AppBar variant="back" title={CHANGES.title} onBack={back} />
        <View style={load.kind === 'loading' ? styles.pad : styles.center}>
          {load.kind === 'loading' ? (
            <Skeleton preset="lines" lines={8} />
          ) : load.problem.kind === 'not_found' ? (
            <ErrorState
              variant="not-available"
              title={ESTIMATE.notFoundTitle}
              message={HOME_SCREEN.notFoundBody}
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

  const { project: p, diff, to, from } = load;
  const name = counterpartOf(p);
  const first = firstOf(name);
  const homeowner = p.my_side === 'homeowner';
  const by = homeowner ? first : ESTIMATE.byYou;
  const waiting =
    homeowner &&
    to.status === 'sent' &&
    !p.frozen &&
    (p.needs_me.includes('review_change') || p.needs_me.includes('review_estimate'));
  const lineChanges = diff.added.length + diff.changed.length + diff.removed.length;
  const touched = new Set([
    ...diff.added.map((l) => l.line_key),
    ...diff.changed.map((c) => c.line_key),
  ]);
  const unchanged = to.lines.filter((l) => !touched.has(l.line_key)).length;
  const termsChanged = from.payment_terms.trim() !== to.payment_terms.trim();
  const gstChanged = from.gst_mode !== to.gst_mode || from.gst_rate_percent !== to.gst_rate_percent;
  const agreedIsFrom = p.accepted_estimate_version === diff.from_version;
  const delta = diff.new_total_paise - diff.old_total_paise;

  const accept = async () => {
    setBusy(true);
    setError(null);
    try {
      await projectRecordApi.accept(id, to.version, to.total_paise, RECORD_SCREEN.changes);
      setSheet(false);
      toast(CHANGES.acceptedToast);
      router.replace(`/record/${id}` as Href);
    } catch (err) {
      const problem = recordProblemOf(err);
      if (problem.kind === 'stale' || problem.kind === 'state') {
        setSheet(false);
        setStale(true);
      } else setError(problem.kind === 'offline' ? ESTIMATE.offline : ESTIMATE.failed);
    } finally {
      setBusy(false);
    }
  };

  const section = (title: string, body: ReactNode, key: string) => (
    <View key={key} testID={`changes-${key}`}>
      <RoomHeading room={title} />
      {body}
    </View>
  );

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom', 'left', 'right']}>
      <AppBar variant="back" title={CHANGES.title} onBack={back} />
      <ScrollView contentContainerStyle={styles.scroll}>
        <ProjectHead
          title={p.title}
          seat={p.my_side}
          name={name}
          first={first}
          pill={projectPill(p)}
          meta={HEAD.version(to.version, to.sent_at ? dayOf(to.sent_at) : null)}
        />
        {stale ? (
          <View style={styles.block}>
            <Banner
              tone="warning"
              title={ESTIMATE.staleTitle}
              message={ESTIMATE.staleBodyUnknown(first)}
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
          </View>
        ) : null}
        {to.change_reason ? (
          <ReasonQuote label={CHANGES.reasonFrom(first)} reason={to.change_reason} />
        ) : null}
        <TotalsBox>
          {delta === 0 && lineChanges === 0 ? (
            <TotalsRow
              label={CHANGES.totalLabel}
              value={CHANGES.noChange(inr(diff.new_total_paise))}
              total
            />
          ) : (
            <>
              <TotalsRow
                label={
                  agreedIsFrom
                    ? CHANGES.agreedVersion(diff.from_version)
                    : CHANGES.earlierVersion(diff.from_version)
                }
                value={inr(diff.old_total_paise)}
              />
              <TotalsRow
                label={CHANGES.newVersion(diff.to_version)}
                value={inr(diff.new_total_paise)}
                total
              />
              <TotalsRow label={CHANGES.difference} value={signedInr(delta)} />
            </>
          )}
        </TotalsBox>
        {diff.added.length > 0
          ? section(
              CHANGES.added(diff.added.length),
              <LinesCard>
                {diff.added.map((l, i) => (
                  <LineRow key={l.line_key} line={l} first={i === 0} />
                ))}
              </LinesCard>,
              'added',
            )
          : null}
        {diff.changed.length > 0
          ? section(
              CHANGES.changed(diff.changed.length),
              <LinesCard>
                {diff.changed.map((c, i) => (
                  <LineRow
                    key={c.line_key}
                    line={c.after}
                    first={i === 0}
                    oldAmount={
                      c.before.amount_paise !== c.after.amount_paise
                        ? c.before.amount_paise
                        : undefined
                    }
                    oldCaption={changeCaption(c.before, c.fields)}
                  />
                ))}
              </LinesCard>,
              'changed',
            )
          : null}
        {diff.removed.length > 0
          ? section(
              CHANGES.removed(diff.removed.length),
              <LinesCard>
                {diff.removed.map((l, i) => (
                  <LineRow key={l.line_key} line={l} first={i === 0} struck />
                ))}
              </LinesCard>,
              'removed',
            )
          : null}
        {lineChanges > 0 && unchanged > 0
          ? section(
              CHANGES.unchanged,
              <LinesCard>
                <View style={styles.unchanged}>
                  <Text variant="label">{CHANGES.unchangedLines(unchanged)}</Text>
                </View>
              </LinesCard>,
              'unchanged',
            )
          : null}
        {termsChanged
          ? section(
              CHANGES.termsChanged,
              <TermsBox terms={to.payment_terms} old={from.payment_terms} />,
              'terms',
            )
          : null}
        {gstChanged
          ? section(
              CHANGES.gstChanged,
              <TermsBox terms={gstLine(to, by)} old={gstLine(from, by)} />,
              'gst',
            )
          : null}
        {homeowner && !waiting && !stale ? (
          <Text variant="small" tone="secondary" style={styles.block}>
            {CHANGES.nothingWaiting}
          </Text>
        ) : null}
      </ScrollView>
      {waiting && !stale ? (
        <View style={styles.footer} testID="changes-bar">
          <Button
            label={CHANGES.accept}
            disabled={offline}
            onPress={() => {
              setError(null);
              setSheet(true);
            }}
          />
          {lineChanges > 0 ? (
            <Button
              label={ESTIMATE.askChanges}
              variant="secondary"
              onPress={() => askForChanges(p.conversation_id)}
            />
          ) : null}
        </View>
      ) : null}
      <AcceptSheet
        visible={sheet}
        title={CHANGES.acceptTitle(to.version)}
        body={
          p.accepted_estimate_version
            ? CHANGES.acceptBody(name, inr(to.total_paise), p.accepted_estimate_version)
            : CHANGES.acceptBodyFirst(name, inr(to.total_paise))
        }
        professional={name}
        confirm={CHANGES.accept}
        busy={busy}
        error={error}
        onConfirm={() => void accept()}
        onClose={() => setSheet(false)}
        approval={{
          subject: ESTIMATE.approvalSubject(p.title),
          version: to.version,
          pins: p.design ? [ESTIMATE.approvalDesignPin(p.design.version)] : [],
        }}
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
  unchanged: { paddingVertical: space[12], paddingHorizontal: space[16] },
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
