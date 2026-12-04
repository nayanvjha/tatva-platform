import type { IssueDetail, IssueFilter, IssueRoom, Project, ProjectIssue } from '@tatva/contracts';
import { Icon } from '@tatva/icons/native';
import { router, type Href } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppBar } from '@/components/AppBar';
import { Button } from '@/components/Button';
import { FilterChip } from '@/components/Display';
import { EmptyState } from '@/components/EmptyState';
import { useToast } from '@/components/Overlays';
import { Banner, ErrorState, Skeleton } from '@/components/States';
import { Text } from '@/components/Text';
import { useIsOffline } from '@/lib/connection';
import {
  firstOf,
  projectRecordApi,
  recordProblemOf,
  type RecordProblem,
} from '@/lib/project-record';
import { color, radius, size, space } from '@/theme';
import { AddSnagSheet } from './AddSnagSheet';
import { issueApi, placeOf, sideWords } from './issue-api';
import { ISSUE } from './issue-copy';
import { IssueStatusPill, SeverityPill } from './IssueParts';
import { counterpartOf, headMeta } from './ProjectHomeScreen';
import { ProjectHead, projectPill } from './parts';

type Load =
  | { kind: 'loading' }
  | { kind: 'problem'; problem: RecordProblem }
  | {
      kind: 'ready';
      project: Project;
      /** The filter this list was read with; another while a new filter loads. */
      filter: IssueFilter;
      /** The last read of this filter failed; what was loaded before stays. */
      failed: boolean;
      issues: ProjectIssue[];
      rooms: IssueRoom[];
      cursor: string | null;
    };

const FILTERS: IssueFilter[] = ['open', 'overdue', 'resolved'];

/** The read-only reason for a job's snags, or null when both people can still act on them. */
export function issuesReadOnly(p: Project): { title: string; body: string } | null {
  if (p.frozen) return { title: ISSUE.frozen, body: ISSUE.frozenBody };
  if (p.status !== 'active') return { title: ISSUE.closed, body: '' };
  return null;
}

/**
 * PR-05 Snags and issues (W4.01, both seats): filters Open, Overdue and Resolved; each row shows the
 * title, the room or typed place, the severity and status in words, who fixes it ("You" or the
 * other person) and the due date in words. An overdue row says "n days overdue" and is drawn with
 * the danger status token. Rows open PR-05a. "Add snag" opens the sheet while the job is active
 * and not frozen; offline it is disabled and what is loaded stays readable. Cursor paging.
 */
export function IssuesScreen({ id }: { id: string }) {
  const offline = useIsOffline();
  const toast = useToast();
  const [filter, setFilter] = useState<IssueFilter>('open');
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [more, setMore] = useState(false);
  const [moreError, setMoreError] = useState(false);
  const [adding, setAdding] = useState(0);

  useEffect(() => {
    let live = true;
    Promise.all([projectRecordApi.get(id), issueApi.list(id, filter)]).then(
      ([project, list]) => {
        if (live)
          setLoad({
            kind: 'ready',
            project,
            filter,
            failed: false,
            issues: list.data,
            rooms: list.rooms,
            cursor: list.next_cursor,
          });
      },
      (err: unknown) => {
        if (!live) return;
        setLoad((prev) =>
          prev.kind === 'ready'
            ? { ...prev, filter, failed: true, issues: [], cursor: null }
            : { kind: 'problem', problem: recordProblemOf(err) },
        );
      },
    );
    return () => {
      live = false;
    };
  }, [id, filter, attempt]);
  const reload = useCallback(() => setAttempt((a) => a + 1), []);

  const back = () => (router.canGoBack() ? router.back() : router.replace(`/record/${id}` as Href));

  if (load.kind !== 'ready') {
    return (
      <SafeAreaView style={styles.safe}>
        <AppBar variant="back" title={ISSUE.title} onBack={back} />
        <View style={load.kind === 'loading' ? styles.pad : styles.center}>
          {load.kind === 'loading' ? (
            <View accessibilityLabel={ISSUE.loading}>
              <Skeleton preset="lines" lines={6} />
            </View>
          ) : load.problem.kind === 'not_found' ? (
            <ErrorState
              variant="not-available"
              title={ISSUE.notFoundTitle}
              message={ISSUE.notFoundBody}
            />
          ) : (
            <ErrorState title={ISSUE.failedTitle} message={ISSUE.failedBody} onRetry={reload} />
          )}
        </View>
      </SafeAreaView>
    );
  }

  const p = load.project;
  const name = counterpartOf(p);
  const first = firstOf(name);
  // W4.02 (D-S2-4202): while the job waits for handover the homeowner may still add a snag, which
  // returns the job to in progress; the rest of the list stays read only.
  const handoverAdd = p.status === 'handover' && p.my_side === 'homeowner' && !p.frozen;
  const readOnly = handoverAdd
    ? { title: ISSUE.handoverTitle, body: ISSUE.handoverBody(first) }
    : issuesReadOnly(p);
  const ready = load;

  const loadMore = async () => {
    if (!ready.cursor) return;
    setMore(true);
    setMoreError(false);
    try {
      const next = await issueApi.list(id, filter, ready.cursor);
      setLoad({
        ...ready,
        issues: [
          ...ready.issues,
          ...next.data.filter((i) => !ready.issues.some((o) => o.id === i.id)),
        ],
        cursor: next.next_cursor,
      });
    } catch {
      setMoreError(true);
    } finally {
      setMore(false);
    }
  };

  const added = (made: IssueDetail) => {
    setAdding(0);
    toast(made.kind === 'snag' ? ISSUE.added : ISSUE.addedIssue);
    reload();
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom', 'left', 'right']}>
      <AppBar variant="back" title={ISSUE.title} onBack={back} />
      <ScrollView contentContainerStyle={styles.scroll} testID="issues-scroll">
        <ProjectHead
          title={p.title}
          seat={p.my_side}
          name={name}
          first={first}
          pill={projectPill(p)}
          meta={headMeta(p)}
        />
        {readOnly ? (
          <View style={styles.block} testID="issues-read-only">
            <Banner tone="neutral" title={readOnly.title} message={readOnly.body || undefined} />
          </View>
        ) : null}
        <View style={styles.filters} accessibilityRole="radiogroup">
          {FILTERS.map((f) => (
            <FilterChip
              key={f}
              single
              label={ISSUE.filter[f]}
              selected={f === filter}
              onPress={() => {
                if (f !== filter) setFilter(f);
              }}
              testID={`issue-filter-${f}`}
            />
          ))}
        </View>
        {readOnly && !handoverAdd ? null : (
          <View style={styles.block}>
            <Button
              label={ISSUE.add}
              icon="add"
              variant="secondary"
              fullWidth={false}
              disabled={offline}
              onPress={() => setAdding((n) => n + 1)}
              testID="issue-add"
            />
            {offline ? (
              <Text variant="caption" tone="secondary" style={styles.note}>
                {ISSUE.offline}
              </Text>
            ) : null}
          </View>
        )}
        {ready.filter !== filter ? (
          <View style={styles.block} accessibilityLabel={ISSUE.loading}>
            <Skeleton preset="lines" lines={4} />
          </View>
        ) : ready.failed ? (
          <View style={styles.block}>
            <ErrorState title={ISSUE.failedTitle} message={ISSUE.failedBody} onRetry={reload} />
          </View>
        ) : ready.issues.length === 0 ? (
          <View style={styles.block}>
            <EmptyState icon="repair" title={ISSUE.emptyTitle} body={ISSUE.emptyBody[filter]} />
          </View>
        ) : (
          <View style={styles.list} testID="issue-list">
            {ready.issues.map((i) => (
              <IssueRow
                key={i.id}
                i={i}
                owner={sideWords(i.owner, p.my_side, first)}
                onPress={() => router.push(`/record/${p.id}/issues/${i.id}` as Href)}
              />
            ))}
          </View>
        )}
        {ready.cursor && ready.filter === filter ? (
          <View style={styles.block}>
            <Button
              label={ISSUE.loadMore}
              variant="tertiary"
              loading={more}
              loadingLabel={ISSUE.loadingMore}
              onPress={() => void loadMore()}
              testID="issue-more"
            />
            {moreError ? (
              <Text variant="caption" tone="danger">
                {ISSUE.failed}
              </Text>
            ) : null}
          </View>
        ) : null}
      </ScrollView>
      {adding > 0 ? (
        <AddSnagSheet
          key={adding}
          visible
          projectId={p.id}
          mySide={p.my_side}
          first={first}
          rooms={ready.rooms}
          onClose={() => setAdding(0)}
          onAdded={added}
          onStale={(message) => {
            setAdding(0);
            toast(message);
            reload();
          }}
        />
      ) : null}
    </SafeAreaView>
  );
}

/** One snag: title, place, severity and status in words, owner, due date, overdue days. */
export function IssueRow({
  i,
  owner,
  onPress,
}: {
  i: ProjectIssue;
  owner: string;
  onPress: () => void;
}) {
  const place = placeOf(i) ?? ISSUE.noLocation;
  const facts = [
    ISSUE.kind[i.kind],
    place,
    ISSUE.severityLabel(i.severity),
    ISSUE.status[i.status],
    ISSUE.owner(owner),
    ISSUE.due(i.due_date),
    i.overdue ? ISSUE.overdue(i.days_overdue) : null,
  ].filter((t): t is string => !!t);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${i.title}. ${facts.join('. ')}`}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        i.overdue && styles.rowOverdue,
        pressed && styles.pressed,
      ]}
      testID={`issue-row-${i.id}`}
    >
      <View style={styles.rowTop}>
        <Text variant="label" style={styles.flex}>
          {i.title}
        </Text>
        <Icon name="chevron-right" size={size.iconMd} color={color.textTertiary} />
      </View>
      <Text variant="caption" tone="secondary">
        {`${ISSUE.kind[i.kind]}. ${place}`}
      </Text>
      <View style={styles.pills}>
        <SeverityPill severity={i.severity} />
        <IssueStatusPill status={i.status} />
      </View>
      <Text variant="caption" tone="secondary">
        {`${ISSUE.owner(owner)}. ${ISSUE.due(i.due_date)}`}
      </Text>
      {i.overdue ? (
        <Text variant="caption" style={styles.overdue} testID="issue-overdue">
          {ISSUE.overdue(i.days_overdue)}
        </Text>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: color.bgPage },
  pad: { padding: size.gutter },
  center: { flex: 1, justifyContent: 'center', padding: size.gutter },
  scroll: { paddingHorizontal: size.gutter, paddingTop: space[8], paddingBottom: space[32] },
  block: { marginTop: space[16] },
  note: { marginTop: space[4] },
  flex: { flex: 1, minWidth: 0 },
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8], marginTop: space[16] },
  list: { marginTop: space[16], gap: space[12] },
  row: {
    gap: space[4],
    padding: space[16],
    borderRadius: radius.card,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
    backgroundColor: color.surfaceCard,
  },
  rowOverdue: {
    borderLeftWidth: size.indicator,
    borderLeftColor: color.dangerText,
  },
  pressed: { backgroundColor: color.bgSunken },
  rowTop: { flexDirection: 'row', alignItems: 'flex-start', gap: space[8] },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8], marginVertical: space[4] },
  overdue: { color: color.dangerText },
});
