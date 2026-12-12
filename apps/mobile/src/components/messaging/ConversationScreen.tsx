import {
  OPEN_PROJECT_STATUSES,
  type ConversationDetail,
  type Message,
  type ProTool,
} from '@tatva/contracts';
import { containsPhoneNumber } from '@tatva/core';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { refreshBell } from '@/lib/notifications';
import { offerPushPrompt, setOpenThread } from '@/lib/push';
import {
  KeyboardAvoidingView,
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { track } from '@/lib/analytics';
import { useAuth } from '@/lib/auth';
import { useAppFlags } from '@/lib/boards';
import { dayLabel, formatDay, formatTime } from '@/lib/dates';
import { drafts, phoneNotice } from '@/lib/messaging';
import { proToolsApi } from '@/lib/pro-tools';
import { projectRecordApi } from '@/lib/project-record';
import { onSafetyChange } from '@/lib/safety';
import { useThread, type Pending, type Thread } from '@/lib/thread';
import { color, space } from '@/theme';
import { AppBar } from '../AppBar';
import { Button } from '../Button';
import { ListRow, Tag } from '../Display';
import { EmptyState } from '../EmptyState';
import { BottomSheet, useToast } from '../Overlays';
import { Banner, ErrorState, Skeleton, useOffline } from '../States';
import { Text } from '../Text';
import { firstName } from '../discovery/copy';
import { MENU } from '../safety/copy';
import { OverflowButton, OverflowMenu } from '../safety/OverflowMenu';
import { useBlockReport } from '../safety/useBlockReport';
import { BoardPickerSheet } from './BoardPickerSheet';
import { CallLinkSheet, JoinCallDialog, type CallLinkOutcome } from './CallLink';
import { Composer, takeComposerFocus, takeComposerText } from './Composer';
import { ComposerMenu, ComposerMenuButton } from './ComposerMenu';
import { ConversationHeader } from './ConversationHeader';
import { BUBBLE, CARD, COMPOSER, COMPOSER_MENU, DECLINE, DELIVERY, THREAD } from './copy';
import { DeclineSheet } from './DeclineSheet';
import { renderMessage, type RenderContext } from './MessageRenderer';
import { PhoneNumberNotice } from './PhoneNumberNotice';
import { ReadOnlyFooter, type FooterState } from './ReadOnlyFooter';
import {
  copyText,
  DaySeparator,
  DeliveryLine,
  MessageBubble,
  NewMessagePill,
  SystemLine,
} from './ThreadParts';

/** How close to the end counts as "at the bottom" (points). */
const BOTTOM_SLACK = 48;

const SOURCES: readonly string[] = ['M-01', 'P-10', 'H-11', 'M-03'];

/**
 * M-02 Conversation (tatva-messaging-homeowner m-02, tatva-messaging-professional; prompts 13.2,
 * 27.2, 28; P9.10, P12.2-3). AppBar, the list and the composer, with the bottom bar hidden. One
 * banner at most under the header (own account suspended, then the counterpart or own
 * availability). The list opens at the newest message, polls every 10 s while in front, and
 * never moves under a reader who has scrolled up: a pill counts what arrived. Status lives in the
 * thread as a system line and in the composer's place as the read-only footer. Text only: links,
 * numbers and emails stay plain (MSG-016). A professional's new enquiry shows the context strip,
 * "Decline" and the helper until the first reply. The composer's leading button opens "Add to
 * this conversation" (Amendment A, D-NG-21): the professional's "Tools" with the call link (P12,
 * D-P12-06) and a board, the homeowner's "More actions" with a board while `features.boards` is on.
 */
export function ConversationScreen({ id, from }: { id: string; from: string | null }) {
  const { state } = useAuth();
  const me = state.kind === 'signed_in' ? state.me : null;
  const toast = useToast();
  const offlineNow = useOffline();
  const [focused, setFocused] = useState(true);
  useFocusLifecycle(setFocused);
  const [composerFocus, setComposerFocus] = useState(0);
  // PR-02 "Ask for changes" (D-PR1-41): text to start the composer with, once.
  const [prefill, setPrefill] = useState<{ text: string; n: number } | null>(null);
  // B-06 "Message {owner}" asks for the composer once, when the thread comes back to the front.
  useFocusEffect(
    useCallback(() => {
      const t = takeComposerText(id);
      if (t) setPrefill((p) => ({ text: t, n: (p?.n ?? 0) + 1 }));
      if (takeComposerFocus(id)) setComposerFocus((n) => n + 1);
    }, [id]),
  );
  const thread = useThread(id, { focused });
  const offline = offlineNow || thread.offline;
  const d = thread.detail;
  const viewer: 'homeowner' | 'professional' =
    d?.counterpart.kind === 'homeowner' || (!d && me?.active_role === 'professional')
      ? 'professional'
      : 'homeowner';
  const pro = viewer === 'professional';

  useOpenedEvent(d, viewer, from);
  // P11: no push banner for the thread on screen; A-08 at its two moments (PART-6/03).
  useEffect(() => {
    if (!focused) return undefined;
    setOpenThread(id);
    return () => {
      setOpenThread(null);
      // Reading here can change what the bell counts (D-P11-11).
      void refreshBell();
    };
  }, [id, focused]);
  const offerFor = d
    ? pro
      ? d.status === 'new'
        ? 'first_enquiry_opened'
        : null
      : d.origin === 'enquiry'
        ? 'enquiry_sent'
        : null
    : null;
  useEffect(() => {
    if (offerFor) offerPushPrompt(pro ? 'professional' : 'homeowner', offerFor);
  }, [offerFor, pro]);
  const back = () => (router.canGoBack() ? router.back() : router.replace('/messages'));

  if (thread.status === 'not_found') {
    return (
      <SafeAreaView style={styles.safe}>
        <AppBar variant="back" onBack={back} />
        <View style={styles.center}>
          <EmptyState
            icon="search-empty"
            title={pro ? THREAD.gonePro : THREAD.goneHome}
            body={THREAD.goneBody}
            action={
              <Button
                label={pro ? THREAD.allMessages : THREAD.backToMessages}
                onPress={() => router.replace('/messages')}
              />
            }
          />
        </View>
      </SafeAreaView>
    );
  }

  if (!d) {
    // Loading or failed before anything was shown: the header waits, no composer on failure.
    return (
      <SafeAreaView style={styles.safe}>
        <AppBar variant="back" onBack={back} />
        {thread.status === 'failed' ? (
          <View style={styles.center}>
            <ErrorState
              title={pro ? THREAD.failedPro : THREAD.failedHome}
              message={THREAD.failedBody}
              code={pro ? THREAD.failedCode : undefined}
              onRetry={thread.reload}
            />
          </View>
        ) : (
          <>
            <View style={styles.loading}>
              <Skeleton preset="lines" lines={5} />
            </View>
            <Composer
              value=""
              onChange={() => undefined}
              onSend={() => undefined}
              placeholderName=""
              placeholder={THREAD.loadingComposer}
              sendDisabled
            />
          </>
        )}
      </SafeAreaView>
    );
  }

  return (
    <Loaded
      key={d.id}
      id={id}
      thread={thread}
      detail={d}
      viewer={viewer}
      offline={offline}
      onBack={back}
      toast={toast}
      composerFocus={composerFocus}
      prefill={prefill}
    />
  );
}

/** Focus drives polling: a thread behind another screen does not poll. */
function useFocusLifecycle(setFocused: (f: boolean) => void) {
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, [setFocused]),
  );
}

/** `conversation_opened` once per open, with where it came from (D-P9-28). */
function useOpenedEvent(
  d: ConversationDetail | null,
  viewer: 'homeowner' | 'professional',
  from: string | null,
) {
  const sent = useRef(false);
  useEffect(() => {
    if (!d || sent.current) return;
    sent.current = true;
    track(
      'conversation_opened',
      {
        conversation_id: d.id,
        source_screen_id: from && SOURCES.includes(from) ? from : null,
        unread_count: d.unread_count,
        viewer_role: viewer,
        is_read_only: d.read_only_reason !== null,
      },
      'M-02',
    );
  }, [d, viewer, from]);
}

function Loaded({
  id,
  thread,
  detail: d,
  viewer,
  offline,
  onBack,
  toast,
  composerFocus,
  prefill,
}: {
  id: string;
  thread: Thread;
  detail: ConversationDetail;
  viewer: 'homeowner' | 'professional';
  offline: boolean;
  onBack: () => void;
  toast: (text: string) => void;
  composerFocus: number;
  prefill?: { text: string; n: number } | null;
}) {
  const pro = viewer === 'professional';
  const flags = useAppFlags();
  const cp = d.counterpart;
  const first = firstName(cp.kind === 'professional' ? cp.display_name : (cp.name ?? ''));
  const scroll = useRef<ScrollView>(null);
  const [atBottom, setAtBottom] = useState(true);
  const [unseen, setUnseen] = useState(0);
  const [text, setText] = useState('');
  const [sheet, setSheet] = useState<
    | null
    | { kind: 'decline' }
    | { kind: 'menu' }
    | { kind: 'boards' }
    | { kind: 'link'; url?: string }
    | { kind: 'join'; url: string }
    | { kind: 'phone'; text: string }
    | { kind: 'copy'; message: { id: string; text: string; mine: boolean } }
  >(null);
  const [menu, setMenu] = useState(false);
  // TB-11 (D-TB-99): the professional tools that are on in this conversation; none for a homeowner.
  const [aiTools, setAiTools] = useState<ProTool[]>([]);
  useEffect(() => {
    if (!pro) return;
    let active = true;
    proToolsApi
      .status(id)
      .then((s) => {
        if (!active) return;
        const on = (['client_brief', 'quotation', 'client_update'] as const).filter(
          (t) => s.available && s.tools[t].enabled,
        );
        setAiTools(on);
      })
      .catch(() => active && setAiTools([]));
    return () => {
      active = false;
    };
  }, [pro, id]);
  // PR-1 (PR1.3, PR-10): "Start a project" while the switch is on (GET /projects answers) and the
  // conversation is active; the open project here, if the first page of projects shows one (D-PR1-42).
  const [project, setProject] = useState<{ openTitle: string | null } | null>(null);
  const projectsEligible = pro && d.status === 'active' && !d.read_only_reason && d.can_send;
  useFocusEffect(
    useCallback(() => {
      if (!projectsEligible) {
        setProject(null);
        return undefined;
      }
      let active = true;
      projectRecordApi
        .list({ limit: 20 }, 'M-02')
        .then((res) => {
          if (!active) return;
          const open = (res?.data ?? []).find(
            // W4.02/W4.03: a job waiting for handover is still open; a closed one frees the chat.
            (p) => p.conversation_id === id && OPEN_PROJECT_STATUSES.includes(p.status),
          );
          setProject({ openTitle: open ? open.title : null });
        })
        .catch(() => active && setProject(null));
      return () => {
        active = false;
      };
    }, [projectsEligible, id]),
  );
  const safety = useBlockReport('M-02');
  // A block or report anywhere refreshes this thread (footer, hidden messages, P10).
  const refresh = thread.refresh;
  useEffect(() => onSafetyChange(refresh), [refresh]);
  const reportPerson = () =>
    safety.open({
      target: { kind: 'user', first },
      report: { target_type: 'user', conversation_id: id },
      block: { conversation_id: id },
      onDone: () => thread.refresh(),
    });
  const [now, setNow] = useState(() => Date.now());

  // The draft for this conversation stays on the phone until it is sent (MVP-D-053, D-P9-26).
  useEffect(() => {
    let live = true;
    void drafts.read(`conversation-${id}`).then((t) => {
      if (live && t) setText((v) => v || t);
    });
    return () => {
      live = false;
    };
  }, [id]);
  const change = (t: string) => {
    setText(t);
    drafts.write(`conversation-${id}`, t);
  };
  // PR-02 "Ask for changes": start the composer with the prefix, keeping anything already typed.
  const [prefillSeen, setPrefillSeen] = useState(0);
  if (prefill && prefill.n !== prefillSeen) {
    setPrefillSeen(prefill.n);
    const p = prefill.text;
    setText((v) => (v.startsWith(p) ? v : `${p}${v}`));
  }

  // The 429 wait counts down and Send comes back by itself (M-02 "Message limit reached").
  const limit = thread.rateLimit;
  useEffect(() => {
    if (!limit) return undefined;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [limit]);
  // The wait counts from the 429 itself, never from when the screen opened.
  const waitS = limit
    ? Math.max(0, Math.ceil((limit.until - Math.max(now, limit.from)) / 1000))
    : 0;

  // Arrivals while the reader is in history only grow the pill; nothing moves.
  const last = thread.messages.at(-1);
  const [seenLast, setSeenLast] = useState(last?.id ?? null);
  if ((last?.id ?? null) !== seenLast) {
    const index = thread.messages.findIndex((m) => m.id === seenLast);
    const fresh = index >= 0 ? thread.messages.slice(index + 1) : [];
    setSeenLast(last?.id ?? null);
    if (!atBottom) setUnseen((u) => u + fresh.filter((m) => m.sender === 'counterpart').length);
  }

  // The read marker follows the newest message the reader can see (P9.10-6).
  const { markRead } = thread;
  useEffect(() => {
    if (atBottom && last) markRead(last.id);
  }, [atBottom, last, markRead]);

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
    const bottom = contentOffset.y + layoutMeasurement.height >= contentSize.height - BOTTOM_SLACK;
    setAtBottom(bottom);
    if (bottom) setUnseen(0);
  };
  const toEnd = () => {
    scroll.current?.scrollToEnd({ animated: false });
    setUnseen(0);
    setAtBottom(true);
  };

  const sendText = async (value: string, skipNotice = false) => {
    const body = value.trim();
    if (!body) return;
    if (!skipNotice && containsPhoneNumber(body) && !(await phoneNotice.seen(`c-${id}`))) {
      setSheet({ kind: 'phone', text: value });
      return;
    }
    thread.send(body);
    setText('');
    drafts.clear(`conversation-${id}`);
    toEnd();
  };

  const readOnly = d.read_only_reason !== null || !d.can_send;
  const newEnquiry = pro && d.status === 'new';
  const latestOwnCallLinkId =
    [...thread.messages].reverse().find((m) => m.kind === 'call_link' && m.sender === 'me')?.id ??
    null;
  const ctx: RenderContext = {
    viewer,
    counterpartFirst: first,
    readOnly,
    offline,
    declineNote: d.declined?.note ?? null,
    latestOwnCallLinkId: readOnly ? null : latestOwnCallLinkId,
    onLongPress: (m) =>
      m.body
        ? setSheet({ kind: 'copy', message: { id: m.id, text: m.body, mine: m.sender === 'me' } })
        : null,
    onJoin: (url) => setSheet({ kind: 'join', url }),
    onCopyLink: (url) => void copyText(url).then((ok) => ok && toast(CARD.copied)),
    onEditLink: (url) => setSheet({ kind: 'link', url }),
    onOpenBoard: (card, mine) =>
      mine
        ? router.push(`/boards/${card.board_id}`)
        : router.push({
            pathname: '/boards/shared/[id]',
            params: { id: card.board_id, conversationId: d.id },
          }),
    onOpenProject: (href) => router.push(href),
    onOpenProjectShare: (shareId) =>
      router.push({
        pathname: '/messages/shared/[shareId]',
        params: { shareId, conversationId: d.id },
      }),
  };

  const subtitle =
    cp.kind === 'professional' ? (d.category?.name ?? null) : (d.locality?.name ?? null);
  const banner = bannerFor(d, viewer, first, thread.messages);
  const footer = footerFor(d, viewer, first);
  const notice = offline
    ? pro
      ? COMPOSER.offlinePro
      : COMPOSER.offline
    : waitS > 0
      ? pro
        ? COMPOSER.sendingQuickly
        : COMPOSER.rateLimited(THREAD.wait(waitS))
      : null;

  // The menu holds the call link (professional) and a board (`features.boards`); with neither the
  // button is not drawn, so a homeowner without boards keeps the field and Send only.
  const hasMenu = pro || flags.boards;
  const boardDisabledReason = newEnquiry ? COMPOSER_MENU.boardAfterReply : null;

  const onSubmitLink = async (url: string): Promise<CallLinkOutcome> => {
    const r = await thread.sendCallLink(url);
    if (r === 'ok') toEnd();
    return r === 'invalid' ? 'network' : r;
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom', 'left', 'right']}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ConversationHeader
          counterpart={cp}
          subtitle={subtitle}
          onBack={onBack}
          onOpenProfile={
            cp.kind === 'professional'
              ? () => router.push(`/professionals/${encodeURIComponent(cp.slug)}`)
              : undefined
          }
          trailing={
            <View style={styles.trailing}>
              {newEnquiry && d.can_decline ? (
                <Button
                  label={DECLINE.open}
                  variant="tertiary"
                  size="sm"
                  fullWidth={false}
                  disabled={offline}
                  onPress={() => setSheet({ kind: 'decline' })}
                />
              ) : null}
              {/* M-02 overflow (A-22 entry, SAFETY-001): not for a former member. */}
              {cp.is_former_member ? null : <OverflowButton onPress={() => setMenu(true)} />}
            </View>
          }
        />
        {banner}
        {pro ? <EnquiryStrip detail={d} open={newEnquiry} /> : null}
        <ScrollView
          ref={scroll}
          testID="thread"
          style={styles.flex}
          contentContainerStyle={styles.list}
          onScroll={onScroll}
          scrollEventThrottle={64}
          maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
          onContentSizeChange={() => {
            if (atBottom) scroll.current?.scrollToEnd({ animated: false });
          }}
          accessibilityRole="list"
          accessibilityLiveRegion="polite"
        >
          {thread.hasEarlier ? (
            <View style={styles.earlier}>
              <Button
                label={THREAD.loadEarlier}
                variant="tertiary"
                size="sm"
                fullWidth={false}
                loading={thread.loadingEarlier}
                disabled={offline}
                onPress={thread.loadEarlier}
              />
            </View>
          ) : null}
          {pro ? (
            <Text variant="caption" tone="secondary" style={styles.keep}>
              {THREAD.keepOnTatva}
            </Text>
          ) : null}
          {thread.messages.length === 0 && thread.pending.length === 0 ? (
            <SystemLine text={THREAD.empty} />
          ) : null}
          {withDays(thread.messages, (m, i) => (
            <View key={m.id}>
              {renderMessage(m, ctx)}
              {i === 0 &&
              !thread.hasEarlier &&
              !pro &&
              m.sender === 'me' &&
              d.origin === 'enquiry' ? (
                <SystemLine text={BUBBLE.enquirySent(first)} />
              ) : null}
            </View>
          ))}
          {thread.pending.map((p) => (
            <PendingBubble
              key={p.clientMsgId}
              pending={p}
              pro={pro}
              onRetry={() => thread.retry(p.clientMsgId)}
              onEdit={() => change(thread.edit(p.clientMsgId))}
            />
          ))}
        </ScrollView>
        <NewMessagePill count={unseen} onPress={toEnd} />
        {footer ? (
          <ReadOnlyFooter
            state={footer}
            offline={offline}
            onAction={
              footer.kind === 'declined'
                ? () => router.navigate('/')
                : footer.kind === 'reenquiry' && cp.kind === 'professional'
                  ? () => router.push(`/messages/new/${encodeURIComponent(cp.slug)}`)
                  : undefined
            }
          />
        ) : (
          <>
            {newEnquiry ? (
              <Text variant="small" tone="secondary" style={styles.hint}>
                {DECLINE.hint}
              </Text>
            ) : null}
            <Composer
              value={text}
              onChange={change}
              onSend={(v) => void sendText(v)}
              placeholderName={first}
              placeholder={newEnquiry ? THREAD.replyTo(first) : undefined}
              focusSignal={composerFocus}
              notice={notice}
              sendDisabled={offline || waitS > 0}
              leading={
                hasMenu ? (
                  <ComposerMenuButton
                    pro={pro}
                    onPress={() => setSheet({ kind: 'menu' })}
                    disabled={offline}
                  />
                ) : null
              }
            />
          </>
        )}
      </KeyboardAvoidingView>

      <PhoneNumberNotice
        visible={sheet?.kind === 'phone'}
        onEdit={() => setSheet(null)}
        onSendAnyway={() => {
          const pendingText = sheet?.kind === 'phone' ? sheet.text : text;
          setSheet(null);
          void phoneNotice.markSeen(`c-${id}`).then(() => sendText(pendingText, true));
        }}
      />
      {pro ? (
        <DeclineSheet
          visible={sheet?.kind === 'decline'}
          firstName={first}
          offline={offline}
          onClose={() => setSheet(null)}
          onSubmit={(reason, note) =>
            thread.decline(note ? { reason_code: reason, note } : { reason_code: reason })
          }
        />
      ) : null}
      <ComposerMenu
        visible={sheet?.kind === 'menu'}
        pro={pro}
        first={first}
        boards={flags.boards}
        boardDisabledReason={boardDisabledReason}
        onClose={() => setSheet(null)}
        onCallLink={() => setSheet({ kind: 'link' })}
        onShareBoard={() => setSheet({ kind: 'boards' })}
        aiTools={aiTools}
        onAiTool={(t) => {
          setSheet(null);
          router.push(`/pro-tools/${id}/${t}`);
        }}
        project={project}
        onStartProject={() => {
          setSheet(null);
          router.push(`/record/new/${id}`);
        }}
      />
      {flags.boards ? (
        <BoardPickerSheet
          visible={sheet?.kind === 'boards'}
          conversationId={id}
          counterpartName={cp.kind === 'professional' ? cp.display_name : (cp.name ?? first)}
          offline={offline}
          onClose={() => setSheet(null)}
          onSent={() => {
            setSheet(null);
            // The server inserted the card; the refresh brings it in like any other message.
            thread.refresh();
            toEnd();
          }}
        />
      ) : null}
      {pro ? (
        <CallLinkSheet
          visible={sheet?.kind === 'link'}
          initialUrl={sheet?.kind === 'link' ? sheet.url : undefined}
          offline={offline}
          onClose={() => setSheet(null)}
          onSubmit={onSubmitLink}
        />
      ) : null}
      <JoinCallDialog
        url={sheet?.kind === 'join' ? sheet.url : ''}
        visible={sheet?.kind === 'join'}
        onOpen={() => {
          const url = sheet?.kind === 'join' ? sheet.url : '';
          setSheet(null);
          Linking.openURL(url).catch(() => toast(CARD.couldNotOpen));
        }}
        onCopy={() => {
          const url = sheet?.kind === 'join' ? sheet.url : '';
          setSheet(null);
          void copyText(url).then((ok) => ok && toast(CARD.copied));
        }}
        onCancel={() => setSheet(null)}
      />
      <BottomSheet
        visible={sheet?.kind === 'copy'}
        onClose={() => setSheet(null)}
        title={
          sheet?.kind === 'copy' && sheet.message.mine
            ? THREAD.yourMessage
            : THREAD.messageFrom(first)
        }
      >
        <ListRow
          title={BUBBLE.copyText}
          icon="duplicate"
          onPress={() => {
            const value = sheet?.kind === 'copy' ? sheet.message.text : '';
            setSheet(null);
            void copyText(value).then((ok) => ok && toast(BUBBLE.copied));
          }}
        />
        {sheet?.kind === 'copy' && !sheet.message.mine && !cp.is_former_member ? (
          <ListRow
            title={MENU.reportMessage}
            icon="report"
            onPress={() => {
              const m = sheet.message;
              setSheet(null);
              safety.open({
                target: { kind: 'message', first, quote: m.text },
                report: { target_type: 'message', target_id: m.id },
                block: { conversation_id: id },
                onDone: () => thread.refresh(),
              });
            }}
          />
        ) : null}
      </BottomSheet>
      <OverflowMenu
        visible={menu}
        title={MENU.more}
        onClose={() => setMenu(false)}
        items={[
          ...(cp.kind === 'professional'
            ? [
                {
                  label: MENU.viewProfile,
                  onPress: () => router.push(`/professionals/${encodeURIComponent(cp.slug)}`),
                },
              ]
            : []),
          { label: MENU.blockOrReport, icon: 'report', onPress: reportPerson },
        ]}
      />
      {safety.sheet}
    </SafeAreaView>
  );
}

/** Messages with one day line per calendar day in India (51.4). */
function withDays(messages: Message[], render: (m: Message, i: number) => ReactNode) {
  const out: ReactNode[] = [];
  let day: string | null = null;
  const now = new Date();
  messages.forEach((m, i) => {
    const label = dayLabel(m.created_at, now);
    if (label !== day) {
      day = label;
      out.push(<DaySeparator key={`day-${m.id}`} label={label} />);
    }
    out.push(render(m, i));
  });
  return out;
}

/** The viewer's own unsent message: "Sending", "Not sent. Tap to retry.", or a refusal with Edit. */
function PendingBubble({
  pending: p,
  pro,
  onRetry,
  onEdit,
}: {
  pending: Pending;
  pro: boolean;
  onRetry: () => void;
  onEdit: () => void;
}) {
  let footer: ReactNode;
  if (p.state === 'sending') {
    footer = <DeliveryLine state="sending" time="" />;
  } else if (p.reason) {
    footer = (
      <View style={styles.refused}>
        <Text variant="caption" tone="danger" accessibilityLiveRegion="polite">
          {p.reason === 'declined' ? THREAD.refusedDeclined : THREAD.refusedClosed}
        </Text>
        <Button
          label={THREAD.edit}
          variant="tertiary"
          size="sm"
          fullWidth={false}
          onPress={onEdit}
        />
      </View>
    );
  } else {
    footer = (
      <DeliveryLine
        state="failed"
        time=""
        onRetry={onRetry}
        failedLabel={pro ? DELIVERY.failedCard : DELIVERY.failed}
      />
    );
  }
  return <MessageBubble text={p.text} mine footer={footer} />;
}

/**
 * The professional's enquiry context (M-02 "New enquiry, before first reply"): the eyebrow, the
 * trade and the area as tags, and when it arrived. After the first reply it collapses to one
 * caption row (PROPOSED). Never a phone number, an address or a budget.
 */
function EnquiryStrip({ detail: d, open }: { detail: ConversationDetail; open: boolean }) {
  const tags = [d.category?.name, d.locality?.name].filter((t): t is string => !!t);
  if (!open) {
    if (d.origin !== 'enquiry' || tags.length === 0) return null;
    return (
      <View style={styles.stripClosed}>
        <Text variant="caption" tone="secondary" numberOfLines={1}>
          {THREAD.about(tags.join(', '))}
        </Text>
      </View>
    );
  }
  const at = d.enquiry_at;
  return (
    <View style={styles.strip} accessibilityRole="summary">
      <Text variant="eyebrow" tone="tertiary">
        {THREAD.newEnquiry}
      </Text>
      {tags.length > 0 ? (
        <View style={styles.tags}>
          {tags.map((t) => (
            <Tag key={t} label={t} />
          ))}
        </View>
      ) : null}
      <Text variant="caption" tone="secondary">
        {THREAD.received(`${formatDay(at)}, ${formatTime(at)}`)}
      </Text>
    </View>
  );
}

/** One banner at most, by priority (M-02 "Anatomy, with banner"); offline is the global A-15. */
function bannerFor(
  d: ConversationDetail,
  viewer: 'homeowner' | 'professional',
  first: string,
  messages: Message[],
): ReactNode {
  if (d.read_only_reason === 'account_suspended') {
    return (
      <Banner
        tone="warning"
        title={THREAD.suspendedTitle}
        message={THREAD.suspendedBody}
        action={
          <Button
            label={THREAD.seeDetails}
            variant="secondary"
            size="sm"
            fullWidth={false}
            onPress={() => router.push('/suspended')}
          />
        }
      />
    );
  }
  if (d.read_only_reason) return null;
  if (viewer === 'homeowner' && d.counterpart.kind === 'professional' && !d.counterpart.available) {
    return <Banner tone="neutral" title={THREAD.notTaking(first)} message={THREAD.notTakingBody} />;
  }
  if (viewer === 'professional') {
    const lastAvailability = [...messages]
      .reverse()
      .find(
        (m) =>
          m.system_event?.type === 'professional_unavailable' ||
          m.system_event?.type === 'professional_available',
      );
    if (lastAvailability?.system_event?.type === 'professional_unavailable') {
      return <Banner tone="neutral" title={THREAD.profileHidden} icon="messages" />;
    }
  }
  return null;
}

/** The read-only footer for each reason (D-P9-21, D-P9-22, MVP-D-044). */
function footerFor(
  d: ConversationDetail,
  viewer: 'homeowner' | 'professional',
  first: string,
): FooterState | null {
  const reason = d.read_only_reason;
  if (!reason && d.can_send) return null;
  if (d.counterpart.is_former_member) return { kind: 'formerMember', viewer };
  switch (reason) {
    case 'declined': {
      if (viewer === 'professional') return { kind: 'declinedByYou' };
      const after = d.reenquiry_after;
      if (after && Date.parse(after) <= Date.now()) return { kind: 'reenquiry', name: first };
      return { kind: 'declined', name: first, reenquiryDate: after ? formatDay(after) : null };
    }
    case 'counterpart_unavailable':
      return { kind: 'unavailable', name: first };
    case 'account_suspended':
      return { kind: 'suspended' };
    case 'blocked':
      // The same footer for both people: it never says who blocked whom (SAFETY-003, C-1).
      return { kind: 'blocked' };
    case 'closed':
      return viewer === 'professional'
        ? { kind: 'formerMember', viewer }
        : { kind: 'declined', name: first, reenquiryDate: null };
    default:
      return { kind: 'suspended' };
  }
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: color.bgPage },
  flex: { flex: 1 },
  center: { flex: 1, justifyContent: 'center', padding: space[16] },
  loading: { flex: 1, padding: space[16] },
  list: { padding: space[16], gap: space[4], flexGrow: 1, justifyContent: 'flex-end' },
  earlier: { alignItems: 'center', paddingVertical: space[8] },
  keep: { textAlign: 'center', paddingVertical: space[8] },
  hint: { paddingHorizontal: space[16], paddingTop: space[8] },
  refused: { alignItems: 'flex-end', gap: space[4] },
  strip: {
    gap: space[4],
    paddingHorizontal: space[16],
    paddingVertical: space[12],
    backgroundColor: color.surfaceRaised,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: color.borderSubtle,
  },
  stripClosed: {
    paddingHorizontal: space[16],
    paddingVertical: space[8],
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: color.borderSubtle,
  },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
  trailing: { flexDirection: 'row', alignItems: 'center', gap: space[4] },
});
