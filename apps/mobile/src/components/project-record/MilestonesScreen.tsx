import type { Milestone, Project } from '@tatva/contracts';
import { Icon } from '@tatva/icons/native';
import { router, type Href } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppBar } from '@/components/AppBar';
import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { Banner, ErrorState, Skeleton } from '@/components/States';
import { Text } from '@/components/Text';
import {
  firstOf,
  inr,
  projectRecordApi,
  recordProblemOf,
  type RecordProblem,
} from '@/lib/project-record';
import { color, radius, size, space } from '@/theme';
import { milestoneApi, statusText } from './milestone-api';
import { MILESTONE } from './milestone-copy';
import { MilestonePill } from './MilestoneParts';
import { counterpartOf, headMeta } from './ProjectHomeScreen';
import { ProjectHead, projectPill } from './parts';

type Load =
  | { kind: 'loading' }
  | { kind: 'problem'; problem: RecordProblem }
  | { kind: 'ready'; project: Project; milestones: Milestone[] };

/** The read-only reason for a project, or null when both people can still act on milestones. */
export function readOnlyOf(p: Project): { title: string; body: string } | null {
  if (p.frozen) return { title: MILESTONE.frozen, body: MILESTONE.frozenBody };
  if (p.status !== 'active') return { title: MILESTONE.closed, body: '' };
  return null;
}

/**
 * PR-04 Milestones (W4.04, both seats): the agreed timeline in order. Each row shows the stage title,
 * the planned date and, when it moved, the current date with "Moved n times, d days later in all",
 * the status in words beside its colour, the agreed amount when there is one and the photo count.
 * Rows open the milestone (PR-04a for the homeowner, PR-12 actions for the professional). Empty,
 * loading, error and frozen states are drawn; strangers see "not available".
 */
export function MilestonesScreen({ id }: { id: string }) {
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    Promise.all([projectRecordApi.get(id), milestoneApi.list(id)]).then(
      ([project, list]) => {
        if (live) setLoad({ kind: 'ready', project, milestones: list.data });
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
  }, [id, attempt]);
  const reload = useCallback(() => setAttempt((a) => a + 1), []);

  const back = () => (router.canGoBack() ? router.back() : router.replace(`/record/${id}` as Href));

  if (load.kind !== 'ready') {
    return (
      <SafeAreaView style={styles.safe}>
        <AppBar variant="back" title={MILESTONE.title} onBack={back} />
        <View style={load.kind === 'loading' ? styles.pad : styles.center}>
          {load.kind === 'loading' ? (
            <View accessibilityLabel={MILESTONE.loading}>
              <Skeleton preset="lines" lines={6} />
            </View>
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
  const name = counterpartOf(p);
  const first = firstOf(name);
  const readOnly = readOnlyOf(p);
  const list = [...load.milestones].sort((a, b) => a.seq - b.seq);

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom', 'left', 'right']}>
      <AppBar variant="back" title={MILESTONE.title} onBack={back} />
      <ScrollView contentContainerStyle={styles.scroll} testID="milestones-scroll">
        <ProjectHead
          title={p.title}
          seat={p.my_side}
          name={name}
          first={first}
          pill={projectPill(p)}
          meta={headMeta(p)}
        />
        {readOnly ? (
          <View style={styles.block}>
            <Banner tone="neutral" title={readOnly.title} message={readOnly.body || undefined} />
          </View>
        ) : null}
        {list.length === 0 ? (
          <View style={styles.block}>
            <EmptyState
              icon="checklist"
              title={MILESTONE.emptyTitle}
              body={
                p.my_side === 'homeowner' ? MILESTONE.emptyBodyHome(first) : MILESTONE.emptyBodyPro
              }
            />
          </View>
        ) : (
          <View style={styles.timeline} testID="milestone-timeline">
            {list.map((m, i) => (
              <MilestoneRow
                key={m.id}
                m={m}
                last={i === list.length - 1}
                status={statusText(m, p.my_side, first)}
                onPress={() => router.push(`/record/${p.id}/milestones/${m.id}` as Href)}
              />
            ))}
          </View>
        )}
        {p.my_side === 'professional' && list.length === 0 && !readOnly ? (
          <View style={styles.block}>
            <Button
              label={MILESTONE.add}
              variant="secondary"
              fullWidth={false}
              onPress={() => router.push(`/record/${p.id}/edit` as Href)}
            />
          </View>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

/** One stage of the timeline: a dot on the rail, then the facts in words. */
function MilestoneRow({
  m,
  status,
  last,
  onPress,
}: {
  m: Milestone;
  status: string;
  last: boolean;
  onPress: () => void;
}) {
  const moved = m.slip.moves > 0 || m.due_date !== m.planned_date;
  const done = m.status === 'confirmed';
  const facts = [
    MILESTONE.planned(m.planned_date),
    moved ? MILESTONE.current(m.due_date) : null,
    moved ? MILESTONE.slip(m.slip.moves, m.slip.days) : null,
    status,
    MILESTONE.photos(m.evidence_count),
  ].filter((t): t is string => !!t);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${m.title}. ${facts.join('. ')}`}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      testID={`milestone-row-${m.seq}`}
    >
      <View style={styles.rail}>
        <View style={[styles.dot, done && styles.dotDone]} />
        {last ? null : <View style={styles.line} />}
      </View>
      <View style={styles.rowBody}>
        <View style={styles.rowTop}>
          <Text variant="label" style={styles.flex}>
            {m.title}
          </Text>
          <Icon name="chevron-right" size={size.iconMd} color={color.textTertiary} />
        </View>
        <Text variant="caption" tone="secondary">
          {MILESTONE.planned(m.planned_date)}
        </Text>
        {moved ? (
          <>
            <Text variant="caption" tone="primary">
              {MILESTONE.current(m.due_date)}
            </Text>
            <Text variant="caption" tone="secondary">
              {MILESTONE.slip(m.slip.moves, m.slip.days)}
            </Text>
          </>
        ) : null}
        {m.agreed_amount_paise !== null ? (
          <Text variant="caption" tone="secondary">
            {`${MILESTONE.agreedAmount} ${inr(m.agreed_amount_paise)}`}
          </Text>
        ) : null}
        <View style={styles.pillRow}>
          <MilestonePill status={m.status} label={status} />
          <Text variant="caption" tone="secondary">
            {MILESTONE.photos(m.evidence_count)}
          </Text>
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: color.bgPage },
  pad: { padding: size.gutter },
  center: { flex: 1, justifyContent: 'center', padding: size.gutter },
  scroll: { paddingHorizontal: size.gutter, paddingTop: space[8], paddingBottom: space[32] },
  block: { marginTop: space[16] },
  flex: { flex: 1, minWidth: 0 },
  timeline: { marginTop: space[16] },
  row: { flexDirection: 'row', gap: space[12], borderRadius: radius.card },
  pressed: { backgroundColor: color.bgSunken },
  rail: { width: space[16], alignItems: 'center' },
  dot: {
    width: space[12],
    height: space[12],
    marginTop: space[4],
    borderRadius: radius.round,
    borderWidth: size.hairline * 2,
    borderColor: color.actionPrimary,
    backgroundColor: color.bgPage,
  },
  dotDone: { backgroundColor: color.actionPrimary },
  line: { flex: 1, width: size.hairline * 2, backgroundColor: color.borderSubtle },
  rowBody: { flex: 1, minWidth: 0, gap: space[2], paddingBottom: space[20] },
  rowTop: { flexDirection: 'row', alignItems: 'flex-start', gap: space[8] },
  pillRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: space[8],
    marginTop: space[4],
  },
});
