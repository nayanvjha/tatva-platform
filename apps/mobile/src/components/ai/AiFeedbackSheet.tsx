import type { AiFeedback, AiRunOutput } from '@tatva/contracts';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { Radio } from '@/components/Choice';
import { BottomSheet } from '@/components/Overlays';
import { Banner } from '@/components/States';
import { TextField } from '@/components/TextField';
import { aiApi } from '@/lib/ai';
import { useIsOffline } from '@/lib/connection';
import { space } from '@/theme';
import { FEEDBACK } from './copy';

/** The 300-character limit on `ai_run_outputs.feedback_text` (0020) and `UpdateAiRunOutput`. */
export const FEEDBACK_NOTE_MAX = 300;

const PROBLEMS: readonly AiFeedback[] = [
  'wrong_room',
  'changed_structure',
  'wrong_style',
  'low_quality',
  'other',
];

/**
 * Design parity P2.8, screens 052 ("What is wrong?" on a room picture) and 059 ("Was this useful?"
 * on a brief): a short reason list and an optional note on one Tatva AI result. It writes the
 * existing `feedback` and `feedback_text` on the output (`PATCH /ai/runs/{id}/outputs/{outputId}`,
 * MB-8, migration 0020), so there is no second feedback table. `problem` lists what went wrong;
 * `useful` adds "This is good" first. Sending closes the sheet; a failure keeps it open with the
 * note intact; offline turns Send off with the reason. The host mounts it per opening (keyed by the
 * output), so each opening starts from what was last sent.
 */
export function AiFeedbackSheet({
  visible,
  onClose,
  runId,
  outputId,
  mode,
  initial,
  onSent,
}: {
  visible: boolean;
  onClose: () => void;
  runId: string;
  outputId: string;
  mode: 'problem' | 'useful';
  /** What was sent before, so the sheet opens on it. */
  initial?: Pick<AiRunOutput, 'feedback' | 'feedback_text'> | null;
  onSent?: (out: AiRunOutput) => void;
}) {
  const offline = useIsOffline();
  const [reason, setReason] = useState<AiFeedback | null>(initial?.feedback ?? null);
  const [note, setNote] = useState(initial?.feedback_text ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reasons: readonly AiFeedback[] = mode === 'useful' ? ['liked', ...PROBLEMS] : PROBLEMS;

  async function send() {
    if (!reason) return;
    setBusy(true);
    setError(null);
    try {
      const trimmed = note.trim();
      const out = await aiApi.updateOutput(runId, outputId, {
        feedback: reason,
        feedback_text: trimmed.length > 0 ? trimmed : null,
      });
      onSent?.(out);
      onClose();
    } catch {
      setError(FEEDBACK.failed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      dismissible={!busy}
      title={mode === 'useful' ? FEEDBACK.usefulTitle : FEEDBACK.problemTitle}
      footer={
        <Button
          label={FEEDBACK.send}
          disabled={!reason || offline}
          reason={offline ? FEEDBACK.offline : !reason ? FEEDBACK.pickOne : undefined}
          loading={busy}
          onPress={() => void send()}
        />
      }
    >
      <View accessibilityRole="radiogroup" style={styles.list}>
        {reasons.map((r) => (
          <Radio
            key={r}
            label={FEEDBACK.reason[r]}
            selected={reason === r}
            disabled={busy}
            onSelect={() => setReason(r)}
          />
        ))}
      </View>
      <TextField
        label={mode === 'useful' ? FEEDBACK.noteLabelUseful : FEEDBACK.noteLabel}
        placeholder={FEEDBACK.notePlaceholder}
        optional
        multiline
        value={note}
        onChangeText={setNote}
        maxLength={FEEDBACK_NOTE_MAX}
        showCounter
        counterStyle="spaced"
        editable={!busy}
      />
      {error ? <Banner tone="danger" title={error} urgent /> : null}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  list: { gap: space[4] },
});
