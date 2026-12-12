import type {
  HomeProjectSummary,
  ProjectAsset,
  ProjectAssetKind,
  ProjectMemberList,
  SpineProject,
} from '@tatva/contracts';
import { router } from 'expo-router';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { ApiError } from '@/lib/api';
import { useFeatureSnapshot } from '@/lib/features';
import {
  assetMeta,
  assetRoute,
  KIND_ICON,
  KIND_LABEL,
  kindsWithItems,
  planCreateOn,
  ROLE_LABEL,
  SPINE_COPY,
  spineApi,
  spineQuery,
  type SpineFilters,
} from '@/lib/project-spine';
import { space } from '@/theme';
import { Button } from '../Button';
import { FilterChip, ListRow } from '../Display';
import { EmptyState } from '../EmptyState';
import { PushedScreen } from '../PushedScreen';
import { ErrorState, Skeleton } from '../States';
import { Text } from '../Text';
import { useNewProject } from './NewProjectSheet';
import { ProjectMenuButton, useProjectActions } from './ProjectActions';

type Load<T> =
  { kind: 'loading' } | { kind: 'ready'; data: T } | { kind: 'gone' } | { kind: 'failed' };

/** Asset rows: the kind's icon, the title, and where it came from or "Made with Tatva AI". No placeholder action. */
function AssetRows({ assets }: { assets: ProjectAsset[] }) {
  return (
    <View testID="asset-rows">
      {assets.map((a) => {
        const to = assetRoute(a);
        return (
          <ListRow
            key={a.id}
            icon={KIND_ICON[a.kind]}
            title={a.title}
            supporting={assetMeta(a)}
            onPress={to ? () => router.push(to) : undefined}
            testID={`asset-${a.id}`}
          />
        );
      })}
    </View>
  );
}

function KindChips({
  counts,
  current,
  onPick,
}: {
  counts: Partial<Record<ProjectAssetKind, number>>;
  current?: ProjectAssetKind;
  onPick: (k?: ProjectAssetKind) => void;
}) {
  const kinds = kindsWithItems(counts);
  if (kinds.length < 2 && !current) return null;
  const total = Object.values(counts).reduce((a, n) => a + (n ?? 0), 0);
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.chips}
    >
      <FilterChip
        label={SPINE_COPY.all(total)}
        selected={!current}
        single
        onPress={() => onPick(undefined)}
      />
      {kinds.map((k) => (
        <FilterChip
          key={k}
          label={`${KIND_LABEL[k]} (${counts[k]})`}
          selected={current === k}
          single
          onPress={() => onPick(k)}
        />
      ))}
    </ScrollView>
  );
}

/** Every page of the member's own projects (the list caps a page at 50), keyed by id. */
async function loadOwn(): Promise<Map<string, HomeProjectSummary>> {
  const out = new Map<string, HomeProjectSummary>();
  let cursor: string | undefined;
  do {
    const r = await spineApi.ownList(cursor);
    for (const p of r.items) out.set(p.id, p);
    cursor = r.next_cursor ?? undefined;
  } while (cursor);
  return out;
}

/** A project row with, when the member owns it, its "..." menu beside it (018). */
function ManagedRow({
  mine,
  onMenu,
  children,
}: {
  mine: HomeProjectSummary | undefined;
  onMenu: (p: HomeProjectSummary) => void;
  children: ReactNode;
}) {
  if (!mine) return <>{children}</>;
  return (
    <View style={styles.managed}>
      <View style={styles.flex}>{children}</View>
      <ProjectMenuButton name={mine.name} onPress={() => onMenu(mine)} />
    </View>
  );
}

/** HP-01: the member's projects and open invitations (no project name until accepted). */
export function SpineProjectsScreen() {
  const [state, setState] = useState<Load<SpineProject[]>>({ kind: 'loading' });
  const [tick, setTick] = useState(0);
  const canCreate = planCreateOn(useFeatureSnapshot());
  const newProject = useNewProject(() => setTick((n) => n + 1));
  // 018/021 (P2.2): the member's own projects with plan counts, archived included. The routes are
  // owner only and behind the same switch as "New project", so nothing is fetched while it is off;
  // if this list fails the screen still works, just without the row menus and archived section.
  const [ownLoaded, setOwn] = useState<Map<string, HomeProjectSummary> | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const actions = useProjectActions(() => setTick((n) => n + 1));
  useEffect(() => {
    let live = true;
    spineApi.projects().then(
      (r) => live && setState({ kind: 'ready', data: r.data }),
      () => live && setState({ kind: 'failed' }),
    );
    if (canCreate)
      loadOwn().then(
        (m) => live && setOwn(m),
        () => live && setOwn(null),
      );
    return () => {
      live = false;
    };
  }, [tick, canCreate]);
  // With the switch off nothing was fetched, so a list from before it went off is not shown.
  const own = canCreate ? ownLoaded : null;
  const archived = own ? [...own.values()].filter((p) => p.archived) : [];
  const answer = (id: string, accept: boolean) =>
    spineApi.answer(id, accept).then(
      () => setTick((n) => n + 1),
      () => setTick((n) => n + 1),
    );
  return (
    <PushedScreen
      title={SPINE_COPY.projects}
      actions={
        canCreate
          ? [
              {
                icon: 'add',
                label: SPINE_COPY.newProjectEntry,
                onPress: newProject.open,
              },
            ]
          : undefined
      }
    >
      {canCreate ? newProject.sheet : null}
      {state.kind === 'loading' ? <Skeleton lines={4} /> : null}
      {state.kind === 'failed' || state.kind === 'gone' ? (
        <ErrorState
          title="Could not load your projects"
          message="Check your connection and try again."
          onRetry={() => setTick((n) => n + 1)}
        />
      ) : null}
      {state.kind === 'ready' && state.data.length === 0 ? (
        <EmptyState
          icon="project"
          title={SPINE_COPY.emptyProjects}
          body={SPINE_COPY.emptyProjectsBody}
        />
      ) : null}
      {state.kind === 'ready'
        ? state.data.map((p) =>
            p.invite_id ? (
              <View key={p.id} style={styles.invite} testID="project-invite">
                <Text variant="body">{SPINE_COPY.invited(p.owner_first_name)}</Text>
                <Text variant="small" tone="secondary">
                  {ROLE_LABEL[p.role]}
                </Text>
                <View style={styles.chips}>
                  <Button
                    label={SPINE_COPY.accept}
                    size="md"
                    onPress={() => void answer(p.invite_id!, true)}
                  />
                  <Button
                    label={SPINE_COPY.decline}
                    size="md"
                    variant="secondary"
                    onPress={() => void answer(p.invite_id!, false)}
                  />
                </View>
              </View>
            ) : (
              <ManagedRow
                key={p.id}
                mine={p.role === 'owner' ? own?.get(p.id) : undefined}
                onMenu={actions.openMenu}
              >
                <ListRow
                  icon="project"
                  title={p.name}
                  supporting={`${p.asset_count} ${p.asset_count === 1 ? 'item' : 'items'}${p.role === 'owner' ? '' : ` · ${ROLE_LABEL[p.role]}`}`}
                  onPress={() => router.push(`/home-projects/${p.id}` as never)}
                  testID="project-row"
                />
              </ManagedRow>
            ),
          )
        : null}
      {state.kind === 'ready' && archived.length ? (
        <View testID="archived-projects">
          <ListRow
            icon="archive"
            title={SPINE_COPY.archivedProjects}
            value={String(archived.length)}
            expanded={showArchived}
            onPress={() => setShowArchived((s) => !s)}
            testID="archived-toggle"
          />
          {/* Archived projects do not open: the project screen reads `/me/projects`, which
              leaves them out. Restore one (from its menu) to work in it again. */}
          {showArchived
            ? archived.map((p) => (
                <ManagedRow key={p.id} mine={p} onMenu={actions.openMenu}>
                  <ListRow
                    icon="project"
                    title={p.name}
                    supporting={`${SPINE_COPY.archivedBadge} · ${SPINE_COPY.designs(p.plan_count)}`}
                    testID="archived-row"
                  />
                </ManagedRow>
              ))
            : null}
        </View>
      ) : null}
      {canCreate ? actions.sheets : null}
    </PushedScreen>
  );
}

/** HP-02: one project, its assets by kind, and the People section (replacing the older people view). */
export function SpineProjectScreen({ id }: { id: string }) {
  const [head, setHead] = useState<Load<SpineProject>>({ kind: 'loading' });
  const [assets, setAssets] = useState<ProjectAsset[]>([]);
  const [counts, setCounts] = useState<Partial<Record<ProjectAssetKind, number>>>({});
  const [kind, setKind] = useState<ProjectAssetKind | undefined>(undefined);
  const [people, setPeople] = useState<ProjectMemberList | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let live = true;
    spineApi.projects().then(
      (r) => {
        if (!live) return;
        const p = r.data.find((x) => x.id === id && !x.invite_id);
        setHead(p ? { kind: 'ready', data: p } : { kind: 'gone' });
      },
      () => live && setHead({ kind: 'failed' }),
    );
    spineApi.members(id).then(
      (r) => live && setPeople(r),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [id, tick]);

  useEffect(() => {
    let live = true;
    spineApi.assets(id, spineQuery({ kind })).then(
      (r) => {
        if (!live) return;
        setAssets(r.data);
        setCounts(r.counts);
      },
      (e: unknown) =>
        live && e instanceof ApiError && e.status === 404 && setHead({ kind: 'gone' }),
    );
    return () => {
      live = false;
    };
  }, [id, kind, tick]);

  const leave = useCallback(() => {
    if (!people?.viewer_member_id) return;
    spineApi.leave(id, people.viewer_member_id).then(
      () => router.back(),
      () => setTick((n) => n + 1),
    );
  }, [id, people]);

  if (head.kind === 'loading')
    return (
      <PushedScreen title={SPINE_COPY.projects}>
        <Skeleton lines={4} />
      </PushedScreen>
    );
  if (head.kind === 'gone')
    return (
      <PushedScreen title={SPINE_COPY.projects}>
        <EmptyState icon="project" title={SPINE_COPY.gone} body={SPINE_COPY.goneBody} />
      </PushedScreen>
    );
  if (head.kind === 'failed')
    return (
      <PushedScreen title={SPINE_COPY.projects}>
        <ErrorState
          title="Could not load this project"
          message="Check your connection and try again."
          onRetry={() => setTick((n) => n + 1)}
        />
      </PushedScreen>
    );
  const p = head.data;
  return (
    <PushedScreen title={p.name}>
      <KindChips counts={counts} current={kind} onPick={setKind} />
      {assets.length === 0 ? (
        <EmptyState
          icon="library"
          title={SPINE_COPY.emptyProject}
          body={SPINE_COPY.emptyProjectBody}
        />
      ) : (
        <AssetRows assets={assets} />
      )}
      <View style={styles.section} testID="people">
        <Text variant="title3" accessibilityRole="header">
          {SPINE_COPY.people}
        </Text>
        <ListRow title={people?.owner_first_name ?? ROLE_LABEL.owner} value={ROLE_LABEL.owner} />
        {(people?.data ?? []).map((m) => (
          <ListRow
            key={m.id}
            title={
              m.first_name ??
              (m.phone_last4 ? SPINE_COPY.numberEnding(m.phone_last4) : SPINE_COPY.invitedNotJoined)
            }
            supporting={m.status === 'invited' ? SPINE_COPY.invitedNotJoined : undefined}
            value={ROLE_LABEL[m.role]}
          />
        ))}
        {people?.viewer_member_id ? (
          <Button label={SPINE_COPY.leave} variant="secondary" onPress={leave} />
        ) : null}
      </View>
    </PushedScreen>
  );
}

/** HP-03: everything across the member's projects, by kind and "Made with Tatva AI". */
export function SpineLibraryScreen() {
  const [f, setF] = useState<SpineFilters>({});
  const [state, setState] = useState<Load<ProjectAsset[]>>({ kind: 'loading' });
  const [counts, setCounts] = useState<Partial<Record<ProjectAssetKind, number>>>({});
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    spineApi.library(spineQuery(f)).then(
      (r) => {
        if (!live) return;
        setCounts(r.counts);
        setState({ kind: 'ready', data: r.data });
      },
      () => live && setState({ kind: 'failed' }),
    );
    return () => {
      live = false;
    };
  }, [f, tick]);
  const filtered = Boolean(f.kind || f.made_with_ai);
  return (
    <PushedScreen title={SPINE_COPY.library}>
      <KindChips counts={counts} current={f.kind} onPick={(k) => setF({ ...f, kind: k })} />
      <View style={styles.chips}>
        <FilterChip
          label={SPINE_COPY.madeWithAi}
          selected={f.made_with_ai === true}
          onPress={() => setF({ ...f, made_with_ai: f.made_with_ai ? undefined : true })}
          testID="made-with-ai-filter"
        />
      </View>
      {state.kind === 'loading' ? <Skeleton lines={4} /> : null}
      {state.kind === 'failed' || state.kind === 'gone' ? (
        <ErrorState
          title="Could not load your library"
          message="Check your connection and try again."
          onRetry={() => setTick((n) => n + 1)}
        />
      ) : null}
      {state.kind === 'ready' && state.data.length === 0 ? (
        filtered ? (
          <EmptyState
            icon="filters"
            title={SPINE_COPY.noMatch}
            body=""
            action={
              <Button label={SPINE_COPY.clear} variant="secondary" onPress={() => setF({})} />
            }
          />
        ) : (
          <EmptyState
            icon="library"
            title={SPINE_COPY.emptyLibrary}
            body={SPINE_COPY.emptyLibraryBody}
          />
        )
      ) : null}
      {state.kind === 'ready' && state.data.length ? <AssetRows assets={state.data} /> : null}
    </PushedScreen>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8], paddingVertical: space[8] },
  section: { gap: space[8], marginTop: space[24] },
  invite: { gap: space[8], paddingVertical: space[12] },
  managed: { flexDirection: 'row', alignItems: 'center', gap: space[8] },
  flex: { flex: 1 },
});
