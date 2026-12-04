import {
  ISSUE_DETAIL_MAX,
  ISSUE_RESOLUTION_MAX,
  ISSUE_TITLE_MAX,
  REASON_MAX,
  REASON_MIN,
  type IssueDetail,
  type IssueSeverity,
  type PatchIssueBody,
  type Project,
  type ProjectSide,
} from '@tatva/contracts';
import { router, type Href } from 'expo-router';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Image, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppBar } from '@/components/AppBar';
import { Button } from '@/components/Button';
import { BottomSheet, useToast } from '@/components/Overlays';
import { Banner, ErrorState, Skeleton } from '@/components/States';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { useIsOffline } from '@/lib/connection';
import { formatDay } from '@/lib/dates';
import {
  firstOf,
  projectRecordApi,
  recordProblemOf,
  type RecordProblem,
} from '@/lib/project-record';
import { failureMessage } from '@/lib/upload';
import { color, radius, size, space } from '@/theme';
import {
  historyLine,
  issueActions,
  issueApi,
  issueProblem,
  otherSide,
  placeOf,
  sideWords,
} from './issue-api';
import { ISSUE } from './issue-copy';
import { issuesReadOnly } from './IssuesScreen';
import {
  ChoiceChips,
  IssueStatusPill,
  PhotoPicks,
  SeverityPill,
  uploadPicks,
  type PhotoPick,
} from './IssueParts';
import { photoSource, todayIst } from './milestone-api';
import { DateField } from './MilestoneParts';
import { counterpartOf } from './ProjectHomeScreen';

type Load =
  | { kind: 'loading' }
  | { kind: 'problem'; problem: RecordProblem }
  | { kind: 'ready'; project: Project; issue: IssueDetail };

type Sheet = null | 'fix' | 'accept' | 'reopen' | 'edit';
type Busy = null | 'start' | 'fix' | 'accept' | 'reopen' | 'edit' | 'remind';

/**
 * PR-05a one snag or issue (W4.01, both seats): severity and status in words, owner, due date and
 * overdue days in words, place, details, photos as a two-column grid (the report photos, then the
 * fix photos, each labelled with its caption or "Snag photo n of m"), the resolution note and the
 * status history in words with reopen reasons. Actions follow the W4.01 rules: the owner starts and
 * marks fixed (a snag needs a fix photo); the side that did not fix accepts or reopens with a
 * reason; the raiser edits while open; the professional who fixed may remind once a day. A frozen
 * or inactive job shows a banner and no actions; offline, actions are disabled.
 */
export function IssueDetailScreen({ id, issueId }: { id: string; issueId: string }) {
  const offline = useIsOffline();
  const toast = useToast();
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [sheetError, setSheetError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    Promise.all([projectRecordApi.get(id), issueApi.get(id, issueId)]).then(
      ([project, issue]) => {
        if (live) setLoad({ kind: 'ready', project, issue });
      },
      (err: unknown) => {
        if (!live) return;
        setLoad((prev) =>
          prev.kind === 'ready' ? prev : { kind: 'problem', problem: recordProblemOf(err) },
        );
      },
    );
    return () => {
      live = false;
    };
  }, [id, issueId, attempt]);
  const reload = useCallback(() => setAttempt((a) => a + 1), []);

  const back = () =>
    router.canGoBack() ? router.back() : router.replace(`/record/${id}/issues` as Href);

  if (load.kind !== 'ready') {
    return (
      <SafeAreaView style={styles.safe}>
        <AppBar variant="back" title={ISSUE.detailTitle} onBack={back} />
        <View style={load.kind === 'loading' ? styles.pad : styles.center}>
          {load.kind === 'loading' ? (
            <Skeleton preset="lines" lines={8} />
          ) : load.problem.kind === 'not_found' ? (
            <ErrorState
              variant="not-available"
              title={ISSUE.notFoundTitle}
              message={ISSUE.notFoundBody}
            />
          ) : (
            <ErrorState title={ISSUE.failedTitle} message={ISSUE.failedBody} onRetry={reload} />
          )}
        </View>
      </SafeAreaView>
    );
  }

  const p = load.project;
  const i = load.issue;
  const me = p.my_side;
  const first = firstOf(counterpartOf(p));
  const readOnly = issuesReadOnly(p);
  const can = issueActions(i, me);
  const project = p;
  const report = i.photos.filter((ph) => ph.role === 'report');
  const fixes = i.photos.filter((ph) => ph.role === 'fix');
  const place = placeOf(i);

  const openSheet = (s: Sheet) => {
    setSheetError(null);
    setSheet(s);
  };

  /** Run one write; on a wrong state (409) or a missing snag, close and read the page again. */
  const run = async (
    kind: Exclude<Busy, null>,
    call: () => Promise<IssueDetail | undefined>,
    done: string,
  ) => {
    setBusy(kind);
    setSheetError(null);
    setNotice(null);
    try {
      const next = await call();
      setSheet(null);
      toast(done);
      if (next) setLoad({ kind: 'ready', project, issue: next });
    } catch (err) {
      const prob = issueProblem(err);
      if (sheet && !prob.reload) setSheetError(prob.message);
      else {
        setSheet(null);
        setNotice(prob.message);
        if (prob.reload) reload();
      }
    } finally {
      setBusy(null);
    }
  };

  const idle = busy !== null || offline;
  const anyAction = can.start || can.fix || can.accept || can.reopen || can.edit || can.remind;

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom', 'left', 'right']}>
      <AppBar
        variant="back"
        title={i.kind === 'snag' ? ISSUE.detailTitle : ISSUE.detailTitleIssue}
        onBack={back}
      />
      <ScrollView contentContainerStyle={styles.scroll} testID="issue-scroll">
        <View style={styles.head}>
          <Text variant="caption" tone="tertiary">
            {ISSUE.kind[i.kind]}
          </Text>
          <Text variant="title2" accessibilityRole="header">
            {i.title}
          </Text>
          <View style={styles.pills}>
            <SeverityPill severity={i.severity} />
            <IssueStatusPill status={i.status} />
          </View>
          <Text variant="small">{ISSUE.owner(sideWords(i.owner, me, first))}</Text>
          <Text variant="small" tone="secondary">
            {ISSUE.due(i.due_date)}
          </Text>
          {i.overdue ? (
            <Text variant="small" style={styles.overdue} testID="issue-overdue">
              {ISSUE.overdue(i.days_overdue)}
            </Text>
          ) : null}
          <Text variant="caption" tone="secondary">
            {ISSUE.raisedBy(sideWords(i.raised_by, me, first))}
            {i.reopen_count > 0 ? `. ${ISSUE.reopened(i.reopen_count)}` : ''}
          </Text>
        </View>

        {readOnly ? (
          <View style={styles.block} testID="issue-read-only">
            <Banner tone="neutral" title={readOnly.title} message={readOnly.body || undefined} />
          </View>
        ) : null}
        {notice ? (
          <View style={styles.block} testID="issue-notice">
            <Banner tone="warning" title={notice} />
          </View>
        ) : null}

        <Section title={ISSUE.location}>
          <Text variant="body">{place ?? ISSUE.noLocation}</Text>
        </Section>

        <Section title={ISSUE.detailSection}>
          <Text variant="body">{i.detail.trim() || ISSUE.detailNone}</Text>
        </Section>

        <Section title={ISSUE.photosReport}>
          <PhotoGrid
            photos={report}
            offset={0}
            total={i.photos.length}
            testID="issue-photos-report"
          />
        </Section>

        {fixes.length > 0 || i.status === 'fixed' || i.status === 'accepted' ? (
          <Section title={ISSUE.photosFix}>
            <PhotoGrid
              photos={fixes}
              offset={report.length}
              total={i.photos.length}
              testID="issue-photos-fix"
            />
          </Section>
        ) : null}

        {i.resolution_note ? (
          <Section title={ISSUE.resolution}>
            <Text variant="body">{i.resolution_note}</Text>
          </Section>
        ) : null}

        <Section title={ISSUE.historyTitle}>
          {i.history.length === 0 ? (
            <Text variant="small" tone="secondary">
              {ISSUE.historyNone}
            </Text>
          ) : (
            i.history.map((c, n) => (
              <View key={`${c.created_at}:${n}`} style={styles.change} testID="issue-history">
                <Text variant="small">{historyLine(c, me, first)}</Text>
                <Text variant="caption" tone="tertiary">
                  {ISSUE.historyOn(formatDay(c.created_at))}
                </Text>
              </View>
            ))
          )}
        </Section>

        {readOnly || !anyAction ? null : (
          <View style={styles.actions} testID="issue-actions">
            {can.start ? (
              <Button
                label={ISSUE.start}
                loading={busy === 'start'}
                disabled={idle}
                onPress={() =>
                  void run('start', () => issueApi.start(id, i.id), ISSUE.startedToast)
                }
                testID="issue-start"
              />
            ) : null}
            {can.fix ? (
              <Button
                label={ISSUE.markFixed}
                disabled={idle}
                onPress={() => openSheet('fix')}
                testID="issue-fix"
              />
            ) : null}
            {can.accept ? (
              <Button
                label={ISSUE.accept}
                disabled={idle}
                onPress={() => openSheet('accept')}
                testID="issue-accept"
              />
            ) : null}
            {can.reopen ? (
              <Button
                label={ISSUE.reopen}
                variant="secondary"
                disabled={idle}
                onPress={() => openSheet('reopen')}
                testID="issue-reopen"
              />
            ) : null}
            {can.remind ? (
              <Button
                label={ISSUE.remind(first)}
                variant="secondary"
                loading={busy === 'remind'}
                disabled={idle}
                onPress={() =>
                  void run(
                    'remind',
                    () => issueApi.nudge(id, i.id).then(() => undefined),
                    ISSUE.reminded(first),
                  )
                }
                testID="issue-remind"
              />
            ) : null}
            {can.edit ? (
              <Button
                label={ISSUE.edit}
                variant="tertiary"
                disabled={idle}
                onPress={() => openSheet('edit')}
                testID="issue-edit"
              />
            ) : null}
            {offline ? (
              <Text variant="caption" tone="secondary">
                {ISSUE.offline}
              </Text>
            ) : null}
          </View>
        )}
      </ScrollView>

      {sheet === 'fix' ? (
        <FixSheet
          snag={i.kind === 'snag'}
          first={first}
          busy={busy === 'fix'}
          error={sheetError}
          onClose={() => setSheet(null)}
          onError={setSheetError}
          onSend={(body) =>
            void run('fix', () => issueApi.fix(id, i.id, body), ISSUE.fixedToast(first))
          }
        />
      ) : null}

      <BottomSheet
        visible={sheet === 'accept'}
        onClose={() => setSheet(null)}
        title={ISSUE.acceptTitle}
        dismissible={busy === null}
        footer={
          <View style={styles.foot}>
            <Button
              label={ISSUE.accept}
              loading={busy === 'accept'}
              loadingLabel={ISSUE.accepting}
              onPress={() =>
                void run('accept', () => issueApi.accept(id, i.id), ISSUE.acceptedToast)
              }
              testID="accept-go"
            />
            <Button
              label={ISSUE.keep}
              variant="secondary"
              disabled={busy !== null}
              onPress={() => setSheet(null)}
            />
          </View>
        }
      >
        <View style={styles.sheetBody} testID="accept-sheet">
          <Text variant="body">{ISSUE.acceptBody}</Text>
          <SheetError text={sheetError} />
        </View>
      </BottomSheet>

      {sheet === 'reopen' ? (
        <ReopenSheet
          first={first}
          busy={busy === 'reopen'}
          error={sheetError}
          onClose={() => setSheet(null)}
          onError={setSheetError}
          onSend={(reason) =>
            void run('reopen', () => issueApi.reopen(id, i.id, reason), ISSUE.reopenedToast)
          }
        />
      ) : null}

      {sheet === 'edit' ? (
        <EditSheet
          issue={i}
          me={me}
          first={first}
          busy={busy === 'edit'}
          error={sheetError}
          onClose={() => setSheet(null)}
          onError={setSheetError}
          onSend={(body) =>
            void run('edit', () => issueApi.patch(id, i.id, body), ISSUE.savedToast)
          }
        />
      ) : null}
    </SafeAreaView>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <Text variant="eyebrow" tone="tertiary" accessibilityRole="header">
        {title}
      </Text>
      {children}
    </View>
  );
}

function SheetError({ text }: { text: string | null }) {
  return text ? (
    <Text variant="small" tone="danger" accessibilityLiveRegion="polite" testID="sheet-error">
      {text}
    </Text>
  ) : null;
}

/** Photos in two columns; each one labelled with its caption or "Snag photo n of m". */
function PhotoGrid({
  photos,
  offset,
  total,
  testID,
}: {
  photos: IssueDetail['photos'];
  offset: number;
  total: number;
  testID: string;
}) {
  if (photos.length === 0)
    return (
      <Text variant="small" tone="secondary">
        {ISSUE.noPhotos}
      </Text>
    );
  return (
    <View style={styles.photos} testID={testID}>
      {photos.map((ph, n) => {
        const uri = photoSource(ph.thumb_path);
        const label = ph.caption?.trim() || ISSUE.photoLabel(offset + n + 1, total);
        return (
          <View key={ph.id} style={styles.photo}>
            {uri ? (
              <Image
                source={{ uri }}
                style={styles.thumb}
                accessibilityLabel={label}
                testID="issue-photo"
              />
            ) : (
              <View
                style={[styles.thumb, styles.checking]}
                accessible
                accessibilityLabel={`${label}. ${ISSUE.photoChecking}`}
                testID="issue-photo"
              >
                <Text variant="caption" tone="secondary">
                  {ISSUE.photoChecking}
                </Text>
              </View>
            )}
            {ph.caption ? (
              <Text variant="caption" numberOfLines={2}>
                {ph.caption}
              </Text>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

/** Mark fixed: photos of the fix (at least one for a snag) and an optional note of how. */
function FixSheet({
  snag,
  first,
  busy,
  error,
  onClose,
  onError,
  onSend,
}: {
  snag: boolean;
  first: string;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onError: (e: string | null) => void;
  onSend: (body: { resolution_note?: string; file_ids: string[] }) => void;
}) {
  const [picks, setPicks] = useState<PhotoPick[]>([]);
  const [note, setNote] = useState('');
  const [uploading, setUploading] = useState(false);
  const [tried, setTried] = useState(false);
  const missing = snag && picks.length === 0;

  const send = async () => {
    setTried(true);
    onError(null);
    if (missing) return;
    setUploading(true);
    let ids: string[];
    try {
      ids = await uploadPicks(picks, (n, fileId) =>
        setPicks((now) => now.map((p, j) => (j === n ? { ...p, fileId } : p))),
      );
    } catch (err) {
      onError(failureMessage(err));
      setUploading(false);
      return;
    }
    setUploading(false);
    onSend({ ...(note.trim() ? { resolution_note: note.trim() } : {}), file_ids: ids });
  };

  const working = busy || uploading;
  return (
    <BottomSheet
      visible
      onClose={() => !working && onClose()}
      title={ISSUE.fixTitle}
      dismissible={!working}
      footer={
        <View style={styles.foot}>
          <Button
            label={ISSUE.markFixed}
            loading={working}
            loadingLabel={ISSUE.fixing}
            onPress={() => void send()}
            testID="fix-go"
          />
          <Button label={ISSUE.keep} variant="secondary" disabled={working} onPress={onClose} />
        </View>
      }
    >
      <View style={styles.sheetBody} testID="fix-sheet">
        <Text variant="body">{snag ? ISSUE.fixBodySnag(first) : ISSUE.fixBodyIssue(first)}</Text>
        <PhotoPicks
          picks={picks}
          onChange={setPicks}
          help={snag ? ISSUE.photosHelpSnag : ISSUE.photosHelpIssue}
          error={tried && missing ? ISSUE.fixPhotosNeeded : null}
          disabled={working}
          testID="fix-photos"
        />
        <TextField
          label={ISSUE.resolutionField}
          value={note}
          onChangeText={setNote}
          placeholder={ISSUE.resolutionHint}
          multiline
          maxLength={ISSUE_RESOLUTION_MAX}
          showCounter
          testID="fix-note"
        />
        <SheetError text={error} />
      </View>
    </BottomSheet>
  );
}

/** Reopen with a reason of 5 to 280 characters. */
function ReopenSheet({
  first,
  busy,
  error,
  onClose,
  onError,
  onSend,
}: {
  first: string;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onError: (e: string | null) => void;
  onSend: (reason: string) => void;
}) {
  const [reason, setReason] = useState('');
  const send = () => {
    const r = reason.trim();
    if (r.length < REASON_MIN) return onError(ISSUE.reasonShort);
    onSend(r);
  };
  return (
    <BottomSheet
      visible
      onClose={() => !busy && onClose()}
      title={ISSUE.reopenTitle}
      dismissible={!busy}
      footer={
        <View style={styles.foot}>
          <Button
            label={ISSUE.reopen}
            loading={busy}
            loadingLabel={ISSUE.reopening}
            onPress={send}
            testID="reopen-go"
          />
          <Button label={ISSUE.keep} variant="secondary" disabled={busy} onPress={onClose} />
        </View>
      }
    >
      <View style={styles.sheetBody} testID="reopen-sheet">
        <Text variant="body">{ISSUE.reopenBody(first)}</Text>
        <TextField
          label={ISSUE.reason}
          value={reason}
          onChangeText={(t) => {
            setReason(t);
            onError(null);
          }}
          placeholder={ISSUE.reasonHint}
          helper={ISSUE.reasonHelp}
          multiline
          maxLength={REASON_MAX}
          showCounter
          testID="reopen-reason"
        />
        <SheetError text={error} />
      </View>
    </BottomSheet>
  );
}

/** The raiser's edit while open: only the fields that changed are sent. */
function EditSheet({
  issue: i,
  me,
  first,
  busy,
  error,
  onClose,
  onError,
  onSend,
}: {
  issue: IssueDetail;
  me: ProjectSide;
  first: string;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onError: (e: string | null) => void;
  onSend: (body: PatchIssueBody) => void;
}) {
  const [title, setTitle] = useState(i.title);
  const [detail, setDetail] = useState(i.detail);
  const [severity, setSeverity] = useState<IssueSeverity>(i.severity);
  const [owner, setOwner] = useState<ProjectSide>(i.owner ?? otherSide(me));
  const [due, setDue] = useState<string | null>(i.due_date);
  const [tried, setTried] = useState(false);

  const titleOk = title.trim().length > 0;
  const dueChanged = due !== i.due_date;
  const past = !!due && dueChanged && due < todayIst();
  const dueError = !tried ? null : !due || past ? ISSUE.datePast : null;

  const save = () => {
    setTried(true);
    onError(null);
    if (!titleOk || !due || past) return;
    const body: PatchIssueBody = {
      ...(title.trim() !== i.title ? { title: title.trim() } : {}),
      ...(detail.trim() !== i.detail ? { detail: detail.trim() } : {}),
      ...(severity !== i.severity ? { severity } : {}),
      ...(owner !== i.owner ? { owner } : {}),
      ...(dueChanged ? { due_date: due } : {}),
    };
    if (Object.keys(body).length === 0) return onClose();
    onSend(body);
  };

  return (
    <BottomSheet
      visible
      onClose={() => !busy && onClose()}
      title={ISSUE.editTitle}
      dismissible={!busy}
      footer={
        <View style={styles.foot}>
          <Button
            label={ISSUE.save}
            loading={busy}
            loadingLabel={ISSUE.saving}
            onPress={save}
            testID="edit-go"
          />
          <Button label={ISSUE.keep} variant="secondary" disabled={busy} onPress={onClose} />
        </View>
      }
    >
      <View style={styles.sheetBody} testID="edit-sheet">
        <TextField
          label={ISSUE.fieldTitle}
          value={title}
          onChangeText={setTitle}
          maxLength={ISSUE_TITLE_MAX}
          showCounter
          error={tried && !titleOk ? ISSUE.fieldTitleNeeded : null}
          testID="edit-title"
        />
        <TextField
          label={ISSUE.fieldDetail}
          value={detail}
          onChangeText={setDetail}
          multiline
          maxLength={ISSUE_DETAIL_MAX}
          showCounter
          testID="edit-detail"
        />
        <ChoiceChips
          label={ISSUE.fieldSeverity}
          value={severity}
          onChange={setSeverity}
          options={(['minor', 'major', 'critical'] as const).map((s) => ({
            value: s,
            label: ISSUE.severity[s],
          }))}
          testID="edit-severity"
        />
        <ChoiceChips
          label={ISSUE.fieldOwner}
          value={owner}
          onChange={setOwner}
          options={[
            { value: otherSide(me), label: first },
            { value: me, label: ISSUE.ownerMe },
          ]}
          testID="edit-owner"
        />
        <DateField
          label={ISSUE.fieldDue}
          initial={i.due_date}
          onChange={setDue}
          error={dueError}
          testID="edit-due"
        />
        <SheetError text={error} />
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: color.bgPage },
  pad: { padding: size.gutter },
  center: { flex: 1, justifyContent: 'center', padding: size.gutter },
  scroll: { paddingHorizontal: size.gutter, paddingTop: space[8], paddingBottom: space[32] },
  head: {
    gap: space[4],
    paddingBottom: space[16],
    borderBottomWidth: size.hairline,
    borderBottomColor: color.borderSubtle,
  },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8], marginVertical: space[4] },
  overdue: { color: color.dangerText },
  block: { marginTop: space[16] },
  section: { gap: space[8], marginTop: space[20] },
  photos: { flexDirection: 'row', flexWrap: 'wrap', gap: space[12] },
  photo: { width: '47%', gap: space[4] },
  thumb: {
    width: '100%',
    aspectRatio: 1,
    borderRadius: radius.img,
    backgroundColor: color.bgSunken,
  },
  checking: { alignItems: 'center', justifyContent: 'center', padding: space[8] },
  change: {
    gap: space[2],
    paddingLeft: space[12],
    borderLeftWidth: size.indicator,
    borderLeftColor: color.borderSubtle,
  },
  actions: { gap: space[8], marginTop: space[24] },
  foot: { gap: space[8] },
  sheetBody: { gap: space[12] },
});
