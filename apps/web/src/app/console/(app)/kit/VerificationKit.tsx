'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { DataTable } from '@/components/ui/DataTable';
import { Banner, StatusPill } from '@/components/ui/Status';
import { AccessReasonDialog, RevealControl } from '@/components/verification/AccessReason';
import { CoaCheckGroup } from '@/components/verification/CoaCheckGroup';
import { numberLine, STAFF_DOC_TITLE } from '@/components/verification/copy';
import {
  DecidedBar,
  decidedLine,
  DecisionBar,
  decisionSummary,
  type DecisionInput,
} from '@/components/verification/DecisionBar';
import {
  RequestMoreDialog,
  RejectDialog,
  VerifyDialog,
  type DialogFailure,
} from '@/components/verification/DecisionDialogs';
import { DocumentDecisionControl } from '@/components/verification/DocumentDecisionControl';
import { DocumentViewer, type ViewerState } from '@/components/verification/DocumentViewer';
import {
  AgeCell,
  CheckRow,
  Comparison,
  Eyebrow,
  Fact,
  LatePill,
  ProfessionalCell,
  Region,
  Workspace,
} from '@/components/verification/Parts';
import { PhotoIdRules } from '@/components/verification/PhotoIdRules';
import { ReferenceOutcomeControl } from '@/components/verification/ReferenceOutcome';
import { SidePanel } from '@/components/verification/SidePanel';
import { CircleCheck, Clock } from 'lucide-react';
import styles from './kit.module.css';

// Sample data for this local-only gallery. Never rendered in staging or production.
const NOW = Date.parse('2026-10-03T07:00:00Z');
const at = (h: number) => new Date(NOW - h * 3_600_000).toISOString();
interface Row {
  id: string;
  name: string;
  business: string | null;
  tags: string[];
  category: string;
  kind: string;
  waiting: number;
  replaced: string | null;
}
const ROWS: Row[] = [
  {
    id: 'v1',
    name: 'Sample studio one',
    business: null,
    tags: [],
    category: 'Interior Designer',
    kind: 'Initial',
    waiting: 31 * 3600,
    replaced: null,
  },
  {
    id: 'v2',
    name: 'Sample architect two',
    business: 'Sample architect two LLP',
    tags: [],
    category: 'Architect',
    kind: 'Initial',
    waiting: 19 * 3600,
    replaced: null,
  },
  {
    id: 'v3',
    name: 'Sample carpenter three',
    business: null,
    tags: [],
    category: 'Carpenter',
    kind: 'Re-review',
    waiting: 6 * 3600,
    replaced: at(6),
  },
  {
    id: 'v4',
    name: 'Sample contractor four with a long business name that wraps onto a second line',
    business: 'Proprietor: sample name',
    tags: ['Possible duplicate'],
    category: 'Tile and stone contractor',
    kind: 'Initial',
    waiting: 42 * 60,
    replaced: null,
  },
  {
    id: 'v5',
    name: 'Sample plumber five',
    business: null,
    tags: [],
    category: 'Plumber',
    kind: 'Initial',
    waiting: 76 * 3600,
    replaced: null,
  },
];
const DOCS = [
  {
    id: 'd1',
    title: STAFF_DOC_TITLE.gov_photo_id,
    facts: `Type: Government photo ID · ${numberLine('gov_photo_id', null)} · uploaded Fri 2 Oct 2026, 4:49 pm · file check: clean`,
  },
  {
    id: 'd2',
    title: STAFF_DOC_TITLE.gst_certificate,
    tag: 'Replaced Sat 3 Oct 2026',
    facts: `Type: GST certificate · ${numberLine('gst_certificate', '01Z5')} · uploaded Sat 3 Oct 2026, 5:54 am · file check: clean`,
  },
];
const STATES: ViewerState[] = [
  'loading',
  'scanning',
  'blocked',
  'expired',
  'failed',
  'unsupported',
  'offline',
  'reason',
  'deleted',
  'none',
];
const BASE: DecisionInput = {
  kind: 'initial',
  documents: [
    { status: 'accepted', scanning: false },
    { status: 'accepted', scanning: false },
  ],
  references: [{ outcome: 'confirmed' }, { outcome: 'confirmed' }],
  coa: { required: true, result: 'match', checked_on: '2026-10-03' },
};
const BARS: [string, DecisionInput][] = [
  ['Enabled, every rule met', BASE],
  [
    'Request more available',
    {
      ...BASE,
      documents: [BASE.documents[0]!, { status: 'needs_more', scanning: false }],
      references: [{ outcome: 'confirmed' }, { outcome: 'unreachable' }],
      coa: { required: false, result: null, checked_on: null },
    },
  ],
  ['Disabled: COA', { ...BASE, coa: { required: true, result: null, checked_on: null } }],
  [
    'Disabled: file check',
    { ...BASE, documents: [BASE.documents[0]!, { status: 'pending', scanning: true }] },
  ],
];
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** The P7 console parts with every drawn state, for visual QA and the accessibility checks. */
export function VerificationKit() {
  const [doc, setDoc] = useState(0);
  const [photo, setPhoto] = useState(0);
  const [dialog, setDialog] = useState<'verify' | 'more' | 'reject' | 'access' | 'panel' | null>(
    null,
  );
  const [failure, setFailure] = useState<DialogFailure>(null);
  const [ref, setRef] = useState(1);
  const close = () => {
    setDialog(null);
    setFailure(null);
  };
  const reveal = async () => {
    await wait(200);
    return '+910000004410';
  };
  return (
    <div className={styles.stack}>
      <h2 className="t-title-2">Verification (P7)</h2>
      <DataTable
        caption="Verification cases, pending, oldest first (sample)"
        columns={[
          {
            key: 'pro',
            label: 'Professional',
            wrap: true,
            render: (r: Row) => (
              <ProfessionalCell name={r.name} href="/kit" business={r.business} tags={r.tags} />
            ),
          },
          { key: 'cat', label: 'Main category', render: (r: Row) => r.category },
          { key: 'kind', label: 'Kind', render: (r: Row) => r.kind },
          {
            key: 'waiting',
            label: 'Waiting',
            align: 'end',
            sortable: true,
            render: (r: Row) => (
              <AgeCell
                seconds={r.waiting}
                submittedAt={at(r.waiting / 3600)}
                replacedAt={r.replaced}
              />
            ),
          },
          {
            key: 'mark',
            label: '24-hour mark',
            render: (r: Row) => (r.waiting > 86_400 ? <LatePill /> : null),
          },
        ]}
        rows={ROWS}
        rowKey={(r) => r.id}
        sort={{ key: 'waiting', dir: 'asc' }}
        sortHref={() => '/kit'}
        empty={{ kind: 'cleared', title: 'Nothing waiting' }}
      />

      <Banner
        tone="info"
        title="Interim document standard (placeholder-1). Real verifications wait for the approved standard."
      />
      <Banner
        tone="warning"
        title="Another professional account has the same GSTIN. Check before you decide."
      />
      <Workspace columns={3}>
        <Region label="Profile" title="Profile">
          <Comparison
            field="Business name"
            from="Sample carpenter three"
            to="Sample carpentry studio"
          />
          <Fact label="Main category">Architect</Fact>
          <Fact label="GSTIN">GSTIN ending 01Z5</Fact>
          <Fact label="Previous decisions">
            <span className="t-small t-secondary">No earlier decisions.</span>
          </Fact>
          <Button variant="tertiary" size="sm" onClick={() => setDialog('panel')}>
            Preview public profile
          </Button>
        </Region>
        <DocumentViewer
          document={DOCS[doc]!}
          state="image"
          position={{ index: doc, total: DOCS.length }}
          photo={{
            index: photo,
            total: 2,
            onPrevious: () => setPhoto(0),
            onNext: () => setPhoto(1),
          }}
          onPrevious={() => setDoc((d) => Math.max(0, d - 1))}
          onNext={() => setDoc((d) => Math.min(DOCS.length - 1, d + 1))}
        />
        <Region label="Checks" title="Checks">
          <Eyebrow>Documents</Eyebrow>
          <div>
            <CheckRow
              title={STAFF_DOC_TITLE.gov_photo_id}
              sub="ID number not collected"
              pill={<StatusPill tone="info" icon={Clock} label="Pending" />}
              selected
            >
              <DocumentDecisionControl
                name={STAFF_DOC_TITLE.gov_photo_id}
                docType="gov_photo_id"
                fileState="ready"
                onSave={async () => (await wait(300), '11:48 am')}
              />
            </CheckRow>
            <CheckRow
              title={STAFF_DOC_TITLE.gst_certificate}
              sub="GSTIN ending 01Z5 · Blocked"
              pill={<StatusPill tone="info" icon={Clock} label="Pending" />}
            >
              <DocumentDecisionControl
                name={STAFF_DOC_TITLE.gst_certificate}
                docType="gst_certificate"
                fileState="blocked"
                onSave={async () => (await wait(300), '11:52 am')}
              />
            </CheckRow>
            <CheckRow
              title={STAFF_DOC_TITLE.udyam_registration}
              sub="Udyam number ending 4567 · Checking file"
              pill={<StatusPill tone="info" icon={Clock} label="Pending" />}
            >
              <DocumentDecisionControl
                name={STAFF_DOC_TITLE.udyam_registration}
                docType="udyam_registration"
                fileState="scanning"
                onSave={() => Promise.resolve('11:55 am')}
              />
            </CheckRow>
            <CheckRow
              title={STAFF_DOC_TITLE.trade_licence}
              sub="Accepted by Sample staff · Sat 3 Oct 2026, 11:44 am"
              pill={<StatusPill tone="success" icon={CircleCheck} label="Accepted" />}
            />
          </div>
          <PhotoIdRules />
          <RevealControl
            field="number"
            masked="GSTIN ending 01Z5"
            reveal={async () => (await wait(200), '06ABCDE1234F1Z5')}
          />
          <Eyebrow>References</Eyebrow>
          <div>
            <ReferenceOutcomeControl
              reference={{
                index: 0,
                name: 'Sample reference one',
                relation: 'Past client, Sector 56 villa',
                phone_last4: '4410',
                outcome: 'pending',
                contacted: null,
                erased_at: null,
              }}
              open={ref === 1}
              onSelect={() => setRef(1)}
              reveal={reveal}
              onSave={() => wait(300)}
            />
            <ReferenceOutcomeControl
              reference={{
                index: 1,
                name: 'Sample reference two',
                relation: 'Past client, DLF Phase 2 apartment',
                phone_last4: '7723',
                outcome: 'unreachable',
                contacted: { name: 'Sample staff', at: '2026-10-03T06:04:00Z' },
                erased_at: null,
              }}
              open={ref === 2}
              onSelect={() => setRef(2)}
              reveal={reveal}
              onSave={() => wait(300)}
            />
            <ReferenceOutcomeControl
              reference={{
                index: 0,
                name: 'Sample reference one',
                relation: 'Past client',
                phone_last4: '4410',
                outcome: 'confirmed',
                contacted: { name: 'Sample staff', at: '2026-10-01T04:35:00Z' },
                erased_at: null,
              }}
              kept
              reveal={reveal}
              onSave={() => wait(300)}
            />
            <ReferenceOutcomeControl
              reference={{
                index: 1,
                name: null,
                relation: 'Past client',
                phone_last4: null,
                outcome: 'confirmed',
                contacted: null,
                erased_at: '2026-10-03T07:12:00Z',
              }}
              reveal={reveal}
              onSave={() => wait(300)}
            />
          </div>
          <Eyebrow>Council of Architecture</Eyebrow>
          <CoaCheckGroup number="CA/2014/63317" saved={null} onRecord={() => wait(300)} />
          <CoaCheckGroup
            number="CA/2014/63317"
            saved={{ result: 'match', checked_on: '2026-10-03' }}
            onRecord={() => wait(300)}
          />
        </Region>
      </Workspace>

      <section className={styles.grid} aria-label="Viewer states">
        {STATES.map((s) => (
          <DocumentViewer
            key={s}
            short
            document={DOCS[1]!}
            state={s}
            position={{ index: 1, total: 2 }}
            onPrevious={() => undefined}
            onNext={() => undefined}
            onReload={() => undefined}
            onRetry={() => undefined}
            onGiveReason={() => setDialog('access')}
          />
        ))}
      </section>

      {BARS.map(([label, input]) => (
        <div key={label} className={styles.list}>
          <p className="t-caption t-tertiary">{label}</p>
          <DecisionBar
            summary={decisionSummary(input)}
            onRequestMore={() => setDialog('more')}
            onVerify={() => setDialog('verify')}
            onReject={() => setDialog('reject')}
          />
        </div>
      ))}
      <DecisionBar
        summary={decisionSummary(BASE)}
        saving="Verifying"
        onRequestMore={() => undefined}
        onVerify={() => undefined}
        onReject={() => undefined}
      />
      <DecidedBar
        line={decidedLine('verified', 'Sample staff', '2026-10-03T07:12:00Z')}
        queueHref="/kit"
        nextHref="/kit"
      />
      <DecidedBar
        line={decidedLine('rejected', 'Sample staff', '2026-10-03T07:35:00Z')}
        queueHref="/kit"
        nextHref={null}
      />

      <div className={styles.row}>
        <Button variant="secondary" onClick={() => setDialog('access')}>
          Open access reason
        </Button>
        <Button
          variant="secondary"
          onClick={() =>
            setFailure({
              kind: 'rule',
              message: 'Record a COA match before you verify an architect.',
            })
          }
        >
          Next dialog fails a rule
        </Button>
      </div>

      <AccessReasonDialog
        open={dialog === 'access'}
        kind="case"
        onConfirm={close}
        onClose={close}
      />
      <VerifyDialog
        open={dialog === 'verify'}
        name="Sample architect two"
        summary={[
          'Photo ID: accepted',
          'GST certificate: accepted',
          'References: 2 confirmed',
          'COA: match, checked Sat 3 Oct 2026',
        ]}
        submitting={false}
        failure={failure}
        onConfirm={() => setFailure({ kind: 'save' })}
        onClose={close}
      />
      <RequestMoreDialog
        open={dialog === 'more'}
        name="Sample carpenter three"
        items={[
          {
            label: 'Udyam registration',
            sentence:
              'We could not read this document. Upload a clear photo or PDF showing all four corners.',
          },
          {
            label: 'Reference 2',
            sentence:
              'We could not reach one of your references. Check the number or give another reference.',
          },
        ]}
        submitting={false}
        failure={failure}
        onConfirm={close}
        onClose={close}
      />
      <RejectDialog
        open={dialog === 'reject'}
        name="Sample plumber five"
        submitting={false}
        failure={failure}
        onConfirm={close}
        onClose={close}
      />
      <SidePanel open={dialog === 'panel'} title="Public profile preview" onClose={close}>
        <Banner
          tone="neutral"
          title="A preview, not a live page. An unverified professional has no public page."
        />
        <p className="t-caption t-tertiary">
          The Verified mark is added only when you verify this case.
        </p>
      </SidePanel>
    </div>
  );
}
