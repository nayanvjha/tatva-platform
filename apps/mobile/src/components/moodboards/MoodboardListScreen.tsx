import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { useLoad } from '@/lib/design';
import { featureOn, useFeatures } from '@/lib/features';
import {
  loadMoodboards,
  moodboardCards,
  moodboardsApi,
  type MoodboardCard as Card,
  type MoodboardFilter,
} from '@/lib/moodboards';
import { useReloadOnReturn } from '@/lib/reload-on-return';
import { messageFor } from '@/lib/errors';
import { space } from '@/theme';
import { Button } from '../Button';
import { EmptyState } from '../EmptyState';
import { PushedScreen } from '../PushedScreen';
import { SegmentTabs } from '../SegmentTabs';
import { Banner, ErrorState, Skeleton, useOffline } from '../States';
import { MoodboardCard } from './MoodboardCard';
import { MoodboardStartSheet } from './MoodboardStartSheet';
import { MOODBOARD } from './copy';

/** Six skeleton cards while the list loads (MB-01 section 6). */
const SKELETONS = 6;

/**
 * MB-01 "Moodboards": the member's moodboards and the old boards that become one when opened, as one
 * card type in a two-column grid, newest first. "This project" shows only when opened from a project;
 * "Shared with me" keeps moodboards the member does not own. Offline it shows the last copy and
 * blocks starting one (MVP-D-053). `start=1` opens the start sheet at once (the Create sheet's
 * "Create a moodboard"). TODO(UX-03): the shared states kit replaces Banner, Skeleton and EmptyState.
 */
export function MoodboardListScreen({
  projectId,
  start = false,
}: {
  projectId: string | null;
  start?: boolean;
}) {
  const features = useFeatures();
  const offline = useOffline();
  const { width } = useWindowDimensions();
  const list = useLoad(() => loadMoodboards(offline), `moodboards-${offline ? 'off' : 'on'}`);
  useReloadOnReturn(list.reload);
  const [filter, setFilter] = useState<MoodboardFilter>('all');
  const [sheet, setSheet] = useState(start);
  const [opening, setOpening] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const openCard = useCallback(
    async (card: Card) => {
      if (card.kind === 'document') {
        router.push({ pathname: '/canvases/[id]', params: { id: card.id } });
        return;
      }
      if (opening) return;
      setOpening(card.boardId);
      setProblem(null);
      try {
        const r = await moodboardsApi.fromBoard(card.boardId);
        router.push({ pathname: '/canvases/[id]', params: { id: r.document_id } });
        if (r.skipped.length) setProblem(MOODBOARD.skipped(r.skipped.length));
      } catch (e) {
        setProblem(messageFor(e));
      } finally {
        setOpening(null);
      }
    },
    [opening],
  );

  if (!featureOn(features, 'mvx_moodboard_entry') || !featureOn(features, 'canvas_phone'))
    return <ErrorState title={MOODBOARD.off} message={MOODBOARD.offBody} />;

  const filters: { id: MoodboardFilter; label: string }[] = [
    { id: 'all', label: MOODBOARD.filterAll },
    ...(projectId ? [{ id: 'project' as const, label: MOODBOARD.filterProject }] : []),
    { id: 'shared', label: MOODBOARD.filterShared },
  ];
  const cards = list.data ? moodboardCards(list.data.list, filter, projectId) : [];
  // At large text the grid becomes one column, as the boards grid does.
  const oneColumn = width < 340;

  return (
    <PushedScreen
      title={MOODBOARD.title}
      banner={
        list.data?.cachedAt ? <Banner tone="neutral" title={MOODBOARD.offlineCopy} /> : undefined
      }
      footer={
        <Button
          label={MOODBOARD.newButton}
          icon="add"
          disabled={offline}
          reason={offline ? MOODBOARD.offlineCreate : undefined}
          onPress={() => setSheet(true)}
          testID="moodboard-new"
        />
      }
    >
      <SegmentTabs items={filters} value={filter} onChange={setFilter} />
      {problem ? <Banner tone="neutral" title={problem} /> : null}
      {opening ? <Banner tone="neutral" title={MOODBOARD.preparing} /> : null}
      {list.error && !list.data ? (
        <View style={styles.block}>
          <Banner tone="neutral" title={MOODBOARD.failed} />
          <Button label={MOODBOARD.tryAgain} variant="secondary" onPress={list.reload} />
        </View>
      ) : !list.data ? (
        <View style={styles.grid} testID="moodboards-loading">
          {Array.from({ length: SKELETONS }, (_, i) => (
            <View key={i} style={oneColumn ? styles.cellWide : styles.cell}>
              <Skeleton block={180} />
            </View>
          ))}
        </View>
      ) : cards.length === 0 ? (
        <EmptyState
          icon="layers"
          title={MOODBOARD.emptyTitle}
          body={
            filter === 'shared'
              ? MOODBOARD.emptyShared
              : filter === 'project'
                ? MOODBOARD.emptyProject
                : MOODBOARD.emptyBody
          }
        />
      ) : (
        <View style={styles.grid} testID="moodboards-grid">
          {cards.map((c) => (
            <View key={c.key} style={oneColumn ? styles.cellWide : styles.cell}>
              <MoodboardCard card={c} onPress={() => void openCard(c)} />
            </View>
          ))}
        </View>
      )}
      <MoodboardStartSheet
        visible={sheet}
        onClose={() => setSheet(false)}
        projectId={projectId}
        boards={list.data?.list.board_stubs ?? []}
        offline={offline}
      />
    </PushedScreen>
  );
}

const styles = StyleSheet.create({
  block: { gap: space[8] },
  grid: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space[12], rowGap: space[24] },
  cell: { width: '48%' },
  cellWide: { width: '100%' },
});
