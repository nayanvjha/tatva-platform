import type { BoardDetail, ConversationSummary, Share } from '@tatva/contracts';
import { IdempotencyKeys, shortPersonName } from '@tatva/core';
import { router } from 'expo-router';
import { CircleSlash, Eye } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useAuth } from '@/lib/auth';
import {
  boardProblemOf,
  boardsApi,
  forgetBoard,
  isSignedOut,
  loadBoard,
  noteSharedWith,
  shareTargetLine,
} from '@/lib/boards';
import { inboxApi } from '@/lib/inbox';
import { signInFlow } from '@/lib/sign-in-flow';
import { color, size, space } from '@/theme';
import { Button } from '../Button';
import { Radio } from '../Choice';
import { Avatar, ListRow, StatusPill, Tag } from '../Display';
import { BottomSheet, Dialog, useToast } from '../Overlays';
import { PushedScreen } from '../PushedScreen';
import { Banner, ErrorState, Skeleton, useOffline } from '../States';
import { Text } from '../Text';
import { TextField } from '../TextField';
import { useSignedOutReturn } from './BoardNotices';
import { BOARDS } from './copy';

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

/** The row's second line: the professional's category, then the last message (B-05 frames). */
function lineOf(c: ConversationSummary): string | undefined {
  const parts = [c.category?.name, c.last_message?.snippet].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : undefined;
}

type Problem = 'send' | 'closed' | 'stop' | null;

/**
 * B-05 Share a board (prompt 61.4, OD-12 subset, tatva-boards B-05 frames): the status line,
 * then "Send to a conversation": conversations that already hold the board first (Tag "Shared"
 * and a danger "Stop sharing here", which asks first), then the most recent, five in all; "Show
 * all conversations" opens "Choose a conversation" with search and the count. Each row has the
 * avatar, the category or last message, and a single-select radio; a declined or closed
 * conversation shows its pill and "You can't send to this conversation", and one where someone
 * blocked someone is left out (who blocked whom is never shown). One chosen: the optional
 * message and "Send board"; sent, M-02 opens on the card. "What they'll see" (open on a first
 * share, one line with "More" after) and "Preview what they'll see" (B-06 preview). The
 * view-only link section is not drawn while link sharing waits for OD-12 (A3-D4).
 */
export function ShareBoardScreen({ id }: { id: string }) {
  const { state } = useAuth();
  const me = state.kind === 'signed_in' ? state.me : null;
  const side = me?.active_role ?? null;
  const offline = useOffline();
  const toast = useToast();
  const signedOut = useSignedOutReturn();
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
  const [problem, setProblem] = useState<Problem>(null);
  const [closedNow, setClosedNow] = useState<Set<string>>(new Set());
  const [stopping, setStopping] = useState<{ share: Share; name: string } | null>(null);
  const [stopBusy, setStopBusy] = useState(false);
  const [seeMore, setSeeMore] = useState(false);

  const load = useCallback(() => {
    Promise.all([loadBoard(id), inboxApi.list('all', null, 50), boardsApi.shares(id)]).then(
      ([b, list, s]) => {
        setBoard(b.value);
        setConversations(list.data);
        setShares(s.data);
      },
      (err: unknown) => {
        if (isSignedOut(err)) signedOut(BOARDS.signedOutShare(BOARDS.thisBoard), `/boards/${id}`);
        else setFailed(true);
      },
    );
  }, [id, signedOut]);
  useEffect(() => {
    if (state.kind === 'signed_out') {
      // Opened without a session (B-05 "Signed out, return"): sign in, then back to the board.
      signInFlow.startGated(BOARDS.signedOutShare(BOARDS.thisBoard), `/boards/${id}`);
      router.replace('/sign-in');
      return;
    }
    load();
  }, [load, state.kind, id]);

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
  if (!board || !conversations || !side || !me) {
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
  const refusalFor = (c: ConversationSummary) =>
    sharedIn.has(c.id) ? null : closedNow.has(c.id) ? 'closed' : refusalOf(c, side);
  // A conversation where someone blocked someone is absent, not disabled (B-05 frames).
  const usable = conversations.filter((c) => refusalFor(c) !== 'blocked');
  const ordered = [
    ...usable.filter((c) => sharedIn.has(c.id)),
    ...usable.filter((c) => !sharedIn.has(c.id)),
  ];
  const chosen = conversations.find((c) => c.id === selected) ?? null;
  const recent = ordered.slice(0, RECENT);
  const shown = chosen && !recent.includes(chosen) ? [...recent, chosen] : recent;
  const q = query.trim().toLowerCase();
  const matching = ordered.filter((c) => !q || nameOf(c).toLowerCase().includes(q));

  const send = () => {
    if (!chosen || sending || offline) return;
    const action = `share:${chosen.id}`;
    setSending(true);
    setProblem(null);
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
          // B-05 "Sent, owner side in M-02": the thread opens on the card; B-02 says so once.
          noteSharedWith(id, nameOf(chosen));
          toast(BOARDS.sharedWith(nameOf(chosen)));
          router.replace(`/messages/${chosen.id}`);
        },
        (err: unknown) => {
          setSending(false);
          if (isSignedOut(err)) {
            signedOut(BOARDS.signedOutShare(board.name), `/boards/${id}`);
            return;
          }
          const p = boardProblemOf(err);
          if (p.kind === 'share_target') {
            // "Conversation closed meanwhile": the row turns off and the choice is cleared.
            setClosedNow((s) => new Set(s).add(chosen.id));
            setSelected(null);
            setProblem('closed');
          } else {
            setProblem('send');
          }
        },
      );
  };

  const stop = () => {
    if (!stopping) return;
    const { share } = stopping;
    setStopBusy(true);
    boardsApi.stopSharing(id, share.id).then(
      () => {
        setStopBusy(false);
        setStopping(null);
        forgetBoard(id);
        setShares((s) => s.filter((x) => x.id !== share.id));
        toast(BOARDS.stoppedSharing);
      },
      (err: unknown) => {
        setStopBusy(false);
        setStopping(null);
        if (isSignedOut(err)) signedOut(BOARDS.signedOutShare(board.name), `/boards/${id}`);
        else setProblem('stop');
      },
    );
  };

  const row = (c: ConversationSummary, onPicked?: () => void) => {
    const share = sharedIn.get(c.id);
    const refusal = refusalFor(c);
    const name = nameOf(c);
    const status = c.status === 'declined' ? BOARDS.declined : BOARDS.closed;
    const reason = offline
      ? BOARDS.offlineAction
      : refusal === 'awaiting_reply' || refusal === 'counterpart_unavailable'
        ? shareTargetLine(refusal)
        : refusal
          ? BOARDS.cantSend
          : undefined;
    return (
      <View key={c.id} style={styles.row}>
        <Radio
          label={name}
          description={lineOf(c)}
          selected={selected === c.id}
          disabled={!!share || !!refusal || offline}
          reason={reason}
          onSelect={() => {
            setSelected(c.id);
            setProblem(null);
            onPicked?.();
          }}
          trailing={
            <View style={styles.trailing}>
              {share ? (
                <Tag label={BOARDS.sharedTag} />
              ) : refusal === 'closed' ? (
                <StatusPill tone="neutral" icon={CircleSlash} label={status} />
              ) : null}
              <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                <Avatar
                  name={c.counterpart.is_former_member ? '' : name}
                  uri={
                    c.counterpart.kind === 'professional'
                      ? (c.counterpart.cover?.url ?? null)
                      : null
                  }
                  size="sm"
                />
              </View>
            </View>
          }
        />
        {share ? (
          <View style={styles.indent}>
            <Button
              label={BOARDS.stopSharing}
              variant="destructive"
              size="sm"
              fullWidth={false}
              disabled={offline}
              onPress={() => setStopping({ share, name })}
            />
          </View>
        ) : null}
      </View>
    );
  };

  const firstShare = shares.length === 0;
  const short = shortPersonName(me.name);
  const who =
    me.active_role === 'professional' || !short ? BOARDS.seeAsProfile : BOARDS.seeAsName(short);
  const status = shares.length > 0 ? BOARDS.statusShared(shares.length) : BOARDS.statusPrivate;
  const problemLine =
    problem === 'closed' ? BOARDS.targetClosed : problem ? BOARDS.sendFailed : null;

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
        {offline ? (
          <Banner tone="warning" title={BOARDS.offlineTitle} message={BOARDS.shareOfflineBody} />
        ) : null}
        {problemLine ? (
          <Banner
            tone="danger"
            title={problemLine}
            action={
              problem === 'send' ? (
                <Button
                  label={BOARDS.tryAgain}
                  variant="tertiary"
                  size="sm"
                  fullWidth={false}
                  onPress={send}
                />
              ) : undefined
            }
          />
        ) : null}
        <View style={styles.section} accessibilityRole="radiogroup">
          <Text variant="eyebrow" tone="tertiary" accessibilityRole="header">
            {BOARDS.sendTo}
          </Text>
          <Text variant="small" tone="secondary">
            {BOARDS.sendBody}
          </Text>
          {ordered.length === 0 ? (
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
              {shown.map((c) => row(c))}
              {ordered.length > RECENT ? (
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
                  editable={!sending}
                />
              ) : null}
            </>
          )}
        </View>
        <View style={styles.see}>
          <View style={styles.seeHead}>
            <Eye
              size={size.iconMd}
              strokeWidth={size.iconStroke}
              absoluteStrokeWidth
              color={color.textSecondary}
            />
            <Text variant="label">{BOARDS.seeTitle}</Text>
          </View>
          {firstShare || seeMore ? (
            <Text variant="small" tone="secondary">
              {`${BOARDS.seeFirst(who)}${BOARDS.seeRest}`}
            </Text>
          ) : (
            <View style={styles.seeCollapsed}>
              <Text variant="small" tone="secondary">
                {BOARDS.seeFirst(who)}
              </Text>
              <Button
                label={BOARDS.more}
                variant="tertiary"
                size="sm"
                fullWidth={false}
                onPress={() => setSeeMore(true)}
              />
            </View>
          )}
          <ListRow
            icon={Eye}
            title={BOARDS.previewRow}
            dense
            onPress={() => router.push(`/boards/${id}/preview`)}
          />
        </View>
      </View>
      <BottomSheet
        visible={all}
        onClose={() => {
          setAll(false);
          setQuery('');
        }}
        title={BOARDS.chooseConversation}
      >
        <View style={styles.section}>
          <TextField
            label={BOARDS.searchConversations}
            value={query}
            onChangeText={setQuery}
            maxLength={60}
          />
          <View accessibilityRole="radiogroup" style={styles.section}>
            {matching.map((c) =>
              row(c, () => {
                setAll(false);
                setQuery('');
              }),
            )}
          </View>
          <Text variant="caption" tone="tertiary">
            {BOARDS.conversationCount(ordered.length)}
          </Text>
        </View>
      </BottomSheet>
      <Dialog
        visible={stopping !== null}
        title={BOARDS.stopTitle}
        body={stopping ? BOARDS.stopBody(stopping.name) : ''}
        confirmLabel={BOARDS.stopConfirm}
        cancelLabel={BOARDS.keepSharing}
        destructive
        submitting={stopBusy}
        onCancel={() => setStopping(null)}
        onConfirm={stop}
      />
    </PushedScreen>
  );
}

const styles = StyleSheet.create({
  body: { gap: space[24] },
  section: { gap: space[12] },
  row: { gap: space[4] },
  trailing: { flexDirection: 'row', alignItems: 'center', gap: space[8] },
  indent: { paddingLeft: space[40] },
  see: { gap: space[8] },
  seeHead: { flexDirection: 'row', alignItems: 'center', gap: space[8] },
  seeCollapsed: { gap: space[4], alignItems: 'flex-start' },
});
