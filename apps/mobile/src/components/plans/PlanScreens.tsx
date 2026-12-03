import type { PlanDetail, PlanRoomLink } from '@tatva/contracts';
import { SAMPLE_COPY } from '@/lib/spec-samples';
import { router } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { FilterChip, ListRow, Tabs } from '@/components/Display';
import { PushedScreen } from '@/components/PushedScreen';
import { Banner } from '@/components/States';
import { Text } from '@/components/Text';
import { track } from '@/lib/analytics';
import { ApiError, NetworkError } from '@/lib/api';
import { useIsOffline } from '@/lib/connection';
import { formatDay } from '@/lib/dates';
import { useLoad } from '@/lib/design';
import { websiteUrl } from '@/lib/links';
import { groupPlans, planUnits, roomRows } from '@/lib/plan-view-model';
import { PlanTooNewError, plansApi, rememberedPlan, rememberPlan } from '@/lib/plans';
import { space } from '@/theme';
import { ConversationSheet } from './ConversationSheet';
import { featureOn, useFeatures } from '@/lib/features';
import { PLAN_APP, STEP_WORDS } from './copy';
import { PlanChecks } from './PlanChecks';
import { SpatialPanel } from './SpatialPanel';
import { PlanEstimate } from './PlanEstimate';
import { PlanIso } from './PlanIso';
import { PlanView2D } from './PlanView2D';
import { RoomList } from './RoomList';

/** The web address of the Plan Studio, from the app's own site setting; null when it is not set. */
export const planStudioWebAddress = (): string | null => websiteUrl('/studio/plan');

/** DS-041 item 3 (BF-151): "Your home plans", grouped by home project, newest first. */
export function PlanListScreen() {
  const { data, error, reload } = useLoad(
    () => Promise.all([plansApi.projects(), plansApi.list()]),
    'plans',
  );
  const groups = useMemo(() => (data ? groupPlans(data[0].items, data[1].items) : []), [data]);
  const site = planStudioWebAddress();
  return (
    <PushedScreen title={PLAN_APP.listTitle}>
      <Text variant="eyebrow" tone="tertiary">
        {PLAN_APP.viewOnly}
      </Text>
      {error ? (
        <View style={styles.block}>
          <Text variant="bodyLg">{PLAN_APP.listError}</Text>
          <Button label={PLAN_APP.tryAgain} variant="secondary" onPress={reload} />
        </View>
      ) : null}
      {!data && !error ? (
        <Text variant="bodyLg" tone="secondary" accessibilityLiveRegion="polite">
          {PLAN_APP.listLoading}
        </Text>
      ) : null}
      {data && groups.length === 0 ? (
        <Text variant="bodyLg" tone="secondary" testID="plans-empty">
          {site ? `${PLAN_APP.empty} ${site}` : PLAN_APP.emptyNoSite}
        </Text>
      ) : null}
      {groups.map((g) => (
        <View key={g.id ?? 'other'} style={styles.block}>
          <Text variant="label" accessibilityRole="header">
            {g.name}
          </Text>
          {g.id ? (
            <ListRow
              title={PLAN_APP.people}
              onPress={() =>
                router.push(`/plans/project/${g.id}?name=${encodeURIComponent(g.name)}`)
              }
              testID={`project-team-${g.id}`}
            />
          ) : null}
          {g.plans.map((p) => (
            <ListRow
              key={p.id}
              title={p.title}
              supporting={`${STEP_WORDS[p.status]}, updated ${formatDay(p.updated_at)}`}
              onPress={() => router.push(`/plans/${p.id}?from=list`)}
              testID={`plan-row-${p.id}`}
            />
          ))}
        </View>
      ))}
    </PushedScreen>
  );
}

type Tab = 'plan' | 'rooms' | 'iso' | 'checks' | 'estimate' | 'spatial';

/** DS-041 items 5 to 13 and BF-151 section 7: the read-only viewer and the conversation sheet. */
export function PlanViewerScreen({
  id,
  ask = false,
  from = 'link',
}: {
  id: string;
  ask?: boolean;
  from?: 'list' | 'link';
}) {
  const offline = useIsOffline();
  const { data, error, reload } = useLoad(() => plansApi.get(id), `plan:${id}`);
  const links = useLoad<PlanRoomLink[]>(
    () =>
      plansApi.roomLinks(id).then(
        (l) => l.items,
        () => [],
      ),
    `links:${id}`,
  );
  useEffect(() => {
    if (data) rememberPlan(data);
  }, [data]);
  // Offline (or the request could not reach the server): the last plan opened this session.
  const unreachable = offline || error instanceof NetworkError;
  const cached = data ?? (error && unreachable ? rememberedPlan(id) : null);

  if (!cached) {
    if (error instanceof ApiError && (error.status === 404 || error.code === 'NOT_FOUND'))
      return (
        <PushedScreen title={PLAN_APP.notAvailable}>
          <Text variant="bodyLg">{PLAN_APP.notAvailableBody}</Text>
        </PushedScreen>
      );
    if (error instanceof PlanTooNewError)
      return (
        <PushedScreen title={PLAN_APP.listTitle}>
          <Text variant="bodyLg">{PLAN_APP.newer}</Text>
        </PushedScreen>
      );
    if (error)
      return (
        <PushedScreen title={PLAN_APP.listTitle}>
          <View style={styles.block}>
            <Text variant="bodyLg">{unreachable ? PLAN_APP.offlineNoCache : PLAN_APP.error}</Text>
            <Button label={PLAN_APP.tryAgain} variant="secondary" onPress={reload} />
          </View>
        </PushedScreen>
      );
    return (
      <PushedScreen title={PLAN_APP.listTitle}>
        <Text variant="bodyLg" tone="secondary" accessibilityLiveRegion="polite">
          {PLAN_APP.loading}
        </Text>
      </PushedScreen>
    );
  }
  return (
    <PlanViewer detail={cached} links={links.data ?? []} stale={!data} ask={ask} from={from} />
  );
}

function PlanViewer({
  detail,
  links,
  stale,
  ask,
  from,
}: {
  detail: PlanDetail;
  links: readonly PlanRoomLink[];
  stale: boolean;
  ask: boolean;
  from: 'list' | 'link';
}) {
  const plan = detail.scene;
  const units = planUnits(plan);
  // SI (mobile): the Spatial tab shows only when the index feature is on (server gates the data too).
  const features = useFeatures();
  const spatialOn = featureOn(features, 'spatial_index');
  const [tab, setTab] = useState<Tab>('plan');
  const [sheet, setSheet] = useState(ask);
  const [selected, setSelected] = useState<string | null>(null);
  const levels = useMemo(() => [...plan.levels].sort((a, b) => a.order - b.order), [plan]);
  const [levelId, setLevelId] = useState(levels[0]!.id);
  const rows = useMemo(() => roomRows(plan, units, links), [plan, units, links]);
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    track('plan_app_viewer_opened', { plan_id: detail.id, from, ask });
  }, [detail.id, from, ask]);
  const levelRows = rows.filter((r) => r.level_id === levelId);
  return (
    <PushedScreen
      title={detail.title}
      footer={
        <Button label={PLAN_APP.ask} onPress={() => setSheet(true)} testID="ask-about-plan" />
      }
    >
      <Text
        variant="bodyLg"
        tone="secondary"
        accessibilityLabel={`${detail.title}. ${STEP_WORDS[detail.status]}`}
      >
        {STEP_WORDS[detail.status]}. {PLAN_APP.viewOnly}.
      </Text>
      {stale ? <Banner tone="warning" title={PLAN_APP.offline} /> : null}
      {/* W3.02: the specification lines and their physical samples (hidden screen answers 404). */}
      <Button
        label={SAMPLE_COPY.open}
        variant="secondary"
        onPress={() => router.push(`/plans/samples/${detail.id}`)}
        testID="open-samples"
      />
      <Tabs
        tabs={[
          { key: 'plan', label: PLAN_APP.tabs.plan },
          { key: 'rooms', label: PLAN_APP.tabs.rooms },
          { key: 'iso', label: PLAN_APP.tabs.iso },
          { key: 'checks', label: PLAN_APP.tabs.checks },
          // EC-019 (EC-C-01): the plan's quantities, and ranges once rate data is approved.
          { key: 'estimate', label: PLAN_APP.tabs.estimate },
          ...(spatialOn ? [{ key: 'spatial' as const, label: PLAN_APP.tabs.spatial }] : []),
        ]}
        value={tab}
        onChange={setTab}
      />
      {levels.length > 1 && tab !== 'checks' && tab !== 'estimate' ? (
        <View style={styles.levels} accessibilityLabel={PLAN_APP.level}>
          {levels.map((l) => (
            <FilterChip
              key={l.id}
              single
              label={l.name}
              selected={l.id === levelId}
              onPress={() => setLevelId(l.id)}
            />
          ))}
        </View>
      ) : null}
      {tab === 'plan' ? (
        <PlanView2D
          plan={plan}
          levelId={levelId}
          rows={levelRows}
          selectedRoomId={selected}
          onSelectRoom={setSelected}
        />
      ) : null}
      {tab === 'rooms' ? (
        <RoomList rows={levelRows} selectedRoomId={selected} onSelectRoom={setSelected} />
      ) : null}
      {tab === 'iso' ? <PlanIso plan={plan} levelId={levelId} /> : null}
      {tab === 'checks' ? <PlanChecks plan={plan} findings={detail.findings} /> : null}
      {tab === 'estimate' ? <PlanEstimate plan={plan} /> : null}
      {tab === 'spatial' ? <SpatialPanel planId={detail.id} /> : null}
      <ConversationSheet
        visible={sheet}
        onClose={() => setSheet(false)}
        planId={detail.id}
        plan={plan}
        findings={detail.findings}
        selectedRoomId={selected}
      />
    </PushedScreen>
  );
}

const styles = StyleSheet.create({
  block: { gap: space[8] },
  levels: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
});
