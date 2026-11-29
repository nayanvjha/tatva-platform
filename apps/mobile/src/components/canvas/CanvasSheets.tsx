import type { CanvasThread, CanvasVersion } from '@tatva/contracts';
import { scene } from '@tatva/core';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { track } from '@/lib/analytics';
import { canvasDocsApi } from '@/lib/canvas/api';
import { color, radius, space } from '@/theme';
import { Button } from '../Button';
import { BottomSheet, Dialog } from '../Overlays';
import { Text } from '../Text';
import { describe } from './SceneView';

/** G-17: the layers sheet: every item top first, with select, lock, bring forward and send back. */
export function LayersSheet({
  visible,
  onClose,
  sc,
  canEdit,
  selected,
  onSelect,
  apply,
}: {
  visible: boolean;
  onClose: () => void;
  sc: Map<string, scene.SceneElement>;
  canEdit: boolean;
  selected: readonly string[];
  onSelect: (id: string) => void;
  apply: (ops: scene.SceneOp[]) => void;
}) {
  const order = [...scene.drawOrder(sc)].reverse();
  return (
    <BottomSheet visible={visible} onClose={onClose} title="Layers">
      <ScrollView>
        {order.length === 0 ? <Text tone="secondary">Nothing on this canvas yet.</Text> : null}
        {order.map((e) => (
          <View key={e.id} style={[styles.row, selected.includes(e.id) && styles.on]}>
            <Pressable
              accessibilityRole="button"
              onPress={() => onSelect(e.id)}
              style={[styles.grow, e.parent_id ? styles.child : null]}
            >
              <Text variant="body" numberOfLines={1}>
                {describe(e)}
                {e.locked ? ' · locked' : ''}
              </Text>
            </Pressable>
            {canEdit ? (
              <>
                <Button
                  size="sm"
                  variant="tertiary"
                  fullWidth={false}
                  label={e.locked ? 'Unlock' : 'Lock'}
                  onPress={() => apply([{ op: 'update', id: e.id, fields: { locked: !e.locked } }])}
                />
                <Button
                  size="sm"
                  variant="tertiary"
                  fullWidth={false}
                  label="Up"
                  accessibilityLabel="Bring forward"
                  onPress={() => {
                    const z = scene.zFor(sc, e.id, 'forward');
                    if (z !== null) apply([{ op: 'reorder', id: e.id, z }]);
                  }}
                />
                <Button
                  size="sm"
                  variant="tertiary"
                  fullWidth={false}
                  label="Down"
                  accessibilityLabel="Send backward"
                  onPress={() => {
                    const z = scene.zFor(sc, e.id, 'backward');
                    if (z !== null) apply([{ op: 'reorder', id: e.id, z }]);
                  }}
                />
              </>
            ) : null}
          </View>
        ))}
      </ScrollView>
    </BottomSheet>
  );
}

/** G-17: the comments sheet: open threads first, replies, resolve and reopen, a new comment. */
export function CommentsSheet({
  visible,
  onClose,
  docId,
  canComment,
  at,
}: {
  visible: boolean;
  onClose: () => void;
  docId: string;
  canComment: boolean;
  at: { x: number; y: number };
}) {
  const [threads, setThreads] = useState<CanvasThread[] | null>(null);
  const [tick, setTick] = useState(0);
  const [draft, setDraft] = useState('');
  const [note, setNote] = useState('');
  useEffect(() => {
    if (!visible) return;
    let live = true;
    void canvasDocsApi
      .threads(docId)
      .then((r) => live && setThreads(r.data))
      .catch(() => live && setThreads([]));
    return () => {
      live = false;
    };
  }, [visible, docId, tick]);
  const done = (ok: boolean, words: string) => {
    setNote(ok ? words : 'That did not go through. Try again.');
    if (ok) setTick((n) => n + 1);
  };
  return (
    <BottomSheet visible={visible} onClose={onClose} title="Comments">
      <ScrollView>
        {canComment ? (
          <View style={styles.form}>
            <TextInput
              accessibilityLabel="New comment"
              value={draft}
              onChangeText={setDraft}
              maxLength={2000}
              placeholder="Add a comment on this spot"
              style={styles.input}
              multiline
            />
            <Button
              size="sm"
              label="Post"
              disabled={!draft.trim()}
              onPress={() =>
                void canvasDocsApi
                  .createThread(
                    docId,
                    { kind: 'point', x: Math.round(at.x), y: Math.round(at.y) },
                    draft.trim(),
                  )
                  .then(() => {
                    setDraft('');
                    track('canvas_comment_added', { kind: 'thread' });
                    done(true, 'Comment added.');
                  })
                  .catch(() => done(false, ''))
              }
            />
          </View>
        ) : null}
        {threads === null ? <Text tone="secondary">Loading</Text> : null}
        {threads?.length === 0 ? <Text tone="secondary">No comments yet.</Text> : null}
        {(threads ?? []).map((t) => (
          <Thread key={t.id} t={t} canComment={canComment} done={done} />
        ))}
        <Text variant="caption" accessibilityLiveRegion="polite">
          {note}
        </Text>
      </ScrollView>
    </BottomSheet>
  );
}

function Thread({
  t,
  canComment,
  done,
}: {
  t: CanvasThread;
  canComment: boolean;
  done: (ok: boolean, words: string) => void;
}) {
  const [reply, setReply] = useState('');
  return (
    <View style={styles.thread}>
      {t.resolved_at ? (
        <Text variant="caption" tone="secondary">
          Resolved
        </Text>
      ) : null}
      {t.orphaned ? (
        <Text variant="caption" tone="secondary">
          The item was removed
        </Text>
      ) : null}
      {t.comments.map((cm) => (
        <Text key={cm.id} variant="body">
          <Text variant="body" style={styles.bold}>
            {cm.author_name ?? 'Former member'}
          </Text>{' '}
          {cm.body ?? 'Comment removed'}
        </Text>
      ))}
      {canComment ? (
        <View style={styles.form}>
          <TextInput
            accessibilityLabel="Reply"
            value={reply}
            onChangeText={setReply}
            maxLength={2000}
            placeholder="Reply"
            style={styles.input}
          />
          <Button
            size="sm"
            variant="secondary"
            fullWidth={false}
            label="Reply"
            disabled={!reply.trim()}
            onPress={() =>
              void canvasDocsApi
                .reply(t.id, reply.trim())
                .then(() => {
                  setReply('');
                  track('canvas_comment_added', { kind: 'reply' });
                  done(true, 'Reply added.');
                })
                .catch(() => done(false, ''))
            }
          />
          <Button
            size="sm"
            variant="tertiary"
            fullWidth={false}
            label={t.resolved_at ? 'Reopen' : 'Resolve'}
            onPress={() =>
              void canvasDocsApi
                .resolve(t.id, !t.resolved_at)
                .then(() => done(true, t.resolved_at ? 'Reopened.' : 'Resolved.'))
                .catch(() => done(false, ''))
            }
          />
        </View>
      ) : null}
    </View>
  );
}

/** The same confirm words as the web (`VersionsPanel.tsx`). */
export const RESTORE_WORDS =
  'The canvas will look as it did then. This is saved as a new version, so nothing is lost.';

/** G-17: the versions sheet: read-only list; editors restore after the same confirm as the web. */
export function VersionsSheet({
  visible,
  onClose,
  docId,
  canEdit,
  onRestored,
}: {
  visible: boolean;
  onClose: () => void;
  docId: string;
  canEdit: boolean;
  onRestored: () => void;
}) {
  const [items, setItems] = useState<CanvasVersion[] | null>(null);
  const [confirm, setConfirm] = useState<CanvasVersion | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!visible) return;
    let live = true;
    void canvasDocsApi
      .versions(docId)
      .then((r) => live && setItems(r.data))
      .catch(() => live && setItems([]));
    return () => {
      live = false;
    };
  }, [visible, docId]);
  return (
    <BottomSheet visible={visible} onClose={onClose} title="Versions">
      <ScrollView>
        {items === null ? <Text tone="secondary">Loading</Text> : null}
        {items?.length === 0 ? (
          <Text tone="secondary">No saved versions yet. Save one on the web.</Text>
        ) : null}
        {(items ?? []).map((v) => (
          <View key={v.number} style={styles.row}>
            <View style={styles.grow}>
              <Text variant="body">{v.label ?? `Version ${v.number}`}</Text>
              <Text variant="caption" tone="secondary">
                {v.element_count} items{v.made_by_name ? ` · ${v.made_by_name}` : ''}
              </Text>
            </View>
            {canEdit ? (
              <Button
                size="sm"
                variant="secondary"
                fullWidth={false}
                label="Restore"
                onPress={() => setConfirm(v)}
              />
            ) : null}
          </View>
        ))}
      </ScrollView>
      <Dialog
        visible={!!confirm}
        title={`Restore ${confirm?.label ?? `version ${confirm?.number ?? ''}`}?`}
        body={RESTORE_WORDS}
        confirmLabel="Restore"
        submitting={busy}
        submittingLabel="Restoring"
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          if (!confirm) return;
          setBusy(true);
          void canvasDocsApi
            .restore(docId, confirm.number)
            .then(() => {
              setConfirm(null);
              onRestored();
              onClose();
            })
            .finally(() => setBusy(false));
        }}
      />
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[8],
    paddingVertical: space[8],
    minHeight: 44,
  },
  on: { backgroundColor: color.surfaceSelected },
  grow: { flex: 1 },
  child: { paddingLeft: space[16] },
  form: { gap: space[8], paddingVertical: space[8] },
  input: {
    minHeight: 44,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: color.borderControl,
    borderRadius: radius.float,
    padding: space[8],
    color: color.textPrimary,
  },
  thread: {
    gap: space[4],
    paddingVertical: space[8],
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: color.borderSubtle,
  },
  bold: { fontWeight: '600' },
});
