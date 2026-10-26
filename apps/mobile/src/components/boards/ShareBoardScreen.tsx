import type { BoardDetail, ConversationSummary, Share } from '@tatva/contracts';
import { IdempotencyKeys } from '@tatva/core';
import { router } from 'expo-router';
import { Link2 } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useAuth } from '@/lib/auth';
import { boardProblemOf, boardsApi, forgetBoard, loadBoard, shareTargetLine } from '@/lib/boards';
import { inboxApi } from '@/lib/inbox';
import { space } from '@/theme';
import { Button } from '../Button';
import { Radio } from '../Choice';
import { useToast } from '../Overlays';
import { PushedScreen } from '../PushedScreen';
import { Banner, ErrorState, Skeleton, useOffline } from '../States';
import { Text } from '../Text';
import { TextField } from '../TextField';
import { BOARDS } from './copy';
import { useScreenViewed } from '@/lib/analytics';

const RECENT = 5;
const MESSAGE_MAX = 300;

/** The counterpart's name as M-01 shows it. */
export function nameOf(c: ConversationSummary): string {
  if (c.counterpart.is_former_member) return 'Former member';
  return c.counterpart.kind === 'professional'
    ? c.counterpart.display_name
    : (c.counterpart.name ?? 'Former member');
}

/** Why this conversation cannot take the board right now, or null (core `boardShareRefusal`). */
export function refusalOf(c: ConversationSummary, side: 'homeowner' | 'professional') {
  if (c.status === 'declined' || c.status === 'closed') return 'closed';
  if (!c.can_send) return c.read_only_reason === 'blocked' ? 'blocked' : 'counterpart_unavailable';
  if (c.status === 'new' && side === 'professional') return 'awaiting_reply';
  return null;
}

/**
 * B-05 Share a board (prompt 61.4, OD-12 subset): five recent conversations of the active role
 * plus search, one selected at a time, an optional message, and "Send board". A conversation
 * that cannot take the board says why and cannot be chosen; one already holding the board offers
 * "Stop sharing here". The view-only link section is drawn disabled with the counsel placeholder:
 * links are not built in MB-3.
 */
export function ShareBoardScreen({ id }: { id: string }) {
  useScreenViewed('B-05');
  const { state } = useAuth();
  const side = state.kind === 'signed_in' ? state.me.active_role : null;
  const offline = useOffline();
  const toast = useToast();
  const keys = useRef(new IdempotencyKeys());
  const [board, setBoard] = useState<BoardDetail | null>(null);
  const [conversations, setConversations] = useState<ConversationSummary[] | null>(null);
  const [shares, setShares] = useState<Share[]>([]);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState('');
  const [all, setAll] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    Promise.all([loadBoard(id), inboxApi.list('all', null, 50), boardsApi.shares(id)]).then(
      ([b, list, s]) => {
        setBoard(b.value);
        setConversations(list.data);
        setShares(s.data);
      },
      () => setFailed(true),
    );
  }, [id]);
  useEffect(load, [load]);

  if (failed) {
    return (
      <PushedScreen title={BOARDS.share}>
        <ErrorState
          title={BOARDS.openFailedTitle}
          message={BOARDS.openFailedBody}
          onRetry={() => {
            setFailed(false);
            load();
          }}
        />
      </PushedScreen>
    );
  }
  if (!board || !conversations || !side) {
    return (
      <PushedScreen title={BOARDS.share}>
        <View testID="share-loading">
          <Skeleton preset="row" />
          <Skeleton preset="row" />
          <Skeleton preset="row" />
        </View>
      </PushedScreen>
    );
  }

  const sharedIn = new Map(shares.map((s) => [s.conversation_id, s]));
  const q = query.trim().toLowerCase();
  const matching = conversations.filter((c) => !q || nameOf(c).toLowerCase().includes(q));
  const shown = all || q ? matching : matching.slice(0, RECENT);
  const chosen = conversations.find((c) => c.id === selected) ?? null;

  const send = () => {
    if (!chosen || sending || offline) return;
    const action = `share:${chosen.id}`;
    setSending(true);
    setError(null);
    boardsApi
      .share(
        id,
        {
          kind: 'conversation',
          conversation_id: chosen.id,
          ...(message.trim() ? { message: message.trim() } : {}),
        },
        keys.current.keyFor(action),
      )
      .then(
        () => {
          keys.current.release(action);
          setSending(false);
          forgetBoard(id);
          toast(BOARDS.sharedWith(nameOf(chosen)));
          router.back();
        },
        (err: unknown) => {
          setSending(false);
          const p = boardProblemOf(err);
          setError(p.kind === 'share_target' ? BOARDS.targetClosed : BOARDS.sendFailed);
          if (p.kind === 'share_target') setSelected(null);
        },
      );
  };

  const stop = (share: Share) => {
    boardsApi.stopSharing(id, share.id).then(
      () => {
        forgetBoard(id);
        setShares((s) => s.filter((x) => x.id !== share.id));
        toast(BOARDS.stoppedSharing);
      },
      () => setError(BOARDS.sendFailed),
    );
  };

  const status = shares.length > 0 ? BOARDS.statusShared(shares.length) : BOARDS.statusPrivate;

  return (
    <PushedScreen
      title={BOARDS.shareTitle(board.name)}
      footerEdge
      footer={
        chosen ? (
          <Button
            label={BOARDS.sendBoard}
            loadingLabel={BOARDS.sending}
            loading={sending}
            disabled={offline}
            reason={offline ? BOARDS.shareOffline : undefined}
            onPress={send}
          />
        ) : undefined
      }
    >
      <View style={styles.body}>
        <Text variant="small" tone="secondary">
          {status}
        </Text>
        {offline ? <Banner tone="warning" title={BOARDS.shareOffline} /> : null}
        {error ? <Banner tone="danger" title={error} /> : null}
        <View style={styles.section}>
          <Text variant="eyebrow" tone="tertiary" accessibilityRole="header">
            {BOARDS.sendTo}
          </Text>
          <Text variant="small" tone="secondary">
            {BOARDS.sendBody}
          </Text>
          {conversations.length === 0 ? (
            <View style={styles.section}>
              <Text variant="body">{BOARDS.noConversations}</Text>
              <Button
                label={BOARDS.findPros}
                variant="tertiary"
                fullWidth={false}
                onPress={() => router.push('/discover/results')}
              />
            </View>
          ) : (
            <>
              <TextField
                label={BOARDS.searchConversations}
                value={query}
                onChangeText={setQuery}
                maxLength={60}
              />
              <View accessibilityRole="radiogroup" style={styles.section}>
                {shown.map((c) => {
                  const share = sharedIn.get(c.id);
                  const refusal = share ? null : refusalOf(c, side);
                  return (
                    <View key={c.id} style={styles.row}>
                      <Radio
                        label={nameOf(c)}
                        description={
                          share
                            ? BOARDS.alreadyShared
                            : refusal
                              ? shareTargetLine(refusal)
                              : undefined
                        }
                        selected={selected === c.id}
                        disabled={!!share || !!refusal || offline}
                        reason={refusal ? shareTargetLine(refusal) : undefined}
                        onSelect={() => setSelected(c.id)}
                      />
                      {share ? (
                        <Button
                          label={BOARDS.stopSharing}
                          variant="tertiary"
                          size="sm"
                          fullWidth={false}
                          disabled={offline}
                          onPress={() => stop(share)}
                        />
                      ) : null}
                    </View>
                  );
                })}
              </View>
              {!all && !q && matching.length > RECENT ? (
                <Button
                  label={BOARDS.showAll}
                  variant="tertiary"
                  fullWidth={false}
                  onPress={() => setAll(true)}
                />
              ) : null}
              {chosen ? (
                <TextField
                  label={BOARDS.message}
                  placeholder={BOARDS.messagePlaceholder}
                  value={message}
                  onChangeText={setMessage}
                  multiline
                  maxLength={MESSAGE_MAX}
                  showCounter
                />
              ) : null}
            </>
          )}
        </View>
        <View style={styles.section} accessibilityState={{ disabled: true }}>
          <Text variant="eyebrow" tone="tertiary" accessibilityRole="header">
            {BOARDS.linkTitle}
          </Text>
          <Text variant="small" tone="secondary">
            {BOARDS.linkBody}
          </Text>
          <Button
            label={BOARDS.linkCreate}
            icon={Link2}
            variant="secondary"
            disabled
            reason={BOARDS.linkUnavailable}
            onPress={() => undefined}
          />
          <Text variant="caption" tone="tertiary">
            {BOARDS.linkCounsel}
          </Text>
        </View>
      </View>
    </PushedScreen>
  );
}

const styles = StyleSheet.create({
  body: { gap: space[24] },
  section: { gap: space[12] },
  row: { gap: space[4] },
});
