import { ProjectList, type ProjectSummary } from '@tatva/contracts';
import { router, type Href } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppBar } from '@/components/AppBar';
import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { ErrorState } from '@/components/States';
import { Text } from '@/components/Text';
import {
  firstOf,
  inr,
  projectRecordApi,
  recordProblemOf,
  shortDay,
  useProjects,
  type ProjectsLoad,
} from '@/lib/project-record';
import { color, size, space } from '@/theme';
import { LIST } from './copy';
import { ProjectRow, ProjectRowSkeleton, RoomHeading, summaryPill } from './parts';

type Group = 'needs' | 'waiting' | 'active' | 'closed' | 'cancelled';
const ORDER: Group[] = ['needs', 'waiting', 'active', 'closed', 'cancelled'];

/** The PR-13 group a project sits in, from the viewer's side. */
export function groupOf(s: ProjectSummary): Group {
  // W4.03: a closed job (handover accepted) has its own group, apart from cancelled ones.
  if (s.status === 'closed') return 'closed';
  if (s.status === 'cancelled') return 'cancelled';
  if (s.needs_me.length > 0) return 'needs';
  if (s.status === 'proposed') return 'waiting';
  return 'active';
}

/** The caption under a row: the other person, then where it stands. */
export function rowSub(s: ProjectSummary): string {
  const name = s.counterpart_name;
  if (s.status === 'cancelled') return LIST.sub.cancelled(name, shortDay(s.updated_at));
  if (s.status === 'closed') return LIST.sub.closed(name, shortDay(s.updated_at));
  if (s.needs_me.includes('send_estimate')) return LIST.sub.sendEstimate(name);
  if (s.my_side === 'professional' && s.status === 'proposed' && s.current_version)
    return LIST.sub.versionSent(name, s.current_version);
  if (s.current_total_paise === null) return LIST.sub.noEstimate(name);
  return LIST.sub.total(name, inr(s.current_total_paise));
}

/** What the homeowner may see: nothing until the first estimate is sent. */
export function visibleSummaries(rows: readonly ProjectSummary[]): ProjectSummary[] {
  return rows.filter((s) => s.my_side === 'professional' || s.current_version !== null);
}

const open = (s: ProjectSummary) => router.push(`/record/${s.id}` as Href);

function Rows({ rows }: { rows: ProjectSummary[] }) {
  return (
    <>
      {rows.map((s) => (
        <ProjectRow
          key={s.id}
          title={s.title}
          sub={rowSub(s)}
          pill={summaryPill(s)}
          first={firstOf(s.counterpart_name)}
          onPress={() => open(s)}
        />
      ))}
    </>
  );
}

function Grouped({ rows }: { rows: ProjectSummary[] }) {
  return (
    <>
      {ORDER.map((g) => {
        const inGroup = rows.filter((s) => groupOf(s) === g);
        if (inGroup.length === 0) return null;
        return (
          <View key={g} testID={`group-${g}`}>
            <RoomHeading room={LIST.groups[g]} />
            <Rows rows={inGroup} />
          </View>
        );
      })}
    </>
  );
}

/**
 * PR-13 Projects (professional, `pro/records`) and the homeowner's full list (`record`, D-PR1-43): grouped
 * Needs you, Waiting for client, Active, Closed, Cancelled, in that order, empty groups left out. A row
 * per project: title, the other person, where it stands and the Estimate total. Three skeleton rows
 * while loading; "No projects yet" when there are none.
 */
export function ProjectsListScreen({ seat }: { seat: 'homeowner' | 'professional' }) {
  const screenId = seat === 'professional' ? 'PR-13' : 'PR-14';
  const [rows, setRows] = useState<ProjectSummary[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'off' | 'failed' | 'more'>('loading');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    projectRecordApi.list({ limit: 20 }, screenId).then(
      (res) => {
        if (!live) return;
        const parsed = ProjectList.safeParse(res);
        if (!parsed.success) return setState('failed');
        setRows(parsed.data.data);
        setCursor(parsed.data.next_cursor);
        setState('ready');
      },
      (err: unknown) => {
        if (live) setState(recordProblemOf(err).kind === 'not_found' ? 'off' : 'failed');
      },
    );
    return () => {
      live = false;
    };
  }, [screenId, attempt]);

  const more = useCallback(() => {
    if (!cursor) return;
    setState('more');
    projectRecordApi.list({ limit: 20, cursor }, screenId).then(
      (res) => {
        setRows((r) => [...(r ?? []), ...res.data]);
        setCursor(res.next_cursor);
        setState('ready');
      },
      () => setState('ready'),
    );
  }, [cursor, screenId]);

  const back = () => (router.canGoBack() ? router.back() : router.replace('/home'));
  const shown = rows ? visibleSummaries(rows) : [];

  let body;
  if (state === 'loading') {
    body = (
      <View accessibilityLabel={LIST.loading}>
        <ProjectRowSkeleton />
        <ProjectRowSkeleton />
        <ProjectRowSkeleton />
      </View>
    );
  } else if (state === 'off') {
    body = <EmptyState icon="checklist" title={LIST.offTitle} body={LIST.offBody} />;
  } else if (state === 'failed') {
    body = (
      <ErrorState
        title={LIST.failedTitle}
        message={LIST.failedBody}
        onRetry={() => {
          setState('loading');
          setAttempt((a) => a + 1);
        }}
      />
    );
  } else if (shown.length === 0) {
    body = (
      <EmptyState
        icon="checklist"
        title={LIST.emptyTitle}
        body={seat === 'professional' ? LIST.emptyBody : LIST.emptyHomeBody}
      />
    );
  } else {
    body = (
      <>
        <Grouped rows={shown} />
        {cursor ? (
          <View style={styles.more}>
            <Button
              label={LIST.showMore}
              variant="tertiary"
              size="sm"
              fullWidth={false}
              loading={state === 'more'}
              onPress={more}
            />
          </View>
        ) : null}
      </>
    );
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom', 'left', 'right']}>
      <AppBar variant="back" title={LIST.title} onBack={back} />
      <ScrollView contentContainerStyle={styles.scroll}>
        <Text variant="title2" accessibilityRole="header">
          {seat === 'professional' ? LIST.title : LIST.homeTitle}
        </Text>
        <View style={styles.body}>{body}</View>
      </ScrollView>
    </SafeAreaView>
  );
}

/** Whether a Home section has anything to draw. */
export function sectionShown(load: ProjectsLoad): boolean {
  return load.kind === 'ready' && visibleSummaries(load.data).length > 0;
}

/** Set once a list in this session has answered with projects: only then does Home draw a skeleton. */
let knownToHaveProjects = false;

/** Tests only. */
export function resetProjectsSection(): void {
  knownToHaveProjects = false;
}

/**
 * PR-14 "Your projects" on the homeowner Home (H-10, H-11), above Continue: GET /projects?limit=3 on its
 * own, never HomeContinue (D-PR1-16). Rows needing the homeowner first, at most three, "See all projects"
 * when there are more. Hidden while the switch is off, on error and with no projects; the one skeleton
 * row shows only once this session has seen projects, so Home never flashes an empty box (D-PR1-46).
 */
export function HomeProjectsSection({ refreshKey = 0 }: { refreshKey?: number }) {
  const load = useProjects(3, 'PR-14', refreshKey);
  useEffect(() => {
    if (load.kind === 'ready' && load.data.length > 0) knownToHaveProjects = true;
  }, [load]);
  if (load.kind === 'loading') {
    if (!knownToHaveProjects) return null;
    return (
      <View style={styles.section} testID="home-projects">
        <Text variant="title2" accessibilityRole="header">
          {LIST.homeTitle}
        </Text>
        <ProjectRowSkeleton />
      </View>
    );
  }
  if (!sectionShown(load) || load.kind !== 'ready') return null;
  const rows = visibleSummaries(load.data)
    .sort((a, b) => Number(b.needs_me.length > 0) - Number(a.needs_me.length > 0))
    .slice(0, 3);
  return (
    <View style={styles.section} testID="home-projects">
      <Text variant="title2" accessibilityRole="header">
        {LIST.homeTitle}
      </Text>
      <Rows rows={rows} />
      {load.more ? (
        <View style={styles.more}>
          <Button
            label={LIST.seeAll}
            variant="tertiary"
            size="sm"
            fullWidth={false}
            onPress={() => router.push('/record')}
          />
        </View>
      ) : null}
    </View>
  );
}

/**
 * PR-13 on the professional Home: "Projects" grouped by status, linking to `pro/records`. Hidden while
 * loading, when off, on error and with none (the empty state is the full list page's).
 */
export function proProjectsShown(load: ProjectsLoad): boolean {
  return load.kind === 'ready' && load.data.length > 0;
}

export function ProProjectsSection({ load }: { load: ProjectsLoad }) {
  if (load.kind !== 'ready' || load.data.length === 0) return null;
  const rows = load.data.slice(0, 5);
  return (
    <View style={styles.section} testID="pro-projects">
      <View style={styles.head}>
        <Text variant="title3" accessibilityRole="header" style={styles.flex}>
          {LIST.title}
        </Text>
        <Button
          label={LIST.seeAll}
          variant="tertiary"
          size="sm"
          fullWidth={false}
          onPress={() => router.push('/pro/records')}
        />
      </View>
      <Grouped rows={rows} />
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: color.bgPage },
  scroll: { paddingHorizontal: size.gutter, paddingTop: space[8], paddingBottom: space[32] },
  body: { marginTop: space[8] },
  more: { alignSelf: 'flex-start', marginTop: space[8] },
  section: { gap: space[4] },
  head: { flexDirection: 'row', alignItems: 'center', gap: space[8] },
  flex: { flex: 1 },
});
