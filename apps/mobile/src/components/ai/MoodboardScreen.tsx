import { Moodboard, type AiRun, type RoomType } from '@tatva/contracts';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { Divider, Tag } from '@/components/Display';
import { IconButton } from '@/components/IconButton';
import { useToast } from '@/components/Overlays';
import { PushedScreen } from '@/components/PushedScreen';
import { Banner, Skeleton } from '@/components/States';
import { Text } from '@/components/Text';
import { AI_UNDO_MS, aiApi, isTestAnswer, useAiRun, useAiStatus } from '@/lib/ai';
import { useIsOffline } from '@/lib/connection';
import { color, size, space } from '@/theme';
import { AITag } from './AITag';
import { MOODBOARD } from './brief-copy';
import { runErrorText } from './copy';
import { RelatedIdeasRail } from './RelatedIdeasRail';
import { slugName, TEST_ANSWER } from './room-copy';

type Facet = 'colour' | 'material' | 'furniture';

/**
 * AI-06 AI moodboard (TB3.5; prompt 66.6): colours, materials and furniture direction as words and
 * colour values only (OD-09), each with "Swap" (a child run that counts as a use, D-TB-27) and
 * "Remove" (on the phone, with Undo); "Save as board" makes a private board marked Made with AI
 * and replaces this screen with it (D-TB-28).
 */
export function MoodboardScreen({ id, room = null }: { id: string; room?: RoomType | null }) {
  const [runId, setRunId] = useState(id);
  const { load, reload } = useAiRun(runId);
  const { status } = useAiStatus();
  const offline = useIsOffline();
  const toast = useToast();
  const [removed, setRemoved] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [swapFailed, setSwapFailed] = useState(false);
  const undo = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => clearTimeout(undo.current ?? undefined), []);

  const run: AiRun | null = load.k === 'ready' ? load.run : null;
  const parsed = run?.output ? Moodboard.safeParse(run.output) : null;
  const board = parsed?.success ? parsed.data : null;
  const working = load.k === 'loading' || (load.k === 'ready' && load.working);

  async function swap(facet: Facet, index: number) {
    setSwapFailed(false);
    try {
      const child = await aiApi.swapMoodboardItem(runId, { facet, index });
      setRunId(child.id);
    } catch {
      setSwapFailed(true);
    }
  }

  function remove(key: string, name: string) {
    setRemoved((r) => new Set(r).add(key));
    toast(`${MOODBOARD.removed}: ${name}`, {
      label: MOODBOARD.undo,
      onPress: () =>
        setRemoved((r) => {
          const next = new Set(r);
          next.delete(key);
          return next;
        }),
    });
  }

  async function save() {
    setSaving(true);
    setSaveFailed(false);
    try {
      const saved = await aiApi.saveMoodboardAsBoard(runId);
      router.replace(`/boards/${saved.board_id}`);
    } catch {
      setSaveFailed(true);
    } finally {
      setSaving(false);
    }
  }

  const item = (facet: Facet, index: number, name: string, swatch?: string) => {
    const key = `${facet}:${index}`;
    if (removed.has(key)) return null;
    return (
      <View key={key} style={styles.item} testID={`ai-mood-${facet}-${index}`}>
        {swatch ? (
          <View
            style={[styles.swatch, { backgroundColor: swatch }]}
            accessibilityLabel={`${name}, ${swatch}`}
          />
        ) : null}
        <Text variant="label" style={styles.flex}>
          {name}
        </Text>
        <IconButton
          icon="refresh"
          label={`${MOODBOARD.swap} ${name}`}
          disabled={offline}
          onPress={() => void swap(facet, index)}
        />
        <IconButton
          icon="close"
          label={`${MOODBOARD.remove} ${name}`}
          onPress={() => remove(key, name)}
        />
      </View>
    );
  };

  let content: React.ReactNode;
  if (working && !board) {
    content = (
      <View aria-busy testID="ai-mood-generating" style={styles.stack}>
        {MOODBOARD.generating.map((line) => (
          <Text key={line} variant="small" tone="secondary">
            {line}
          </Text>
        ))}
        <Skeleton lines={4} />
      </View>
    );
  } else if (load.k === 'failed' || run?.status === 'failed' || run?.status === 'cancelled') {
    content = (
      <Banner
        tone="danger"
        title={MOODBOARD.failed}
        // MVP-T46: provider down or timed out says so.
        message={runErrorText(run?.error_code) ?? undefined}
        action={
          <Button
            label={MOODBOARD.tryAgain}
            variant="tertiary"
            size="sm"
            fullWidth={false}
            onPress={reload}
          />
        }
      />
    );
  } else if (run?.status === 'blocked_policy') {
    content = <Banner tone="danger" title={MOODBOARD.blocked} />;
  } else if (board) {
    content = (
      <View style={styles.stack} testID="ai-mood-board">
        <View style={styles.tags}>
          <AITag />
          {isTestAnswer(status) ? <Tag label={TEST_ANSWER} /> : null}
        </View>
        <Text variant="small" tone="secondary">
          {MOODBOARD.tag}
        </Text>
        {swapFailed ? <Banner tone="neutral" title={MOODBOARD.swapFailed} /> : null}
        <Text variant="eyebrow" tone="tertiary">
          {MOODBOARD.colour}
        </Text>
        {board.colours.map((c, i) => item('colour', i, c.name, c.hex))}
        <Divider />
        <Text variant="eyebrow" tone="tertiary">
          {MOODBOARD.materials}
        </Text>
        {board.materials.map((m, i) => item('material', i, slugName(m)))}
        <Divider />
        <Text variant="eyebrow" tone="tertiary">
          {MOODBOARD.furniture}
        </Text>
        {board.furniture_direction.map((f, i) => item('furniture', i, slugName(f)))}
        <Divider />
        <Text variant="bodyLg">{board.one_line}</Text>
        <Text variant="caption" tone="tertiary">
          {MOODBOARD.noImages}
        </Text>
        <RelatedIdeasRail room={room} />
      </View>
    );
  }

  const footer = board ? (
    <View style={styles.stack}>
      {saveFailed ? <Banner tone="danger" title={MOODBOARD.saveFailed} /> : null}
      <Button
        label={saving ? MOODBOARD.saving : MOODBOARD.save}
        disabled={saving || offline}
        onPress={() => void save()}
      />
      <Text variant="caption" tone="tertiary">
        {MOODBOARD.saveNote}
      </Text>
    </View>
  ) : undefined;

  return (
    <PushedScreen title={MOODBOARD.appBar} footer={footer}>
      {content}
    </PushedScreen>
  );
}

/** How long "Removed" waits for Undo, as the room reading does. */
export const MOOD_UNDO_MS = AI_UNDO_MS;

/** A colour swatch circle (sheet AI-06 draws 56; the list layout uses 40). */
const SWATCH = 40;

const styles = StyleSheet.create({
  stack: { gap: space[12], paddingTop: space[8] },
  tags: { flexDirection: 'row', gap: space[8] },
  item: { flexDirection: 'row', alignItems: 'center', gap: space[12], minHeight: size.target },
  swatch: {
    width: SWATCH,
    height: SWATCH,
    borderRadius: SWATCH / 2,
    borderWidth: size.hairline,
    borderColor: color.borderControl,
  },
  flex: { flex: 1 },
});
