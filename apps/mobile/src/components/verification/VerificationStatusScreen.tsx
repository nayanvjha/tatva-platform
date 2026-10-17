import type {
  VerificationEventKind,
  VerificationStatusView,
  VerificationDocType,
} from '@tatva/contracts';
import { REVOCATION_REASON_TEXT } from '@tatva/core';
import { router, useFocusEffect } from 'expo-router';
import { ShieldCheck } from 'lucide-react-native';
import { useCallback, type ReactNode } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import { formatDay } from '@/lib/dates';
import { supportMailto, websiteUrl } from '@/lib/links';
import { useProfessionalRole } from '@/lib/pro-onboarding';
import { useProfessional } from '@/lib/professional';
import {
  cachedStatus,
  dayOnly,
  lastUpdated,
  monthOnly,
  ownerReasonText,
  P06_COPY,
  reasonClause,
  useVerificationRequirements,
  useVerificationStatus,
} from '@/lib/verification';
import { space } from '@/theme';
import { Button } from '../Button';
import { StatusPill } from '../Display';
import { EmptyState } from '../EmptyState';
import { Bone, Bones } from '../pro/parts';
import { ProScreen } from '../pro/ProScreen';
import { Timeline, type TimelineState } from '../ProgressSteps';
import { ErrorState, useOffline } from '../States';
import { Text } from '../Text';
import { DOC_LABEL, itemName, OWNER_STATE, slotPill, type PillSpec } from './copy';
import { RoleSwitchCard } from './RoleSwitchCard';
import {
  FactList,
  PublicFacts,
  TatvaNote,
  VerificationItem,
  VerificationSection,
  VerificationStatusBlock,
} from './StatusParts';

type Case = NonNullable<VerificationStatusView['current_case']>;
type CaseDoc = Case['documents'][number];
type CaseRef = Case['references'][number];

/** P-11 words (tatva-pro-verification main sheet). Lines no sheet draws are marked. */
export const P11_COPY = {
  title: 'Verification',
  notStartedTitle: "You haven't submitted documents yet.",
  notStartedBody: 'Homeowners can only find and message verified professionals.',
  notStartedAction: 'Submit documents',
  notStartedPrivacy:
    "Your documents are stored privately. Only Tatva's verification team can open them.",
  reviewSentence: "We're checking your documents.",
  reviewLine: "We usually review within 24 hours. We'll notify you when it's done.",
  reviewNode: 'We usually review within 24 hours.',
  whatYouSent: 'What you sent',
  needsSentence: 'We need more from you.',
  needsAttention: 'Needs your attention',
  accepted: 'Accepted',
  /** Written for the build (D-P7-129): references kept but not called before a send-back. */
  stillToCheck: 'Still to check',
  uncalledLine: 'We may call them before we decide. Nothing to do.',
  stayLine: 'Everything else is accepted and stays as it is.',
  privateClosing: 'Your documents are stored privately and never shown to homeowners.',
  verifiedLine:
    'Your profile is public. Homeowners see what Tatva checked and when, never your documents.',
  viewPublic: 'View public page',
  whatHomeownersSee: 'What homeowners see',
  whatChangesNow: 'What changes now',
  changesNow: [
    'Your profile and published projects are public in the app and on the web.',
    'Homeowners can send you enquiries.',
    'Changes to your business name, GSTIN, Council of Architecture number or main category are reviewed before they show.',
  ],
  whatTatvaChecked: 'What Tatva checked',
  changeUnderReview: 'Change under review',
  changeStays: 'Your current details stay public until we decide.',
  refsErased: 'Contacted and confirmed. Their details have been erased.',
  coaItem: 'Council of Architecture registration',
  submitAgainLine: 'You can fix this and submit again.',
  submitAgain: 'Submit again',
  whatWeLookedAt: 'What we looked at',
  refsEnterAgain: 'Their details have been erased. You will enter references again.',
  contactSupport: 'Contact support',
  history: 'History',
  loading: 'Loading your verification status',
  loadFailed: "We couldn't load your verification status.",
  loadFailedBody: 'Try again.',
  offlineReason: 'Connect to the internet to upload documents.',
} as const;

const HISTORY_LABEL: Record<VerificationEventKind, string> = {
  submitted: 'Submitted',
  resubmitted: 'Sent for review',
  needs_more: 'Needs more from you',
  verified: 'Verified',
  rejected: 'Not approved',
  suspended: 'Verification suspended',
  reinstated: 'Verified again',
  // Not drawn on the sheet: written for the build (D-P7-100).
  withdrawn: 'Withdrawn',
  change_submitted: 'Change sent for review',
  change_verified: 'Change approved',
  change_not_approved: 'Change not approved',
};

const NUMBER_WORD = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];
const word = (n: number) => NUMBER_WORD[n] ?? String(n);

/** The history as the timeline draws it, oldest first; a case in review ends on "In review". */
export function historySteps(
  view: VerificationStatusView,
): { state: TimelineState; title: string; detail?: string }[] {
  const events = [...view.history].sort((a, b) => a.at.localeCompare(b.at));
  const steps = events.map((e): { state: TimelineState; title: string; detail?: string } => ({
    state: e.kind === 'rejected' || e.kind === 'suspended' ? 'blocked' : 'done',
    title: HISTORY_LABEL[e.kind],
    detail: formatDay(e.at),
  }));
  if (view.current_case?.status === 'pending' && view.verification_status !== 'verified') {
    steps.push({ state: 'current', title: OWNER_STATE.pending.label, detail: P11_COPY.reviewNode });
  }
  return steps;
}

/** What homeowners read (H-33): types and months, never numbers (VerificationFacts). */
export function publicFacts(view: VerificationStatusView, references: number): string[] {
  const at = view.facts.verified_at ?? view.verified_at;
  const month = at ? ` Checked ${monthOnly(at)}.` : '';
  const out: string[] = [];
  for (const t of view.facts.checked_doc_types) {
    out.push(
      t === 'gov_photo_id'
        ? `Government photo ID: name and photo match the profile.${month}`
        : `Business proof (${DOC_LABEL[t]}): business is registered.${month}`,
    );
  }
  if (references > 0) {
    out.push(
      `${word(references)} ${references === 1 ? 'reference' : 'references'}: contacted and confirmed.${month}`,
    );
  }
  const coa = view.facts.coa_checked_at ?? view.coa_checked_at;
  if (coa) out.push(`Council of Architecture registration: checked ${monthOnly(coa)}.`);
  return out;
}

const flagged = (d: CaseDoc) => d.status === 'needs_more' || d.status === 'rejected';
const docPill = (d: CaseDoc): PillSpec =>
  slotPill(
    d.status === 'accepted'
      ? 'accepted'
      : d.status === 'needs_more'
        ? 'needs_new_copy'
        : d.status === 'rejected'
          ? 'not_accepted'
          : 'in_review',
  );
const refReason = (r: CaseRef) =>
  ownerReasonText(
    r.status === 'not_confirmed' ? 'reference_negative' : 'reference_unreachable',
    null,
  );
const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const referencesLabel = (n: number) => `${n} ${n === 1 ? 'reference' : 'references'}`;

/** "Business name from 'Kumar Interior Works' to 'Kumar Design Studio'." */
const CHANGE_LABEL: Record<string, string> = {
  business_name: 'Business name',
  gstin: 'GSTIN',
  coa_registration_no: 'Council of Architecture number',
  primary_category: 'Main category',
  coa_category: 'Architect category',
};
export function changeLine(field: string, pending: Record<string, unknown> | undefined): string {
  const label = CHANGE_LABEL[field] ?? 'A detail';
  const change = pending?.[field] as { from?: unknown; to?: unknown } | undefined;
  return typeof change?.from === 'string' && typeof change.to === 'string'
    ? `${label} from '${change.from}' to '${change.to}'.`
    : `${label} change.`;
}

function openSupport() {
  const url = supportMailto('Verification') ?? websiteUrl('/help');
  if (url) void Linking.openURL(url);
}

/**
 * P-11 Verification status (tatva-pro-verification main sheet): where the case stands, in one
 * calm block (StatusPill, a sentence as the heading, dates as captions), the items with their
 * pills, reasons and Tatva's note, what homeowners see once verified, and the history. The
 * deep link of every verification notice (`/pro/verification`). No per-document result shows
 * until the case is decided (D-P7-37). "View public page" opens the P-07 preview until P8
 * (D-P7-24). Offline the last read of this session shows with "Last updated".
 */
export function VerificationStatusScreen() {
  const offline = useOffline();
  const role = useProfessionalRole();
  const status = useVerificationStatus();
  const requirements = useVerificationRequirements();
  const { pro } = useProfessional();
  const refreshStatus = status.refresh;
  useFocusEffect(useCallback(() => refreshStatus(), [refreshStatus]));

  const cache = status.error && !status.errorCode ? cachedStatus() : null;
  const view = status.view ?? cache?.view ?? null;
  const stale = !status.view && !!cache;
  const roleMismatch =
    role.mismatch || status.errorCode === 'ROLE_REQUIRED' || status.errorCode === 'ROLE_NOT_HELD';
  const writesOff = offline || stale;

  const toDocuments = (resubmit: boolean) =>
    router.push(
      resubmit ? '/pro/verification/documents?mode=resubmit' : '/pro/verification/documents',
    );

  let body: ReactNode;
  if (roleMismatch) {
    body = (
      <RoleSwitchCard
        switching={role.switching}
        error={role.error}
        onSwitch={() => void role.switchToProfessional().then((ok) => ok && status.reload())}
      />
    );
  } else if (!view && status.error) {
    body = (
      <ErrorState
        title={P11_COPY.loadFailed}
        message={P11_COPY.loadFailedBody}
        onRetry={status.reload}
      />
    );
  } else if (!view) {
    body = (
      <Bones label={P11_COPY.loading}>
        <Bone width={120} height={space[24] + space[4]} round />
        <Bone width="80%" height={space[24] + space[2]} />
        <Bone height={space[48] + space[8]} />
        <Bone height={space[48] + space[8]} />
        <Bone height={space[48] + space[8]} />
      </Bones>
    );
  } else {
    body = (
      <StatusBody
        view={view}
        references={requirements.req?.references.required ?? 0}
        pending={pro?.pending_changes}
        writesOff={writesOff}
        onDocuments={toDocuments}
      />
    );
  }

  return (
    <ProScreen appBarTitle={P11_COPY.title}>
      {stale && cache ? (
        <Text variant="caption" tone="tertiary">
          Last updated {lastUpdated(cache.at)}
        </Text>
      ) : null}
      {body}
    </ProScreen>
  );
}

function SupportLink() {
  return (
    <View style={styles.start}>
      <Button
        label={P11_COPY.contactSupport}
        variant="tertiary"
        size="sm"
        fullWidth={false}
        onPress={openSupport}
      />
    </View>
  );
}

function History({ view }: { view: VerificationStatusView }) {
  const steps = historySteps(view);
  if (steps.length === 0) return null;
  return (
    <VerificationSection title={P11_COPY.history}>
      <Timeline steps={steps} />
    </VerificationSection>
  );
}

function PrimaryAction({
  label,
  onPress,
  disabled,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <View style={styles.action}>
      <Button
        label={label}
        size="md"
        disabled={disabled}
        reason={disabled ? P11_COPY.offlineReason : undefined}
        onPress={onPress}
      />
    </View>
  );
}

function StatusBody({
  view,
  references,
  pending,
  writesOff,
  onDocuments,
}: {
  view: VerificationStatusView;
  references: number;
  pending: Record<string, unknown> | undefined;
  writesOff: boolean;
  onDocuments: (resubmit: boolean) => void;
}) {
  const c = view.current_case;
  const state = view.verification_status;

  if (
    state === 'not_started' ||
    (!c && state !== 'verified' && state !== 'suspended' && state !== 'rejected')
  ) {
    return (
      <View style={styles.body}>
        <EmptyState
          icon={ShieldCheck}
          title={P11_COPY.notStartedTitle}
          body={P11_COPY.notStartedBody}
          action={
            <Button
              label={P11_COPY.notStartedAction}
              disabled={writesOff}
              onPress={() => onDocuments(false)}
            />
          }
        />
        <Text variant="small" tone="secondary">
          {P11_COPY.notStartedPrivacy}
        </Text>
        <SupportLink />
      </View>
    );
  }

  if (state === 'pending' && c) {
    const resubmitted = [...view.history]
      .filter((e) => e.kind === 'resubmitted')
      .sort((a, b) => b.at.localeCompare(a.at))[0];
    return (
      <View style={styles.body}>
        <VerificationStatusBlock
          pill={OWNER_STATE.pending}
          sentence={P11_COPY.reviewSentence}
          lines={[P11_COPY.reviewLine]}
          captions={[
            resubmitted
              ? `${P06_COPY.sentToast} ${formatDay(resubmitted.at)}`
              : `Submitted ${formatDay(c.submitted_at)}`,
          ]}
        />
        <VerificationSection title={P11_COPY.whatYouSent}>
          {c.documents.map((d, i) => (
            <VerificationItem
              key={d.id}
              first={i === 0}
              name={itemName(d.doc_type)}
              pill={slotPill('in_review')}
            />
          ))}
          {c.references.length ? (
            <VerificationItem
              first={c.documents.length === 0}
              name={`${referencesLabel(c.references.length)} added`}
            />
          ) : null}
        </VerificationSection>
        <History view={view} />
        <SupportLink />
      </View>
    );
  }

  if (state === 'needs_more' && c) {
    const docs = c.documents.filter(flagged);
    const refs = c.references.filter((r) => r.needs_replacement);
    const accepted = c.documents.filter((d) => !flagged(d));
    // Only references staff confirmed count as accepted; one not called yet is kept as it is and
    // said so (D-P7-129: a send-back can come before any call).
    const kept = c.references.filter((r) => !r.needs_replacement && r.status === 'confirmed');
    const uncalled = c.references.filter((r) => !r.needs_replacement && r.status === 'pending');
    const total = docs.length + refs.length;
    const onlyPill = total === 1 ? (docs[0] ? docPill(docs[0]) : slotPill('needs_new_copy')) : null;
    const line =
      total === 1
        ? `One item ${onlyPill?.label === 'Needs a new copy' ? 'needs a new copy' : 'needs your attention'}. ${P11_COPY.stayLine}`
        : `${word(total)} items need your attention. ${P11_COPY.stayLine}`;
    const checked = c.decided_at ? formatDay(c.decided_at) : null;
    return (
      <View style={styles.body}>
        <VerificationStatusBlock
          pill={OWNER_STATE.needs_more}
          sentence={P11_COPY.needsSentence}
          lines={[line]}
          captions={checked ? [`Decided ${checked}`] : []}
        />
        <PrimaryAction
          label={P06_COPY.uploadAgain}
          disabled={writesOff}
          onPress={() => onDocuments(true)}
        />
        <VerificationSection title={onlyPill ? onlyPill.label : P11_COPY.needsAttention}>
          {docs.map((d, i) => (
            <VerificationItem
              key={d.id}
              first={i === 0}
              name={itemName(d.doc_type)}
              pill={docPill(d)}
              lines={[ownerReasonText(d.reason_code, d.reason_code === 'other' ? d.note : null)]}
              note={d.reason_code === 'other' ? null : d.note}
            />
          ))}
          {refs.map((r, i) => (
            <VerificationItem
              key={`r${r.index}`}
              first={docs.length === 0 && i === 0}
              name={`Reference: ${lowerFirst(r.relation)}`}
              pill={slotPill('needs_new_copy')}
              lines={[refReason(r)]}
            />
          ))}
        </VerificationSection>
        {accepted.length || kept.length ? (
          <VerificationSection title={P11_COPY.accepted}>
            {accepted.map((d, i) => (
              <VerificationItem
                key={d.id}
                first={i === 0}
                name={itemName(d.doc_type)}
                pill={slotPill('accepted')}
                caption={
                  d.decided_at || checked
                    ? `Checked ${formatDay(d.decided_at ?? c.decided_at!)}`
                    : undefined
                }
              />
            ))}
            {kept.length ? (
              <VerificationItem
                first={accepted.length === 0}
                name={referencesLabel(kept.length)}
                lines={[
                  `${kept.length === 2 ? 'Both accepted' : 'Accepted'}.${checked ? ` Checked ${checked}` : ''}`,
                ]}
              />
            ) : null}
          </VerificationSection>
        ) : null}
        {uncalled.length ? (
          <VerificationSection title={P11_COPY.stillToCheck}>
            <VerificationItem
              first
              name={referencesLabel(uncalled.length)}
              lines={[P11_COPY.uncalledLine]}
            />
          </VerificationSection>
        ) : null}
        <History view={view} />
        <Text variant="small" tone="secondary">
          {P11_COPY.privateClosing}
        </Text>
        <SupportLink />
      </View>
    );
  }

  if (state === 'verified') {
    const at = view.verified_at;
    const initial = c?.kind === 'initial' ? c : null;
    const refCount = initial?.references.length || references;
    const change = view.proposed_change;
    const checkedOn = at ? `Checked ${formatDay(at)}` : undefined;
    const docTypes: VerificationDocType[] = view.facts.checked_doc_types;
    return (
      <View style={styles.body}>
        <VerificationStatusBlock
          pill={OWNER_STATE.verified}
          sentence={at ? `Verified on ${dayOnly(at)}` : OWNER_STATE.verified.label}
          lines={[P11_COPY.verifiedLine]}
        />
        <View style={styles.start}>
          <Button
            label={P11_COPY.viewPublic}
            variant="tertiary"
            size="sm"
            fullWidth={false}
            onPress={() => router.push('/onboarding/pro/preview')}
          />
        </View>
        {change ? (
          <VerificationSection title={P11_COPY.changeUnderReview}>
            <View style={styles.change}>
              <StatusPill {...slotPill('in_review')} />
              <Text variant="label">{changeLine(change.field, pending)}</Text>
              <Text variant="small" tone="secondary">
                {P11_COPY.changeStays}
              </Text>
              <Text variant="caption" tone="tertiary">
                {`Sent ${formatDay(change.submitted_at)}`}
              </Text>
            </View>
          </VerificationSection>
        ) : null}
        <VerificationSection title={P11_COPY.whatHomeownersSee}>
          <PublicFacts facts={publicFacts(view, refCount)} />
        </VerificationSection>
        {change ? null : (
          <VerificationSection title={P11_COPY.whatChangesNow}>
            <FactList plain facts={[...P11_COPY.changesNow]} />
          </VerificationSection>
        )}
        <VerificationSection title={P11_COPY.whatTatvaChecked}>
          {docTypes.map((t, i) => (
            <VerificationItem
              key={t}
              first={i === 0}
              name={itemName(t)}
              pill={slotPill('accepted')}
              caption={checkedOn}
            />
          ))}
          {refCount ? (
            <VerificationItem
              first={docTypes.length === 0}
              name={referencesLabel(refCount)}
              lines={[P11_COPY.refsErased]}
            />
          ) : null}
          {view.coa_checked_at ? (
            <VerificationItem
              name={P11_COPY.coaItem}
              pill={slotPill('accepted')}
              caption={`Checked on ${dayOnly(view.coa_checked_at)}`}
            />
          ) : null}
        </VerificationSection>
        <History view={view} />
        <SupportLink />
      </View>
    );
  }

  if (state === 'rejected') {
    const decided = c?.status === 'rejected' ? c : null;
    const code = decided?.decision_reason_code ?? view.last_rejection?.reason_code ?? null;
    const note = decided ? decided.decision_note : (view.last_rejection?.note ?? null);
    const at = decided?.decided_at ?? view.last_rejection?.at ?? null;
    const duplicate = code === 'duplicate_account';
    const reason = ownerReasonText(code, code === 'other' ? note : null);
    return (
      <View style={styles.body}>
        <VerificationStatusBlock
          pill={OWNER_STATE.rejected}
          sentence={at ? `Not approved on ${dayOnly(at)}` : OWNER_STATE.rejected.label}
          lines={duplicate ? [reason] : [reason, P11_COPY.submitAgainLine]}
        />
        {!duplicate && note && code !== 'other' ? (
          <View style={styles.noteWrap}>
            <TatvaNote note={note} />
          </View>
        ) : null}
        {duplicate ? (
          <PrimaryAction label={P11_COPY.contactSupport} onPress={openSupport} />
        ) : (
          <PrimaryAction
            label={P11_COPY.submitAgain}
            disabled={writesOff}
            onPress={() => onDocuments(false)}
          />
        )}
        {!duplicate && decided ? (
          <VerificationSection title={P11_COPY.whatWeLookedAt}>
            {decided.documents.map((d, i) => (
              <VerificationItem
                key={d.id}
                first={i === 0}
                name={itemName(d.doc_type)}
                // A case rejected as a whole can leave a document undecided: it was not "In
                // review" any more, so the row is plain (found in the 2.8 walk, D-P7-130).
                pill={d.status === 'pending' ? undefined : docPill(d)}
                lines={
                  flagged(d)
                    ? [
                        `${reasonClause(ownerReasonText(d.reason_code, d.note)).replace(/^./, (m) => m.toUpperCase())}.`,
                      ]
                    : []
                }
                caption={
                  d.status === 'accepted' && (d.decided_at ?? decided.decided_at)
                    ? `Checked ${formatDay((d.decided_at ?? decided.decided_at)!)}`
                    : undefined
                }
              />
            ))}
            {decided.references.length ? (
              <VerificationItem
                first={decided.documents.length === 0}
                name={referencesLabel(decided.references.length)}
                lines={[P11_COPY.refsEnterAgain]}
              />
            ) : null}
          </VerificationSection>
        ) : null}
        <History view={view} />
        {duplicate ? null : <SupportLink />}
      </View>
    );
  }

  // Suspended (verification revoked by the CLI, MVP-D-119).
  const since = view.revocation?.since ?? null;
  const why =
    (view.revocation && REVOCATION_REASON_TEXT[view.revocation.reason_code]) ||
    'a review by our team';
  return (
    <View style={styles.body}>
      <VerificationStatusBlock
        pill={OWNER_STATE.suspended}
        sentence={
          since ? `Verification suspended on ${dayOnly(since)}` : OWNER_STATE.suspended.label
        }
        lines={[
          `Your profile is hidden from homeowners. Reason: ${why}. Your existing conversations stay open, but you can't receive new enquiries.`,
        ]}
      />
      <PrimaryAction label={P11_COPY.contactSupport} onPress={openSupport} />
      <History view={view} />
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: space[16] },
  start: { alignSelf: 'flex-start' },
  action: { gap: space[8] },
  change: { gap: space[8], alignItems: 'flex-start' },
  noteWrap: { marginTop: -space[4] },
});
