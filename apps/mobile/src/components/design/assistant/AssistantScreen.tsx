import {
  BRIEF_WEIGHT_KEYS,
  type AdaptCandidateV2,
  type AssistantLayoutsResult,
  type AssistantSession,
  type AssistantTurn,
  type DesignSceneV2,
} from '@tatva/contracts';
import type { ReportReason } from '@tatva/core';
import { weightsScore } from '@tatva/design';
import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { StyleSheet, View, type TextInput } from 'react-native';
import { AIConsentSheet } from '@/components/ai/AIConsentSheet';
import { aiStateCopy, aiStateForError } from '@/components/ai/copy';
import { TEST_ANSWER } from '@/components/ai/room-copy';
import { useAiConsent } from '@/components/ai/useAiConsent';
import { Button } from '@/components/Button';
import { Divider, FilterChip } from '@/components/Display';
import { Dialog, useToast } from '@/components/Overlays';
import { PushedScreen } from '@/components/PushedScreen';
import { BlockReportSheet, type ReportOutcome } from '@/components/safety/BlockReportSheet';
import { Banner, ErrorState, Skeleton } from '@/components/States';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { aiApi, isTestAnswer, useAiStatus } from '@/lib/ai';
import { ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useIsOffline } from '@/lib/connection';
import { formatDay } from '@/lib/dates';
import { designApi, useLoad } from '@/lib/design';
import {
  assistantApi,
  conflictsFrom,
  pendingFor,
  resetAtFrom,
  sendTurn,
  type PendingTurn,
} from '@/lib/design-assistant';
import { space } from '@/theme';
import { DS, WEIGHT_LABEL, saveErrorText } from '../copy';
import { LayoutCandidates } from '../LayoutCandidates';
import { AssistantBubble, MemberBubble } from './Bubble';
import { BriefPanel } from './BriefPanel';
import { ClashCard } from './ClashCard';

type Notice = { tone: 'info' | 'warning' | 'danger' | 'neutral'; title: string; message?: string };

const MAX_TEXT = 1000;

/** "Why this one": the concerns the member weighted 2 or 3 that this layout serves best. */
export function whyLine(
  c: AdaptCandidateV2,
  result: AssistantLayoutsResult,
  people: number | null,
) {
  const { parts } = weightsScore(c.scene, result.weights, people);
  const best = BRIEF_WEIGHT_KEYS.filter((k) => result.weights[k] >= 2 && parts[k] >= 0.5)
    .sort((a, b) => result.weights[b] * parts[b] - result.weights[a] * parts[a])
    .slice(0, 2)
    .map((k) => WEIGHT_LABEL[k].toLowerCase());
  return DS.whyLine(best);
}

/**
 * The design assistant (TB-9, D-TB-82; 03): a conversation that builds the brief for this room.
 * Bubbles (the member on the right, the assistant on the left with the AI tag and "Report"), one
 * text box and "Send", suggested answers as chips when the assistant asks; "What I heard" with
 * "Start over"; clashes in amber with the rule and the engine's numbers; then "Show layouts" (or
 * "Show layouts anyway" with clashes open), drawn in the adapt candidates view. The model never
 * moves or sizes anything: layouts come from the engine.
 */
export function AssistantScreen({ id }: { id: string }) {
  const project = useLoad(() => designApi.get(id), id);
  const sessionLoad = useLoad(() => assistantApi.get(id), `assistant:${id}`);
  const session = sessionLoad.data;
  const setSession = sessionLoad.setData;
  const { state: auth } = useAuth();
  const role =
    auth.kind === 'signed_in' && auth.me?.active_role === 'professional'
      ? 'professional'
      : 'homeowner';
  const { status, reload: reloadStatus } = useAiStatus();
  const consent = useAiConsent({ status, role, onChanged: reloadStatus });
  const offline = useIsOffline();
  const toast = useToast();
  const input = useRef<TextInput>(null);
  const [text, setText] = useState('');
  const [pending, setPending] = useState<PendingTurn | null>(null);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [layouts, setLayouts] = useState<AssistantLayoutsResult | null>(null);
  const [laying, setLaying] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmOver, setConfirmOver] = useState(false);
  const [overBusy, setOverBusy] = useState(false);
  const [overError, setOverError] = useState<string | null>(null);
  const [reporting, setReporting] = useState<AssistantTurn | null>(null);
  const [reported, setReported] = useState<string[]>([]);

  const errorNotice = (err: unknown): Notice => {
    const code = err instanceof ApiError ? err.code : null;
    if (code === 'AI_CONSENT_REQUIRED') return { tone: 'info', title: DS.consentNeeded };
    if (code === 'AI_LIMIT_REACHED') {
      const at = resetAtFrom(err);
      return {
        tone: 'warning',
        title: DS.limitReached,
        ...(at ? { message: DS.limitResets(formatDay(at)) } : {}),
      };
    }
    // MVP-T46: paused (kill switch or monthly spend cap), refused, provider down or not set up, in
    // the shared Tatva AI words; never the general "not sent".
    const ai = aiStateForError(err);
    if (ai) {
      const c = aiStateCopy(ai.state);
      return {
        tone: c.tone,
        title: c.title ?? c.body ?? DS.disabled,
        ...(c.title && c.body ? { message: c.body } : {}),
      };
    }
    if (code === 'DESIGN_ROOM_REQUIRED') return { tone: 'warning', title: DS.roomRequired };
    if (code === 'NOT_FOUND' || code === 'DESIGN_PROJECT_NOT_FOUND')
      return { tone: 'neutral', title: DS.unavailable };
    return { tone: 'danger', title: DS.sendFailed };
  };

  const send = async (override?: string) => {
    const t = (override ?? text).trim().slice(0, MAX_TEXT);
    if (!t || sending) return;
    const p = pendingFor(t, pending);
    setPending(p);
    setSending(true);
    setNotice(null);
    try {
      const r = await sendTurn(id, p, (fresh) => setSession(fresh));
      setSession(r.session);
      setPending(null);
      if (override === undefined) setText('');
      setLayouts(null);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'AI_CONSENT_REQUIRED') consent.openFirstUse();
      if (override !== undefined && !text.trim()) setText(t);
      setNotice(errorNotice(err));
    } finally {
      setSending(false);
    }
  };

  const showLayouts = async (anyway: boolean) => {
    setLaying(true);
    setNotice(null);
    try {
      const r = await assistantApi.layouts(id, anyway);
      setLayouts(r);
      setSession((s) => (s ? { ...s, state: 'proposed' } : s));
    } catch (err) {
      const clashes = conflictsFrom(err);
      if (clashes) {
        setSession((s) => (s ? { ...s, state: 'conflict', open_conflicts: clashes } : s));
      } else if (err instanceof ApiError && err.code === 'DESIGN_ROOM_REQUIRED') {
        setNotice({ tone: 'warning', title: DS.roomRequired });
      } else {
        setNotice({ tone: 'danger', title: DS.layoutsFailed });
      }
    } finally {
      setLaying(false);
    }
  };

  const applyLayout = async (scene: DesignSceneV2) => {
    if (!project.data) return;
    setSaving(true);
    try {
      await designApi.save(project.data.id, project.data.version, scene);
      router.replace(`/design/${id}/edit`);
    } catch (err) {
      setNotice({
        tone: 'danger',
        title: saveErrorText(
          err instanceof ApiError ? err.code : null,
          err instanceof ApiError ? err.details : {},
        ),
      });
    } finally {
      setSaving(false);
    }
  };

  const startOver = async () => {
    setOverBusy(true);
    setOverError(null);
    try {
      await assistantApi.startOver(id);
      setConfirmOver(false);
      setLayouts(null);
      setPending(null);
      setNotice(null);
      sessionLoad.reload();
    } catch {
      setOverError(DS.startOverFailed);
    } finally {
      setOverBusy(false);
    }
  };

  const report = async (
    turn: AssistantTurn,
    reason: ReportReason,
    note: string | null,
  ): Promise<ReportOutcome> => {
    if (!turn.run_id) return 'gone';
    try {
      const run = await aiApi.run(turn.run_id);
      const output = run.outputs[0];
      if (!output) return 'gone';
      await aiApi.report(turn.run_id, {
        output_id: output.id,
        reason,
        ...(note ? { note } : {}),
      });
      setReported((r) => [...r, turn.id]);
      toast(DS.reported);
      return 'ok';
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 409) return 'already';
        if (err.status === 404) return 'gone';
        if (err.status === 429) return 'limit';
      }
      return 'failed';
    }
  };

  if (sessionLoad.error) {
    const gone = sessionLoad.error instanceof ApiError && sessionLoad.error.status === 404;
    return (
      <PushedScreen title={DS.assistantTitle}>
        {gone ? (
          <Banner tone="neutral" title={DS.unavailable} />
        ) : (
          <ErrorState
            title={DS.loadFailed}
            message="Check your connection and try again."
            onRetry={sessionLoad.reload}
          />
        )}
      </PushedScreen>
    );
  }
  if (!session) {
    return (
      <PushedScreen title={DS.assistantTitle}>
        <Skeleton lines={4} />
      </PushedScreen>
    );
  }

  const s: AssistantSession = session;
  const last = s.turns[s.turns.length - 1] ?? null;
  const open = s.open_conflicts.length;
  const canShow = open === 0 && (s.state === 'ready' || s.state === 'proposed');
  const testAnswer = isTestAnswer(status) ? TEST_ANSWER : null;
  const objects = project.data?.scene?.objects ?? [];

  return (
    <PushedScreen
      title={DS.assistantTitle}
      footer={
        <View style={styles.footer}>
          <View style={styles.flex}>
            <TextField
              ref={input}
              label={DS.assistantInput}
              value={text}
              onChangeText={(t) => setText(t.slice(0, MAX_TEXT))}
              placeholder={DS.assistantPlaceholder}
              maxLength={MAX_TEXT}
              readOnly={sending}
              testID="assistant-input"
            />
          </View>
          <Button
            label={DS.send}
            size="md"
            fullWidth={false}
            loading={sending}
            loadingLabel={DS.sending}
            disabled={!text.trim() || offline}
            onPress={() => void send()}
            testID="assistant-send"
          />
        </View>
      }
    >
      <Text variant="small" tone="secondary">
        {DS.assistantLead}
      </Text>
      {notice ? (
        <Banner
          tone={notice.tone}
          title={notice.title}
          message={notice.message}
          onDismiss={() => setNotice(null)}
        />
      ) : null}

      <BriefPanel
        brief={s.brief}
        objects={objects}
        canStartOver={s.turns.length > 0}
        onStartOver={() => {
          setOverError(null);
          setConfirmOver(true);
        }}
      />

      <View style={styles.chat} accessibilityLabel={DS.assistantTitle}>
        {s.turns.length === 0 ? (
          <Text variant="small" tone="tertiary" testID="assistant-empty">
            {DS.assistantEmpty}
          </Text>
        ) : null}
        {s.turns.map((t, n) => (
          <View key={t.id} style={styles.turn}>
            <MemberBubble text={t.member_text} n={n} />
            <AssistantBubble
              text={t.ask && !t.blocked ? `${t.reply}\n\n${t.ask.question}` : t.reply}
              n={n}
              blocked={t.blocked !== null}
              testAnswer={testAnswer}
              reported={reported.includes(t.id)}
              onReport={t.run_id ? () => setReporting(t) : undefined}
            />
          </View>
        ))}
        {last?.ask && !last.blocked && last.ask.suggestions.length ? (
          <View style={styles.chips} testID="assistant-suggestions">
            {last.ask.suggestions.map((sug, i) => (
              <FilterChip
                key={sug}
                label={sug}
                selected={false}
                onPress={() => void send(sug)}
                testID={`assistant-suggestion-${i}`}
              />
            ))}
          </View>
        ) : null}
      </View>

      {open ? (
        <View style={styles.group} testID="clashes">
          <Divider />
          <Text variant="title3" accessibilityRole="header">
            {DS.clashesTitle}
          </Text>
          <Text variant="small" tone="secondary">
            {DS.clashLead}
          </Text>
          {s.open_conflicts.map((c) => (
            <ClashCard key={c.id} conflict={c} onChangeBrief={() => input.current?.focus()} />
          ))}
        </View>
      ) : null}

      {open ? (
        <Button
          label={DS.showLayoutsAnyway(open)}
          variant="secondary"
          loading={laying}
          loadingLabel={DS.showingLayouts}
          onPress={() => void showLayouts(true)}
          testID="show-layouts-anyway"
        />
      ) : canShow ? (
        <Button
          label={DS.showLayouts}
          loading={laying}
          loadingLabel={DS.showingLayouts}
          onPress={() => void showLayouts(false)}
          testID="show-layouts"
        />
      ) : null}

      {layouts ? (
        <View style={styles.group}>
          <Text variant="title3" accessibilityRole="header">
            {DS.layoutsTitle}
          </Text>
          <LayoutCandidates
            candidates={layouts.candidates}
            lead={DS.layoutsLead}
            saving={saving}
            onUse={(scene) => void applyLayout(scene)}
            why={(c) => whyLine(c, layouts, s.brief.people)}
          />
        </View>
      ) : null}

      <Dialog
        visible={confirmOver}
        title={DS.startOverTitle}
        body={DS.startOverBody}
        confirmLabel={DS.startOverConfirm}
        submittingLabel={DS.startingOver}
        submitting={overBusy}
        destructive
        error={overError}
        onConfirm={() => void startOver()}
        onCancel={() => setConfirmOver(false)}
      />
      {reporting ? (
        <BlockReportSheet
          visible
          target={{ kind: 'message', first: DS.assistant, quote: reporting.reply }}
          offline={offline}
          promise={null}
          onClose={() => setReporting(null)}
          onReport={(reason, note) => report(reporting, reason, note)}
          onBlock={() => Promise.resolve('failed')}
        />
      ) : null}
      <AIConsentSheet {...consent.sheet} />
    </PushedScreen>
  );
}

const styles = StyleSheet.create({
  footer: { flexDirection: 'row', gap: space[8], alignItems: 'flex-end' },
  flex: { flex: 1 },
  chat: { gap: space[12] },
  turn: { gap: space[8] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
  group: { gap: space[12] },
});
