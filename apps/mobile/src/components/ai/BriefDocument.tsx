import {
  DesignBrief,
  DesignBriefVersion,
  type AiRun,
  type ConversationSummary,
  type DesignBriefSections,
} from '@tatva/contracts';
import { router } from 'expo-router';
import { Icon } from '@tatva/icons/native';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { Divider, ListRow, Tag } from '@/components/Display';
import { IconButton } from '@/components/IconButton';
import { BottomSheet, Dialog, useToast } from '@/components/Overlays';
import { PushedScreen } from '@/components/PushedScreen';
import { Banner, Skeleton } from '@/components/States';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { aiApi, isTestAnswer, useAiRun, useAiStatus } from '@/lib/ai';
import { ApiError } from '@/lib/api';
import { useIsOffline } from '@/lib/connection';
import { formatDay } from '@/lib/dates';
import { inboxApi } from '@/lib/inbox';
import { color, radius, size, space } from '@/theme';
import { AITag } from './AITag';
import { BRIEF, BRIEF_SECTIONS } from './brief-copy';
import { aiFailureLine, runErrorText } from './copy';
import { TEST_ANSWER } from './room-copy';

type SectionKey = (typeof BRIEF_SECTIONS)[number]['key'];
type EditableKey = Exclude<SectionKey, 'timeline'>;

/** The latest version of a done brief, or the AI draft as version 1. */
export function latestVersion(run: AiRun): DesignBriefVersion | null {
  const out = run.output;
  if (!out) return null;
  const stored = Array.isArray(out.versions) ? out.versions : [];
  const versions = stored.map((v) => DesignBriefVersion.safeParse(v)).filter((v) => v.success);
  if (versions.length > 0) return versions[versions.length - 1]!.data;
  const draft = DesignBrief.safeParse({ sections: out.sections, flags: out.flags });
  if (!draft.success) return null;
  return {
    version: 1,
    sections: draft.data.sections,
    edited_at: new Date(0).toISOString(),
    after_send: false,
    sent_at: null,
    conversation_id: null,
  };
}

function aiDraft(run: AiRun): DesignBriefSections | null {
  const out = run.output;
  const draft = DesignBrief.safeParse({ sections: out?.sections, flags: out?.flags });
  return draft.success ? draft.data.sections : null;
}

const PHONE = /(?:\+91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}\b/;

function counterpartName(c: ConversationSummary): string {
  return c.counterpart.kind === 'professional'
    ? c.counterpart.display_name
    : (c.counterpart.name ?? 'Former member');
}

/**
 * AI-05 design brief, the document (TB3.5; prompt 66.5): sections reveal as the run finishes, each
 * editable with "Restore Tatva AI draft"; "Send to a professional" lists the homeowner's conversations
 * and confirms every time; a sent version is locked and a later change makes a new version
 * (D-TB-25). "Attach to a new enquiry" waits (D-TB-34).
 */
export function BriefDocument({ id }: { id: string }) {
  const { load, setRun, reload } = useAiRun(id);
  const { status } = useAiStatus();
  const offline = useIsOffline();
  const toast = useToast();
  const [editing, setEditing] = useState<EditableKey | null>(null);
  const [draft, setDraft] = useState('');
  const [editError, setEditError] = useState<string | null>(null);
  const [sendSheet, setSendSheet] = useState(false);
  const [conversations, setConversations] = useState<ConversationSummary[] | null>(null);
  const [target, setTarget] = useState<ConversationSummary | null>(null);
  const [sending, setSending] = useState(false);
  const [sendFailed, setSendFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [moodboardFailed, setMoodboardFailed] = useState<string | null>(null);

  useEffect(() => {
    if (!sendSheet || conversations) return;
    inboxApi
      .list('all', null, 50)
      .then((l) => setConversations(l.data))
      .catch(() => setConversations([]));
  }, [sendSheet, conversations]);

  const run = load.k === 'ready' ? load.run : null;
  const version = run ? latestVersion(run) : null;
  const original = run ? aiDraft(run) : null;
  const locked = !!version?.sent_at;
  const moodboardOn = !!status?.capabilities.moodboard?.enabled;

  async function save(key: EditableKey, text: string, asNew: boolean) {
    if (PHONE.test(text)) {
      setEditError(BRIEF.phoneTyped);
      return;
    }
    setBusy(true);
    setEditError(null);
    try {
      const value =
        key === 'questions_for_professional'
          ? text
              .split('\n')
              .map((l) => l.trim())
              .filter(Boolean)
              .slice(0, 6)
          : text;
      const next = await aiApi.editBrief(id, {
        ...(asNew ? { new_version: true } : {}),
        sections: { [key]: value },
      });
      setRun(next);
      setEditing(null);
    } catch (err) {
      setEditError(
        err instanceof ApiError && err.code === 'VALIDATION_FAILED'
          ? BRIEF.phoneTyped
          : BRIEF.saveFailed,
      );
    } finally {
      setBusy(false);
    }
  }

  async function send() {
    if (!target) return;
    setSending(true);
    setSendFailed(false);
    try {
      await aiApi.share(id, { conversation_id: target.id });
      const name = counterpartName(target);
      setTarget(null);
      setSendSheet(false);
      toast(BRIEF.sentToast(name));
      reload();
      router.push(`/messages/${target.id}`);
    } catch {
      setSendFailed(true);
    } finally {
      setSending(false);
    }
  }

  function openEdit(key: EditableKey) {
    if (!version) return;
    const v = version.sections[key];
    setDraft(Array.isArray(v) ? v.join('\n') : v);
    setEditError(null);
    setEditing(key);
  }

  let content: React.ReactNode;
  if (load.k === 'loading' || (load.k === 'ready' && load.working)) {
    content = (
      <View testID="ai-brief-writing" aria-busy style={styles.doc}>
        <Text variant="small" tone="secondary">
          {BRIEF.writingBrief}
        </Text>
        <Skeleton lines={6} />
      </View>
    );
  } else if (load.k === 'failed' || run?.status === 'failed' || run?.status === 'cancelled') {
    content = (
      <Banner
        tone="danger"
        title={BRIEF.failed}
        // MVP-T46: provider down or timed out says so.
        message={runErrorText(run?.error_code) ?? undefined}
        action={
          <Button
            label={BRIEF.tryAgain}
            variant="tertiary"
            size="sm"
            fullWidth={false}
            onPress={reload}
          />
        }
      />
    );
  } else if (run?.status === 'blocked_policy') {
    content = <Banner tone="danger" title={BRIEF.blocked} />;
  } else if (version) {
    content = (
      <View style={styles.doc} testID="ai-brief-document">
        <View style={styles.infoBar}>
          <Icon name="status-info" size={size.iconSm} color={color.infoText} />
          <Text variant="small" style={styles.infoText}>
            {BRIEF.infoBar}
          </Text>
        </View>
        <View style={styles.tags}>
          <AITag />
          {isTestAnswer(status) ? <Tag label={TEST_ANSWER} /> : null}
          {locked && version.sent_at ? (
            <Tag label={BRIEF.sent(formatDay(version.sent_at))} />
          ) : null}
        </View>
        {locked ? (
          <Banner tone="neutral" title={BRIEF.lockedTitle} message={BRIEF.lockedMessage} />
        ) : null}
        {BRIEF_SECTIONS.map(({ key, title }) => {
          const value = version.sections[key];
          const edited =
            key !== 'timeline' && original
              ? JSON.stringify(original[key]) !== JSON.stringify(value)
              : false;
          return (
            <View
              key={key}
              style={styles.section}
              accessibilityRole="summary"
              testID={`ai-brief-section-${key}`}
            >
              <View style={styles.sectionHead}>
                <Text variant="title3" accessibilityRole="header" style={styles.flex}>
                  {title}
                </Text>
                {key !== 'timeline' ? (
                  <IconButton icon="edit" label={BRIEF.edit(title)} onPress={() => openEdit(key)} />
                ) : null}
              </View>
              {Array.isArray(value) ? (
                value.map((line) => (
                  <Text key={line} variant="bodyLg">
                    {`• ${line}`}
                  </Text>
                ))
              ) : (
                <Text variant="bodyLg">{value}</Text>
              )}
              {edited ? (
                <Text variant="caption" tone="tertiary">
                  {BRIEF.editedByYou}
                </Text>
              ) : null}
              <Divider />
            </View>
          );
        })}
        {moodboardOn ? (
          <ListRow
            title={BRIEF.makeMoodboard}
            supporting={moodboardFailed ?? undefined}
            onPress={() => {
              setMoodboardFailed(null);
              void aiApi
                .createMoodboard({ from: { brief_run_id: id } })
                .then((m) => router.push(`/ai/moodboard/${m.id}`))
                .catch((err: unknown) =>
                  setMoodboardFailed(aiFailureLine(err) ?? BRIEF.moodboardFailed),
                );
            }}
          />
        ) : null}
        <Text variant="caption" tone="tertiary">
          {BRIEF.attachLater}
        </Text>
      </View>
    );
  }

  const footer =
    version && run?.status === 'done' ? (
      <Button
        label={sending ? BRIEF.sending : BRIEF.send}
        disabled={offline}
        reason={offline ? BRIEF.needsConnection : undefined}
        onPress={() => setSendSheet(true)}
      />
    ) : undefined;

  const editingTitle = BRIEF_SECTIONS.find((s) => s.key === editing)?.title ?? '';
  return (
    <PushedScreen title={BRIEF.appBar} footer={footer}>
      {content}

      <BottomSheet
        visible={editing !== null}
        onClose={() => setEditing(null)}
        title={editingTitle}
        footer={
          <View style={styles.stack}>
            <Button
              label={locked ? BRIEF.newVersion : BRIEF.done}
              disabled={busy}
              onPress={() => editing && void save(editing, draft, locked)}
            />
            {editing && original ? (
              <Button
                label={BRIEF.restore}
                variant="tertiary"
                onPress={() => {
                  const v = original[editing];
                  setDraft(Array.isArray(v) ? v.join('\n') : v);
                }}
              />
            ) : null}
          </View>
        }
      >
        <TextField
          label={editingTitle}
          value={draft}
          onChangeText={setDraft}
          multiline
          maxLength={1500}
          error={editError}
        />
      </BottomSheet>

      <BottomSheet
        visible={sendSheet && !target}
        onClose={() => setSendSheet(false)}
        title={BRIEF.sendTo}
      >
        {conversations === null ? <Skeleton lines={3} /> : null}
        {conversations?.length === 0 ? (
          <Text variant="small" tone="secondary">
            {BRIEF.noConversations}
          </Text>
        ) : null}
        {conversations?.map((c) => {
          const closed = c.status === 'declined' || c.status === 'closed';
          return (
            <ListRow
              key={c.id}
              title={counterpartName(c)}
              supporting={closed ? c.status : (c.category?.name ?? undefined)}
              disabled={closed}
              onPress={() => setTarget(c)}
            />
          );
        })}
      </BottomSheet>

      <Dialog
        visible={target !== null}
        title={target ? BRIEF.confirmTitle(counterpartName(target)) : ''}
        body={target ? BRIEF.confirmBody(counterpartName(target).split(' ')[0] ?? '') : undefined}
        confirmLabel={BRIEF.confirmSend}
        submittingLabel={BRIEF.sending}
        submitting={sending}
        error={sendFailed ? BRIEF.sendFailed : undefined}
        onConfirm={() => void send()}
        onCancel={() => setTarget(null)}
      />
    </PushedScreen>
  );
}

const styles = StyleSheet.create({
  doc: { gap: space[16], paddingTop: space[8] },
  infoBar: {
    flexDirection: 'row',
    gap: space[8],
    alignItems: 'center',
    padding: space[12],
    borderRadius: radius.card,
    backgroundColor: color.infoBg,
  },
  infoText: { flex: 1, color: color.infoText },
  tags: { flexDirection: 'row', gap: space[8], flexWrap: 'wrap' },
  section: { gap: space[8] },
  sectionHead: { flexDirection: 'row', alignItems: 'center', gap: space[8] },
  flex: { flex: 1 },
  stack: { gap: space[8] },
});
