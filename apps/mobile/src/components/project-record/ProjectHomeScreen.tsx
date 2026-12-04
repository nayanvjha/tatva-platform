import {
  FORMER_PROFESSIONAL_NAME,
  REASON_MAX,
  REASON_MIN,
  type DesignProjectSummary,
  type EstimateSummary,
  type Project,
} from '@tatva/contracts';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppBar } from '@/components/AppBar';
import { Button } from '@/components/Button';
import { ListRow, Tabs } from '@/components/Display';
import { EmptyState } from '@/components/EmptyState';
import { BottomSheet, useToast } from '@/components/Overlays';
import { OverflowMenu } from '@/components/safety/OverflowMenu';
import { Banner, ErrorState, Skeleton } from '@/components/States';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { boardsApi } from '@/lib/boards';
import { useIsOffline } from '@/lib/connection';
import { designApi } from '@/lib/design';
import {
  firstOf,
  inr,
  projectRecordApi,
  recordProblemOf,
  type RecordProblem,
} from '@/lib/project-record';
import { color, size, space } from '@/theme';
import { EDITOR, HEAD, HOME_SCREEN, START } from './copy';
import { HANDOVER } from './handover-copy';
import { issueApi } from './issue-api';
import { ISSUE } from './issue-copy';
import { MILESTONE } from './milestone-copy';
import { dayOf, LinesCard, ProjectHead, projectPill, VersionRow } from './parts';

type Load =
  | { kind: 'loading' }
  | { kind: 'problem'; problem: RecordProblem }
  | { kind: 'ready'; project: Project; estimates: EstimateSummary[] };

/** The other side's name as the viewer sees it. */
export function counterpartOf(p: Project): string {
  return p.my_side === 'homeowner'
    ? (p.professional_name ?? FORMER_PROFESSIONAL_NAME)
    : p.homeowner.display_name;
}

/** The header caption: proposed, agreed or cancelled, with the day. */
export function headMeta(p: Project): string | null {
  if (p.status === 'cancelled' && p.cancelled_at) {
    const mineCancel =
      (p.my_side === 'homeowner' && p.cancel_code === 'by_homeowner') ||
      (p.my_side === 'professional' && p.cancel_code === 'by_professional');
    return mineCancel
      ? HEAD.cancelledByYou(dayOf(p.cancelled_at))
      : HEAD.cancelledOn(dayOf(p.cancelled_at));
  }
  if (p.status === 'closed' && p.closed_at) return HEAD.closedOn(dayOf(p.closed_at));
  if (p.accepted_at) return HEAD.agreed(dayOf(p.accepted_at));
  return HEAD.proposed(dayOf(p.created_at));
}

/**
 * PR-01 Project home (sheet "PR-01", both seats; the professional's face is the same layout, D-PR1-40):
 * the header, the "Needs you" strip with only what waits on the viewer, tabs Estimate and Files (Files is
 * an empty state in PR-1; no Milestones or Issues tab, D-PR1-19), the design and board rows (W4.04 adds
 * a Milestones row once an estimate is accepted; W4.01 a "Snags and issues" row once the job is active and
 * "A snag to check" when the other side marked one fixed), and the overflow with Cancel project. Strangers and
 * a switched-off feature both see "This project is not available" (D-PR-17). Offline, what is loaded stays readable.
 */
export function ProjectHomeScreen({ id }: { id: string }) {
  const offline = useIsOffline();
  const toast = useToast();
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [tab, setTab] = useState<'estimate' | 'files'>('estimate');
  const [menu, setMenu] = useState(false);
  const [sheet, setSheet] = useState<null | 'cancel' | 'design'>(null);
  const [designs, setDesigns] = useState<DesignProjectSummary[] | null>(null);
  const [boardName, setBoardName] = useState<string | null>(null);
  const [snagToCheck, setSnagToCheck] = useState(false);

  useEffect(() => {
    let live = true;
    Promise.all([projectRecordApi.get(id), projectRecordApi.estimates(id)]).then(
      ([project, list]) => {
        if (live) setLoad({ kind: 'ready', project, estimates: list.data });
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
  }, [id, attempt]);
  const reload = useCallback(() => setAttempt((a) => a + 1), []);

  const project = load.kind === 'ready' ? load.project : null;
  const seat = project?.my_side ?? 'homeowner';
  const boardId = project?.board_id ?? null;
  const conversationId = project?.conversation_id ?? null;

  // The homeowner's own designs, for the link row's name and the picker (D-PR1-09).
  useEffect(() => {
    if (seat !== 'homeowner' || !project) return;
    let live = true;
    designApi.list().then(
      (l) => live && setDesigns(l.items.filter((d) => d.version >= 1)),
      () => live && setDesigns(null),
    );
    return () => {
      live = false;
    };
  }, [seat, project]);

  // The linked board's name: the shared copy first, then the owner's own.
  useEffect(() => {
    if (!boardId || !conversationId) return;
    let live = true;
    boardsApi
      .shared(conversationId, boardId)
      .then((b) => b.name)
      .catch(() => boardsApi.detail(boardId).then((b) => b.name))
      .then(
        (name) => live && setBoardName(name),
        () => live && setBoardName(null),
      );
    return () => {
      live = false;
    };
  }, [boardId, conversationId]);

  // W4.01: "A snag to check" when the other side marked one fixed. Read from the first page of the
  // open snags (fixed ones are open until accepted); a failed read only hides the item.
  const active = project?.status === 'active';
  useEffect(() => {
    if (!active) return;
    let live = true;
    issueApi.peek(id, 'open').then(
      (l) =>
        live &&
        setSnagToCheck(
          l.data.some((i) => i.status === 'fixed' && i.fixed_by !== null && i.fixed_by !== seat),
        ),
      () => live && setSnagToCheck(false),
    );
    return () => {
      live = false;
    };
  }, [id, active, seat, attempt]);

  const back = () => (router.canGoBack() ? router.back() : router.replace('/messages'));

  if (load.kind === 'loading') {
    return (
      <SafeAreaView style={styles.safe}>
        <AppBar variant="back" title={HOME_SCREEN.title} onBack={back} />
        <View style={styles.pad}>
          <Skeleton preset="lines" lines={6} />
        </View>
      </SafeAreaView>
    );
  }
  if (load.kind === 'problem') {
    const notFound = load.problem.kind === 'not_found';
    return (
      <SafeAreaView style={styles.safe}>
        <AppBar variant="back" title={HOME_SCREEN.title} onBack={back} />
        <View style={styles.center}>
          {notFound ? (
            <ErrorState
              variant="not-available"
              title={HOME_SCREEN.notFoundTitle}
              message={HOME_SCREEN.notFoundBody}
              action={
                <Button
                  label={HOME_SCREEN.goToMessages}
                  variant="secondary"
                  fullWidth={false}
                  onPress={() => router.replace('/messages')}
                />
              }
            />
          ) : (
            <ErrorState
              title={HOME_SCREEN.failedTitle}
              message={HOME_SCREEN.failedBody}
              onRetry={reload}
            />
          )}
        </View>
      </SafeAreaView>
    );
  }

  const p = load.project;
  const name = counterpartOf(p);
  const first = firstOf(name);
  const open = p.status === 'proposed' || p.status === 'active';
  const writable = open && !p.frozen;
  const pro = p.my_side === 'professional';
  const ests = [...load.estimates].sort((a, b) => b.version - a.version);
  const current = ests.find((e) => e.status !== 'draft') ?? null;
  const draft = ests.find((e) => e.status === 'draft') ?? null;
  const go = (href: string) => router.push(href);
  const openVersion = (e: EstimateSummary) => {
    if (e.status === 'draft') return go(`/record/${p.id}/edit`);
    if (!pro && e.status === 'sent' && p.needs_me.includes('review_change'))
      return go(`/record/${p.id}/changes/${e.version}`);
    return go(`/record/${p.id}/estimate/${e.version}`);
  };

  const captionOf = (e: EstimateSummary): string => {
    const day = dayOf(e.sent_at);
    switch (e.status) {
      case 'draft':
        return HOME_SCREEN.draftNotSent;
      case 'sent':
        if (!pro && p.needs_me.length > 0)
          return p.accepted_estimate_version
            ? HOME_SCREEN.sentWaiting(day)
            : HOME_SCREEN.sentLines(day, e.line_count, 0);
        return pro ? HOME_SCREEN.sentWaitingPro(day, first) : HOME_SCREEN.sent(day);
      case 'accepted':
        if (p.status === 'cancelled') return HOME_SCREEN.agreedWhenCancelled;
        if (p.needs_me.includes('review_change'))
          return HOME_SCREEN.agreedShort(dayOf(e.decided_at));
        return pro
          ? HOME_SCREEN.agreedAcceptedPro(dayOf(e.decided_at))
          : HOME_SCREEN.agreedAccepted(dayOf(e.decided_at));
      case 'declined':
        return HOME_SCREEN.declinedOn(dayOf(e.decided_at));
      default:
        return HOME_SCREEN.withdrawn;
    }
  };

  // The newest version, the agreed one when it differs, then the rest under "Earlier versions".
  const lead: EstimateSummary[] = [];
  if (pro && draft) lead.push(draft);
  if (current) lead.push(current);
  const agreed = ests.find((e) => e.version === p.accepted_estimate_version);
  if (agreed && !lead.includes(agreed)) lead.push(agreed);
  const earlier = ests.filter((e) => !lead.includes(e));

  const needs = needsStrip(p, first, current, go);
  const menuItems = writable
    ? [{ label: HOME_SCREEN.cancelMenu, destructive: true, onPress: () => setSheet('cancel') }]
    : [];
  const linkedDesign = p.design
    ? (designs?.find((d) => d.id === p.design!.design_project_id) ?? null)
    : null;

  const estimateTab = (
    <View style={styles.tabBody}>
      {lead.length === 0 ? (
        <EmptyState
          icon="file-edit"
          title={HOME_SCREEN.noEstimate}
          body={HOME_SCREEN.noEstimateBody(first)}
        />
      ) : (
        lead.map((e) => (
          <LinesCard key={e.version}>
            <VersionRow
              label={HOME_SCREEN.estimateVersion(e.version)}
              total={e.total_paise}
              caption={captionOf(e)}
              onPress={() => openVersion(e)}
            />
          </LinesCard>
        ))
      )}
      {earlier.length > 0 ? (
        <View style={styles.earlier}>
          <Text variant="eyebrow" tone="tertiary" accessibilityRole="header">
            {HOME_SCREEN.earlier}
          </Text>
          <LinesCard>
            {earlier.map((e, i) => (
              <VersionRow
                key={e.version}
                first={i === 0}
                label={HOME_SCREEN.estimateVersion(e.version)}
                total={e.total_paise}
                caption={captionOf(e)}
                onPress={() => openVersion(e)}
              />
            ))}
          </LinesCard>
        </View>
      ) : null}
      <View style={styles.links}>
        {p.accepted_estimate_version !== null ? (
          <ListRow
            icon="checklist"
            title={MILESTONE.title}
            supporting={MILESTONE.openSub}
            onPress={() => go(`/record/${p.id}/milestones`)}
            testID="milestones-row"
          />
        ) : null}
        {p.accepted_estimate_version !== null && p.status !== 'proposed' ? (
          <ListRow
            icon="repair"
            title={ISSUE.open}
            supporting={ISSUE.openSub}
            onPress={() => go(`/record/${p.id}/issues`)}
            testID="issues-row"
          />
        ) : null}
        {p.accepted_estimate_version !== null &&
        (p.status === 'active' || p.status === 'handover' || p.status === 'closed') ? (
          <ListRow
            icon="door"
            title={HANDOVER.open}
            supporting={
              p.status === 'active'
                ? pro
                  ? HANDOVER.rowSub.active
                  : HANDOVER.rowSub.activeHome
                : HANDOVER.rowSub[p.status]
            }
            onPress={() => go(`/record/${p.id}/handover`)}
            testID="handover-row"
          />
        ) : null}
        {!pro && (p.design || (writable && designs && designs.length > 0)) ? (
          p.design ? (
            <ListRow
              icon="view-3d"
              title={HOME_SCREEN.designLinked(linkedDesign?.title ?? '', p.design.version)}
              supporting={HOME_SCREEN.designLinkedSub(first)}
              value={writable ? HOME_SCREEN.designChange : undefined}
              onPress={writable && !offline ? () => setSheet('design') : undefined}
              testID="design-row"
            />
          ) : (
            <ListRow
              icon="link"
              title={HOME_SCREEN.designLink}
              supporting={HOME_SCREEN.designLinkSub(first)}
              onPress={offline ? undefined : () => setSheet('design')}
              testID="design-row"
            />
          )
        ) : null}
        {pro && p.design ? (
          <ListRow
            icon="view-3d"
            title={HOME_SCREEN.designLinkedPro(p.design.version)}
            testID="design-row"
          />
        ) : null}
        {p.board_id ? (
          <ListRow
            icon="dashboard"
            title={boardName ? HOME_SCREEN.board(boardName) : HOME_SCREEN.boardUnnamed}
            supporting={HOME_SCREEN.boardSub}
            testID="board-row"
          />
        ) : null}
      </View>
    </View>
  );

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom', 'left', 'right']}>
      <AppBar
        variant="back"
        title={HOME_SCREEN.title}
        onBack={back}
        actions={
          menuItems.length > 0
            ? [{ icon: 'more', label: HOME_SCREEN.more, onPress: () => setMenu(true) }]
            : []
        }
      />
      <ScrollView contentContainerStyle={styles.scroll}>
        <ProjectHead
          title={p.title}
          seat={seat}
          name={name}
          first={first}
          pill={projectPill(p)}
          meta={headMeta(p)}
        />
        {p.frozen ? (
          <View style={styles.block}>
            <Banner tone="neutral" title={HOME_SCREEN.frozen} message={HOME_SCREEN.frozenBody} />
          </View>
        ) : null}
        {p.status === 'closed' ? (
          <View style={styles.block} testID="closed-state">
            <Banner
              tone="neutral"
              icon="door"
              title={HOME_SCREEN.closedTitle(dayOf(p.closed_at))}
              message={HOME_SCREEN.closedBody}
              action={
                <Button
                  label={HOME_SCREEN.closedPack}
                  icon="download"
                  variant="secondary"
                  size="sm"
                  fullWidth={false}
                  onPress={() => go(`/record/${p.id}/handover`)}
                  testID="closed-download"
                />
              }
            />
          </View>
        ) : null}
        {p.status === 'cancelled' ? (
          <View style={styles.block}>
            <Banner
              tone="neutral"
              title={HOME_SCREEN.cancelledTitle}
              message={
                p.cancel_code === 'account_closed' || p.cancel_code === null
                  ? HOME_SCREEN.cancelledReason(HOME_SCREEN.cancelledAccountClosed)
                  : p.cancel_reason
                    ? HOME_SCREEN.cancelledReason(p.cancel_reason)
                    : HOME_SCREEN.cancelledNoReason
              }
            />
          </View>
        ) : null}
        {needs ? (
          <View style={styles.block} testID="needs-you">
            {needs}
          </View>
        ) : null}
        {snagToCheck && p.status === 'active' ? (
          <View style={styles.block} testID="needs-snag">
            <Banner
              tone="info"
              icon="repair"
              title={ISSUE.needsTitle}
              message={ISSUE.needsBody(first)}
              action={
                <Button
                  label={ISSUE.needsAction}
                  variant="secondary"
                  size="sm"
                  fullWidth={false}
                  onPress={() => go(`/record/${p.id}/issues`)}
                />
              }
            />
          </View>
        ) : null}
        {!pro && p.status === 'handover' ? (
          <View style={styles.block} testID="needs-handover">
            <Banner
              tone="info"
              icon="door"
              title={HANDOVER.needsTitle}
              message={HANDOVER.needsBody(first)}
              action={
                <Button
                  label={HANDOVER.needsAction}
                  variant="secondary"
                  size="sm"
                  fullWidth={false}
                  onPress={() => go(`/record/${p.id}/handover`)}
                  testID="needs-handover-open"
                />
              }
            />
          </View>
        ) : null}
        {pro && writable && current?.status === 'sent' ? (
          <View style={styles.start}>
            <Button
              label={HOME_SCREEN.remind(first)}
              variant="tertiary"
              size="sm"
              fullWidth={false}
              disabled={offline}
              onPress={() =>
                void projectRecordApi.nudge(p.id).then(
                  () => toast(HOME_SCREEN.reminded(first)),
                  () => toast(HOME_SCREEN.remindLimit),
                )
              }
            />
          </View>
        ) : null}
        <View style={styles.block}>
          <Tabs
            tabs={[
              { key: 'estimate', label: HOME_SCREEN.tabs.estimate },
              { key: 'files', label: HOME_SCREEN.tabs.files },
            ]}
            value={tab}
            onChange={setTab}
          />
        </View>
        {tab === 'estimate' ? (
          estimateTab
        ) : (
          <View style={styles.tabBody}>
            <EmptyState
              icon="document"
              title={HOME_SCREEN.filesEmptyTitle}
              body={HOME_SCREEN.filesEmptyBody}
            />
          </View>
        )}
      </ScrollView>
      {pro && writable ? (
        <View style={styles.footer}>
          <Button
            label={current ? HOME_SCREEN.editEstimate : HOME_SCREEN.writeEstimate}
            onPress={() => go(`/record/${p.id}/edit`)}
          />
        </View>
      ) : null}
      <OverflowMenu
        visible={menu}
        title={HOME_SCREEN.more}
        onClose={() => setMenu(false)}
        items={menuItems}
      />
      <CancelSheet
        visible={sheet === 'cancel'}
        project={p}
        first={first}
        offline={offline}
        onClose={() => setSheet(null)}
        onDone={(next) => {
          setSheet(null);
          setLoad({ kind: 'ready', project: next, estimates: load.estimates });
          reload();
        }}
      />
      {!pro ? (
        <DesignSheet
          visible={sheet === 'design'}
          project={p}
          first={first}
          designs={designs ?? []}
          onClose={() => setSheet(null)}
          onDone={(next) => {
            setSheet(null);
            setLoad({ kind: 'ready', project: next, estimates: load.estimates });
          }}
        />
      ) : null}
    </SafeAreaView>
  );
}

/** The "Needs you" strip: only what waits on the viewer. */
function needsStrip(
  p: Project,
  first: string,
  current: EstimateSummary | null,
  go: (href: string) => void,
) {
  if (p.needs_me.includes('review_change') && current) {
    return (
      <Banner
        tone="warning"
        icon="file-edit"
        title={HOME_SCREEN.needsChangeTitle(first)}
        message={HOME_SCREEN.needsChangeBody(inr(current.total_paise))}
        action={
          <Button
            label={HOME_SCREEN.seeChanges}
            variant="secondary"
            size="sm"
            fullWidth={false}
            onPress={() => go(`/record/${p.id}/changes/${current.version}`)}
          />
        }
      />
    );
  }
  if (p.needs_me.includes('review_estimate') && current) {
    return (
      <Banner
        tone="info"
        icon="file-edit"
        title={HOME_SCREEN.needsEstimateTitle}
        message={HOME_SCREEN.needsEstimateBody(current.version, first, dayOf(current.sent_at))}
        action={
          <Button
            label={HOME_SCREEN.reviewEstimate}
            variant="secondary"
            size="sm"
            fullWidth={false}
            onPress={() => go(`/record/${p.id}/estimate/${current.version}`)}
          />
        }
      />
    );
  }
  if (p.needs_me.includes('send_estimate')) {
    const declined = current?.status === 'declined';
    return (
      <Banner
        tone="info"
        icon="file-edit"
        title={declined ? HOME_SCREEN.needsSendDeclinedTitle(first) : HOME_SCREEN.needsSendTitle}
        message={declined ? HOME_SCREEN.needsSendDeclinedBody : HOME_SCREEN.needsSendBody(first)}
        action={
          <Button
            label={declined ? HOME_SCREEN.editEstimate : HOME_SCREEN.writeEstimate}
            variant="secondary"
            size="sm"
            fullWidth={false}
            onPress={() => go(`/record/${p.id}/edit`)}
          />
        }
      />
    );
  }
  return null;
}

/** PR-01 "Cancel sheet": a reason is needed for an active project (D-PR1-22). */
function CancelSheet({
  visible,
  project: p,
  first,
  offline,
  onClose,
  onDone,
}: {
  visible: boolean;
  project: Project;
  first: string;
  offline: boolean;
  onClose: () => void;
  onDone: (p: Project) => void;
}) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const needReason = p.status === 'active';
  const trimmed = reason.trim();
  const tooShort = trimmed.length > 0 && trimmed.length < REASON_MIN;
  const submit = async () => {
    if ((needReason && trimmed.length < REASON_MIN) || tooShort) {
      setError(EDITOR.reasonShort);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const next = await projectRecordApi.cancel(p.id, trimmed ? { reason: trimmed } : {});
      setReason('');
      onDone(next);
    } catch (err) {
      const problem = recordProblemOf(err);
      setError(problem.kind === 'blocked_text' ? START.blocked : HOME_SCREEN.failedBody);
    } finally {
      setBusy(false);
    }
  };
  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={HOME_SCREEN.cancelTitle}
      dismissible={!busy}
      footer={
        <View style={styles.sheetFoot}>
          <Button
            label={HOME_SCREEN.cancelConfirm}
            variant="destructive-confirm"
            loading={busy}
            disabled={offline}
            onPress={() => void submit()}
            testID="cancel-confirm"
          />
          <Button
            label={HOME_SCREEN.cancelKeep}
            variant="secondary"
            disabled={busy}
            onPress={onClose}
          />
        </View>
      }
    >
      <View style={styles.sheetBody}>
        <Text variant="body">{HOME_SCREEN.cancelBodyHome(first)}</Text>
        <TextField
          label={HOME_SCREEN.cancelReason}
          value={reason}
          onChangeText={(t) => {
            setReason(t);
            setError(null);
          }}
          placeholder={HOME_SCREEN.cancelReasonHint}
          helper={needReason ? HOME_SCREEN.cancelReasonHelp : HOME_SCREEN.cancelReasonOptional}
          optional={!needReason}
          error={error}
          multiline
          maxLength={REASON_MAX}
          showCounter
          testID="cancel-reason"
        />
      </View>
    </BottomSheet>
  );
}

/** The homeowner links one of their own designs, at its newest version, or clears it (D-PR1-09). */
function DesignSheet({
  visible,
  project: p,
  first,
  designs,
  onClose,
  onDone,
}: {
  visible: boolean;
  project: Project;
  first: string;
  designs: DesignProjectSummary[];
  onClose: () => void;
  onDone: (p: Project) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const link = async (designId: string | null) => {
    setBusy(true);
    setError(null);
    try {
      onDone(await projectRecordApi.linkDesign(p.id, designId));
    } catch {
      setError(HOME_SCREEN.designFailed);
    } finally {
      setBusy(false);
    }
  };
  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={HOME_SCREEN.designPick}
      dismissible={!busy}
    >
      <View style={styles.sheetBody} testID="design-sheet">
        <Text variant="body">{HOME_SCREEN.designPickBody(first)}</Text>
        {designs.length === 0 ? (
          <Text variant="small" tone="secondary">
            {HOME_SCREEN.designNone}
          </Text>
        ) : (
          designs.map((d) => (
            <ListRow
              key={d.id}
              icon="view-3d"
              title={d.title}
              supporting={HOME_SCREEN.designVersion(d.version)}
              disabled={busy}
              onPress={() => void link(d.id)}
            />
          ))
        )}
        {p.design ? (
          <ListRow
            title={HOME_SCREEN.designUnlink}
            destructive
            disabled={busy}
            onPress={() => void link(null)}
          />
        ) : null}
        {error ? (
          <Text variant="small" tone="danger" accessibilityLiveRegion="polite">
            {error}
          </Text>
        ) : null}
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: color.bgPage },
  pad: { padding: size.gutter },
  center: { flex: 1, justifyContent: 'center', padding: size.gutter },
  scroll: { paddingHorizontal: size.gutter, paddingTop: space[8], paddingBottom: space[32] },
  block: { marginTop: space[16] },
  start: { alignSelf: 'flex-start', marginTop: space[8] },
  tabBody: { gap: space[12], marginTop: space[16] },
  earlier: { gap: space[8], marginTop: space[8] },
  links: { marginTop: space[8] },
  footer: {
    paddingHorizontal: size.gutter,
    paddingTop: space[12],
    paddingBottom: space[16],
    borderTopWidth: size.hairline,
    borderTopColor: color.borderSubtle,
    backgroundColor: color.bgPage,
  },
  sheetBody: { gap: space[12] },
  sheetFoot: { gap: space[8] },
});
