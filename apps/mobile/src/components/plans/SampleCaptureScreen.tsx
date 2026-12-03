import type { SpecificationLine, SpecificationList } from '@tatva/contracts';
import { useCallback, useEffect, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { PushedScreen } from '@/components/PushedScreen';
import { Banner } from '@/components/States';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { ApiError } from '@/lib/api';
import { pickRoomPhoto } from '@/lib/room-photo';
import {
  lineWords,
  photoUri,
  SAMPLE_COPY,
  sampleAction,
  samplesApi,
} from '@/lib/spec-samples';
import { uploadFile, type PickedImage } from '@/lib/upload';
import { space } from '@/theme';

/** A recording in progress: kept across a failed send, so a retry sends the same photo once. */
interface Capture {
  lineId: string;
  sampleId: string | null;
  picked: PickedImage | null;
  fileId: string | null;
  note: string;
  batch: string;
  status: 'idle' | 'sending' | 'failed';
}

/**
 * Scenario 2 W3.02: a plan's specification lines with their sample state, on the phone. A writer of
 * the plan records the sample photo at site (camera, the same compressed upload as site photos) and
 * sends it; the homeowner sees the photo with the line as its alt text and approves or rejects it
 * with a reason. Every state is written in words. Checked on the founder's iPhone and the low-end
 * Android phone only.
 */
export function SampleCaptureScreen({ planId }: { planId: string }) {
  const [list, setList] = useState<SpecificationList | null>(null);
  const [error, setError] = useState('');
  const [capture, setCapture] = useState<Capture | null>(null);
  const [rejecting, setRejecting] = useState<{ sampleId: string; reason: string } | null>(null);

  const load = useCallback(async () => {
    try {
      setList(await samplesApi.list(planId));
    } catch {
      setError(SAMPLE_COPY.failed);
    }
  }, [planId]);
  useEffect(() => {
    let stopped = false;
    samplesApi.list(planId).then(
      (l) => {
        if (!stopped) setList(l);
      },
      (e: unknown) => {
        if (stopped) return;
        setError(e instanceof ApiError && e.status === 404 ? SAMPLE_COPY.off : SAMPLE_COPY.failed);
      },
    );
    return () => {
      stopped = true;
    };
  }, [planId]);

  const takePhoto = async (c: Capture) => {
    const picked = await pickRoomPhoto('camera');
    if (!picked || picked === 'denied') return;
    setCapture({ ...c, picked, fileId: null, status: 'idle' });
  };

  const send = async (c: Capture) => {
    if (!c.picked) return;
    setCapture({ ...c, status: 'sending' });
    let sampleId = c.sampleId;
    let fileId = c.fileId;
    try {
      sampleId ??= (await samplesApi.request(planId, c.lineId)).id;
      fileId ??= (await uploadFile(c.picked, 'spec_sample')).fileId;
      await samplesApi.record(planId, c.lineId, sampleId, {
        file_id: fileId,
        ...(c.note.trim() ? { note: c.note.trim() } : {}),
        ...(c.batch.trim() ? { batch_ref: c.batch.trim() } : {}),
      });
      setCapture(null);
      await load();
    } catch {
      // Keep the sample and the uploaded file: the retry records the same photo once (AC-07).
      setCapture({ ...c, sampleId, fileId, status: 'failed' });
    }
  };

  const decide = async (sampleId: string, approve: boolean, reason?: string) => {
    if (!list?.project_id) return;
    try {
      await samplesApi.decide(list.project_id, sampleId, approve, reason);
      setRejecting(null);
      await load();
    } catch {
      setError(SAMPLE_COPY.failed);
    }
  };

  if (!list)
    return (
      <PushedScreen title={SAMPLE_COPY.title}>
        <Text variant="bodyLg" tone="secondary" accessibilityLiveRegion="polite">
          {error || SAMPLE_COPY.loading}
        </Text>
      </PushedScreen>
    );

  const can = { write: list.can_write, decide: list.can_decide_samples };
  const row = (l: SpecificationLine) => {
    const s = l.sample;
    const words = lineWords(l);
    const uri = photoUri(s);
    const action = sampleAction(l, can);
    const mine = capture?.lineId === l.id ? capture : null;
    return (
      <View key={l.id} style={styles.line} testID={`sample-line-${l.id}`}>
        <Text variant="bodyLg">{words}</Text>
        <Text variant="body" testID={`sample-state-${l.id}`}>
          {SAMPLE_COPY.state[l.sample_state]}
          {s?.reject_reason ? `: ${s.reject_reason}` : ''}
        </Text>
        {l.sample_state !== 'approved' ? (
          <Text variant="body" tone="secondary">
            {SAMPLE_COPY.screenNote}
          </Text>
        ) : null}
        {s?.stale ? <Text variant="body">{SAMPLE_COPY.stale}</Text> : null}
        {uri ? (
          <Image
            source={{ uri }}
            style={styles.photo}
            accessibilityLabel={`Sample photo: ${words}`}
            accessible
          />
        ) : null}
        {action === 'record' && !mine ? (
          <Button
            label={SAMPLE_COPY.record}
            variant="secondary"
            onPress={() =>
              setCapture({
                lineId: l.id,
                sampleId: l.sample_state === 'requested' && s ? s.id : null,
                picked: null,
                fileId: null,
                note: '',
                batch: '',
                status: 'idle',
              })
            }
          />
        ) : null}
        {mine ? (
          <View style={styles.form}>
            {mine.picked ? (
              <Image
                source={{ uri: mine.picked.uri }}
                style={styles.photo}
                accessibilityLabel={`Sample photo: ${words}`}
                accessible
              />
            ) : null}
            <Button
              label={SAMPLE_COPY.takePhoto}
              variant="secondary"
              onPress={() => void takePhoto(mine)}
            />
            <TextField
              label={SAMPLE_COPY.note}
              value={mine.note}
              maxLength={300}
              onChangeText={(note) => setCapture({ ...mine, note })}
            />
            <TextField
              label={SAMPLE_COPY.batch}
              value={mine.batch}
              maxLength={60}
              onChangeText={(batch) => setCapture({ ...mine, batch })}
            />
            {mine.status === 'failed' ? (
              <Banner tone="warning" title={SAMPLE_COPY.uploadFailed} />
            ) : null}
            <Button
              label={
                mine.status === 'sending'
                  ? SAMPLE_COPY.sending
                  : mine.status === 'failed'
                    ? SAMPLE_COPY.retry
                    : SAMPLE_COPY.send
              }
              disabled={!mine.picked || mine.status === 'sending'}
              onPress={() => void send(mine)}
              testID="send-sample"
            />
          </View>
        ) : null}
        {action === 'decide' && s ? (
          rejecting?.sampleId === s.id ? (
            <View style={styles.form}>
              <TextField
                label={SAMPLE_COPY.reason}
                value={rejecting.reason}
                maxLength={300}
                onChangeText={(reason) => setRejecting({ sampleId: s.id, reason })}
              />
              <Button
                label={SAMPLE_COPY.confirmReject}
                disabled={rejecting.reason.trim().length < 3}
                onPress={() => void decide(s.id, false, rejecting.reason.trim())}
              />
            </View>
          ) : (
            <View style={styles.form}>
              <Button label={SAMPLE_COPY.approve} onPress={() => void decide(s.id, true)} />
              <Button
                label={SAMPLE_COPY.reject}
                variant="secondary"
                onPress={() => setRejecting({ sampleId: s.id, reason: '' })}
              />
            </View>
          )
        ) : null}
      </View>
    );
  };

  return (
    <PushedScreen title={SAMPLE_COPY.title}>
      {error ? <Banner tone="warning" title={error} /> : null}
      {list.lines.length === 0 ? (
        <Text variant="bodyLg" tone="secondary">
          {SAMPLE_COPY.empty}
        </Text>
      ) : (
        list.lines.map(row)
      )}
    </PushedScreen>
  );
}

const styles = StyleSheet.create({
  line: { gap: space[8], paddingVertical: space[12] },
  form: { gap: space[8] },
  photo: { width: '100%', aspectRatio: 4 / 3 },
});
