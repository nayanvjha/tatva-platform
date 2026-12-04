import {
  ISSUE_DETAIL_MAX,
  ISSUE_LOCATION_MAX,
  ISSUE_TITLE_MAX,
  type IssueDetail,
  type IssueKind,
  type IssueRoom,
  type IssueSeverity,
  type ProjectSide,
  type RaiseIssueBody,
} from '@tatva/contracts';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { BottomSheet } from '@/components/Overlays';
import { Select } from '@/components/Select';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { recordProblemOf } from '@/lib/project-record';
import { failureMessage } from '@/lib/upload';
import { space } from '@/theme';
import { defaultDue, issueApi, issueProblem, otherSide } from './issue-api';
import { ISSUE } from './issue-copy';
import { ChoiceChips, PhotoPicks, uploadPicks, type PhotoPick } from './IssueParts';
import { todayIst } from './milestone-api';
import { DateField } from './MilestoneParts';

const roomKey = (r: IssueRoom) => `${r.plan_id}:${r.plan_version}:${r.plan_room_id}`;
const NO_ROOM = 'none';

/**
 * The Add snag sheet (W4.01, PR-05 and PR-04a): kind (snag or issue), title, details, severity
 * chips, who fixes it (Me or the other person, sent as a side), a due date not before today (today
 * plus three days to start), a room from the linked plan or a typed place when there is no plan,
 * and 1 to 6 photos for a snag through the existing picker and upload (purpose
 * `project_evidence`). Opened from a milestone it carries that milestone's id. Uploaded photos are
 * kept across a failed send, so a retry never uploads them twice. Server rules are plain lines.
 */
export function AddSnagSheet({
  visible,
  projectId,
  mySide,
  first,
  rooms,
  milestoneId,
  onClose,
  onAdded,
  onStale,
}: {
  visible: boolean;
  projectId: string;
  mySide: ProjectSide;
  first: string;
  rooms: IssueRoom[];
  milestoneId?: string;
  onClose: () => void;
  onAdded: (issue: IssueDetail) => void;
  /** The job changed meanwhile (frozen or no longer active): close and read the page again. */
  onStale: (message: string) => void;
}) {
  const [kind, setKind] = useState<IssueKind>(milestoneId ? 'issue' : 'snag');
  const [title, setTitle] = useState('');
  const [detail, setDetail] = useState('');
  const [severity, setSeverity] = useState<IssueSeverity>('minor');
  const [owner, setOwner] = useState<ProjectSide>(otherSide(mySide));
  const [due, setDue] = useState<string | null>(() => defaultDue());
  const [room, setRoom] = useState<string>(NO_ROOM);
  const [place, setPlace] = useState('');
  const [picks, setPicks] = useState<PhotoPick[]>([]);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const titleOk = title.trim().length > 0;
  const past = !!due && due < todayIst();
  const photosOk = kind !== 'snag' || picks.length > 0;
  const dueError = !tried ? null : !due ? ISSUE.datePast : past ? ISSUE.datePast : null;

  const close = () => {
    if (!busy) onClose();
  };

  const send = async () => {
    setTried(true);
    setError(null);
    if (!titleOk || !due || past || !photosOk) return;
    setBusy(true);
    let ids: string[] = [];
    try {
      ids =
        kind === 'snag' || picks.length > 0
          ? await uploadPicks(picks, (i, fileId) =>
              setPicks((now) => now.map((p, j) => (j === i ? { ...p, fileId } : p))),
            )
          : [];
    } catch (err) {
      setError(failureMessage(err));
      setBusy(false);
      return;
    }
    const chosen = rooms.find((r) => roomKey(r) === room);
    const body: RaiseIssueBody = {
      kind,
      title: title.trim(),
      ...(detail.trim() ? { detail: detail.trim() } : {}),
      severity,
      owner,
      due_date: due,
      ...(milestoneId ? { milestone_id: milestoneId } : {}),
      ...(chosen
        ? {
            plan_id: chosen.plan_id,
            plan_version: chosen.plan_version,
            plan_room_id: chosen.plan_room_id,
          }
        : place.trim()
          ? { location_note: place.trim() }
          : {}),
      file_ids: ids,
    };
    try {
      const made = await issueApi.raise(projectId, body);
      onAdded(made);
    } catch (err) {
      const prob = issueProblem(err);
      // The daily limit on new snags (429) is not the reminder limit the other screens mean.
      if (recordProblemOf(err).kind === 'rate_limited') setError(ISSUE.raiseLimited);
      else if (prob.reload) onStale(prob.message);
      else setError(prob.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <BottomSheet
      visible={visible}
      onClose={close}
      title={milestoneId ? ISSUE.raiseFromMilestone : ISSUE.addTitle}
      dismissible={!busy}
      footer={
        <View style={styles.foot}>
          <Button
            label={kind === 'snag' ? ISSUE.send : ISSUE.sendIssue}
            loading={busy}
            loadingLabel={ISSUE.sending}
            onPress={() => void send()}
            testID="snag-send"
          />
          <Button label={ISSUE.keep} variant="secondary" disabled={busy} onPress={close} />
        </View>
      }
    >
      <View style={styles.body} testID="snag-sheet">
        <ChoiceChips
          label={ISSUE.fieldKind}
          value={kind}
          onChange={setKind}
          options={[
            { value: 'snag', label: ISSUE.kind.snag },
            { value: 'issue', label: ISSUE.kind.issue },
          ]}
          testID="snag-kind"
        />
        <Text variant="caption" tone="secondary">
          {ISSUE.kindHelp[kind]}
        </Text>
        <TextField
          label={ISSUE.fieldTitle}
          value={title}
          onChangeText={setTitle}
          placeholder={ISSUE.fieldTitleHint}
          maxLength={ISSUE_TITLE_MAX}
          showCounter
          error={tried && !titleOk ? ISSUE.fieldTitleNeeded : null}
          testID="snag-title"
        />
        <TextField
          label={ISSUE.fieldDetail}
          value={detail}
          onChangeText={setDetail}
          placeholder={ISSUE.fieldDetailHint}
          multiline
          maxLength={ISSUE_DETAIL_MAX}
          showCounter
          testID="snag-detail"
        />
        <ChoiceChips
          label={ISSUE.fieldSeverity}
          value={severity}
          onChange={setSeverity}
          options={(['minor', 'major', 'critical'] as const).map((s) => ({
            value: s,
            label: ISSUE.severity[s],
          }))}
          testID="snag-severity"
        />
        <ChoiceChips
          label={ISSUE.fieldOwner}
          value={owner}
          onChange={setOwner}
          options={[
            { value: otherSide(mySide), label: first },
            { value: mySide, label: ISSUE.ownerMe },
          ]}
          testID="snag-owner"
        />
        <DateField
          label={ISSUE.fieldDue}
          initial={due}
          onChange={setDue}
          error={dueError}
          testID="snag-due"
        />
        {rooms.length > 0 ? (
          <Select
            label={ISSUE.fieldRoom}
            value={room}
            options={[
              { value: NO_ROOM, label: ISSUE.fieldRoomNone },
              ...rooms.map((r) => ({ value: roomKey(r), label: r.name })),
            ]}
            onChange={setRoom}
          />
        ) : null}
        {rooms.length === 0 || room === NO_ROOM ? (
          <TextField
            label={ISSUE.fieldLocation}
            value={place}
            onChangeText={setPlace}
            placeholder={ISSUE.fieldLocationHint}
            maxLength={ISSUE_LOCATION_MAX}
            testID="snag-place"
          />
        ) : null}
        <PhotoPicks
          picks={picks}
          onChange={setPicks}
          help={kind === 'snag' ? ISSUE.photosHelpSnag : ISSUE.photosHelpIssue}
          error={tried && !photosOk ? ISSUE.photosNeeded : null}
          disabled={busy}
          testID="snag-photos"
        />
        {error ? (
          <Text variant="small" tone="danger" accessibilityLiveRegion="polite" testID="snag-error">
            {error}
          </Text>
        ) : null}
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: space[16] },
  foot: { gap: space[8] },
});
