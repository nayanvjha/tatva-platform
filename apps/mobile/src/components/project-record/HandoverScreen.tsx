import {
  HANDOVER_NOTE_MAX,
  type CloseBlockedItem,
  type ProjectClosure,
  type HandoverBlockingItem,
  type HandoverLine,
  type HandoverResult,
  type HandoverSummary,
  type IssueDetail,
  type IssueRoom,
  type Project,
} from '@tatva/contracts';
import { Icon } from '@tatva/icons/native';
import { router, type Href } from 'expo-router';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppBar } from '@/components/AppBar';
import { Button } from '@/components/Button';
import { BottomSheet, useToast } from '@/components/Overlays';
import { Banner, ErrorState, Skeleton } from '@/components/States';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { useIsOffline } from '@/lib/connection';
import {
  firstOf,
  projectRecordApi,
  recordProblemOf,
  type RecordProblem,
} from '@/lib/project-record';
import { color, radius, size, space } from '@/theme';
import { AddSnagSheet } from './AddSnagSheet';
import {
  blockingHref,
  blockingOf,
  closeBlockedOf,
  closureHref,
  dayInWords,
  handoverApi,
  handoverProblem,
  outstandingHref,
  withLine,
} from './handover-api';
import { HANDOVER } from './handover-copy';
import { CheckLineSheet, HandoverLineCard, PackPanel } from './HandoverParts';
import { issueApi } from './issue-api';
import { ISSUE } from './issue-copy';
import { IssueStatusPill } from './IssueParts';
import { MILESTONE } from './milestone-copy';
import { counterpartOf, headMeta } from './ProjectHomeScreen';
import { AcceptSheet, ProjectHead, projectPill } from './parts';

type Load =
  | { kind: 'loading' }
  | { kind: 'problem'; problem: RecordProblem }
  | {
      kind: 'ready';
      project: Project;
      summary: HandoverSummary;
      /** W4.03: the closure list; null when it could not be read (the accept stays hidden). */
      closure: ProjectClosure | null;
    };

type Sheet =
  | { kind: 'request' }
  | { kind: 'withdraw' }
  | { kind: 'check'; line: HandoverLine }
  | { kind: 'snag'; rooms: IssueRoom[] }
  | { kind: 'accept' };

/** How often the pack is read again while it is being made. */
export const PACK_POLL_MS = 2_000;

/**
 * PR-06 Handover (W4.02, both seats). The professional asks for handover of an active job with an
 * optional care and warranty note; a refusal lists what blocks it in plain words with a link to each
 * snag or change. In handover the professional checks each line of the accepted estimate, room by
 * room, as done as agreed, changed or not done with a note, and may withdraw. The homeowner reads the
 * check, the outstanding items, approvals, documents, snags and milestones, and may add a snag, which
 * returns the job to in progress. Either side makes the handover pack in handover or closed. The
 * fixed no-money line closes the page. No amount is shown. Accepting the handover is W4.03.
 */
export function HandoverScreen({ id, pollMs = PACK_POLL_MS }: { id: string; pollMs?: number }) {
  const offline = useIsOffline();
  const toast = useToast();
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [busy, setBusy] = useState(false);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [blocking, setBlocking] = useState<HandoverBlockingItem[] | null>(null);
  const [closeBlocked, setCloseBlocked] = useState<CloseBlockedItem[] | null>(null);
  const [note, setNote] = useState('');

  useEffect(() => {
    let live = true;
    Promise.all([
      projectRecordApi.get(id),
      handoverApi.get(id),
      handoverApi.closure(id).catch(() => null),
    ]).then(
      ([project, summary, closure]) =>
        live && setLoad({ kind: 'ready', project, summary, closure }),
      (err: unknown) => live && setLoad({ kind: 'problem', problem: recordProblemOf(err) }),
    );
    return () => {
      live = false;
    };
  }, [id, attempt]);
  const reload = useCallback(() => setAttempt((a) => a + 1), []);

  const back = () => (router.canGoBack() ? router.back() : router.replace(`/record/${id}` as Href));
  const go = (href: string) => router.push(href);

  if (load.kind !== 'ready') {
    const notYet = load.kind === 'problem' && load.problem.kind === 'state';
    return (
      <SafeAreaView style={styles.safe}>
        <AppBar variant="back" title={HANDOVER.title} onBack={back} />
        <View style={load.kind === 'loading' ? styles.pad : styles.center}>
          {load.kind === 'loading' ? (
            <View accessibilityLabel={HANDOVER.loading}>
              <Skeleton preset="lines" lines={6} />
            </View>
          ) : load.problem.kind === 'not_found' ? (
            <ErrorState
              variant="not-available"
              title={HANDOVER.notFoundTitle}
              message={HANDOVER.notFoundBody}
            />
          ) : notYet ? (
            <ErrorState
              variant="not-available"
              title={HANDOVER.notYetTitle}
              message={HANDOVER.notYetBody}
            />
          ) : (
            <ErrorState
              title={HANDOVER.failedTitle}
              message={HANDOVER.failedBody}
              onRetry={reload}
            />
          )}
        </View>
      </SafeAreaView>
    );
  }

  const p = load.project;
  const s = load.summary;
  const pro = p.my_side === 'professional';
  const name = counterpartOf(p);
  const first = firstOf(name);
  const inHandover = s.status === 'handover';
  const writable = !p.frozen;
  const lines = s.rooms.flatMap((r) => r.lines);
  const sentVersion = p.current_estimate?.status === 'sent' ? p.current_estimate.version : null;

  /** Run a write that answers with the summary; a stale job reads again. */
  const write = async (
    call: () => Promise<HandoverSummary>,
    done: string,
    onError?: (err: unknown) => boolean,
  ) => {
    setBusy(true);
    setSheetError(null);
    try {
      const summary = await call();
      setLoad({ ...load, summary });
      setSheet(null);
      setBlocking(null);
      toast(done);
      reload();
    } catch (err) {
      if (onError?.(err)) return;
      const prob = handoverProblem(err);
      if (prob.reload) {
        setSheet(null);
        toast(prob.message);
        reload();
      } else setSheetError(prob.message);
    } finally {
      setBusy(false);
    }
  };

  const request = () =>
    void write(
      () => handoverApi.request(p.id, note.trim() ? { handover_note: note.trim() } : {}),
      HANDOVER.requestedToast,
      (err) => {
        const list = blockingOf(err);
        if (list === null) return false;
        setSheet(null);
        setBlocking(list);
        return true;
      },
    );

  const withdraw = () => void write(() => handoverApi.withdraw(p.id), HANDOVER.withdrawnToast);

  const check = async (line: HandoverLine, result: HandoverResult, text: string) => {
    setBusy(true);
    setSheetError(null);
    try {
      const saved = await handoverApi.checkLine(
        p.id,
        line.line_key,
        text ? { result, note: text } : { result },
      );
      setLoad({ ...load, summary: withLine(s, saved) });
      setSheet(null);
      toast(HANDOVER.checkSavedToast);
    } catch (err) {
      const prob = handoverProblem(err);
      if (prob.reload) {
        setSheet(null);
        toast(prob.message);
        reload();
      } else setSheetError(prob.message);
    } finally {
      setBusy(false);
    }
  };

  const openSnag = () => {
    // The Add snag sheet's room picker reads the plan rooms from the snag list; a failed read
    // leaves only the typed place.
    issueApi.peek(p.id, 'open').then(
      (l) => setSheet({ kind: 'snag', rooms: l.rooms }),
      () => setSheet({ kind: 'snag', rooms: [] }),
    );
  };

  const snagAdded = (_made: IssueDetail) => {
    setSheet(null);
    toast(HANDOVER.snagAddedToast);
    reload();
  };

  const issueTitle = (refId: string | null) => s.issues.find((i) => i.id === refId)?.title ?? null;

  // W4.03: the homeowner accepts handover against the version and pack on her screen.
  const c = load.closure;
  const missing: CloseBlockedItem[] = c ? c.items.filter((i) => !i.done) : [];
  const closingLabel = (kind: CloseBlockedItem['kind'], refId: string | null) => {
    const label = c?.items.find((i) => i.kind === kind && i.id === refId)?.label;
    return label && refId ? `${HANDOVER.closing[kind]}: ${label}` : HANDOVER.closing[kind];
  };
  const accept = async () => {
    if (!c || c.accepted_estimate_version === null) return;
    setBusy(true);
    setSheetError(null);
    try {
      const closed = await handoverApi.close(p.id, {
        accepted_estimate_version: c.accepted_estimate_version,
        wording_version: c.wording_version,
        ...(c.latest_pack_hash ? { pack_content_hash: c.latest_pack_hash } : {}),
      });
      setLoad({ ...load, closure: closed });
      setSheet(null);
      setCloseBlocked(null);
      toast(HANDOVER.acceptedToast);
      reload();
    } catch (err) {
      const list = closeBlockedOf(err);
      if (list !== null) {
        setSheet(null);
        setCloseBlocked(list);
        reload();
        return;
      }
      const prob = recordProblemOf(err);
      if (prob.kind === 'stale') {
        setSheet(null);
        toast(HANDOVER.staleAccept);
        reload();
        return;
      }
      const h = handoverProblem(err);
      if (h.reload) {
        setSheet(null);
        toast(h.message);
        reload();
      } else setSheetError(h.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom', 'left', 'right']}>
      <AppBar variant="back" title={HANDOVER.title} onBack={back} />
      <ScrollView contentContainerStyle={styles.scroll} testID="handover-scroll">
        <ProjectHead
          title={p.title}
          seat={p.my_side}
          name={name}
          first={first}
          pill={projectPill(p)}
          meta={headMeta(p)}
        />
        {p.frozen ? (
          <View style={styles.block}>
            <Banner tone="neutral" title={HANDOVER.frozen} message={HANDOVER.frozenBody} />
          </View>
        ) : null}

        <View style={styles.block} testID="handover-state">
          {s.status === 'closed' ? (
            <Banner
              tone="neutral"
              title={
                c?.closed_at ? HANDOVER.closedOn(dayInWords(c.closed_at)) : HANDOVER.state.closed
              }
              message={HANDOVER.closedBody}
            />
          ) : s.requested_at && inHandover ? (
            <Text variant="small" tone="secondary">
              {HANDOVER.state.requested(dayInWords(s.requested_at))}
            </Text>
          ) : s.requested_at ? (
            <Text variant="small" tone="secondary">
              {HANDOVER.state.returned(dayInWords(s.requested_at))}
            </Text>
          ) : (
            <Text variant="small" tone="secondary">
              {HANDOVER.state.notRequested}
            </Text>
          )}
        </View>

        {pro && s.status === 'active' && writable ? (
          <View style={styles.block} testID="handover-request">
            <Text variant="body">{HANDOVER.requestIntro(first)}</Text>
            <View style={styles.gapTop}>
              <Button
                label={HANDOVER.request}
                disabled={offline}
                onPress={() => {
                  setSheetError(null);
                  setSheet({ kind: 'request' });
                }}
                testID="handover-request-open"
              />
            </View>
            {offline ? (
              <Text variant="caption" tone="secondary" style={styles.note}>
                {HANDOVER.offline}
              </Text>
            ) : null}
          </View>
        ) : null}

        {blocking && s.status === 'active' ? (
          <View style={styles.block} testID="handover-blocking">
            <Banner tone="warning" title={HANDOVER.notReadyTitle} message={HANDOVER.notReadyBody} />
            <View style={styles.list}>
              {blocking.map((b, n) => {
                const href = blockingHref(p.id, b, sentVersion);
                const title = b.reason === 'open_issue' ? issueTitle(b.ref_id) : null;
                const text = title ? HANDOVER.blockingSnag(title) : HANDOVER.blocking[b.reason];
                const label = HANDOVER.blockingOpen[b.reason];
                return (
                  <LinkRow
                    key={`${b.reason}:${b.ref_id ?? n}`}
                    text={text}
                    action={href ? label : undefined}
                    onPress={href ? () => go(href) : undefined}
                    testID={`blocking-${b.reason}-${n}`}
                  />
                );
              })}
            </View>
          </View>
        ) : null}

        {!pro && inHandover ? (
          <View style={styles.block} testID="handover-snag">
            <Banner
              tone="info"
              icon="repair"
              title={HANDOVER.snagTitle}
              message={HANDOVER.snagBody(first)}
              action={
                writable ? (
                  <Button
                    label={HANDOVER.snagAdd}
                    icon="add"
                    variant="secondary"
                    size="sm"
                    fullWidth={false}
                    disabled={offline}
                    onPress={openSnag}
                    testID="handover-add-snag"
                  />
                ) : undefined
              }
            />
          </View>
        ) : null}

        {!pro && inHandover && c ? (
          <Section
            title={HANDOVER.acceptTitle}
            sub={HANDOVER.acceptIntro(first)}
            testID="handover-accept"
          >
            {closeBlocked ? (
              <View style={styles.list} testID="close-blocked">
                <Banner
                  tone="warning"
                  title={HANDOVER.closeBlockedTitle}
                  message={HANDOVER.closeBlockedBody}
                />
              </View>
            ) : null}
            {c.ready ? (
              <Text variant="small" tone="secondary">
                {HANDOVER.acceptReady}
              </Text>
            ) : (
              <View style={styles.list} testID="accept-missing">
                <Text variant="small" tone="secondary">
                  {HANDOVER.acceptNotReady}
                </Text>
                {(closeBlocked ?? missing).map((m, n) => {
                  const href = closureHref(p.id, m);
                  return (
                    <LinkRow
                      key={`${m.kind}:${m.id ?? n}`}
                      text={closingLabel(m.kind, m.id)}
                      action={href ? HANDOVER.closingOpen : undefined}
                      onPress={href ? () => go(href) : undefined}
                      testID={`missing-${m.kind}-${n}`}
                    />
                  );
                })}
              </View>
            )}
            <View style={styles.gapTop}>
              <Button
                label={HANDOVER.accept}
                accessibilityLabel={HANDOVER.acceptA11y}
                disabled={!c.ready || !writable || offline}
                onPress={() => {
                  setSheetError(null);
                  setSheet({ kind: 'accept' });
                }}
                testID="handover-accept-open"
              />
            </View>
          </Section>
        ) : null}

        {s.status !== 'active' || s.outstanding_count > 0 ? (
          <Section
            title={HANDOVER.outstandingTitle}
            sub={HANDOVER.outstandingCount(s.outstanding_count)}
            testID="handover-outstanding"
          >
            {s.outstanding.length === 0 ? (
              <Text variant="small" tone="secondary">
                {HANDOVER.outstandingNone}
              </Text>
            ) : (
              <View style={styles.list}>
                {s.outstanding.map((o) => {
                  const href = outstandingHref(p.id, o.kind, o.ref_id);
                  return (
                    <LinkRow
                      key={`${o.kind}:${o.ref_id}`}
                      text={`${HANDOVER.outstanding[o.kind]}: ${o.title}`}
                      onPress={href ? () => go(href) : undefined}
                      testID={`outstanding-${o.ref_id}`}
                    />
                  );
                })}
              </View>
            )}
            {s.status !== 'active' ? (
              <Text variant="label" style={styles.gapTop} testID="handover-ready">
                {s.ready ? HANDOVER.ready : HANDOVER.notReady}
              </Text>
            ) : null}
          </Section>
        ) : null}

        <Section
          title={HANDOVER.linesTitle}
          sub={
            s.accepted_estimate_version !== null && lines.length > 0
              ? `${HANDOVER.linesSub(s.accepted_estimate_version)} ${HANDOVER.checkedCount(s.checked_count, s.line_count)}`
              : undefined
          }
          testID="handover-lines"
        >
          {lines.length === 0 ? (
            <Text variant="small" tone="secondary">
              {HANDOVER.linesNone}
            </Text>
          ) : (
            s.rooms.map((r) => (
              <View key={r.room ?? ''} style={styles.room}>
                <Text variant="label" accessibilityRole="header">
                  {r.room ?? HANDOVER.wholeJob}
                </Text>
                {r.lines.map((l) => (
                  <HandoverLineCard
                    key={l.line_key}
                    line={l}
                    disabled={offline}
                    onChanges={(v) => go(`/record/${p.id}/changes/${v}`)}
                    onCheck={
                      pro && inHandover && writable
                        ? () => {
                            setSheetError(null);
                            setSheet({ kind: 'check', line: l });
                          }
                        : undefined
                    }
                  />
                ))}
              </View>
            ))
          )}
        </Section>

        {s.status !== 'active' ? (
          <Section title={HANDOVER.careTitle} testID="handover-care">
            <Text variant="small" tone={s.handover_note ? 'primary' : 'secondary'}>
              {s.handover_note || HANDOVER.careNone}
            </Text>
          </Section>
        ) : null}

        {s.status !== 'active' ? (
          <View style={styles.block}>
            <PackPanel
              projectId={p.id}
              initial={s.latest_export}
              pollMs={pollMs}
              offline={offline}
            />
          </View>
        ) : null}

        <Section title={HANDOVER.approvalsTitle} testID="handover-approvals">
          {s.approvals.length === 0 ? (
            <Text variant="small" tone="secondary">
              {HANDOVER.approvalsNone}
            </Text>
          ) : (
            s.approvals.map((a) => (
              <Text key={a.id} variant="small">
                {HANDOVER.approvalBy(
                  a.subject === 'estimate'
                    ? HANDOVER.approvalEstimate(a.version)
                    : HANDOVER.approvalMilestone(a.milestone_title ?? ''),
                  HANDOVER.decision[a.decision],
                  a.approver_name,
                  dayInWords(a.decided_at),
                )}
              </Text>
            ))
          )}
        </Section>

        <Section title={HANDOVER.documentsTitle} testID="handover-documents">
          {s.documents.length === 0 ? (
            <Text variant="small" tone="secondary">
              {HANDOVER.documentsNone}
            </Text>
          ) : (
            s.documents.map((d) => (
              <Text key={d.id} variant="small">
                {HANDOVER.documentLine(d.title, d.version, dayInWords(d.sent_at))}
              </Text>
            ))
          )}
        </Section>

        <Section title={HANDOVER.snagsTitle} testID="handover-snags">
          {s.issues.length === 0 ? (
            <Text variant="small" tone="secondary">
              {HANDOVER.snagsNone}
            </Text>
          ) : (
            s.issues.map((i) => (
              <Pressable
                key={i.id}
                accessibilityRole="link"
                accessibilityLabel={`${ISSUE.kind[i.kind]}: ${i.title}. ${ISSUE.status[i.status]}`}
                onPress={() => go(`/record/${p.id}/issues/${i.id}`)}
                style={({ pressed }) => [styles.item, pressed && styles.pressed]}
              >
                <Text variant="small" style={styles.flex}>
                  {i.title}
                </Text>
                <IssueStatusPill status={i.status} />
              </Pressable>
            ))
          )}
        </Section>

        <Section title={HANDOVER.milestonesTitle} testID="handover-milestones">
          {s.milestones.length === 0 ? (
            <Text variant="small" tone="secondary">
              {HANDOVER.milestonesNone}
            </Text>
          ) : (
            s.milestones.map((m) => (
              <Pressable
                key={m.id}
                accessibilityRole="link"
                accessibilityLabel={`${m.title}. ${MILESTONE.status[m.status]}. ${HANDOVER.moved(m.moves)}`}
                onPress={() => go(`/record/${p.id}/milestones/${m.id}`)}
                style={({ pressed }) => [styles.item, pressed && styles.pressed]}
              >
                <View style={styles.flex}>
                  <Text variant="small">{m.title}</Text>
                  <Text variant="caption" tone="secondary">
                    {`${MILESTONE.status[m.status]}. ${HANDOVER.moved(m.moves)}`}
                  </Text>
                </View>
                <Icon name="chevron-right" size={size.iconMd} color={color.textTertiary} />
              </Pressable>
            ))
          )}
        </Section>

        {pro && inHandover && writable ? (
          <View style={styles.block}>
            <Button
              label={HANDOVER.withdraw}
              variant="tertiary"
              disabled={offline}
              onPress={() => {
                setSheetError(null);
                setSheet({ kind: 'withdraw' });
              }}
              testID="handover-withdraw"
            />
          </View>
        ) : null}

        <View style={styles.block}>
          <Text variant="caption" tone="secondary" testID="handover-no-money">
            {s.no_money_line}
          </Text>
        </View>
      </ScrollView>

      {c && c.accepted_estimate_version !== null ? (
        <AcceptSheet
          visible={sheet?.kind === 'accept'}
          title={HANDOVER.acceptSheetTitle}
          body={HANDOVER.acceptSheetBody(first)}
          professional={name}
          confirm={HANDOVER.accept}
          confirmA11y={HANDOVER.acceptA11y}
          busyLabel={HANDOVER.accepting}
          busy={busy}
          error={sheetError}
          fixedLine={c.no_money_line}
          onConfirm={() => void accept()}
          onClose={() => !busy && setSheet(null)}
          approval={{
            subject: HANDOVER.acceptSubject(p.title),
            version: c.accepted_estimate_version,
            scope: 'execution',
            pins: c.latest_pack_hash ? [HANDOVER.acceptPack] : [],
          }}
        >
          <Text variant="label" testID="accept-not-done">
            {HANDOVER.acceptNotDone(c.not_done_count)}
          </Text>
          {lines
            .filter((l) => l.result === 'not_done')
            .map((l) => (
              <Text key={l.line_key} variant="small" tone="secondary">
                {l.label}
              </Text>
            ))}
        </AcceptSheet>
      ) : null}

      <BottomSheet
        visible={sheet?.kind === 'request'}
        onClose={() => !busy && setSheet(null)}
        title={HANDOVER.requestTitle}
        dismissible={!busy}
        footer={
          <Button
            label={HANDOVER.request}
            loading={busy}
            loadingLabel={HANDOVER.requesting}
            onPress={request}
            testID="handover-request-go"
          />
        }
      >
        <View style={styles.sheet}>
          <Text variant="body">{HANDOVER.requestBody(first)}</Text>
          <TextField
            label={HANDOVER.noteField}
            value={note}
            onChangeText={setNote}
            placeholder={HANDOVER.noteHint}
            helper={HANDOVER.noteHelp}
            multiline
            maxLength={HANDOVER_NOTE_MAX}
            showCounter
            testID="handover-note"
          />
          <SheetError text={sheetError} />
        </View>
      </BottomSheet>

      <BottomSheet
        visible={sheet?.kind === 'withdraw'}
        onClose={() => !busy && setSheet(null)}
        title={HANDOVER.withdrawTitle}
        dismissible={!busy}
        footer={
          <View style={styles.foot}>
            <Button
              label={HANDOVER.withdraw}
              variant="destructive"
              loading={busy}
              loadingLabel={HANDOVER.withdrawing}
              onPress={withdraw}
              testID="handover-withdraw-go"
            />
            <Button
              label={HANDOVER.keep}
              variant="tertiary"
              disabled={busy}
              onPress={() => setSheet(null)}
            />
          </View>
        }
      >
        <View style={styles.sheet}>
          <Text variant="body">{HANDOVER.withdrawBody(first)}</Text>
          <SheetError text={sheetError} />
        </View>
      </BottomSheet>

      {sheet?.kind === 'check' ? (
        <CheckLineSheet
          key={sheet.line.line_key}
          line={sheet.line}
          busy={busy}
          error={sheetError}
          onClose={() => setSheet(null)}
          onSave={(result, text) => void check(sheet.line, result, text)}
        />
      ) : null}

      {sheet?.kind === 'snag' ? (
        <AddSnagSheet
          visible
          projectId={p.id}
          mySide={p.my_side}
          first={first}
          rooms={sheet.rooms}
          onClose={() => setSheet(null)}
          onAdded={snagAdded}
          onStale={(message) => {
            setSheet(null);
            toast(message);
            reload();
          }}
        />
      ) : null}
    </SafeAreaView>
  );
}

/** A titled block of PR-06; the count or caption is read before the list. */
function Section({
  title,
  sub,
  children,
  testID,
}: {
  title: string;
  sub?: string;
  children: ReactNode;
  testID?: string;
}) {
  return (
    <View style={styles.section} testID={testID}>
      <Text
        variant="eyebrow"
        tone="tertiary"
        accessibilityRole="header"
        accessibilityLabel={sub ? `${title}. ${sub}` : title}
      >
        {title}
      </Text>
      {sub ? (
        <Text variant="small" tone="secondary">
          {sub}
        </Text>
      ) : null}
      {children}
    </View>
  );
}

/** One line of text that opens a page when it has one. */
function LinkRow({
  text,
  action,
  onPress,
  testID,
}: {
  text: string;
  action?: string;
  onPress?: () => void;
  testID?: string;
}) {
  if (!onPress)
    return (
      <View style={styles.item} testID={testID}>
        <Text variant="small" style={styles.flex}>
          {text}
        </Text>
      </View>
    );
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={action ? `${text}. ${action}` : text}
      onPress={onPress}
      style={({ pressed }) => [styles.item, pressed && styles.pressed]}
      testID={testID}
    >
      <Text variant="small" style={styles.flex}>
        {text}
      </Text>
      <Icon name="chevron-right" size={size.iconMd} color={color.textTertiary} />
    </Pressable>
  );
}

function SheetError({ text }: { text: string | null }) {
  return text ? (
    <Text variant="small" tone="danger" accessibilityLiveRegion="polite" testID="sheet-error">
      {text}
    </Text>
  ) : null;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: color.bgPage },
  pad: { padding: size.gutter },
  center: { flex: 1, justifyContent: 'center', padding: size.gutter },
  scroll: { paddingHorizontal: size.gutter, paddingTop: space[8], paddingBottom: space[32] },
  block: { marginTop: space[16] },
  gapTop: { marginTop: space[8] },
  note: { marginTop: space[4] },
  flex: { flex: 1, minWidth: 0 },
  section: { marginTop: space[24], gap: space[8] },
  list: { marginTop: space[8], gap: space[8] },
  room: { gap: space[8], marginTop: space[8] },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[8],
    minHeight: size.target,
    paddingVertical: space[8],
    paddingHorizontal: space[12],
    borderRadius: radius.card,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
    backgroundColor: color.surfaceCard,
  },
  pressed: { backgroundColor: color.bgSunken },
  sheet: { gap: space[16] },
  foot: { gap: space[8] },
});
