import {
  EVIDENCE_CAPTION_MAX,
  MILESTONE_NOTE_MAX,
  REASON_MAX,
  REASON_MIN,
  type MilestoneDetail,
} from '@tatva/contracts';
import { useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { ListRow } from '@/components/Display';
import { BottomSheet, useToast } from '@/components/Overlays';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { pickRoomPhoto } from '@/lib/room-photo';
import { failureMessage, uploadFile, type PickedImage } from '@/lib/upload';
import { radius, space } from '@/theme';
import { milestoneApi, milestoneProblem } from './milestone-api';
import { MILESTONE } from './milestone-copy';
import { DateField } from './MilestoneParts';

/**
 * PR-12 Update a milestone (W4.04, professional), drawn as the action area of the milestone page:
 * Start, Add photo (the existing picker and the compressed upload with purpose `project_evidence`,
 * then POST /evidence), Submit for confirmation with an optional note, Move date with a reason (5 to
 * 280 characters) and Remind the homeowner of a submitted milestone (once a day). `PhotoAdder` is
 * shared with the homeowner, who may add photos too. A wrong state (409) reads the page again with
 * a plain line; the daily limit (429) and screened text (422) are written as plain lines too.
 */

type Outcome = (next: MilestoneDetail | null, message?: string, reload?: boolean) => void;

/** Whether photos and date moves are still open on this milestone. */
export const openForUpdates = (m: Pick<MilestoneDetail, 'status'>) =>
  m.status !== 'confirmed' && m.status !== 'withdrawn';

/**
 * Add one photo: choose camera or library, an optional caption, then upload and link it. A failed
 * link keeps the uploaded file, so a retry links the same photo once.
 */
export function PhotoAdder({
  projectId,
  milestoneId,
  disabled,
  onAdded,
}: {
  projectId: string;
  milestoneId: string;
  disabled?: boolean;
  onAdded: () => void;
}) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<PickedImage | null>(null);
  const [fileId, setFileId] = useState<string | null>(null);
  const [caption, setCaption] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setPicked(null);
    setFileId(null);
    setCaption('');
    setError(null);
  };
  const close = () => {
    if (busy) return;
    setOpen(false);
    reset();
  };

  const choose = async (source: 'camera' | 'library') => {
    setError(null);
    const p = await pickRoomPhoto(source);
    if (p === 'denied') {
      setError(MILESTONE.photosDenied);
      return;
    }
    if (!p) return;
    setPicked(p);
    setFileId(null);
  };

  const send = async () => {
    if (!picked) return;
    setBusy(true);
    setError(null);
    let id = fileId;
    try {
      if (!id) {
        id = (await uploadFile(picked, 'project_evidence')).fileId;
        setFileId(id);
      }
    } catch (err) {
      setError(failureMessage(err));
      setBusy(false);
      return;
    }
    try {
      await milestoneApi.addEvidence(projectId, {
        file_id: id,
        milestone_id: milestoneId,
        ...(caption.trim() ? { caption: caption.trim() } : {}),
      });
      setOpen(false);
      reset();
      toast(MILESTONE.photoAdded);
      onAdded();
    } catch (err) {
      const p = milestoneProblem(err);
      if (p.reload) {
        // The milestone changed meanwhile (409) or is gone: close and read the page again.
        setOpen(false);
        reset();
        toast(p.message);
        onAdded();
        return;
      }
      setError(p.message === MILESTONE.failed ? MILESTONE.photoFailed : p.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button
        label={MILESTONE.addPhoto}
        variant="secondary"
        icon="image-add"
        disabled={disabled}
        onPress={() => setOpen(true)}
        testID="milestone-add-photo"
      />
      <BottomSheet
        visible={open}
        onClose={close}
        title={MILESTONE.addPhotoTitle}
        dismissible={!busy}
        footer={
          picked ? (
            <Button
              label={MILESTONE.sendPhoto}
              loading={busy}
              loadingLabel={MILESTONE.sendingPhoto}
              onPress={() => void send()}
              testID="photo-send"
            />
          ) : undefined
        }
      >
        <View style={styles.body} testID="photo-sheet">
          {picked ? (
            <>
              <Image
                source={{ uri: picked.uri }}
                style={styles.preview}
                accessibilityLabel={MILESTONE.addPhotoTitle}
              />
              <TextField
                label={MILESTONE.caption}
                value={caption}
                onChangeText={setCaption}
                placeholder={MILESTONE.captionHint}
                maxLength={EVIDENCE_CAPTION_MAX}
                testID="photo-caption"
              />
            </>
          ) : (
            <>
              <ListRow
                icon="camera"
                title={MILESTONE.takePhoto}
                onPress={() => void choose('camera')}
                testID="photo-camera"
              />
              <ListRow
                icon="image"
                title={MILESTONE.choosePhoto}
                onPress={() => void choose('library')}
                testID="photo-library"
              />
            </>
          )}
          {error ? (
            <Text variant="small" tone="danger" accessibilityLiveRegion="polite">
              {error}
            </Text>
          ) : null}
        </View>
      </BottomSheet>
    </>
  );
}

/** The professional's actions on one milestone, by its status. */
export function MilestoneUpdatePanel({
  projectId,
  milestone: m,
  first,
  offline,
  onOutcome,
  onReload,
}: {
  projectId: string;
  milestone: MilestoneDetail;
  first: string;
  offline: boolean;
  onOutcome: Outcome;
  onReload: () => void;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState<null | 'start' | 'submit' | 'move' | 'remind'>(null);
  const [sheet, setSheet] = useState<null | 'submit' | 'move'>(null);
  const [note, setNote] = useState('');
  const [toDate, setToDate] = useState<string | null>(m.due_date);
  const [reason, setReason] = useState('');
  const [sheetError, setSheetError] = useState<string | null>(null);

  const run = async (
    kind: 'start' | 'submit' | 'move' | 'remind',
    call: () => Promise<MilestoneDetail | undefined>,
    done: string,
  ) => {
    setBusy(kind);
    setSheetError(null);
    try {
      const next = await call();
      setSheet(null);
      toast(done);
      onOutcome(next ?? null);
    } catch (err) {
      const p = milestoneProblem(err);
      if (sheet && !p.reload) setSheetError(p.message);
      else {
        setSheet(null);
        onOutcome(null, p.message, p.reload);
      }
    } finally {
      setBusy(null);
    }
  };

  const move = () => {
    const r = reason.trim();
    if (!toDate) return setSheetError(MILESTONE.dateError);
    if (toDate === m.due_date) return setSheetError(MILESTONE.sameDate);
    if (r.length < REASON_MIN) return setSheetError(MILESTONE.reasonShort);
    void run(
      'move',
      () => milestoneApi.move(projectId, m.id, { to_date: toDate, reason: r }),
      MILESTONE.movedToast,
    );
  };

  const openUpdates = openForUpdates(m);
  const idle = busy !== null || offline;

  return (
    <View style={styles.actions} testID="milestone-update">
      {m.status === 'planned' ? (
        <Button
          label={MILESTONE.start}
          loading={busy === 'start'}
          disabled={idle}
          onPress={() =>
            void run('start', () => milestoneApi.start(projectId, m.id), MILESTONE.startedToast)
          }
          testID="milestone-start"
        />
      ) : null}
      {m.status === 'in_progress' ? (
        <Button
          label={MILESTONE.submit}
          disabled={idle}
          onPress={() => {
            setNote('');
            setSheetError(null);
            setSheet('submit');
          }}
          testID="milestone-submit"
        />
      ) : null}
      {m.status === 'submitted' ? (
        <Button
          label={MILESTONE.remind(first)}
          variant="secondary"
          loading={busy === 'remind'}
          disabled={idle}
          onPress={() =>
            void run(
              'remind',
              () => milestoneApi.nudge(projectId, m.id).then(() => undefined),
              MILESTONE.reminded(first),
            )
          }
          testID="milestone-remind"
        />
      ) : null}
      {openUpdates ? (
        <PhotoAdder projectId={projectId} milestoneId={m.id} disabled={idle} onAdded={onReload} />
      ) : null}
      {openUpdates ? (
        <Button
          label={MILESTONE.move}
          variant="tertiary"
          disabled={idle}
          onPress={() => {
            setToDate(m.due_date);
            setReason('');
            setSheetError(null);
            setSheet('move');
          }}
          testID="milestone-move"
        />
      ) : null}

      <BottomSheet
        visible={sheet === 'submit'}
        onClose={() => setSheet(null)}
        title={MILESTONE.submitTitle}
        dismissible={busy === null}
        footer={
          <View style={styles.foot}>
            <Button
              label={MILESTONE.submit}
              loading={busy === 'submit'}
              loadingLabel={MILESTONE.submitting}
              onPress={() =>
                void run(
                  'submit',
                  () =>
                    milestoneApi.submit(projectId, m.id, note.trim() ? { note: note.trim() } : {}),
                  MILESTONE.submittedToast(first),
                )
              }
              testID="submit-confirm"
            />
            <Button
              label={MILESTONE.keep}
              variant="secondary"
              disabled={busy !== null}
              onPress={() => setSheet(null)}
            />
          </View>
        }
      >
        <View style={styles.body} testID="submit-sheet">
          <Text variant="body">{MILESTONE.submitBody(first)}</Text>
          <TextField
            label={MILESTONE.note}
            value={note}
            onChangeText={(t) => {
              setNote(t);
              setSheetError(null);
            }}
            placeholder={MILESTONE.noteHint}
            multiline
            maxLength={MILESTONE_NOTE_MAX}
            showCounter
            testID="submit-note"
          />
          {sheetError ? (
            <Text variant="small" tone="danger" accessibilityLiveRegion="polite">
              {sheetError}
            </Text>
          ) : null}
        </View>
      </BottomSheet>

      <BottomSheet
        visible={sheet === 'move'}
        onClose={() => setSheet(null)}
        title={MILESTONE.moveTitle}
        dismissible={busy === null}
        footer={
          <View style={styles.foot}>
            <Button
              label={MILESTONE.move}
              loading={busy === 'move'}
              loadingLabel={MILESTONE.moving}
              onPress={move}
              testID="move-confirm"
            />
            <Button
              label={MILESTONE.keep}
              variant="secondary"
              disabled={busy !== null}
              onPress={() => setSheet(null)}
            />
          </View>
        }
      >
        <View style={styles.body} testID="move-sheet">
          <Text variant="body">{MILESTONE.moveBody(first)}</Text>
          <Text variant="small" tone="secondary">
            {MILESTONE.current(m.due_date)}
          </Text>
          {sheet === 'move' ? (
            <DateField
              label={MILESTONE.newDate}
              initial={m.due_date}
              onChange={(d) => {
                setToDate(d);
                setSheetError(null);
              }}
              testID="move-date"
            />
          ) : null}
          <TextField
            label={MILESTONE.reason}
            value={reason}
            onChangeText={(t) => {
              setReason(t);
              setSheetError(null);
            }}
            placeholder={MILESTONE.reasonHint}
            helper={MILESTONE.reasonHelp}
            multiline
            maxLength={REASON_MAX}
            showCounter
            testID="move-reason"
          />
          {sheetError ? (
            <Text variant="small" tone="danger" accessibilityLiveRegion="polite">
              {sheetError}
            </Text>
          ) : null}
        </View>
      </BottomSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  actions: { gap: space[8] },
  body: { gap: space[12] },
  foot: { gap: space[8] },
  preview: {
    width: '100%',
    aspectRatio: 4 / 3,
    borderRadius: radius.img,
  },
});
