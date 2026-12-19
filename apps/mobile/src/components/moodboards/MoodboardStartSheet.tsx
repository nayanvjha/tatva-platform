import type { MoodboardBoardStub } from '@tatva/contracts';
import * as Crypto from 'expo-crypto';
import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { canvasDocsApi } from '@/lib/canvas/api';
import { useLoad } from '@/lib/design';
import { messageFor } from '@/lib/errors';
import { moodboardsApi } from '@/lib/moodboards';
import { spineApi } from '@/lib/project-spine';
import { space } from '@/theme';
import { Button } from '../Button';
import { Radio } from '../Choice';
import { BottomSheet } from '../Overlays';
import { CreateTile } from '../smc/SmcParts';
import { Banner, Skeleton } from '../States';
import { Text } from '../Text';
import { MOODBOARD } from './copy';

type Step = 'start' | 'project' | 'board';

/**
 * MB-01 SCR-20, "New moodboard": where it will be saved (one of the member's projects they may edit,
 * W0.03: every moodboard belongs to a home project), then Blank or From a board. "From a template"
 * (MB-02) and "With Tatva AI" (MB-08) join here when they ship; until then they are absent, never
 * greyed. Offline, nothing can be started.
 */
export function MoodboardStartSheet({
  visible,
  onClose,
  projectId,
  boards,
  offline,
}: {
  visible: boolean;
  onClose: () => void;
  /** The project the sheet was opened from; else the member's first project they may edit. */
  projectId: string | null;
  /** The member's boards that are not moodboards yet (from the list). */
  boards: readonly MoodboardBoardStub[];
  offline: boolean;
}) {
  const projects = useLoad(() => spineApi.projects(), 'moodboard-projects');
  const mine = (projects.data?.data ?? []).filter(
    (p) => !p.invite_id && (p.role === 'owner' || p.role === 'editor'),
  );
  const [picked, setPicked] = useState<string | null>(projectId);
  const [step, setStep] = useState<Step>('start');
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [skipped, setSkipped] = useState<{ id: string; n: number } | null>(null);
  // One key until a moodboard is made, so a second try after a lost answer never makes two.
  const key = useRef<string | null>(null);

  // Closing forgets the step and any message, so the next open starts at the top.
  const close = () => {
    setStep('start');
    setProblem(null);
    setSkipped(null);
    onClose();
  };

  const project = mine.find((p) => p.id === picked) ?? mine[0] ?? null;
  const open = (id: string) => {
    close();
    router.push({ pathname: '/canvases/[id]', params: { id } });
  };

  const blank = async () => {
    if (!project || busy) return;
    setBusy('blank');
    setProblem(null);
    try {
      key.current ??= Crypto.randomUUID();
      const d = await canvasDocsApi.create(MOODBOARD.untitled, project.id, key.current);
      key.current = null;
      open(d.id);
    } catch (e) {
      setProblem(messageFor(e));
    } finally {
      setBusy(null);
    }
  };

  const fromBoard = async (boardId: string) => {
    if (busy) return;
    setBusy(boardId);
    setProblem(null);
    try {
      const r = await moodboardsApi.fromBoard(boardId);
      if (r.skipped.length) setSkipped({ id: r.document_id, n: r.skipped.length });
      else open(r.document_id);
    } catch (e) {
      setProblem(messageFor(e));
    } finally {
      setBusy(null);
    }
  };

  const loading = !projects.data && !projects.error;
  return (
    <BottomSheet
      visible={visible}
      onClose={close}
      title={step === 'board' ? MOODBOARD.chooseBoard : MOODBOARD.newTitle}
      tabletPanel
    >
      <View style={styles.body} testID="moodboard-start">
        {offline ? <Banner tone="neutral" title={MOODBOARD.offlineCreate} /> : null}
        {problem ? <Banner tone="danger" title={problem} /> : null}
        {skipped ? (
          <View style={styles.body}>
            <Banner tone="neutral" title={MOODBOARD.skipped(skipped.n)} />
            <Text variant="small" tone="secondary">
              {MOODBOARD.skippedWhy}
            </Text>
            <Button label={MOODBOARD.newTitle} onPress={() => open(skipped.id)} />
          </View>
        ) : step === 'board' ? (
          <View style={styles.body}>
            {boards.length === 0 ? (
              <Text variant="body" tone="secondary">
                {MOODBOARD.noBoards}
              </Text>
            ) : (
              boards.map((b) => (
                <CreateTile
                  key={b.board_id}
                  icon="dashboard"
                  label={busy === b.board_id ? MOODBOARD.preparing : b.title}
                  line={MOODBOARD.items(b.item_count)}
                  onPress={() => void fromBoard(b.board_id)}
                />
              ))
            )}
            <Button label={MOODBOARD.back} variant="secondary" onPress={() => setStep('start')} />
          </View>
        ) : step === 'project' ? (
          <View accessibilityRole="radiogroup" accessibilityLabel={MOODBOARD.chooseProject}>
            {mine.map((p) => (
              <Radio
                key={p.id}
                label={p.name}
                selected={p.id === project?.id}
                onSelect={() => {
                  setPicked(p.id);
                  setStep('start');
                }}
              />
            ))}
          </View>
        ) : loading ? (
          <Skeleton preset="row" />
        ) : !project ? (
          <View style={styles.body}>
            <Text variant="body" tone="secondary">
              {MOODBOARD.noProject}
            </Text>
            <Button
              label={MOODBOARD.startProject}
              variant="secondary"
              onPress={() => {
                close();
                router.push('/projects');
              }}
            />
          </View>
        ) : (
          <>
            <View style={styles.saving}>
              <Text variant="small" tone="secondary" style={styles.flex} numberOfLines={1}>
                {MOODBOARD.savingTo(project.name)}
              </Text>
              {mine.length > 1 ? (
                <Button
                  label={MOODBOARD.change}
                  variant="tertiary"
                  onPress={() => setStep('project')}
                />
              ) : null}
            </View>
            <View
              style={offline ? styles.off : undefined}
              pointerEvents={offline ? 'none' : 'auto'}
            >
              <View style={styles.body}>
                <CreateTile
                  icon="add"
                  label={busy === 'blank' ? MOODBOARD.making : MOODBOARD.blank}
                  line={MOODBOARD.blankLine}
                  onPress={() => void blank()}
                />
                <CreateTile
                  icon="dashboard"
                  label={MOODBOARD.fromBoard}
                  line={MOODBOARD.fromBoardLine}
                  onPress={() => setStep('board')}
                />
              </View>
            </View>
            <Text variant="caption" tone="secondary">
              {MOODBOARD.helper}
            </Text>
          </>
        )}
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: space[12] },
  saving: { flexDirection: 'row', alignItems: 'center', gap: space[8] },
  flex: { flex: 1 },
  off: { opacity: 0.5 },
});
