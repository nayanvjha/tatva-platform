/**
 * Messaging notification copy (11 §4.5: NTF-16, NTF-17, NTF-18) and the decline reason labels.
 * In-app rows only until push arrives with P11; the push strings are kept here so P11 sends the
 * same words. Message text and the decline note never appear in any of them (MSG-018, 11 line 27).
 */

/** Deep link of M-02 (11 §4.5, D-P9-25). */
export const conversationLink = (conversationId: string) => `/messages/${conversationId}`;

export interface MessagingInAppCopy {
  code: 'NTF-16' | 'NTF-17' | 'NTF-18';
  group: 'messages';
  priority: 'normal' | 'high';
  title: string;
  body: string | null;
  deepLink: string;
}

export type DeclineReasonCode =
  'not_my_service' | 'outside_service_area' | 'fully_booked' | 'project_size_mismatch' | 'other';

/** The five labels as the homeowner reads them in the thread (decline frames, "all five"). */
export const DECLINE_REASON_LABEL: Record<DeclineReasonCode, string> = {
  not_my_service: "I don't offer this service",
  outside_service_area: 'Outside my service area',
  fully_booked: 'Fully booked right now',
  project_size_mismatch: "The project size isn't a fit for me",
  other: 'Other reason',
};

/** The labels the professional picks from in the decline sheet. */
export const DECLINE_REASON_CHOICE: Record<DeclineReasonCode, string> = {
  not_my_service: 'Not a service I offer',
  outside_service_area: 'Not in my area',
  fully_booked: 'Fully booked',
  project_size_mismatch: "Project size doesn't fit",
  other: 'Other',
};

/** NTF-16 new enquiry, to the professional. Dedupe `ntf16:{conversation_id}:{first_message_id}`. */
export function ntf16NewEnquiry(
  homeownerFirstName: string,
  conversationId: string,
): MessagingInAppCopy {
  return {
    code: 'NTF-16',
    group: 'messages',
    priority: 'high',
    title: `New enquiry from ${homeownerFirstName}.`,
    body: null,
    deepLink: conversationLink(conversationId),
  };
}

export const ntf16DedupeKey = (conversationId: string, firstMessageId: string) =>
  `ntf16:${conversationId}:${firstMessageId}`;

/** NTF-16 push (P11): title and body, with the fallback when category or locality is empty. */
export function ntf16Push(
  homeownerFirstName: string,
  categoryName: string | null,
  localityName: string | null,
) {
  return {
    title: `New enquiry from ${homeownerFirstName}`,
    body:
      categoryName && localityName
        ? `About ${categoryName} in ${localityName}. Open Messages to reply.`
        : 'Open Messages to reply.',
  };
}

/**
 * NTF-17 new message, to the other participant. One unread row per conversation burst: the key
 * names the first message the recipient has not read (D-P9-18).
 */
export function ntf17NewMessage(
  counterpartName: string,
  conversationId: string,
): MessagingInAppCopy {
  return {
    code: 'NTF-17',
    group: 'messages',
    priority: 'high',
    title: `${counterpartName} sent you a message.`,
    body: null,
    deepLink: conversationLink(conversationId),
  };
}

export const ntf17DedupeKey = (conversationId: string, firstUnreadMessageId: string) =>
  `ntf17:${conversationId}:${firstUnreadMessageId}`;

/** NTF-18 enquiry declined, to the homeowner: the reason label only, never the note. */
export function ntf18EnquiryDeclined(
  professionalDisplayName: string,
  reason: DeclineReasonCode,
  conversationId: string,
): MessagingInAppCopy {
  return {
    code: 'NTF-18',
    group: 'messages',
    priority: 'normal',
    title: `${professionalDisplayName} declined your enquiry. Reason: ${DECLINE_REASON_LABEL[reason]}.`,
    body: null,
    deepLink: conversationLink(conversationId),
  };
}

export const ntf18DedupeKey = (conversationId: string) => `ntf18:${conversationId}`;
