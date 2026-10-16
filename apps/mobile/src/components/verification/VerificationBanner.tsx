import { verificationReasonText } from '@tatva/core';
import type {
  VerificationDocType,
  VerificationReasonCode,
  RevocationReasonCode,
} from '@tatva/contracts';
import { Ban, Clock, ShieldCheck, type LucideIcon } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';
import { formatDay } from '@/lib/dates';
import { space, type Tone } from '@/theme';
import { Button } from '../Button';
import { Banner } from '../States';
import { Text } from '../Text';
import { DOC_LABEL } from './copy';

/** A sent-back item as the dashboard lists it (`ProfessionalDashboard.banner.items`). */
export interface BannerItem {
  kind: 'document' | 'reference';
  doc_type: VerificationDocType | null;
  reason_code: VerificationReasonCode | null;
  note: string | null;
}

/**
 * The one verification banner on P-10 (pro-verification BAN). The dashboard already picks one
 * state, so the home screen can only ever draw one banner (the one-banner rule); `draft` is the
 * phone's own "Finish later" state and `verified_first` the one-time success after a decision.
 */
export type VerificationBannerInput =
  | { state: 'not_started' }
  | { state: 'draft' }
  | { state: 'pending' }
  | { state: 'needs_more'; items: BannerItem[] }
  | { state: 'verified_first'; city: string }
  | {
      state: 'rejected';
      reasonCode: VerificationReasonCode | null;
      note: string | null;
    }
  | {
      state: 'suspended';
      suspendedAt: string;
      reasonCode: VerificationReasonCode | RevocationReasonCode | null;
    };

export interface BannerCopy {
  tone: Tone;
  icon?: LucideIcon;
  title: string;
  message: string;
  action: string;
  dismissible: boolean;
}

/** "Government photo ID, and 1 more" (PROPOSED "and N more", one banner only). */
export function andMore(first: string, total: number): string {
  return total > 1 ? `${first}, and ${total - 1} more` : first;
}

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const clause = (s: string) => s.trim().replace(/[.\s]+$/, '');
const quoted = (s: string) => `"${clause(s)}."`;
/** The first sentence only: the banner names the reason, P-11 carries the rest. */
function firstSentence(s: string): string {
  const t = s.trim();
  const end = t.indexOf('. ');
  return end === -1 ? t : t.slice(0, end + 1);
}
/** "address proof", but "GST certificate" keeps its capitals (a leading acronym). */
const lowerName = (s: string) => (/^[A-Z]{2}/.test(s) ? s : lowerFirst(s));

/** The banner's words for each state, as the main sheet writes them. */
export function verificationBannerCopy(input: VerificationBannerInput): BannerCopy {
  switch (input.state) {
    case 'not_started':
      return {
        tone: 'neutral',
        title: 'Get verified to appear in search',
        message: 'Homeowners can only find and message verified professionals.',
        action: 'Submit documents',
        dismissible: false,
      };
    case 'draft':
      return {
        tone: 'neutral',
        title: 'Finish verification',
        message: "Your documents aren't submitted yet.",
        action: 'Continue',
        dismissible: false,
      };
    case 'pending':
      return {
        tone: 'info',
        icon: Clock,
        title: "We're checking your documents",
        message: "We usually review within 24 hours. We'll notify you when it's done.",
        action: 'View status',
        dismissible: false,
      };
    case 'needs_more': {
      const docs = input.items.filter((i) => i.kind === 'document' && i.doc_type);
      const first = docs[0] ?? input.items[0];
      const total = input.items.length;
      const text = (i: BannerItem) => i.note?.trim() || verificationReasonText(i.reason_code, null);
      const sentence = first ? quoted(text(first)) : '';
      // Two documents: the main sheet names both and prints both reasons (D-P7-107).
      if (total === 2 && docs.length === 2) {
        const [a, b] = docs.map((d) => DOC_LABEL[d.doc_type!]) as [string, string];
        return {
          tone: 'warning',
          title: `We need two more documents: ${a} and ${lowerName(b)}`,
          message: docs
            .map((d) => `${DOC_LABEL[d.doc_type!]}: ${lowerFirst(clause(text(d)))}.`)
            .join(' '),
          action: 'Upload documents',
          dismissible: false,
        };
      }
      if (first?.kind === 'document' && first.doc_type) {
        const doc = DOC_LABEL[first.doc_type];
        return {
          tone: 'warning',
          title: `We need another document: ${andMore(doc, total)}`,
          message: sentence,
          action: `Upload ${doc}`,
          dismissible: false,
        };
      }
      return {
        tone: 'warning',
        title: andMore('We need another reference', total),
        message: sentence,
        action: 'Give another reference',
        dismissible: false,
      };
    }
    case 'verified_first':
      return {
        tone: 'success',
        icon: ShieldCheck,
        title: "You're verified",
        message: `Homeowners in ${input.city} can now find your profile.`,
        action: 'View public page',
        dismissible: true,
      };
    case 'rejected':
      return {
        tone: 'danger',
        title: "We couldn't verify your profile",
        message: `Reason: ${lowerFirst(clause(firstSentence(verificationReasonText(input.reasonCode, input.note))))}. You can fix this and submit again.`,
        action: 'Submit again',
        dismissible: false,
      };
    case 'suspended':
      // Main sheet and account sheet wording (D-P7-107); the reason is on P-11.
      return {
        tone: 'danger',
        icon: Ban,
        title: 'Your profile is hidden from homeowners',
        message: `We paused your verification on ${formatDay(input.suspendedAt)}. Your existing conversations continue, but you can't receive new enquiries.`,
        action: 'Contact support',
        dismissible: false,
      };
  }
}

/**
 * VerificationBanner: the kit Banner in the state's tone with one tertiary action. Offline the
 * action is disabled and "Connect to the internet to continue." sits under the banner.
 */
export function VerificationBanner({
  input,
  onAction,
  onDismiss,
  offline = false,
  urgent = false,
}: {
  input: VerificationBannerInput;
  onAction: () => void;
  onDismiss?: () => void;
  offline?: boolean;
  /** Announced once as an alert: the state was caused by a decision (P-10 Not approved). */
  urgent?: boolean;
}) {
  const copy = verificationBannerCopy(input);
  return (
    <View style={styles.wrap}>
      <Banner
        tone={copy.tone}
        icon={copy.icon}
        title={copy.title}
        message={copy.message}
        urgent={urgent}
        onDismiss={copy.dismissible ? onDismiss : undefined}
        action={
          <Button
            label={copy.action}
            variant="tertiary"
            size="sm"
            fullWidth={false}
            disabled={offline}
            onPress={onAction}
          />
        }
      />
      {offline ? (
        <Text variant="caption" tone="tertiary">
          Connect to the internet to continue.
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({ wrap: { gap: space[8] } });
