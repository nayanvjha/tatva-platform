/*
 * ARD 10 (prompt 10 E "Frontend app" 1, G): the Chat tab of the workspace sheet on the phone, the
 * same behaviour as the web `ChatPanel`. The member says what to change; each reply lists what will
 * change and what stays, and the action line follows the step the turn started with the existing
 * `StageIndicator` (no chat poller: after a send the one project poller reads again).
 *
 * States: empty (one line and the suggestion chips), sending and planning (while the POST is in
 * flight), queued, generating (stages), done ("See version N", "See the new designs"), failed
 * ("Nothing was used up." when true), blocked reply (its own words), not set up, limit reached,
 * offline (input off, the unsent words kept here), consent needed, send failed (Try again with the
 * same nonce, so a lost answer never makes a second turn).
 */

import {
  TURN_TEXT_MAX,
  type CreateTurnRequest,
  type CreateTurnResponse,
  type MaskSelection,
  type WorkspaceProject,
  type WorkspaceTurn,
  type WorkspaceTurnList,
} from '@tatva/contracts';
import { uuidV4 } from '@tatva/core';
import { Check } from 'lucide-react-native';
import { useRef, useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import { withTurns, type WsResult } from '@/lib/workspace';
import { radius, size, space, typography } from '@/theme';
import { workspaceColor as c } from '@/theme/workspace';
import {
  PAYLOAD_TURNS,
  askOptions,
  chatAction,
  chatChips,
  chatLimitLine,
  chatRefusalOf,
  type ChatRefusal,
} from './chat-model';
import { editStageLine } from './edit-model';
import { StageIndicator } from './StageIndicator';
import { t } from './workspace-copy';
import { WsButton, WsNote, WsText } from './ws-kit';

export interface ChatPanelProps {
  project: WorkspaceProject;
  /** The version on screen (sent as `version_id`), null on a photo-only project. */
  versionId: string | null;
  offline: boolean;
  /** The area drawn in the mask editor on the version on screen, or null. */
  selection: MaskSelection | null;
  send: (body: CreateTurnRequest) => Promise<WsResult<CreateTurnResponse>>;
  loadEarlier: (before: string | null) => Promise<WsResult<WorkspaceTurnList>>;
  onSeeVersion: (versionId: string) => void;
  onSeeDesigns: () => void;
  /** Opens the AI consent sheet; `run` goes after "Agree and continue". */
  askConsent: (run: () => void, onCancel?: () => void) => void;
  onFocus?: () => void;
}

export function ChatPanel({
  project: p,
  versionId,
  offline,
  selection,
  send,
  loadEarlier,
  onSeeVersion,
  onSeeDesigns,
  askConsent,
  onFocus,
}: ChatPanelProps) {
  const [text, setText] = useState('');
  const [useSelection, setUseSelection] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<ChatRefusal | null>(null);
  const [earlier, setEarlier] = useState<WorkspaceTurn[]>([]);
  const [cursor, setCursor] = useState<string | null | undefined>(undefined);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  /** The nonce of a send whose answer was lost: a resend of the same words reuses it. */
  const nonce = useRef<{ text: string; value: string } | null>(null);

  const notSetUp = p.chat_state === 'not_set_up' || refusal?.kind === 'not_set_up';
  const limited = refusal?.kind === 'limit';
  const sending = pending !== null;
  const inputOff = offline || notSetUp || sending;
  const turns = withTurns(earlier, p.turns);
  const lastAssistant = [...turns].reverse().find((x) => x.role === 'assistant') ?? null;
  const count = text.length;
  const canSend = !inputOff && !limited && text.trim().length > 0 && count <= TURN_TEXT_MAX;
  const showEarlier =
    cursor === undefined ? p.turns.length >= PAYLOAD_TURNS : cursor !== null && cursor !== '';

  async function submit(words: string) {
    const body = words.trim();
    if (!body || sending || offline || notSetUp) return;
    const n = nonce.current?.text === body ? nonce.current.value : uuidV4();
    nonce.current = { text: body, value: n };
    const req: CreateTurnRequest = {
      text: body,
      version_id: versionId,
      nonce: n,
      ...(useSelection && selection ? { selection } : {}),
    };
    setPending(body);
    setRefusal(null);
    const r = await send(req);
    setPending(null);
    if (r.ok) {
      nonce.current = null;
      if (text.trim() === body) setText('');
      setUseSelection(false);
      return;
    }
    if (r.aborted) return;
    if (r.status !== 0) nonce.current = null;
    const why = chatRefusalOf(r);
    setRefusal(why);
    // Words typed in the box stay there; an option button's words go into it for a resend.
    if (!text.trim()) setText(body);
    if (why.kind === 'consent') askConsent(() => void submit(body));
  }

  async function showOlder() {
    if (loadingEarlier) return;
    setLoadingEarlier(true);
    let before = cursor ?? null;
    let found: WorkspaceTurn[] = [];
    // The first page starts at the newest turns, which the payload already has: keep paging
    // (a few pages at most) until something older arrives.
    for (let i = 0; i < 4; i += 1) {
      const r = await loadEarlier(before);
      if (!r.ok) {
        setLoadingEarlier(false);
        return;
      }
      const known = new Set([...earlier, ...p.turns].map((x) => x.id));
      found = r.data.items.filter((x) => !known.has(x.id));
      before = r.data.next;
      if (found.length > 0 || !before) break;
    }
    setEarlier((e) => withTurns(e, found));
    setCursor(before ?? null);
    setLoadingEarlier(false);
  }

  const offlineOrState = offline
    ? t('ws.chat.offline')
    : notSetUp
      ? t('ws.chat.not_set_up')
      : undefined;

  return (
    // Keyboard avoiding: the sheet's scroll view adjusts its insets for the keyboard
    // (`automaticallyAdjustKeyboardInsets`) and focusing the box opens the sheet to full, so the
    // box and Send stay above the keyboard; a second KeyboardAvoidingView here would pad twice.
    <View style={s.wrap} testID="ws-chat">
      {showEarlier ? (
        <WsButton
          testID="ws-chat-earlier"
          label={t('ws.chat.earlier')}
          variant="tertiary"
          small
          busy={loadingEarlier}
          disabled={offline}
          onPress={() => void showOlder()}
        />
      ) : null}

      {turns.length === 0 && !sending ? (
        <View style={s.empty}>
          <WsText variant="body" tone="secondary">
            {t('ws.chat.empty')}
          </WsText>
          <View style={s.chips}>
            {chatChips(p.reading?.v3).map((chip) => (
              <Pressable
                key={chip}
                accessibilityRole="button"
                accessibilityLabel={chip}
                onPress={() => setText(chip)}
                style={s.chip}
                testID="ws-chat-chip"
              >
                <WsText variant="label">{chip}</WsText>
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}

      <View style={s.list} accessibilityLabel={t('ws.chat.title')}>
        {turns.map((turn) =>
          turn.role === 'member' ? (
            <MemberBubble key={turn.id} text={turn.text} />
          ) : (
            <AssistantReply
              key={turn.id}
              turn={turn}
              project={p}
              latest={turn.id === lastAssistant?.id}
              disabled={inputOff || limited}
              onOption={(o) => void submit(o)}
              onSeeVersion={onSeeVersion}
              onSeeDesigns={onSeeDesigns}
            />
          ),
        )}
        {pending ? (
          <>
            <MemberBubble text={pending} note={t('ws.chat.sending')} />
            <WsText variant="small" tone="secondary" live testID="ws-chat-planning">
              {t('ws.chat.planning')}
            </WsText>
          </>
        ) : null}
      </View>

      {refusal?.kind === 'limit' ? (
        <WsNote testID="ws-chat-limit" title={chatLimitLine(refusal.resetAt)} />
      ) : null}
      {refusal?.kind === 'consent' ? (
        <WsNote
          testID="ws-chat-consent"
          title={t('ws.chat.consent')}
          action={
            <WsButton
              label={t('ws.chat.retry')}
              variant="secondary"
              small
              onPress={() => askConsent(() => void submit(text))}
            />
          }
        />
      ) : null}
      {refusal?.kind === 'network' || refusal?.kind === 'failed' ? (
        <WsNote
          testID="ws-chat-send-failed"
          tone="danger"
          title={t('ws.chat.send_failed')}
          action={
            <WsButton
              testID="ws-chat-retry"
              label={t('ws.chat.retry')}
              variant="secondary"
              small
              disabled={offline}
              onPress={() => void submit(text)}
            />
          }
        />
      ) : null}
      {offlineOrState ? (
        <WsNote
          testID={offline ? 'ws-chat-offline' : 'ws-chat-not-set-up'}
          title={offlineOrState}
        />
      ) : null}

      {selection ? (
        <Pressable
          testID="ws-chat-use-selection"
          accessibilityRole="checkbox"
          accessibilityLabel={t('ws.chat.use_selection')}
          accessibilityState={{ checked: useSelection, disabled: inputOff }}
          onPress={inputOff ? undefined : () => setUseSelection((v) => !v)}
          style={s.toggle}
        >
          <View style={[s.box, useSelection && s.boxOn]}>
            {useSelection ? (
              <Check size={size.iconSm} color={c.textOnAction} strokeWidth={2} />
            ) : null}
          </View>
          <WsText variant="label">{t('ws.chat.use_selection')}</WsText>
        </Pressable>
      ) : null}

      <View style={s.inputRow}>
        <TextInput
          testID="ws-chat-input"
          accessibilityLabel={t('ws.chat.input_label')}
          accessibilityHint={offlineOrState}
          accessibilityState={{ disabled: inputOff }}
          value={text}
          onChangeText={setText}
          editable={!inputOff}
          placeholder={t('ws.chat.placeholder')}
          placeholderTextColor={c.textTertiary}
          maxLength={TURN_TEXT_MAX}
          multiline
          onFocus={onFocus}
          style={[s.input, inputOff && s.inputOff]}
        />
        <Pressable
          testID="ws-chat-send"
          accessibilityRole="button"
          accessibilityLabel={sending ? t('ws.chat.sending') : t('ws.chat.send')}
          accessibilityHint={offlineOrState}
          accessibilityState={{ disabled: !canSend, busy: sending }}
          disabled={!canSend}
          onPress={() => void submit(text)}
          style={[s.send, !canSend && s.sendOff]}
        >
          <WsText variant="label" tone={canSend ? 'onInverse' : 'tertiary'}>
            {sending ? t('ws.chat.sending') : t('ws.chat.send')}
          </WsText>
        </Pressable>
      </View>
      <WsText variant="caption" tone="secondary" testID="ws-chat-counter">
        {t('ws.chat.counter', { count, max: TURN_TEXT_MAX })}
      </WsText>
    </View>
  );
}

function MemberBubble({ text, note }: { text: string; note?: string }) {
  return (
    <View style={s.member} accessibilityLabel={`${t('ws.chat.you')}: ${text}`}>
      <WsText variant="body">{text}</WsText>
      {note ? (
        <WsText variant="caption" tone="secondary">
          {note}
        </WsText>
      ) : null}
    </View>
  );
}

function AssistantReply({
  turn,
  project,
  latest,
  disabled,
  onOption,
  onSeeVersion,
  onSeeDesigns,
}: {
  turn: WorkspaceTurn;
  project: WorkspaceProject;
  latest: boolean;
  disabled: boolean;
  onOption: (o: string) => void;
  onSeeVersion: (id: string) => void;
  onSeeDesigns: () => void;
}) {
  const action = chatAction(turn, project);
  const options = latest ? askOptions(turn) : [];
  const changes = turn.planned_changes ?? [];
  const keep = turn.keep ?? [];
  return (
    <View style={s.reply} testID={`ws-chat-reply-${turn.id}`}>
      <WsText variant="caption" tone="secondary">
        {t('ws.chat.assistant')}
      </WsText>
      <WsText variant="body">{turn.text}</WsText>
      {changes.length > 0 ? (
        <View style={s.points} testID="ws-chat-changes">
          <WsText variant="label">{t('ws.chat.what_changes')}</WsText>
          {changes.map((x) => (
            <WsText key={x} variant="small">
              {`• ${x}`}
            </WsText>
          ))}
        </View>
      ) : null}
      {keep.length > 0 ? (
        <View style={s.points} testID="ws-chat-keep">
          <WsText variant="label">{t('ws.chat.what_stays')}</WsText>
          {keep.map((x) => (
            <WsText key={x} variant="small">
              {`• ${x}`}
            </WsText>
          ))}
        </View>
      ) : null}
      {options.length > 0 ? (
        <View style={s.points}>
          <WsText variant="caption" tone="secondary">
            {t('ws.chat.option_hint')}
          </WsText>
          <View style={s.chips}>
            {options.map((o) => (
              <WsButton
                key={o}
                testID="ws-chat-option"
                label={o}
                variant="secondary"
                small
                disabled={disabled}
                onPress={() => onOption(o)}
              />
            ))}
          </View>
        </View>
      ) : null}
      {action.line ? (
        <WsText variant="small" tone="secondary" live testID="ws-chat-action">
          {action.line}
        </WsText>
      ) : null}
      {action.run ? <StageIndicator run={action.run} /> : null}
      {action.edit ? (
        <WsText variant="small" tone="secondary" live testID="ws-chat-edit-stage">
          {editStageLine(action.edit)}
        </WsText>
      ) : null}
      {action.seeVersion ? (
        <WsButton
          testID="ws-chat-see-version"
          label={t('ws.chat.see_version', { number: action.seeVersion.number })}
          variant="secondary"
          small
          onPress={() => onSeeVersion(action.seeVersion!.id)}
        />
      ) : null}
      {action.seeDesigns ? (
        <WsButton
          testID="ws-chat-see-designs"
          label={t('ws.chat.see_designs')}
          variant="secondary"
          small
          onPress={onSeeDesigns}
        />
      ) : null}
      {action.failed ? (
        <View accessibilityRole="alert" testID="ws-chat-failed">
          <WsText variant="small" tone="danger">
            {t('ws.chat.failed')}
          </WsText>
          {action.returned ? (
            <WsText variant="small" tone="secondary">
              {t('ws.chat.use_returned')}
            </WsText>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { gap: space[12], paddingVertical: space[8] },
  empty: { gap: space[8] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
  chip: {
    minHeight: size.target,
    justifyContent: 'center',
    paddingHorizontal: space[12],
    borderRadius: radius.ctl,
    borderWidth: size.hairline,
    borderColor: c.borderControl,
    backgroundColor: c.surfaceCard,
  },
  list: { gap: space[12] },
  member: {
    alignSelf: 'flex-end',
    maxWidth: '85%',
    gap: space[2],
    padding: space[12],
    borderRadius: radius.tile,
    backgroundColor: c.selectedBg,
  },
  reply: {
    gap: space[8],
    padding: space[12],
    borderRadius: radius.tile,
    backgroundColor: c.surfaceCard,
    borderWidth: size.hairline,
    borderColor: c.borderSubtle,
  },
  points: { gap: space[4] },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: space[8], minHeight: size.target },
  box: {
    width: space[24],
    height: space[24],
    borderRadius: radius.xs,
    borderWidth: size.hairline,
    borderColor: c.borderControl,
    alignItems: 'center',
    justifyContent: 'center',
  },
  boxOn: { backgroundColor: c.actionPrimary, borderColor: c.actionPrimary },
  inputRow: { flexDirection: 'row', alignItems: 'flex-end', gap: space[8] },
  input: {
    ...typography.body,
    flex: 1,
    color: c.textPrimary,
    minHeight: size.field,
    maxHeight: space[80] + space[40],
    paddingHorizontal: space[12],
    paddingVertical: space[8],
    borderRadius: radius.field,
    borderWidth: size.hairline,
    borderColor: c.borderControl,
    backgroundColor: c.surfaceCard,
  },
  inputOff: { backgroundColor: c.bgSunken },
  // 44 points at least (prompt 10 E "Frontend app": send button 44 points).
  send: {
    minWidth: Math.max(size.target, 44),
    minHeight: Math.max(size.target, 44),
    paddingHorizontal: space[12],
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.ctl,
    backgroundColor: c.actionPrimary,
  },
  sendOff: { backgroundColor: c.bgSunken },
});
