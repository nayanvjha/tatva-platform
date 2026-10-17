'use client';

import {
  AdminVerificationCase,
  AdminVerificationCoa,
  AdminVerificationDocument,
  AdminVerificationReference,
  RevealResult,
  VerificationDecisionResult,
  type DecidedFirstDetails,
  type VerificationDecision,
} from '@tatva/contracts';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { PageHeader } from '@/components/admin/PageHeader';
import { PageState } from '@/components/admin/PageState';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { Banner } from '@/components/ui/Status';
import { useToast } from '@/components/ui/Toast';
import { useOnline } from '@/components/ui/useOnline';
import { AccessReasonDialog, RevealControl } from '@/components/verification/AccessReason';
import { CoaCheckGroup } from '@/components/verification/CoaCheckGroup';
import { numberLine, STAFF_DOC_TITLE, type ReasonChoice } from '@/components/verification/copy';
import {
  DecidedBar,
  decidedLine,
  DecisionBar,
  decisionSummary,
} from '@/components/verification/DecisionBar';
import {
  RejectDialog,
  RequestMoreDialog,
  VerifyDialog,
  type DialogFailure,
  type DialogText,
} from '@/components/verification/DecisionDialogs';
import { DocumentDecisionControl } from '@/components/verification/DocumentDecisionControl';
import { DocumentViewer } from '@/components/verification/DocumentViewer';
import { CheckRow, Eyebrow, Region, Workspace } from '@/components/verification/Parts';
import { PhotoIdRules } from '@/components/verification/PhotoIdRules';
import { ReferenceOutcomeControl } from '@/components/verification/ReferenceOutcome';
import { SessionEndedDialog } from '@/components/verification/SessionEnded';
import { SidePanel } from '@/components/verification/SidePanel';
import { AdminApiError, adminRead, adminSend, isSignedOut, onSignedOut } from '@/lib/admin-client';
import { longDate, timeOfDay } from '@/lib/admin-list';
import {
  acceptedEarlier,
  colleagueLine,
  decidable,
  decidedFirst,
  decisionInput,
  deletionNotice,
  documentSub,
  duplicateNotice,
  isOpenCase,
  photosOf,
  placeholderNotice,
  reReviewNotice,
  requestMoreItems,
  ruleMessage,
  savedDecision,
  sentBackNotice,
  verifyBody,
  verifySummary,
  viewerFacts,
} from '@/lib/verification-case';
import { QUEUE_COPY, QUEUE_PATH } from '@/lib/verification-queue';
import {
  handDecisionNotice,
  reasonFor,
  rememberReason,
  saveCaseDraft,
  takeCaseDraft,
  type CaseDraft,
} from '@/lib/verification-session';
import { CaseMeta, ChecksSummary, DocumentPill, PreviewContent, ProfileRegion } from './CaseParts';
import styles from './case.module.css';
import { useCaseViewer } from './useCaseViewer';

type Case = AdminVerificationCase;
type Phase = 'init' | 'reason' | 'loading' | 'ready' | 'missing' | 'failed';
type Open = 'verify' | 'more' | 'reject' | 'preview' | 'reason' | null;

const DECIDED_READ = 'Opening a document on a decided case is still a recorded read.';
const OPEN_FAILED = "We couldn't open this case.";
const OFFLINE_WHY = 'Reconnect to decide.';

/**
 * ADM-24 Verification case (tatva-admin-verification "Verification case, the review workspace";
 * prompts 34 and 35). The access reason is asked before any case data is requested and kept for
 * 30 minutes (D-P7-26); the read is audited by the API before it answers. Profile, Viewer and
 * Checks sit side by side; each document is decided on its own row (route 9), references get
 * call outcomes (route 10) and an architect's COA check (route 11); the decision bar opens the
 * three decision dialogs (route 12). A colleague's earlier decision turns the page read-only;
 * a decided case is read-only with who decided and why. Revoke and reinstate stay in the CLI.
 */
export function CaseWorkspace({ caseId }: { caseId: string }) {
  const router = useRouter();
  const toast = useToast();
  const online = useOnline();
  const [phase, setPhase] = useState<Phase>('init');
  const [c, setC] = useState<Case | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [docIndex, setDocIndex] = useState<number | null>(0);
  const [photo, setPhoto] = useState(0);
  const [refOpen, setRefOpen] = useState<number | null>(null);
  const [open, setOpen] = useState<Open>(null);
  const [submitting, setSubmitting] = useState<string | null>(null);
  const [failure, setFailure] = useState<DialogFailure>(null);
  const [colleague, setColleague] = useState<DecidedFirstDetails | null>(null);
  const [decided, setDecided] = useState<{ next: string | null } | null>(null);
  const [signIn, setSignIn] = useState<string | null>(null);
  const [restored, setRestored] = useState<CaseDraft | null>(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const draft = useRef<CaseDraft>({ documents: {}, dialog: null });

  const load = useCallback(
    async (reason: string) => {
      try {
        const data = await adminRead(`/verifications/${caseId}`, AdminVerificationCase, {
          accessReason: reason,
        });
        setC(data);
        setNow(Date.now());
        setColleague(null);
        // A decided case opens with nothing selected; an open one on its first document.
        setDocIndex(isOpenCase(data) && data.documents.length ? 0 : null);
        setPhoto(0);
        const kept = takeCaseDraft(caseId);
        if (kept) {
          draft.current = kept;
          setRestored(kept);
          if (kept.dialog && isOpenCase(data)) setOpen(kept.dialog.kind);
        }
        setPhase('ready');
      } catch (err) {
        if (isSignedOut(err)) return;
        setPhase(err instanceof AdminApiError && err.status === 404 ? 'missing' : 'failed');
      }
    },
    [caseId],
  );

  // The reason lives only in this tab's memory (D-P7-26): ask unless one was given lately.
  useEffect(() => {
    const reason = reasonFor(caseId);
    // Read once after hydration: the memory exists only in this tab, never on the server.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (reason) void load(reason);
    else setPhase('reason');
  }, [caseId, load]);

  // A session that ends mid-review keeps the draft and offers sign-in, then returns here.
  useEffect(
    () =>
      onSignedOut((href) => {
        saveCaseDraft(caseId, draft.current);
        setSignIn(href);
      }),
    [caseId],
  );

  const doc = c && docIndex !== null ? (c.documents[docIndex] ?? null) : null;
  const viewer = useCaseViewer({
    caseId,
    doc,
    photo,
    online,
    active: phase === 'ready',
  });

  function giveReason(reason: string) {
    rememberReason(caseId, reason);
    if (phase === 'reason' || !c) {
      setPhase('loading');
      void load(reason);
    } else viewer.reopen();
    setOpen(null);
  }

  function select(i: number) {
    setDocIndex(i);
    setPhoto(0);
  }

  function update(change: (prev: Case) => Case) {
    setC((prev) => (prev ? change(prev) : prev));
  }

  function noteColleague(err: unknown) {
    const first = decidedFirst(err);
    if (first) {
      setColleague(first);
      setOpen(null);
    }
    return first;
  }

  async function saveDocument(
    d: AdminVerificationDocument,
    req: { body: unknown; reason: string },
  ): Promise<string> {
    try {
      const saved = await adminSend(
        'PATCH',
        `/verifications/${caseId}/documents/${d.id}`,
        req.body,
        AdminVerificationDocument,
        req.reason,
      );
      update((prev) => ({
        ...prev,
        documents: prev.documents.map((x) => (x.id === d.id ? saved : x)),
      }));
      delete draft.current.documents[d.id];
      return timeOfDay(new Date().toISOString());
    } catch (err) {
      noteColleague(err);
      throw err;
    }
  }

  async function saveReference(index: number, body: unknown, reason: string) {
    try {
      const saved = await adminSend(
        'PATCH',
        `/verifications/${caseId}/references/${index}`,
        body,
        AdminVerificationReference,
        reason,
      );
      update((prev) => ({
        ...prev,
        references: prev.references.map((r) => (r.index === index ? saved : r)),
      }));
      setRefOpen(null);
    } catch (err) {
      noteColleague(err);
      throw err;
    }
  }

  async function saveCoa(body: unknown, reason: string) {
    try {
      const coa = await adminSend(
        'POST',
        `/verifications/${caseId}/coa-check`,
        body,
        AdminVerificationCoa,
        reason,
      );
      update((prev) => ({ ...prev, coa }));
    } catch (err) {
      noteColleague(err);
      throw err;
    }
  }

  const reveal = (body: object) => async (reason: string) =>
    (
      await adminSend('POST', `/verifications/${caseId}/reveal`, body, RevealResult, undefined, {
        accessReason: reason,
      })
    ).value;

  async function decide(body: VerificationDecision, reason: string, verb: string) {
    if (!c) return;
    setSubmitting(verb);
    setFailure(null);
    try {
      const res = await adminSend(
        'POST',
        `/verifications/${caseId}/decision`,
        body,
        VerificationDecisionResult,
        reason,
      );
      setC(res.case);
      setDecided({ next: res.next_case_id });
      setOpen(null);
      draft.current = { documents: {}, dialog: null };
      const text = QUEUE_COPY.decided(c.professional.display_name);
      toast(text);
      handDecisionNotice(text);
      // The rail badge and the tab counts read the queue again.
      router.refresh();
    } catch (err) {
      if (noteColleague(err) || isSignedOut(err)) return;
      const rule = ruleMessage(err);
      setFailure(rule ? { kind: 'rule', message: rule } : { kind: 'save' });
    } finally {
      setSubmitting(null);
    }
  }

  function keepDialog(kind: 'verify' | 'more' | 'reject', t: DialogText) {
    draft.current.dialog = { kind, ...t };
  }

  function dialogDraft(kind: 'verify' | 'more' | 'reject'): DialogText | null {
    const d = restored?.dialog;
    if (!d || d.kind !== kind) return null;
    return { code: d.code as DialogText['code'], note: d.note, reason: d.reason };
  }

  function close() {
    setOpen(null);
    setFailure(null);
    draft.current.dialog = null;
  }

  const eyebrow = (
    <>
      Waiting on us /{' '}
      <Link href={QUEUE_PATH} className={styles.eyebrowLink}>
        Verifications
      </Link>
    </>
  );

  if (phase === 'missing') {
    return (
      <PageState
        eyebrow="Not available"
        title="This page isn't available."
        action={{ href: QUEUE_PATH, label: 'Back to queue' }}
        code="NOT_FOUND"
      >
        It may have been removed, or the link may be wrong.
      </PageState>
    );
  }

  if (!c || phase !== 'ready') {
    // The reason dialog sits over three skeleton regions; no case data is rendered behind it.
    return (
      <div className={styles.page}>
        <PageHeader eyebrow={eyebrow} title="Verification case" ruled />
        {phase === 'failed' ? (
          <Banner
            tone="danger"
            title={OPEN_FAILED}
            message="Try again. If it keeps failing, tell the developer the time it happened."
            action={
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  const r = reasonFor(caseId);
                  setPhase(r ? 'loading' : 'reason');
                  if (r) void load(r);
                }}
              >
                Try again
              </Button>
            }
          />
        ) : null}
        <Workspace columns={3}>
          <Region label="Profile" busy>
            <Skeleton lines={6} />
          </Region>
          <Region label="Viewer" busy>
            <Skeleton variant="image" />
          </Region>
          <Region label="Checks" busy>
            <Skeleton lines={5} label="Loading the checks" />
          </Region>
        </Workspace>
        <AccessReasonDialog
          open={phase === 'reason'}
          kind="case"
          onConfirm={giveReason}
          onClose={() => router.push(QUEUE_PATH)}
        />
        <SessionEndedDialog href={signIn} body={QUEUE_COPY.sessionCase} />
      </div>
    );
  }

  const name = c.professional.display_name;
  const pending = isOpenCase(c) && !colleague;
  const frozen = !!colleague;
  const summary = decisionSummary(decisionInput(c));
  const barSummary = online ? summary : { ...summary, why: OFFLINE_WHY };
  const total = c.documents.length;
  const photos = doc ? photosOf(doc) : [];
  const kept =
    c.status === 'needs_more' ||
    (pending && c.previous_decisions.some((e) => e.kind === 'needs_more'));
  const notices = [
    sentBackNotice(c),
    reReviewNotice(c),
    duplicateNotice(c),
    deletionNotice(c),
  ].filter((n): n is string => !!n);
  const placeholder = placeholderNotice(c);
  const decidedOutcome =
    c.status === 'verified' || c.status === 'rejected' || c.status === 'needs_more'
      ? c.status
      : null;

  return (
    <div className={styles.page}>
      <PageHeader eyebrow={eyebrow} title={name} description={<CaseMeta c={c} now={now} />} ruled />
      <div className={styles.notices}>
        {placeholder ? <Banner tone="info" title={placeholder} /> : null}
        {notices.map((n) => (
          <Banner key={n} tone="warning" title={n} />
        ))}
        {colleague ? (
          <Banner
            tone="warning"
            title={colleagueLine(colleague)}
            action={
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  const r = reasonFor(caseId);
                  setDecided(null);
                  setPhase(r ? 'loading' : 'reason');
                  if (r) void load(r);
                }}
              >
                Reload
              </Button>
            }
          />
        ) : null}
        {!pending && !decided && !frozen && c.decided && decidedOutcome ? (
          <Banner
            tone="neutral"
            title={decidedLine(decidedOutcome, c.decided.name, c.decided.at)}
            message={c.decision_reason ? `Reason: ${c.decision_reason}` : undefined}
          />
        ) : null}
      </div>

      <Workspace columns={3}>
        <ChecksSummary c={c} />
        <ProfileRegion
          c={c}
          open={profileOpen}
          onToggle={() => setProfileOpen((o) => !o)}
          onPreview={() => setOpen('preview')}
        />
        <div className={styles.viewer}>
          <DocumentViewer
            document={
              doc
                ? {
                    id: `${doc.id}:${doc.file_id ?? ''}`,
                    title: STAFF_DOC_TITLE[doc.doc_type],
                    tag: doc.replaced_at ? `Replaced ${longDate(doc.replaced_at)}` : null,
                    facts: viewerFacts(doc),
                  }
                : null
            }
            state={viewer.view.state}
            src={viewer.view.src}
            position={{ index: docIndex ?? 0, total }}
            photo={
              photos.length > 1
                ? {
                    index: photo,
                    total: photos.length,
                    onPrevious: () => setPhoto((p) => Math.max(0, p - 1)),
                    onNext: () => setPhoto((p) => Math.min(photos.length - 1, p + 1)),
                  }
                : undefined
            }
            onPrevious={() => select(Math.max(0, (docIndex ?? 0) - 1))}
            onNext={() => select(Math.min(total - 1, (docIndex ?? -1) + 1))}
            onReload={() => viewer.reopen()}
            onRetry={() => viewer.reopen()}
            onGiveReason={() => setOpen('reason')}
            onImageError={viewer.imageFailed}
            idleNotice={pending ? null : DECIDED_READ}
          />
        </div>
        <div className={styles.checks}>
          <Region label="Checks" title="Checks">
            <Eyebrow>Documents</Eyebrow>
            <div>
              {c.documents.map((d, i) => {
                const selected = docIndex === i;
                const control = selected && (decidable(c, d) || (frozen && !acceptedEarlier(c, d)));
                const restoredDoc = restored?.documents[d.id];
                return (
                  <CheckRow
                    key={d.id}
                    title={STAFF_DOC_TITLE[d.doc_type]}
                    sub={documentSub(c, d)}
                    pill={<DocumentPill status={d.status} />}
                    selected={selected}
                    onSelect={() => select(i)}
                  >
                    {selected && d.has_id_number ? (
                      <RevealControl
                        field="number"
                        masked={numberLine(d.doc_type, d.id_number_last4)}
                        disabled={!online}
                        reveal={reveal({ field: 'id_number', document_id: d.id })}
                      />
                    ) : null}
                    {control ? (
                      <DocumentDecisionControl
                        key={d.id}
                        name={STAFF_DOC_TITLE[d.doc_type]}
                        docType={d.doc_type}
                        fileState={d.file_state}
                        initial={
                          restoredDoc
                            ? {
                                outcome: restoredDoc.outcome ?? 'accepted',
                                choice: restoredDoc.choice as ReasonChoice | null,
                                note: restoredDoc.note,
                              }
                            : savedDecision(d)
                        }
                        offline={!online}
                        readOnly={frozen}
                        onDraft={(x) => {
                          draft.current.documents[d.id] = x;
                        }}
                        onSave={(req) => saveDocument(d, req)}
                      />
                    ) : null}
                  </CheckRow>
                );
              })}
            </div>
            {c.documents.some((d) => d.doc_type === 'gov_photo_id') ? <PhotoIdRules /> : null}
            {c.references.length ? (
              <>
                <Eyebrow>References</Eyebrow>
                <div>
                  {c.references.map((r) => (
                    <ReferenceOutcomeControl
                      key={r.index}
                      reference={r}
                      open={pending && refOpen === r.index}
                      kept={kept}
                      offline={!online || frozen || !pending}
                      onSelect={pending ? () => setRefOpen(r.index) : undefined}
                      reveal={reveal({ field: 'reference_phone', reference_index: r.index })}
                      onSave={(body, reason) => saveReference(r.index, body, reason)}
                    />
                  ))}
                </div>
              </>
            ) : null}
            {c.coa.required ? (
              <>
                <Eyebrow>Council of Architecture</Eyebrow>
                <CoaCheckGroup
                  number={c.professional.coa_registration_no}
                  saved={
                    c.coa.result && c.coa.checked_on
                      ? { result: c.coa.result, checked_on: c.coa.checked_on }
                      : null
                  }
                  offline={!online || frozen || !pending}
                  onRecord={(body, reason) => saveCoa(body, reason)}
                />
              </>
            ) : null}
          </Region>
        </div>
      </Workspace>

      {decided && c.decided && decidedOutcome ? (
        <DecidedBar
          line={decidedLine(decidedOutcome, c.decided.name, c.decided.at)}
          queueHref={QUEUE_PATH}
          nextHref={decided.next ? `${QUEUE_PATH}/${decided.next}` : null}
        />
      ) : pending ? (
        <DecisionBar
          summary={barSummary}
          saving={submitting}
          offline={!online}
          onRequestMore={() => setOpen('more')}
          onVerify={() => setOpen('verify')}
          onReject={() => setOpen('reject')}
        />
      ) : null}

      <VerifyDialog
        open={open === 'verify'}
        name={name}
        body={verifyBody(c)}
        summary={verifySummary(c)}
        submitting={submitting !== null}
        failure={failure}
        draft={dialogDraft('verify')}
        onDraft={(t) => keepDialog('verify', t)}
        onConfirm={(reason) => void decide({ outcome: 'verified' }, reason, 'Verifying')}
        onClose={close}
      />
      <RequestMoreDialog
        open={open === 'more'}
        name={name}
        items={requestMoreItems(c)}
        submitting={submitting !== null}
        failure={failure}
        draft={dialogDraft('more')}
        onDraft={(t) => keepDialog('more', t)}
        onConfirm={(v) =>
          void decide({ outcome: 'needs_more', reason_code: v.reason_code }, v.reason, 'Sending')
        }
        onClose={close}
      />
      <RejectDialog
        open={open === 'reject'}
        name={name}
        submitting={submitting !== null}
        failure={failure}
        draft={dialogDraft('reject')}
        onDraft={(t) => keepDialog('reject', t)}
        onConfirm={(v) =>
          void decide(
            { outcome: 'rejected', reason_code: v.reason_code, note: v.note },
            v.reason,
            'Rejecting',
          )
        }
        onClose={close}
      />
      <AccessReasonDialog
        open={open === 'reason'}
        kind="case"
        onConfirm={giveReason}
        onClose={() => setOpen(null)}
      />
      <SidePanel
        open={open === 'preview'}
        title="Public profile preview"
        onClose={() => setOpen(null)}
      >
        <PreviewContent c={c} reason={reasonFor(caseId)} />
      </SidePanel>
      <SessionEndedDialog href={signIn} body={QUEUE_COPY.sessionCase} />
    </div>
  );
}
