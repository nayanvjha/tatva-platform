/**
 * Notification copy shared by the API and the worker (D-P6-12, MVP-D-100: constants in code).
 * Wording from 11 §2 (NTF catalogue). Plain values only, so this package stays free of
 * framework and schema imports; the API's `InAppCopy` type accepts these objects as they are.
 */

export interface SharedInAppCopy {
  code: string;
  /** A `NotificationGroup` value from `@tatva/contracts` (`ops` only for staff rows). */
  group: 'verification' | 'ops' | 'messages';
  priority: 'low' | 'normal' | 'high' | 'critical';
  title: string;
  body: string | null;
  deepLink: string;
}

/** Deep link of P-14 for one project (11 NTF-14 and NTF-33: `/pro/portfolio/[projectId]`). */
export const portfolioProjectLink = (projectId: string) => `/pro/portfolio/${projectId}`;

/**
 * NTF-14: a portfolio image is held for review (flagged by an automated moderator). In-app only,
 * locked group G2 ("Verification, moderation and account standing"), priority low. Dedupe
 * `ntf14:{image_id}`. Never sent while a photo simply waits for staff review (addendum B4).
 */
export function ntf14PortfolioImageHeld(projectTitle: string, projectId: string): SharedInAppCopy {
  return {
    code: 'NTF-14',
    group: 'verification',
    priority: 'low',
    title: `We are checking an image in "${projectTitle}" before it can be public.`,
    body: 'You do not need to do anything.',
    deepLink: portfolioProjectLink(projectId),
  };
}

export const ntf14DedupeKey = (imageId: string) => `ntf14:${imageId}`;

/**
 * NTF-15: a portfolio project was hidden by a moderation decision (11 NTF-15, in-app "decision"
 * copy). Priority high, group G2. Dedupe `ntf15:{moderation_action_id}`. Nothing triggers it in
 * P6: report decisions arrive with P10 and P14 (addendum B4), which call this.
 */
export function ntf15PortfolioProjectHidden(
  projectTitle: string,
  projectId: string,
  reasonText: string,
): SharedInAppCopy {
  return {
    code: 'NTF-15',
    group: 'verification',
    priority: 'high',
    title: `"${projectTitle}" was hidden from your profile. Reason: ${reasonText}.`,
    body: null,
    deepLink: portfolioProjectLink(projectId),
  };
}

/** NTF-15 in-app "auto-hide" copy: hidden after reports from three distinct members (FND-SAFE-3). */
export function ntf15PortfolioProjectAutoHidden(
  projectTitle: string,
  projectId: string,
): SharedInAppCopy {
  return {
    code: 'NTF-15',
    group: 'verification',
    priority: 'high',
    title: `"${projectTitle}" is hidden while we review reports about it.`,
    body: null,
    deepLink: portfolioProjectLink(projectId),
  };
}

export const ntf15DedupeKey = (moderationActionId: string) => `ntf15:${moderationActionId}`;

/**
 * NTF-33 for a portfolio photo removed by staff on Image review (D-P6-25, P6-N7): "A {content_type}
 * you posted was hidden." with content type "photo". The "Reason: {reason_text}" clause is left
 * out because the console reason is written for the audit log, not for the member. Priority
 * critical as 11 lists it; in-app only until push and email exist (D-P3-33).
 */
export function ntf33PortfolioPhotoHidden(projectId: string): SharedInAppCopy {
  return {
    code: 'NTF-33',
    group: 'verification',
    priority: 'critical',
    title: 'A photo you posted was hidden.',
    body: null,
    deepLink: portfolioProjectLink(projectId),
  };
}

/** One NTF-33 row per removed file, whatever the number of decisions (D-P6-25). */
export const ntf33FileDedupeKey = (fileId: string) => `ntf33:file:${fileId}`;

/**
 * NTF-33 "review" variant (SAFETY-006, SAFETY-009, D-P10-22, copy PROPOSED: 11 has no review
 * text). Content held after reports from several members, pending staff review. No reason code,
 * no reporter and no count. Priority high, group G2; in-app only until push (P11).
 */
export function ntf33MessageUnderReview(conversationId: string): SharedInAppCopy {
  return {
    code: 'NTF-33',
    group: 'verification',
    priority: 'high',
    title: 'Some of your content is being reviewed',
    body: "We've hidden a message you sent while our team reviews reports about it. You'll hear from us when the review is done.",
    deepLink: `/messages/${conversationId}`,
  };
}

/** NTF-33 review variant for a portfolio photo (D-P10-22, PROPOSED). */
export function ntf33PhotoUnderReview(projectTitle: string, projectId: string): SharedInAppCopy {
  return {
    code: 'NTF-33',
    group: 'verification',
    priority: 'high',
    title: 'Some of your content is being reviewed',
    body: `We've hidden a photo in "${projectTitle}" while our team reviews reports about it. You'll hear from us when the review is done.`,
    deepLink: portfolioProjectLink(projectId),
  };
}

/** One NTF-33 per automated hold (11 dedupe `ntf33:{moderation_action_id}`). */
export const ntf33DedupeKey = (moderationActionId: string) => `ntf33:${moderationActionId}`;

/**
 * NTF-40 (Scenario 2 W4.02): the handover pack PDF a member asked for is ready. Written by the worker
 * when the pack is stored, to the person who asked (no actor). Group messages, priority normal. Dedupe
 * `ntf40:{export_id}`. Never the job's amounts or notes.
 */
export function ntf40HandoverPackReady(projectTitle: string, projectId: string): SharedInAppCopy {
  return {
    code: 'NTF-40',
    group: 'messages',
    priority: 'normal',
    title: `The handover pack for ${projectTitle} is ready`,
    body: 'Open it to download the PDF.',
    deepLink: `/record/${projectId}/handover`,
  };
}

export const ntf40DedupeKey = (exportId: string) => `ntf40:${exportId}`;
