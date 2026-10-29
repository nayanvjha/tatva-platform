import type {
  AiRunSummary,
  BoardCard as BoardCardData,
  ConversationSummary,
  HomeContinue,
} from '@tatva/contracts';
import { isAiGenerating, orderContinueRows, ROOM_LABEL, type ContinueRow } from '@tatva/core';
import { router } from 'expo-router';
import { Wand } from 'lucide-react-native';
import { Pressable, StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { Divider } from '@/components/Display';
import { Text } from '@/components/Text';
import { CAPABILITY_NAME } from '@/components/ai/copy';
import { AITag } from '@/components/ai/AITag';
import { BoardCard } from '@/components/canvas/BoardCard';
import { H11 } from '@/components/messaging/copy';
import { ConversationRow } from '@/components/messaging/ConversationRow';
import { openConversation } from '@/components/messaging/InboxScreen';
import { coverOf } from '@/lib/boards';
import { formatDay } from '@/lib/dates';
import { color, radius, size, space } from '@/theme';

type Item =
  | { kind: 'conversation'; value: ConversationSummary }
  | { kind: 'board'; value: BoardCardData }
  | { kind: 'ai_design'; value: AiRunSummary };

type Source = 'conversations' | 'boards' | 'ai_designs';

/**
 * H-11 rows (prompt 70.2, D-A1-03): every source of `GET /home/continue` as one list, needs-you
 * first, then the most recent, at most four rows and two conversations (`orderContinueRows`). A
 * source that failed leaves one line with "Try again" in its place; the rest still render.
 */
export function continueRows(data: HomeContinue): {
  rows: ContinueRow<Item>[];
  failed: Source[];
} {
  const rows: ContinueRow<Item>[] = [];
  const failed: Source[] = [];
  if (data.conversations.status === 'ok')
    for (const c of data.conversations.items)
      rows.push({
        kind: 'conversation',
        at: c.last_message_at ?? c.created_at,
        needsYou: c.unread_count > 0,
        item: { kind: 'conversation', value: c },
      });
  else failed.push('conversations');
  if (data.boards.status === 'ok')
    for (const b of data.boards.items)
      rows.push({
        kind: 'board',
        at: b.last_edited_at,
        needsYou: false,
        item: { kind: 'board', value: b },
      });
  else if (data.boards.status === 'failed') failed.push('boards');
  if (data.ai_designs.status === 'ok')
    for (const r of data.ai_designs.items)
      rows.push({
        kind: 'ai_design',
        at: r.created_at,
        needsYou: isAiGenerating(r.status) || r.status === 'failed',
        item: { kind: 'ai_design', value: r },
      });
  else if (data.ai_designs.status === 'failed') failed.push('ai_designs');
  return { rows: orderContinueRows(rows), failed };
}

/** Done and partial runs open in AI-10; a run still generating or failed opens AI-01 (D-A1-11). */
function openAiDesign(run: AiRunSummary) {
  if (run.status === 'done' || run.status === 'partial')
    router.push({ pathname: '/ai/history', params: { focus: run.id } });
  else router.push('/ai');
}

function AiDesignRow({ run }: { run: AiRunSummary }) {
  const title = CAPABILITY_NAME[run.capability].title;
  const line = isAiGenerating(run.status)
    ? H11.aiGenerating
    : run.status === 'failed'
      ? H11.aiFailed
      : H11.aiSaved(formatDay(run.created_at));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title}, made with AI, ${line}`}
      onPress={() => openAiDesign(run)}
      style={({ pressed }) => [styles.aiRow, pressed && styles.pressed]}
    >
      <View style={styles.aiThumb}>
        <Wand
          size={size.iconMd}
          strokeWidth={size.iconStroke}
          absoluteStrokeWidth
          color={color.textTertiary}
        />
      </View>
      <View style={styles.aiText}>
        <View style={styles.aiTitle}>
          <Text variant="label" numberOfLines={1} style={styles.flex}>
            {title}
          </Text>
          {/* Neutral tag on every AI row, never red for a failure (H-11 "AI generation failed"). */}
          <AITag />
        </View>
        <Text variant="caption" tone="secondary" numberOfLines={1}>
          {line}
        </Text>
      </View>
    </Pressable>
  );
}

function Row({ item }: { item: Item }) {
  switch (item.kind) {
    case 'conversation':
      return (
        <ConversationRow
          conversation={item.value}
          onPress={() => openConversation(item.value, 'H-11')}
        />
      );
    case 'board': {
      const b = item.value;
      return (
        <View style={styles.boardRow}>
          <BoardCard
            variant="row"
            name={b.name}
            itemCount={b.item_count}
            roomLabel={b.room_type ? ROOM_LABEL[b.room_type] : null}
            cover={coverOf(b)}
            thumbs={b.thumbs.map((t) => t.url)}
            shared={b.tag === 'shared'}
            madeWithAi={b.tag === 'made_with_ai'}
            opens
            onPress={() => router.push(`/boards/${b.id}`)}
          />
        </View>
      );
    }
    case 'ai_design':
      return <AiDesignRow run={item.value} />;
  }
}

function FailedLine({ source, onRetry }: { source: Source; onRetry?: () => void }) {
  return (
    <View style={styles.failed} accessibilityRole="alert">
      <Text variant="small" style={styles.flex}>
        {H11.sourceFailed[source]}
      </Text>
      {onRetry ? (
        <Button
          label={H11.tryAgain}
          variant="tertiary"
          size="sm"
          fullWidth={false}
          onPress={onRetry}
        />
      ) : null}
    </View>
  );
}

/** The list itself: failed-source lines first, then the ordered rows, divided like M-01. */
export function ContinueList({ data, onRetry }: { data: HomeContinue; onRetry?: () => void }) {
  const { rows, failed } = continueRows(data);
  return (
    <View style={styles.list} accessibilityRole="list" accessibilityLabel={H11.title}>
      {failed.map((source) => (
        <View key={source}>
          <FailedLine source={source} onRetry={onRetry} />
          <Divider />
        </View>
      ))}
      {rows.map((r) => (
        <View key={`${r.kind}:${r.item.value.id}`}>
          <Row item={r.item} />
          <Divider />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  list: {
    marginHorizontal: -size.gutter,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: color.borderSubtle,
  },
  flex: { flex: 1 },
  pressed: { backgroundColor: color.bgSubtle },
  boardRow: { paddingHorizontal: size.gutter, paddingVertical: space[8] },
  aiRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[12],
    minHeight: space[56] + space[16],
    paddingHorizontal: size.gutter,
    paddingVertical: space[8],
  },
  aiThumb: {
    width: space[56],
    height: space[56],
    borderRadius: radius.tile,
    backgroundColor: color.bgSunken,
    alignItems: 'center',
    justifyContent: 'center',
  },
  aiText: { flex: 1, minWidth: 0, gap: space[2] },
  aiTitle: { flexDirection: 'row', alignItems: 'center', gap: space[8] },
  failed: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[8],
    paddingHorizontal: size.gutter,
    paddingVertical: space[12],
  },
});
