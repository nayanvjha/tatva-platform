import type { BoardCard as BoardCardData } from '@tatva/contracts';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { Card } from '@/components/Display';
import { Text } from '@/components/Text';
import { BoardCard } from '@/components/canvas/BoardCard';
import { ROOM_LABEL } from '@tatva/core';
import { coverOf, loadBoardList, useAppFlags } from '@/lib/boards';
import { P10_COPY } from '@/lib/dashboard';
import { space } from '@/theme';

type Load =
  { kind: 'loading' } | { kind: 'ready'; board: BoardCardData | null } | { kind: 'failed' };

/**
 * P-10 "Your purchases and boards" (prompt 70.3, A1): the most recently edited board with at least
 * one item, opening B-02, and "All boards" to Canvas. The most recent open order joins with A7;
 * until then the block holds the board only and keeps its drawn title (D-A1-15). Absent while
 * `features.boards` is off, while it loads, and when there is no such board.
 */
export type ProBoardLoad = Load;

/** Loads the board for the block; `null` while `features.boards` is off. */
export function useProBoard(refreshKey = 0): { load: ProBoardLoad | null; retry: () => void } {
  const flags = useAppFlags();
  const [attempt, setAttempt] = useState(0);
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  useEffect(() => {
    if (!flags.boards) return;
    let active = true;
    loadBoardList().then(
      (list) => {
        if (!active) return;
        // B-01 order is most recently edited first, so the first board with items is the one.
        setLoad({ kind: 'ready', board: list.value.data.find((b) => b.item_count > 0) ?? null });
      },
      () => active && setLoad({ kind: 'failed' }),
    );
    return () => {
      active = false;
    };
  }, [flags.boards, attempt, refreshKey]);
  return { load: flags.boards ? load : null, retry: () => setAttempt((a) => a + 1) };
}

/** Whether the block draws anything: not while off or loading, nor with no board to show. */
export function proBoardShown(load: ProBoardLoad | null): boolean {
  return !!load && load.kind !== 'loading' && !(load.kind === 'ready' && !load.board);
}

export function ProBoardsBlock({ load, onRetry }: { load: ProBoardLoad; onRetry: () => void }) {
  if (!proBoardShown(load)) return null;
  const board = load.kind === 'ready' ? load.board : null;
  return (
    <Card style={styles.block}>
      <Text variant="title3" accessibilityRole="header">
        {P10_COPY.purchasesTitle}
      </Text>
      {!board ? (
        <View style={styles.failed} accessibilityRole="alert">
          <Text variant="small" style={styles.flex}>
            {P10_COPY.boardsFailed}
          </Text>
          <Button
            label={P10_COPY.tryAgain}
            variant="tertiary"
            size="sm"
            fullWidth={false}
            onPress={onRetry}
          />
        </View>
      ) : (
        <BoardCard
          variant="row"
          opens
          name={board.name}
          itemCount={board.item_count}
          roomLabel={board.room_type ? ROOM_LABEL[board.room_type] : null}
          cover={coverOf(board)}
          thumbs={board.thumbs.map((t) => t.url)}
          shared={board.tag === 'shared'}
          madeWithAi={board.tag === 'made_with_ai'}
          onPress={() => router.push(`/boards/${board.id}`)}
        />
      )}
      <View style={styles.start}>
        <Button
          label={P10_COPY.seeBoards}
          variant="tertiary"
          size="sm"
          fullWidth={false}
          onPress={() => router.navigate('/canvas')}
        />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  block: { gap: space[12] },
  failed: { flexDirection: 'row', alignItems: 'center', gap: space[8] },
  flex: { flex: 1 },
  start: { alignSelf: 'flex-start' },
});
