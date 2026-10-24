import type { DeclineReasonCode } from '@tatva/core';
import { useState } from 'react';
import { View } from 'react-native';
import { Button } from '../Button';
import { Radio } from '../Choice';
import { BottomSheet } from '../Overlays';
import { Banner } from '../States';
import { Text } from '../Text';
import { TextField } from '../TextField';
import { DECLINE } from './copy';

export type DeclineOutcome = 'ok' | 'already' | 'network' | 'blocked';

const REASONS: DeclineReasonCode[] = [
  'not_my_service',
  'outside_service_area',
  'fully_booked',
  'project_size_mismatch',
  'other',
];

/**
 * The decline sheet (professional sheet `decl()`, ENQUIRY-006): the five canonical reasons and a
 * note, optional except for "Other" (D-P9-04). "Decline enquiry" waits for a reason. While
 * submitting the sheet cannot be dismissed; a 409 ("already replied") or 403 keeps the input
 * and leaves only "Close"; a network failure keeps everything for another try.
 */
export function DeclineSheet({
  visible,
  firstName,
  offline = false,
  onClose,
  onSubmit,
}: {
  visible: boolean;
  firstName: string;
  offline?: boolean;
  onClose: () => void;
  onSubmit: (reason: DeclineReasonCode, note: string | null) => Promise<DeclineOutcome>;
}) {
  const [reason, setReason] = useState<DeclineReasonCode | null>(null);
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<DeclineOutcome | null>(null);

  // A reopened sheet starts without the last error (adjust state while rendering).
  const [wasVisible, setWasVisible] = useState(visible);
  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (visible) setError(null);
  }

  const noteRequired = reason === 'other';
  const ended = error === 'already' || error === 'blocked';
  const ready = reason !== null && (!noteRequired || note.trim().length > 0) && !ended && !offline;

  const submit = async () => {
    if (!reason) return;
    setSubmitting(true);
    setError(null);
    const outcome = await onSubmit(reason, note.trim() ? note.trim() : null);
    setSubmitting(false);
    if (outcome === 'ok') {
      setReason(null);
      setNote('');
      onClose();
      return;
    }
    setError(outcome);
  };

  const banner =
    error === 'already'
      ? DECLINE.alreadyReplied
      : error === 'network'
        ? DECLINE.network
        : error === 'blocked'
          ? DECLINE.blocked
          : null;

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={DECLINE.title}
      dismissible={!submitting}
      notice={banner ? <Banner tone="danger" title={banner} urgent /> : undefined}
      footer={
        <>
          <Button
            label={DECLINE.submit}
            variant="destructive"
            loading={submitting}
            loadingLabel={DECLINE.submitting}
            onPress={() => void submit()}
            disabled={!ready}
            reason={offline ? DECLINE.offline : undefined}
          />
          <Button
            label={ended ? DECLINE.close : DECLINE.cancel}
            variant="tertiary"
            onPress={onClose}
            disabled={submitting}
          />
        </>
      }
    >
      <Text variant="body" tone="secondary">
        {DECLINE.consequence(firstName)}
      </Text>
      <Text variant="label">{DECLINE.reason}</Text>
      <View accessibilityRole="radiogroup">
        {REASONS.map((r) => (
          <Radio
            key={r}
            label={DECLINE.choices[r]}
            selected={reason === r}
            onSelect={() => setReason(r)}
            disabled={submitting}
          />
        ))}
      </View>
      <TextField
        label={noteRequired ? DECLINE.noteRequired : DECLINE.note}
        value={note}
        onChangeText={setNote}
        multiline
        maxLength={500}
        showCounter={note.length >= 450}
        helper={DECLINE.noteHelp(firstName)}
        readOnly={submitting}
      />
    </BottomSheet>
  );
}
