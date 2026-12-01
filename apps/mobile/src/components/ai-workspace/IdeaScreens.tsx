/*
 * AI3-07 "Start from an idea" on the phone: a short structured brief in one of four categories
 * (furniture, ceiling, wall, exterior), sent to `POST /ai/images/concepts`; the results open in the
 * workspace (`/ai/workspace/idea/<runId>`), read from `GET /ai/images/runs/<id>` every 2 s at first
 * (the workspace's own back-off) until the run ends. Every picture is a "Visual idea" made with
 * Tatva AI. Errors are the workspace's plain words; no provider text reaches the screen.
 */

import {
  CONCEPT_CATEGORIES,
  CONCEPT_SUBJECTS,
  type AiImageRun,
  type ConceptCategory,
  type WorkspaceRun,
} from '@tatva/contracts';
import { uuidV4 } from '@tatva/core';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { AIConsentSheet } from '@/components/ai/AIConsentSheet';
import { PrivateImage } from '@/components/ai/PrivateImage';
import { useIsOffline } from '@/lib/connection';
import { isUuid, workspaceApi } from '@/lib/workspace';
import { radius, size, space, typography } from '@/theme';
import { workspaceColor as c } from '@/theme/workspace';
import { DesignStatusChip } from './DesignStatusChip';
import { ideaHref, ideaRunHref } from './IdeaEntry';
import {
  CATEGORY_WORDS,
  IDEA_COPY,
  SUBJECT_WORDS,
  bodyFromDraft,
  emptyDraft,
  runState,
  type IdeaDraft,
} from './idea-model';
import { leave, useWorkspaceAi, WsScreen } from './WorkspaceScreens';
import { WorkspaceTopBar } from './WorkspaceShell';
import {
  POLL_MAX_FAILURES,
  POLL_STALL_MS,
  nextPollDelay,
  refusalOf,
  runErrorLine,
} from './workspace-model';
import { WsButton, WsChips, WsNote, WsText } from './ws-kit';

function Input({
  label,
  value,
  onChange,
  placeholder,
  maxLength,
  multiline,
  testID,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  maxLength?: number;
  multiline?: boolean;
  testID?: string;
}) {
  return (
    <View style={s.field}>
      <WsText variant="label">{label}</WsText>
      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={c.textTertiary}
        maxLength={maxLength}
        multiline={multiline}
        style={[s.input, multiline ? s.inputTall : null]}
        testID={testID}
      />
    </View>
  );
}

export function IdeaStartScreen({ initial }: { initial: ConceptCategory }) {
  const offline = useIsOffline();
  const ai = useWorkspaceAi();
  const [draft, setDraft] = useState<IdeaDraft>(() => emptyDraft(initial));
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const press = useRef(uuidV4());
  const set = (patch: Partial<IdeaDraft>) => {
    press.current = uuidV4();
    setDraft((d) => ({ ...d, ...patch }));
  };

  async function send() {
    const body = bodyFromDraft(draft);
    if (!body) return setNote(refusalOf({ code: 'VALIDATION_FAILED', details: {} }).text);
    setBusy(true);
    setNote(null);
    const r = await workspaceApi.startConcept(body, press.current);
    setBusy(false);
    if (!r.ok) return setNote(refusalOf(r).text);
    press.current = uuidV4();
    router.push(ideaRunHref(r.data.run_id));
  }

  return (
    <WsScreen testID="ws-idea-start">
      <WorkspaceTopBar title={<WsText variant="title3">{IDEA_COPY.title}</WsText>} onBack={leave} />
      <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
        <WsText variant="body" tone="secondary">
          {IDEA_COPY.lede}
        </WsText>
        <WsChips
          label={IDEA_COPY.category}
          options={CONCEPT_CATEGORIES.map((v) => ({ value: v, label: CATEGORY_WORDS[v].title }))}
          value={draft.category}
          onChange={(v) => set({ ...emptyDraft(v), count: draft.count })}
          testID="ws-idea-category"
        />
        <WsText variant="body" tone="secondary">
          {CATEGORY_WORDS[draft.category].sub}
        </WsText>
        <WsChips
          label={IDEA_COPY.subject}
          options={CONCEPT_SUBJECTS[draft.category].map((v) => ({
            value: v,
            label: SUBJECT_WORDS[v] ?? v,
          }))}
          value={draft.subject}
          onChange={(v) => set({ subject: v })}
          testID="ws-idea-subject"
        />
        <Input
          label={IDEA_COPY.style}
          placeholder={IDEA_COPY.stylePlaceholder}
          maxLength={60}
          value={draft.style}
          onChange={(v) => set({ style: v })}
        />
        <Input
          label={IDEA_COPY.materials}
          value={draft.materials}
          onChange={(v) => set({ materials: v })}
        />
        <Input
          label={IDEA_COPY.colours}
          value={draft.colours}
          onChange={(v) => set({ colours: v })}
        />
        <Input
          label={IDEA_COPY.notes}
          maxLength={500}
          multiline
          value={draft.notes}
          onChange={(v) => set({ notes: v })}
        />
        <WsChips
          label={IDEA_COPY.count}
          options={(['1', '2', '3', '4'] as const).map((v) => ({ value: v, label: v }))}
          value={String(draft.count) as '1' | '2' | '3' | '4'}
          onChange={(v) => set({ count: Number(v) })}
          testID="ws-idea-count"
        />
        {offline ? <WsNote title={IDEA_COPY.offline} /> : null}
        {note ? <WsNote tone="danger" title={note} testID="ws-idea-error" /> : null}
        <WsButton
          label={IDEA_COPY.start}
          busy={busy}
          disabled={busy || offline}
          testID="ws-idea-start-button"
          onPress={() => ai.withConsent(() => void send())}
        />
      </ScrollView>
      <AIConsentSheet {...ai.sheet} />
    </WsScreen>
  );
}

type Load =
  | { k: 'loading' }
  | { k: 'missing' }
  | { k: 'lost' }
  | { k: 'ready'; run: AiImageRun; stalled: boolean };

/** Reads the run, then again after 2 s, doubling to the workspace ceiling, until it ends. */
function useIdeaRun(runId: string): Load {
  const valid = isUuid(runId);
  const [load, setLoad] = useState<Load>({ k: 'loading' });
  useEffect(() => {
    // An address that is not a uuid is "not found" without a request (see the return below).
    if (!valid) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let delay: number | null = null;
    let failures = 0;
    let signature = '';
    let since = Date.now();
    const tick = async () => {
      const r = await workspaceApi.imageRun(runId);
      if (!live) return;
      if (!r.ok) {
        if (r.status === 404) return setLoad({ k: 'missing' });
        failures += 1;
        // Repeated failed reads: say so instead of "making your pictures" for ever.
        if (failures >= POLL_MAX_FAILURES) return setLoad({ k: 'lost' });
      } else {
        failures = 0;
        const sig = `${r.data.status}:${r.data.outputs.length}`;
        if (sig !== signature) {
          signature = sig;
          since = Date.now();
        }
        const working = runState(r.data) === 'working';
        setLoad({
          k: 'ready',
          run: r.data,
          stalled: working && Date.now() - since >= POLL_STALL_MS,
        });
        if (!working) return;
      }
      delay = nextPollDelay(delay);
      timer = setTimeout(() => void tick(), delay);
    };
    void tick();
    return () => {
      live = false;
      if (timer) clearTimeout(timer);
    };
  }, [runId, valid]);
  return valid ? load : { k: 'missing' };
}

export function IdeaRunScreen({ runId }: { runId: string }) {
  const load = useIdeaRun(runId);
  const run = load.k === 'ready' ? load.run : null;
  const state = run ? runState(run) : 'working';
  const category = run?.concept_category;
  const subject = category ? CATEGORY_WORDS[category].title : IDEA_COPY.title;
  const line =
    load.k === 'ready' && load.stalled
      ? IDEA_COPY.stalled
      : state === 'working'
        ? IDEA_COPY.working
        : state === 'failed' && run
          ? runErrorLine(run as unknown as WorkspaceRun)
          : IDEA_COPY[state];
  return (
    <WsScreen testID="ws-idea-run">
      <WorkspaceTopBar title={<WsText variant="title3">{subject}</WsText>} onBack={leave} />
      <ScrollView contentContainerStyle={s.body}>
        {load.k === 'missing' || load.k === 'lost' ? (
          <WsNote
            tone="danger"
            title={load.k === 'missing' ? IDEA_COPY.notFound : IDEA_COPY.lost}
            testID="ws-idea-missing"
          />
        ) : (
          <>
            <WsText variant="body" tone="secondary" live testID="ws-idea-line">
              {line}
            </WsText>
            <DesignStatusChip status={run?.design_status ?? 'visual_concept'} />
            {(run?.outputs ?? []).map((o, i) =>
              o.file_id ? (
                <View key={o.output_id} style={s.picture}>
                  <PrivateImage
                    fileId={o.file_id}
                    style={s.image}
                    label={IDEA_COPY.pictureLabel(i + 1, subject)}
                    states={{ failed: IDEA_COPY.imageFailed, retry: IDEA_COPY.imageRetry }}
                    resizeMode="cover"
                  />
                  <WsText variant="caption" tone="secondary">
                    {IDEA_COPY.madeWith}
                  </WsText>
                </View>
              ) : null,
            )}
            {state !== 'working' ? (
              <WsButton
                label={IDEA_COPY.another}
                variant="secondary"
                testID="ws-idea-another"
                onPress={() => router.replace(ideaHref(category ?? 'furniture'))}
              />
            ) : null}
          </>
        )}
      </ScrollView>
    </WsScreen>
  );
}

const s = StyleSheet.create({
  body: { padding: space[16], gap: space[12] },
  field: { gap: space[4] },
  input: {
    ...typography.body,
    color: c.textPrimary,
    minHeight: size.field,
    paddingHorizontal: space[12],
    borderRadius: radius.field,
    borderWidth: size.hairline,
    borderColor: c.borderControl,
  },
  inputTall: { minHeight: size.textArea, paddingTop: space[8], textAlignVertical: 'top' },
  picture: { gap: space[4] },
  image: { width: '100%', aspectRatio: 1, borderRadius: radius.img, backgroundColor: c.bgSunken },
});
