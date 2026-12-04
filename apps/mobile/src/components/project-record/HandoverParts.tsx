import {
  HANDOVER_LINE_NOTE_MAX,
  type HandoverLine,
  type HandoverResult,
  type ProjectExport,
} from '@tatva/contracts';
import type { IconName } from '@tatva/icons/native';
import { useEffect, useState } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { StatusPill } from '@/components/Display';
import { BottomSheet } from '@/components/Overlays';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { quantityText } from '@/lib/project-record';
import { color, radius, size, space, type Tone } from '@/theme';
import { exportBusy, handoverApi, handoverProblem, resultWords } from './handover-api';
import { HANDOVER } from './handover-copy';
import { ChoiceChips } from './IssueParts';

/**
 * Parts of PR-06 (W4.02): the result pill (always with its words), one line of the check, the
 * professional's check sheet and the handover pack panel with its progress, ready and failed states.
 * Tokens only. No amount is shown: handover is about what was done, not what it cost.
 */

const RESULT: Record<HandoverResult | 'none', { tone: Tone; icon: IconName }> = {
  as_agreed: { tone: 'success', icon: 'status-success' },
  changed: { tone: 'info', icon: 'status-info' },
  not_done: { tone: 'warning', icon: 'status-warning' },
  none: { tone: 'neutral', icon: 'status-not-started' },
};

/** A line's result in words with its tone, never colour alone. */
export function ResultPill({ result }: { result: HandoverResult | null }) {
  const r = RESULT[result ?? 'none'];
  return <StatusPill tone={r.tone} icon={r.icon} label={resultWords(result)} />;
}

/** One line of the accepted estimate with its check; the professional may check it. */
export function HandoverLineCard({
  line,
  onCheck,
  onChanges,
  disabled,
}: {
  line: HandoverLine;
  /** Present only for the professional while the job is in handover. */
  onCheck?: () => void;
  onChanges: (version: number) => void;
  disabled?: boolean;
}) {
  const qty = quantityText(line);
  return (
    <View
      style={styles.line}
      testID={`handover-line-${line.line_key}`}
      accessibilityLabel={`${line.label}. ${qty}. ${HANDOVER.resultLabel(resultWords(line.result))}`}
    >
      <Text variant="label">{line.label}</Text>
      <Text variant="caption" tone="secondary">
        {qty}
      </Text>
      <View style={styles.pills}>
        <ResultPill result={line.result} />
      </View>
      {line.changed_in_version !== null ? (
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={HANDOVER.changedInHint(line.changed_in_version)}
          onPress={() => onChanges(line.changed_in_version!)}
          style={styles.link}
          testID={`handover-changed-${line.line_key}`}
        >
          <Text variant="caption" tone="link">
            {HANDOVER.changedIn(line.changed_in_version)}
          </Text>
        </Pressable>
      ) : null}
      {line.note ? (
        <Text variant="caption" tone="secondary">
          {HANDOVER.proNote(line.note)}
        </Text>
      ) : null}
      {onCheck ? (
        <View style={styles.action}>
          <Button
            label={line.result === null ? HANDOVER.check : HANDOVER.recheck}
            variant="secondary"
            size="sm"
            fullWidth={false}
            disabled={disabled}
            accessibilityLabel={`${line.result === null ? HANDOVER.check : HANDOVER.recheck}: ${line.label}`}
            onPress={onCheck}
            testID={`handover-check-${line.line_key}`}
          />
        </View>
      ) : null}
    </View>
  );
}

/** The professional's check of one line: done as agreed, changed or not done, and a note. */
export function CheckLineSheet({
  line,
  busy,
  error,
  onClose,
  onSave,
}: {
  line: HandoverLine;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (result: HandoverResult, note: string) => void;
}) {
  const [result, setResult] = useState<HandoverResult | null>(line.result);
  const [note, setNote] = useState(line.note ?? '');
  const [missing, setMissing] = useState(false);
  const save = () => {
    if (!result) {
      setMissing(true);
      return;
    }
    onSave(result, note.trim());
  };
  return (
    <BottomSheet
      visible
      onClose={() => !busy && onClose()}
      title={HANDOVER.checkTitle}
      dismissible={!busy}
      footer={
        <Button
          label={HANDOVER.checkSave}
          loading={busy}
          loadingLabel={HANDOVER.checkSaving}
          onPress={save}
          testID="check-save"
        />
      }
    >
      <View style={styles.sheet} testID="check-sheet">
        <Text variant="label">{line.label}</Text>
        <ChoiceChips<HandoverResult | 'none'>
          label={HANDOVER.checkField}
          options={(['as_agreed', 'changed', 'not_done'] as const).map((r) => ({
            value: r,
            label: HANDOVER.result[r],
          }))}
          value={result ?? 'none'}
          onChange={(v) => {
            if (v !== 'none') {
              setResult(v);
              setMissing(false);
            }
          }}
          testID="check-result"
        />
        {missing ? (
          <Text variant="caption" tone="danger" accessibilityLiveRegion="polite">
            {HANDOVER.checkPick}
          </Text>
        ) : null}
        <TextField
          label={HANDOVER.checkNote}
          value={note}
          onChangeText={setNote}
          placeholder={HANDOVER.checkNoteHint}
          helper={HANDOVER.checkNoteHelp}
          multiline
          maxLength={HANDOVER_LINE_NOTE_MAX}
          showCounter
          testID="check-note"
        />
        {error ? (
          <Text variant="small" tone="danger" accessibilityLiveRegion="polite" testID="check-error">
            {error}
          </Text>
        ) : null}
      </View>
    </BottomSheet>
  );
}

/**
 * The handover pack: make it, watch it being made (stage in words and a step count), open the ready
 * PDF through a fresh five-minute link, or try again after a failure. An export already being made
 * when the page opens is followed straight away.
 */
export function PackPanel({
  projectId,
  initial,
  pollMs,
  offline,
}: {
  projectId: string;
  initial: ProjectExport | null;
  pollMs: number;
  offline: boolean;
}) {
  const [exp, setExp] = useState<ProjectExport | null>(initial);
  const [busy, setBusy] = useState<'make' | 'open' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const following = exportBusy(exp);
  const exportId = exp?.id ?? null;

  // One read per tick while the pack is being made; every answer (even an unchanged one) and every
  // failed read arms the next tick. Offline it waits for the connection.
  useEffect(() => {
    if (!following || !exportId || offline) return;
    let live = true;
    const t = setTimeout(() => {
      handoverApi.getExport(projectId, exportId).then(
        (next) => {
          if (!live) return;
          setExp(next);
          setTick((n) => n + 1);
        },
        () => live && setTick((n) => n + 1),
      );
    }, pollMs);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [projectId, exportId, following, offline, pollMs, tick]);

  const make = async () => {
    setBusy('make');
    setError(null);
    try {
      setExp(await handoverApi.createExport(projectId));
    } catch (err) {
      setError(handoverProblem(err).message);
    } finally {
      setBusy(null);
    }
  };

  const open = async () => {
    if (!exp) return;
    setBusy('open');
    setError(null);
    try {
      const fresh = await handoverApi.getExport(projectId, exp.id);
      setExp(fresh);
      if (fresh.status === 'ready' && fresh.url) await Linking.openURL(fresh.url);
      else setError(HANDOVER.packOpenFailed);
    } catch {
      setError(HANDOVER.packOpenFailed);
    } finally {
      setBusy(null);
    }
  };

  const total = exp?.progress_total ?? 0;
  const done = Math.min(exp?.progress_done ?? 0, total);

  return (
    <View style={styles.pack} testID="pack-panel">
      <Text variant="title3" accessibilityRole="header">
        {HANDOVER.packTitle}
      </Text>
      <Text variant="small" tone="secondary">
        {HANDOVER.packBody}
      </Text>
      {exp && following ? (
        <View style={styles.packState} testID="pack-preparing" accessibilityLiveRegion="polite">
          <Text variant="label">{HANDOVER.packPreparing}</Text>
          <Text variant="caption" tone="secondary">
            {total > 0
              ? `${HANDOVER.stage[exp.stage]}. ${HANDOVER.packProgress(done, total)}`
              : HANDOVER.stage[exp.stage]}
          </Text>
          <View
            style={styles.track}
            accessibilityRole="progressbar"
            accessibilityLabel={HANDOVER.packPreparing}
            accessibilityValue={total > 0 ? { min: 0, max: total, now: done } : undefined}
            testID="pack-progress"
          >
            <View
              style={[styles.fill, { width: total > 0 ? `${(done / total) * 100}%` : '10%' }]}
            />
          </View>
        </View>
      ) : null}
      {exp?.status === 'ready' ? (
        <View style={styles.packState} testID="pack-ready">
          <Text variant="label">{HANDOVER.packReady}</Text>
          <Text variant="caption" tone="secondary">
            {`${exp.file_name}. ${HANDOVER.packReadyMeta(exp.page_count)}`}
          </Text>
          <Button
            label={HANDOVER.packOpen}
            icon="download"
            loading={busy === 'open'}
            loadingLabel={HANDOVER.packOpening}
            disabled={offline || busy !== null}
            onPress={() => void open()}
            testID="pack-open"
          />
        </View>
      ) : null}
      {exp?.status === 'failed' ? (
        <Text variant="small" tone="danger" accessibilityLiveRegion="polite" testID="pack-failed">
          {HANDOVER.packFailed}
        </Text>
      ) : null}
      {following ? null : (
        <Button
          label={
            exp?.status === 'failed'
              ? HANDOVER.packRetry
              : exp?.status === 'ready'
                ? HANDOVER.packAgain
                : HANDOVER.packMake
          }
          variant={exp?.status === 'ready' ? 'tertiary' : 'secondary'}
          icon={exp?.status === 'failed' ? 'refresh' : undefined}
          loading={busy === 'make'}
          loadingLabel={HANDOVER.packMaking}
          disabled={offline || busy !== null}
          onPress={() => void make()}
          testID="pack-make"
        />
      )}
      {error ? (
        <Text variant="small" tone="danger" accessibilityLiveRegion="polite" testID="pack-error">
          {error}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  line: {
    gap: space[4],
    padding: space[16],
    borderRadius: radius.card,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
    backgroundColor: color.surfaceCard,
  },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8], marginVertical: space[4] },
  link: { minHeight: size.target, justifyContent: 'center', alignSelf: 'flex-start' },
  action: { marginTop: space[8] },
  sheet: { gap: space[16] },
  pack: {
    gap: space[8],
    padding: space[16],
    borderRadius: radius.card,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
    backgroundColor: color.surfaceCard,
  },
  packState: { gap: space[4], marginTop: space[8] },
  track: {
    height: space[4],
    borderRadius: radius.ctl,
    backgroundColor: color.borderSubtle,
    overflow: 'hidden',
    marginTop: space[4],
  },
  fill: { height: space[4], backgroundColor: color.actionPrimary },
});
