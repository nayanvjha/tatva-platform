import {
  type AiRun,
  type ClientBriefBody,
  type ClientUpdateBody,
  type ProDocument,
  type ProTool,
  type ProToolsStatus,
  type QuotationBody,
  type UpdateTone,
} from '@tatva/contracts';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { AIConsentSheet } from '@/components/ai/AIConsentSheet';
import { AITag } from '@/components/ai/AITag';
import { aiStateForError, aiStateLine, runErrorText } from '@/components/ai/copy';
import { GenerationProgress } from '@/components/ai/GenerationProgress';
import { UsageMeter } from '@/components/ai/UsageMeter';
import { useAiConsent } from '@/components/ai/useAiConsent';
import { Button } from '@/components/Button';
import { Checkbox, Radio } from '@/components/Choice';
import { FilterChip, ListRow } from '@/components/Display';
import { Dialog, useToast } from '@/components/Overlays';
import { PushedScreen } from '@/components/PushedScreen';
import { Banner, ErrorState, Skeleton } from '@/components/States';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { aiApi, useAiRun, useAiStatus } from '@/lib/ai';
import { ApiError } from '@/lib/api';
import { useIsOffline } from '@/lib/connection';
import { proToolsApi } from '@/lib/pro-tools';
import { space } from '@/theme';
import { PRO, REVIEW, TOOL_TITLE, QUOTE } from './copy';
import { DocumentView } from './DocumentView';
import { BriefEditor, QuotationEditor, UpdateEditor } from './Editors';

type Stage =
  | { k: 'input' }
  | { k: 'generating'; runId: string }
  | { k: 'editing'; doc: ProDocument }
  | { k: 'review'; doc: ProDocument };

const ENDED_OK = 'done';

/**
 * AI-07, AI-08 and AI-09 on one pushed screen (TB-11, prompt 67): choose what to use, draft (consent on
 * first use), edit the document, review it as the client will see it with the required tick, send.
 * Option 2 (D-TB-98): the inputs are the professional's notes and the boards shared in this
 * conversation; no message is ever read. "Write it myself" makes the same document with no AI call.
 */
export function ProToolScreen({ conversationId, tool }: { conversationId: string; tool: ProTool }) {
  const offline = useIsOffline();
  const toast = useToast();
  const { status: ai, reload: reloadAi } = useAiStatus();
  const consent = useAiConsent({ status: ai, role: 'professional', onChanged: reloadAi });
  const [tools, setTools] = useState<ProToolsStatus | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [drafts, setDrafts] = useState<ProDocument[]>([]);
  const [stage, setStage] = useState<Stage>({ k: 'input' });
  const [notes, setNotes] = useState('');
  const [boards, setBoards] = useState<string[]>([]);
  const [source, setSource] = useState<string | null>(null);
  const [tone, setTone] = useState<UpdateTone>('clear');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ticked, setTicked] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([proToolsApi.status(conversationId), proToolsApi.list(conversationId)])
      .then(([s, l]) => {
        if (!active) return;
        setTools(s);
        setDrafts(l.data);
        setBoards(s.shared_boards.map((b) => b.board_id));
      })
      .catch(() => active && setLoadFailed(true));
    return () => {
      active = false;
    };
  }, [conversationId]);

  const client = tools?.client_name ?? '';
  const first = client.split(' ')[0] || client;
  const toolStatus = tools?.tools[tool];
  const briefs = drafts.filter((d) => d.tool === 'client_brief');
  const open = drafts.filter((d) => d.tool === tool && !d.sent_at);
  const back = () => (router.canGoBack() ? router.back() : router.replace('/messages'));

  async function startDraft() {
    if (ai && (ai.consent.required || !ai.consent.given_at)) {
      consent.openFirstUse();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const body =
        tool === 'client_brief'
          ? { notes, board_ids: boards }
          : tool === 'quotation'
            ? source
              ? { source_document_id: source, ...(notes.trim() ? { notes } : {}) }
              : { notes }
            : { notes, tone };
      const run = await proToolsApi.draft(conversationId, tool, body);
      setStage({ k: 'generating', runId: run.id });
    } catch (err) {
      setError(
        err instanceof ApiError && err.code === 'AI_LIMIT_REACHED'
          ? PRO.limit
          : err instanceof ApiError && err.code === 'VALIDATION_FAILED'
            ? tool === 'client_update'
              ? PRO.notesShort
              : PRO.nothingChosen
            : err instanceof ApiError && err.code === 'AI_POLICY_BLOCKED'
              ? PRO.policy
              : (proFailureLine(err) ?? PRO.failed),
      );
    } finally {
      setBusy(false);
    }
  }

  async function writeMyself() {
    setBusy(true);
    setError(null);
    try {
      const doc = await proToolsApi.create(conversationId, {
        tool,
        ...(tool === 'client_update' && notes.trim() ? { notes } : {}),
      });
      setStage({ k: 'editing', doc });
    } catch {
      setError(PRO.failed);
    } finally {
      setBusy(false);
    }
  }

  async function fromRun(run: AiRun) {
    try {
      const doc = await proToolsApi.create(conversationId, { tool, run_id: run.id });
      setStage({ k: 'editing', doc });
    } catch {
      setError(PRO.failed);
      setStage({ k: 'input' });
    }
  }

  async function save(doc: ProDocument): Promise<ProDocument | null> {
    try {
      return await proToolsApi.patch(doc.id, { title: doc.title, body: doc.body });
    } catch {
      setError(PRO.saveFailed);
      return null;
    }
  }

  async function send(doc: ProDocument) {
    setBusy(true);
    setError(null);
    try {
      await proToolsApi.send(doc.id);
      toast(REVIEW.sent(first));
      back();
    } catch (err) {
      setError(
        err instanceof ApiError && err.code === 'PRO_TOOLS_UNAVAILABLE'
          ? PRO.unavailable.conversation_closed
          : REVIEW.failed,
      );
    } finally {
      setBusy(false);
    }
  }

  if (loadFailed) {
    return (
      <PushedScreen title={TOOL_TITLE[tool]} onBack={back}>
        <ErrorState
          title={PRO.failed}
          message={PRO.tryAgain}
          onRetry={() => router.replace(`/pro-tools/${conversationId}/${tool}`)}
        />
      </PushedScreen>
    );
  }
  if (!tools) {
    return (
      <PushedScreen title={TOOL_TITLE[tool]} onBack={back}>
        <Skeleton />
      </PushedScreen>
    );
  }
  if (!tools.available) {
    return (
      <PushedScreen title={TOOL_TITLE[tool]} onBack={back}>
        <Banner tone="neutral" title={PRO.unavailable[tools.reason ?? 'conversation_closed']} />
      </PushedScreen>
    );
  }

  return (
    <PushedScreen title={TOOL_TITLE[tool]} onBack={back}>
      <View style={styles.stack}>
        <Text variant="caption" tone="secondary">
          {PRO.forClient(client)}
        </Text>
        {offline ? <Banner tone="neutral" title={PRO.offline} /> : null}
        {error ? <Banner tone="warning" title={error} /> : null}
        {stage.k === 'input' ? (
          <InputStage
            tool={tool}
            tools={tools}
            notes={notes}
            setNotes={setNotes}
            boards={boards}
            setBoards={setBoards}
            briefs={briefs}
            source={source}
            setSource={setSource}
            tone={tone}
            setTone={setTone}
            open={open}
            enabled={!!toolStatus?.enabled && !offline}
            busy={busy}
            onDraft={() => void startDraft()}
            onWriteMyself={() => void writeMyself()}
            onContinue={(doc) => setStage({ k: 'editing', doc })}
          />
        ) : null}
        {stage.k === 'generating' ? (
          <Generating
            runId={stage.runId}
            onDone={(run) => void fromRun(run)}
            onFailed={(code) => {
              setError(code === 'POLICY_BLOCKED' ? PRO.policy : (runErrorText(code) ?? PRO.failed));
              setStage({ k: 'input' });
            }}
          />
        ) : null}
        {stage.k === 'editing' ? (
          <View style={styles.stack} testID="pro-editing">
            {stage.doc.made_with_ai ? <AITag /> : null}
            {stage.doc.figures_removed ? (
              <Banner
                tone="warning"
                title={tool === 'quotation' ? PRO.figuresRemovedQuote : PRO.figuresRemoved}
              />
            ) : null}
            <TextField
              testID="doc-title"
              label="Title"
              value={stage.doc.title}
              onChangeText={(t: string) =>
                setStage({ k: 'editing', doc: { ...stage.doc, title: t } })
              }
            />
            {stage.doc.tool === 'client_brief' ? (
              <BriefEditor
                body={stage.doc.body}
                onChange={(b: ClientBriefBody) =>
                  setStage({ k: 'editing', doc: { ...stage.doc, body: b } as ProDocument })
                }
              />
            ) : stage.doc.tool === 'quotation' ? (
              <QuotationEditor
                body={stage.doc.body}
                onChange={(b: QuotationBody) =>
                  setStage({ k: 'editing', doc: { ...stage.doc, body: b } as ProDocument })
                }
              />
            ) : (
              <UpdateEditor
                body={stage.doc.body}
                onChange={(b: ClientUpdateBody) =>
                  setStage({ k: 'editing', doc: { ...stage.doc, body: b } as ProDocument })
                }
              />
            )}
            <Button
              testID="pro-review"
              label={REVIEW.title}
              loading={busy}
              onPress={() => {
                setBusy(true);
                void save(stage.doc).then((saved) => {
                  setBusy(false);
                  if (saved) {
                    setTicked(false);
                    setStage({ k: 'review', doc: saved });
                  }
                });
              }}
            />
            <Button
              label={PRO.discard}
              variant="tertiary"
              onPress={() => setConfirmDiscard(true)}
            />
          </View>
        ) : null}
        {stage.k === 'review' ? (
          <View style={styles.stack} testID="pro-review-frame">
            <Text variant="title3" accessibilityRole="header">
              {stage.doc.title}
            </Text>
            {stage.doc.made_with_ai ? <AITag /> : null}
            {stage.doc.tool === 'quotation' ? (
              <DocumentView tool="quotation" body={stage.doc.body} totals={stage.doc.totals} />
            ) : stage.doc.tool === 'client_brief' ? (
              <DocumentView tool="client_brief" body={stage.doc.body} />
            ) : (
              <DocumentView tool="client_update" body={stage.doc.body} />
            )}
            {stage.doc.tool === 'quotation' && stage.doc.gaps.length ? (
              <Banner
                tone="warning"
                title={REVIEW.incomplete}
                message={stage.doc.gaps.map((g) => QUOTE.gaps[g]).join(' ')}
              />
            ) : null}
            <Text variant="small" tone="secondary">
              {stage.doc.made_with_ai ? REVIEW.seen(first) : REVIEW.seenManual(first)}
            </Text>
            <Checkbox label={REVIEW.tick[tool]} checked={ticked} onChange={setTicked} />
            <Button
              testID="pro-send"
              label={REVIEW.send(first)}
              loading={busy}
              loadingLabel={REVIEW.sending}
              disabled={
                !ticked || offline || (stage.doc.tool === 'quotation' && stage.doc.gaps.length > 0)
              }
              onPress={() => void send(stage.doc)}
            />
            <Button
              label="Back to editing"
              variant="tertiary"
              onPress={() => setStage({ k: 'editing', doc: stage.doc })}
            />
          </View>
        ) : null}
        {toolStatus && stage.k === 'input' ? (
          <UsageMeter status={toolStatus} kind="drafts" />
        ) : null}
      </View>
      <AIConsentSheet {...consent.sheet} />
      <Dialog
        visible={confirmDiscard}
        title={PRO.discardConfirm}
        body={PRO.discardBody}
        confirmLabel={PRO.discard}
        cancelLabel={PRO.keep}
        destructive
        onCancel={() => setConfirmDiscard(false)}
        onConfirm={() => {
          setConfirmDiscard(false);
          if (stage.k === 'editing') void proToolsApi.remove(stage.doc.id).catch(() => undefined);
          back();
        }}
      />
    </PushedScreen>
  );
}

function Generating({
  runId,
  onDone,
  onFailed,
}: {
  runId: string;
  onDone: (run: AiRun) => void;
  onFailed: (code: string | null) => void;
}) {
  const { load } = useAiRun(runId);
  const [cancelling, setCancelling] = useState(false);
  useEffect(() => {
    if (load.k === 'failed') onFailed(null);
    if (load.k !== 'ready' || load.working) return;
    if (load.run.status === ENDED_OK) onDone(load.run);
    else onFailed(load.run.error_code ?? null);
    // Each run ends once; the callbacks are stable for this screen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);
  return (
    <GenerationProgress
      progress={load.k === 'ready' ? (load.run.progress ?? undefined) : undefined}
      cancelling={cancelling}
      onCancel={() => {
        setCancelling(true);
        void aiApi.cancel(runId).finally(() => onFailed('CANCELLED'));
      }}
    />
  );
}

function InputStage(props: {
  tool: ProTool;
  tools: ProToolsStatus;
  notes: string;
  setNotes: (t: string) => void;
  boards: string[];
  setBoards: (b: string[]) => void;
  briefs: ProDocument[];
  source: string | null;
  setSource: (s: string | null) => void;
  tone: UpdateTone;
  setTone: (t: UpdateTone) => void;
  open: ProDocument[];
  enabled: boolean;
  busy: boolean;
  onDraft: () => void;
  onWriteMyself: () => void;
  onContinue: (doc: ProDocument) => void;
}) {
  const { tool, tools, notes, setNotes, boards, setBoards } = props;
  const toggle = (id: string) =>
    setBoards(boards.includes(id) ? boards.filter((b) => b !== id) : [...boards, id]);
  const canDraft =
    props.enabled &&
    (tool === 'client_brief'
      ? notes.trim().length > 0 || boards.length > 0
      : tool === 'quotation'
        ? props.source !== null || notes.trim().length > 0
        : notes.trim().length >= 3);
  return (
    <View style={styles.stack} testID="pro-input">
      <Banner
        tone="info"
        title={
          tool === 'client_brief'
            ? PRO.scopeBrief
            : tool === 'quotation'
              ? PRO.scopeQuotation
              : PRO.scopeUpdate
        }
        message={PRO.piiLine}
      />
      {props.open.length ? (
        <View>
          <Text variant="label">{PRO.drafts}</Text>
          {props.open.map((d) => (
            <ListRow
              key={d.id}
              testID={`pro-draft-${d.id}`}
              title={d.title}
              supporting={PRO.continueDraft}
              onPress={() => props.onContinue(d)}
            />
          ))}
        </View>
      ) : null}
      {tool === 'quotation' ? (
        <View>
          {props.briefs.map((b) => (
            <Radio
              key={b.id}
              label={PRO.fromBrief(b.title)}
              selected={props.source === b.id}
              onSelect={() => props.setSource(b.id)}
            />
          ))}
          <Radio
            label={PRO.fromNotes}
            selected={props.source === null}
            onSelect={() => props.setSource(null)}
          />
        </View>
      ) : null}
      {tool === 'client_update' ? (
        <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel={PRO.tone}>
          {(['clear', 'warm', 'formal'] as const).map((t) => (
            <FilterChip
              key={t}
              single
              testID={`tone-${t}`}
              label={PRO.tones[t]}
              selected={props.tone === t}
              onPress={() => props.setTone(t)}
            />
          ))}
        </View>
      ) : null}
      {tool !== 'quotation' || props.source === null ? (
        <TextField
          testID="pro-notes"
          label={tool === 'client_update' ? PRO.siteNotesLabel : PRO.notesLabel}
          helper={
            tool === 'quotation'
              ? PRO.notesQuoteHint
              : tool === 'client_brief'
                ? PRO.notesBriefHint
                : undefined
          }
          multiline
          maxLength={2000}
          showCounter
          value={notes}
          onChangeText={setNotes}
        />
      ) : null}
      {tool === 'client_brief' ? (
        <View>
          <Text variant="label">{PRO.boardsLabel}</Text>
          {tools.shared_boards.length === 0 ? (
            <Text variant="small" tone="secondary">
              {PRO.noBoards}
            </Text>
          ) : (
            tools.shared_boards.map((b) => (
              <Checkbox
                key={b.board_id}
                label={b.name}
                description={PRO.boardItems(b.item_count)}
                checked={boards.includes(b.board_id)}
                onChange={() => toggle(b.board_id)}
              />
            ))
          )}
        </View>
      ) : null}
      <Button
        testID="pro-draft"
        label={
          tool === 'client_brief'
            ? PRO.draftBrief
            : tool === 'quotation'
              ? PRO.draftItems
              : PRO.draftUpdate
        }
        loading={props.busy}
        disabled={!canDraft}
        onPress={props.onDraft}
      />
      <Button
        testID="pro-write-myself"
        label={tool === 'quotation' ? PRO.emptyQuotation : PRO.writeMyself}
        variant="tertiary"
        disabled={props.busy}
        onPress={props.onWriteMyself}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: space[16] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
});

/** MVP-T46: paused, provider down or not set up, in the shared Tatva AI words (professional role). */
function proFailureLine(err: unknown): string | null {
  const s = aiStateForError(err);
  return s ? aiStateLine(s.state, 'professional') : null;
}
