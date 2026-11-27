import type { BoardAiPicture, BoardItem } from '@tatva/contracts';
import { Icon } from '@tatva/icons/native';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { StyleSheet, View, type ImageStyle, type StyleProp, type ViewStyle } from 'react-native';
import { PrivateImage } from '@/components/ai/PrivateImage';
import { Text } from '@/components/Text';
import { boardsApi } from '@/lib/boards';
import { color, size, space } from '@/theme';

/**
 * T2-3b: the concept picture of a board made from a workspace concept (an `ai_design` item). The
 * picture is private: only the board's owner loads it, by its file id from
 * `GET /boards/{id}/ai-pictures` and the owner's short-lived link (`PrivateImage`). Who is looking
 * is said explicitly: the owner's routes wrap their screen in `AiPictureOwner`; everywhere else
 * (a shared board, the owner's "Preview what they'll see") the default is a neutral "Private
 * picture" tile that asks the server for nothing.
 */

export const AI_PICTURE = {
  title: 'Concept picture',
  private: 'Private picture',
  privateBody: 'Only the owner can see it.',
  deleted: 'This picture is no longer available.',
  failed: 'This picture did not load.',
  retry: 'Load again',
} as const;

type Access = 'owner' | 'none';
const AccessContext = createContext<Access>('none');

/** Wraps an owner's board screen, so its AI pictures load (B-02, B-04, B-07). */
export function AiPictureOwner({ children }: { children: ReactNode }) {
  return <AccessContext.Provider value="owner">{children}</AccessContext.Provider>;
}

export function useAiPictureAccess(): Access {
  return useContext(AccessContext);
}

// One read per board, shared by every tile and face; kept for a minute.
const KEEP_MS = 60_000;
const cache = new Map<string, { at: number; promise: Promise<Map<string, BoardAiPicture>> }>();

/** Test only. */
export function clearAiPictures(): void {
  cache.clear();
}

function picturesOf(boardId: string, fresh: boolean): Promise<Map<string, BoardAiPicture>> {
  const hit = cache.get(boardId);
  if (hit && !fresh && Date.now() - hit.at < KEEP_MS) return hit.promise;
  const promise = boardsApi
    .aiPictures(boardId)
    .then((r) => new Map(r.pictures.map((p) => [p.item_id, p])));
  cache.set(boardId, { at: Date.now(), promise });
  promise.catch(() => {
    if (cache.get(boardId)?.promise === promise) cache.delete(boardId);
  });
  return promise;
}

export type AiPictureState =
  | { kind: 'private' }
  | { kind: 'deleted' }
  | { kind: 'loading' }
  | { kind: 'failed'; retry: () => void }
  | { kind: 'ready'; fileId: string };

/** What one `ai_design` item shows for the person looking. */
export function useAiPicture(item: BoardItem): AiPictureState {
  const access = useAiPictureAccess();
  const asks = access === 'owner' && item.kind === 'ai_design' && item.state === 'ok';
  const [attempt, setAttempt] = useState(0);
  const [got, setGot] = useState<{ key: string; picture: BoardAiPicture | null } | 'failed' | null>(
    null,
  );
  const key = `${item.board_id}:${item.id}:${attempt}`;
  useEffect(() => {
    if (!asks) return;
    let live = true;
    picturesOf(item.board_id, attempt > 0).then(
      (map) => live && setGot({ key, picture: map.get(item.id) ?? null }),
      () => live && setGot('failed'),
    );
    return () => {
      live = false;
    };
  }, [asks, item.board_id, item.id, attempt, key]);
  if (item.state !== 'ok') return { kind: 'deleted' };
  if (access !== 'owner') return { kind: 'private' };
  if (got === 'failed')
    return { kind: 'failed', retry: () => (setGot(null), setAttempt((a) => a + 1)) };
  if (!got || got.key !== key) return { kind: 'loading' };
  const p = got.picture;
  if (!p || p.state !== 'ok' || !p.file_id) return { kind: 'deleted' };
  return { kind: 'ready', fileId: p.file_id };
}

/**
 * The picture in a box of the caller's size: the owner's picture (with `imageStyle` placing it,
 * for a crop), else the private, deleted, loading or failed ground. `compact` drops the words on
 * a small box.
 */
export function AiPictureView({
  item,
  style,
  imageStyle,
  compact = false,
}: {
  item: BoardItem;
  style: StyleProp<ViewStyle>;
  imageStyle?: StyleProp<ImageStyle>;
  compact?: boolean;
}) {
  const state = useAiPicture(item);
  if (state.kind === 'ready') {
    return (
      <View style={[styles.box, style]} testID="ai-picture">
        <PrivateImage
          fileId={state.fileId}
          variant="display"
          label={AI_PICTURE.title}
          style={imageStyle ?? StyleSheet.absoluteFill}
          resizeMode="cover"
        />
      </View>
    );
  }
  if (state.kind === 'loading') {
    return <View style={[styles.box, style]} testID="ai-picture-loading" />;
  }
  const words =
    state.kind === 'private'
      ? AI_PICTURE.private
      : state.kind === 'deleted'
        ? AI_PICTURE.deleted
        : AI_PICTURE.failed;
  return (
    <View
      style={[styles.box, styles.centre, style]}
      testID={`ai-picture-${state.kind}`}
      accessible
      accessibilityLabel={state.kind === 'private' ? `${words}. ${AI_PICTURE.privateBody}` : words}
    >
      <Icon
        name={state.kind === 'private' ? 'locked' : 'image-missing'}
        size={size.iconMd}
        color={color.textTertiary}
      />
      {compact ? null : (
        <Text variant="caption" tone="secondary" numberOfLines={2} style={styles.text}>
          {words}
        </Text>
      )}
      {state.kind === 'failed' && !compact ? (
        <Text
          variant="caption"
          tone="link"
          accessibilityRole="button"
          onPress={state.retry}
          testID="ai-picture-retry"
        >
          {AI_PICTURE.retry}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { overflow: 'hidden', backgroundColor: color.bgSunken },
  centre: { alignItems: 'center', justifyContent: 'center', gap: space[4], padding: space[8] },
  text: { textAlign: 'center' },
});
