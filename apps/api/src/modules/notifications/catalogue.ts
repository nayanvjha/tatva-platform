import { reasonText, reportOutcomePhrase, type DecisionAction } from '@tatva/core';
import {
  AI_COMPLETION_NOTICE,
  type AiCapabilityLive,
  type NotificationGroup,
} from '@tatva/contracts';

type Priority = 'critical' | 'high' | 'normal' | 'low';

export interface InAppCopy {
  code: string;
  group: NotificationGroup;
  priority: Priority;
  title: string;
  body: string | null;
  deepLink: string | null;
}

/** "15 October 2026" in India time, the way the copy in 11 writes dates. */
export function longDateIst(date: Date): string {
  return date.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });
}

/**
 * In-app copy from 11 §2 (NTF catalogue). Wording of NTF-37 and NTF-38 is a placeholder until
 * counsel approves it (MVP-D-032). Each later phase adds the events it emits here.
 */
export const NTF = {
  deletionRequested: (executeAfter: Date): InAppCopy => ({
    code: 'NTF-37',
    group: 'security',
    priority: 'high',
    title: `Your account will be deleted on ${longDateIst(executeAfter)}.`,
    body: 'Sign in before then and choose Restore to keep it.',
    deepLink: '/account/delete',
  }),
  deletionCancelled: (): InAppCopy => ({
    code: 'NTF-38',
    group: 'security',
    priority: 'normal',
    title: 'Your account will not be deleted.',
    body: null,
    deepLink: '/account',
  }),
  /**
   * NTF-70 (D-P11-20, PROPOSED: no frame draws it): sent only by the staff CLI to members with a
   * device below a version. The tap opens the store through the app's `/app/update` route.
   */
  updateTatva: (): InAppCopy => ({
    code: 'NTF-70',
    group: 'account',
    priority: 'high',
    title: 'Update Tatva',
    body: 'A new version is ready with fixes you need. Update from the store.',
    deepLink: '/app/update',
  }),
  /**
   * NTF-67 AI run ready (prompt 68.16, 21/08 job-status behaviour). Generic text from the contracts
   * notice: no image, no prompt, no output and no run detail in the payload. MB-8 builds the payload
   * only; J-30 starts sending it when MB-9 wires backgrounded runs (D-MB8-13).
   */
  aiRunReady: (capability: AiCapabilityLive): InAppCopy => ({
    code: 'NTF-67',
    group: 'updates',
    priority: 'normal',
    title: AI_COMPLETION_NOTICE[capability].title,
    body: AI_COMPLETION_NOTICE[capability].body,
    deepLink: '/ai/history',
  }),
  /**
   * P14 account standing and report outcomes (11 §2 NTF-32 to NTF-36; SRS 10209 to 10211 for
   * NTF-53 to NTF-55). In-app wording from the catalogue; `reasonText` turns a code into plain
   * words (codes are never shown, 12 §5.5). Dedupe keys are built by the callers.
   */
  /** NTF-32 to each reporter, once per decision: never details (FND-SAFE-4). In-app only. */
  reportOutcome: (action: DecisionAction): InAppCopy => ({
    code: 'NTF-32',
    group: 'safety',
    priority: 'low',
    title: `Thank you for your report. We reviewed it and ${reportOutcomePhrase(action)}.`,
    body: null,
    deepLink: null,
  }),
  warning: (reasonCode: string): InAppCopy => ({
    code: 'NTF-34',
    group: 'safety',
    priority: 'high',
    title: `We issued a warning on your account. Reason: ${reasonText(reasonCode)}.`,
    body: null,
    deepLink: '/account',
  }),
  /**
   * NTF-33 after a staff hide decision on a message, a shared board or an AI design (11 NTF-33
   * "A {content_type} you posted was hidden. Reason: {reason_text}."). Projects use NTF-15 and
   * portfolio photos the P6 copy in `@tatva/core`. Codes are worded, never shown (12 §5.5).
   */
  contentHidden: (
    kind: 'message' | 'board' | 'Tatva AI design',
    reasonCode: string,
    deepLink: string | null,
  ): InAppCopy => ({
    code: 'NTF-33',
    group: 'verification',
    priority: 'critical',
    title: `A ${kind} you ${kind === 'message' ? 'sent' : kind === 'board' ? 'shared' : 'made'} was hidden. Reason: ${reasonText(reasonCode)}.`,
    body: null,
    deepLink,
  }),
  /** Visible behind A-17; the push wording is in `@tatva/core` push.ts. */
  suspended: (reasonCode: string): InAppCopy => ({
    code: 'NTF-35',
    group: 'safety',
    priority: 'critical',
    title: `Your account was suspended. Reason: ${reasonText(reasonCode)}.`,
    body: null,
    deepLink: '/suspended',
  }),
  reinstated: (at: Date): InAppCopy => ({
    code: 'NTF-36',
    group: 'safety',
    priority: 'high',
    title: `Your account was reinstated on ${longDateIst(at)}.`,
    body: null,
    deepLink: '/home',
  }),
  /**
   * NTF-53 after a staff force sign-out (SRS 10209, security group, locked; no push: the devices
   * went with the sessions). `{support_contact}` is the support line the app shows on A-09.
   */
  signedOutEverywhere: (at: Date): InAppCopy => ({
    code: 'NTF-53',
    group: 'security',
    priority: 'high',
    title: `You were signed out of all devices on ${longDateIst(at)}. If you did not ask for this, contact Tatva support.`,
    body: null,
    deepLink: '/account',
  }),
  publishingSuspended: (reasonCode: string): InAppCopy => ({
    code: 'NTF-54',
    group: 'safety',
    priority: 'critical',
    title: `You cannot publish new projects or add images for now. Reason: ${reasonText(reasonCode)}. Your published projects stay visible unless we hid them.`,
    body: null,
    deepLink: '/pro/portfolio',
  }),
  publishingRestored: (): InAppCopy => ({
    code: 'NTF-55',
    group: 'safety',
    priority: 'high',
    title: 'Publishing was restored on your profile.',
    body: null,
    deepLink: '/pro/portfolio',
  }),
  /**
   * Project record PR-1 (PR1.2, D-PR1-29): one notice per card kind plus the nudge, group `messages` so
   * quiet hours and the Messages preference apply. Names and the project title only; never an amount, and
   * never anything that says money moves through Tatva (D-PR1-23). Each opens the project, `/record/{id}`.
   */
  projectProposed: (proName: string, title: string, projectId: string): InAppCopy => ({
    code: 'NTF-71',
    group: 'messages',
    priority: 'high',
    title: `${proName} proposed a project: ${title}`,
    body: 'Open it to review the estimate.',
    deepLink: `/record/${projectId}`,
  }),
  /** A later version to review: a change to an agreed estimate, or a new estimate after changes were asked. */
  estimateToReview: (
    proName: string,
    title: string,
    projectId: string,
    change: boolean,
  ): InAppCopy => ({
    code: 'NTF-72',
    group: 'messages',
    priority: 'high',
    title: change
      ? `${proName} changed the estimate for ${title}`
      : `${proName} sent a new estimate for ${title}`,
    body: change ? 'Open it to see the changes.' : 'Open it to review the estimate.',
    deepLink: `/record/${projectId}`,
  }),
  estimateAccepted: (
    homeownerName: string,
    title: string,
    projectId: string,
    change: boolean,
  ): InAppCopy => ({
    code: 'NTF-73',
    group: 'messages',
    priority: 'normal',
    title: change
      ? `${homeownerName} accepted the changes for ${title}`
      : `${homeownerName} accepted the estimate for ${title}`,
    body: null,
    deepLink: `/record/${projectId}`,
  }),
  estimateDeclined: (homeownerName: string, title: string, projectId: string): InAppCopy => ({
    code: 'NTF-74',
    group: 'messages',
    priority: 'normal',
    title: `${homeownerName} asked for changes to the estimate for ${title}`,
    body: 'Open it to edit the estimate.',
    deepLink: `/record/${projectId}`,
  }),
  projectCancelled: (title: string, projectId: string): InAppCopy => ({
    code: 'NTF-75',
    group: 'messages',
    priority: 'normal',
    title: `Project cancelled: ${title}`,
    body: null,
    deepLink: `/record/${projectId}`,
  }),
  projectNudge: (proName: string, title: string, projectId: string): InAppCopy => ({
    code: 'NTF-76',
    group: 'messages',
    priority: 'normal',
    title: `${proName} is waiting for your reply on the estimate for ${title}`,
    body: null,
    deepLink: `/record/${projectId}`,
  }) /**
   * BF-140 running DS-059 and DS-060 (PROPOSED copy, D-DS rows): plan sharing and comments, group
   * `messages` so members can mute them. In-app only (no push code yet). The owner's or author's first
   * name only: never the plan title, a phone number or any comment text. Each opens the web Plan Studio.
   */,
  planShared: (ownerFirstName: string, planId: string): InAppCopy => ({
    code: 'NTF-77',
    group: 'messages',
    priority: 'normal',
    title: `${ownerFirstName} shared a plan with you`,
    body: 'Open the Tatva Plan Studio on the web to see it.',
    deepLink: `/studio/plan/projects?plan=${planId}`,
  }),
  planComment: (
    authorFirstName: string,
    kind: 'thread' | 'reply' | 'mention',
    planId: string,
    threadId: string,
  ): InAppCopy => ({
    code: 'NTF-78',
    group: 'messages',
    priority: 'normal',
    title:
      kind === 'mention'
        ? `${authorFirstName} mentioned you in a comment on a plan`
        : kind === 'reply'
          ? `${authorFirstName} replied to a comment on a plan`
          : `${authorFirstName} commented on your plan`,
    body: null,
    deepLink: `/studio/plan/${planId}?thread=${threadId}`,
  }),
  /**
   * BF-141 running DS-054 and DS-055 (PROPOSED copy, D-DS rows): review, site visit and approval,
   * group `messages`. In-app only. First names only: never a plan title, a phone number, a
   * registration number or a comment. Professionals open their web workspace; owners open the plan.
   */
  planReviewRequested: (ownerFirstName: string, reviewId: string): InAppCopy => ({
    code: 'NTF-79',
    group: 'messages',
    priority: 'normal',
    title: `${ownerFirstName} asked you to review a plan`,
    body: 'Open the Tatva Plan Studio on the web to see it.',
    deepLink: `/studio/plan/review/${reviewId}`,
  }),
  planReviewSubmitted: (reviewerFirstName: string, planId: string): InAppCopy => ({
    code: 'NTF-80',
    group: 'messages',
    priority: 'normal',
    title: `${reviewerFirstName} reviewed your plan`,
    body: null,
    deepLink: `/studio/plan/${planId}`,
  }),
  planReviewWithdrawn: (ownerFirstName: string): InAppCopy => ({
    code: 'NTF-81',
    group: 'messages',
    priority: 'normal',
    title: `${ownerFirstName} withdrew a review request`,
    body: null,
    deepLink: null,
  }),
  planSiteVisitRequested: (ownerFirstName: string, visitId: string): InAppCopy => ({
    code: 'NTF-82',
    group: 'messages',
    priority: 'normal',
    title: `${ownerFirstName} asked you to measure a home on site`,
    body: 'Open the Tatva app to record the visit.',
    deepLink: `/plans/visit/${visitId}`,
  }),
  planSiteVisitSubmitted: (visitorFirstName: string, planId: string): InAppCopy => ({
    code: 'NTF-83',
    group: 'messages',
    priority: 'normal',
    title: `${visitorFirstName} sent the site measurements for your plan`,
    body: null,
    deepLink: `/studio/plan/${planId}`,
  }),
  planApprovalWaiting: (firstName: string, deepLink: string): InAppCopy => ({
    code: 'NTF-84',
    group: 'messages',
    priority: 'normal',
    title: `${firstName} approved a plan version and is waiting for you`,
    body: null,
    deepLink,
  }),
  planApprovalComplete: (deepLink: string): InAppCopy => ({
    code: 'NTF-85',
    group: 'messages',
    priority: 'normal',
    title: 'Both of you approved the plan version',
    body: null,
    deepLink,
  }),
  // G-10 project spine (PROPOSED copy, group `messages`, first names only, never the project name).
  projectInvited: (ownerFirstName: string): InAppCopy => ({
    code: 'NTF-86',
    group: 'messages',
    priority: 'normal',
    title: `${ownerFirstName} invited you to a home project`,
    body: 'Open Projects to accept or decline.',
    deepLink: '/projects',
  }),
  projectInviteAccepted: (memberFirstName: string, projectId: string): InAppCopy => ({
    code: 'NTF-87',
    group: 'messages',
    priority: 'normal',
    title: `${memberFirstName} joined your home project`,
    body: null,
    deepLink: `/projects/${projectId}`,
  }),
  projectMemberRemoved: (): InAppCopy => ({
    code: 'NTF-88',
    group: 'messages',
    priority: 'normal',
    title: 'You are no longer on a home project',
    body: null,
    deepLink: '/projects',
  }),
  /**
   * G-15: a canvas comment, group `messages`, in-app only. First names only; never the canvas title
   * or the comment text. Opens the canvas at the thread.
   */
  canvasComment: (
    authorFirstName: string,
    kind: 'thread' | 'reply' | 'mention',
    documentId: string,
    threadId: string,
  ): InAppCopy => ({
    code: 'NTF-89',
    group: 'messages',
    priority: 'normal',
    title:
      kind === 'mention'
        ? `${authorFirstName} mentioned you in a comment on a canvas`
        : kind === 'reply'
          ? `${authorFirstName} replied to a comment on a canvas`
          : `${authorFirstName} commented on your canvas`,
    body: null,
    deepLink: `/canvas/${documentId}?thread=${threadId}`,
  }),
  /**
   * W0.02 (I16, register 5): the owner tried to accept a quote made for an older plan version. In-app
   * only, to the owner; names the two version numbers, never the professional or the figures.
   */
  planQuoteStale: (quoteVersion: number, currentVersion: number, planId: string): InAppCopy => ({
    code: 'NTF-90',
    group: 'messages',
    priority: 'normal',
    title: 'A quote could not be accepted because the plan changed',
    body: `This quote is for version ${quoteVersion}; the plan is now at version ${currentVersion}. Ask for a new quote.`,
    deepLink: `/studio/plan/projects?plan=${planId}`,
  }),
  /**
   * Scenario 2 W3.02: a physical sample photo waits for the homeowner (to the project owner), and
   * the homeowner decided on it (to the person who recorded it). The plan title only; never the
   * photo or the product.
   */
  sampleToApprove: (planTitle: string, planId: string): InAppCopy => ({
    code: 'NTF-91',
    group: 'messages',
    priority: 'high',
    title: 'Sample ready for your approval',
    body: `A photo of a physical sample for ${planTitle} is ready. Screen colour is not approval.`,
    deepLink: `/plans/${planId}`,
  }),
  sampleDecided: (planTitle: string, planId: string, approved: boolean): InAppCopy => ({
    code: 'NTF-92',
    group: 'messages',
    priority: 'normal',
    title: approved ? `Sample approved for ${planTitle}` : `Sample not approved for ${planTitle}`,
    body: approved
      ? 'The line is now locked.'
      : 'Open it to see the reason and record a new sample.',
    deepLink: `/plans/${planId}`,
  }),
  /**
   * Scenario 2 W4.04: agreed milestones. Names, the job title and the milestone title only; never an
   * amount, and never anything that says money moves (D-PR-01). Each opens the milestone.
   * `milestoneSubmitted` is also the once-a-day nudge of a submitted milestone.
   */
  milestoneSubmitted: (
    proName: string,
    milestoneTitle: string,
    projectId: string,
    milestoneId: string,
    nudge = false,
  ): InAppCopy => ({
    code: 'NTF-93',
    group: 'messages',
    priority: 'high',
    title: nudge
      ? `${proName} is waiting for you to confirm ${milestoneTitle}`
      : `${proName} submitted ${milestoneTitle} for confirmation`,
    body: 'Open it to see the photos and confirm.',
    deepLink: `/record/${projectId}/milestones/${milestoneId}`,
  }),
  milestoneConfirmed: (
    homeownerName: string,
    milestoneTitle: string,
    projectId: string,
    milestoneId: string,
  ): InAppCopy => ({
    code: 'NTF-94',
    group: 'messages',
    priority: 'normal',
    title: `${homeownerName} confirmed ${milestoneTitle}`,
    body: null,
    deepLink: `/record/${projectId}/milestones/${milestoneId}`,
  }),
  milestoneDateMoved: (
    proName: string,
    milestoneTitle: string,
    projectId: string,
    milestoneId: string,
  ): InAppCopy => ({
    code: 'NTF-95',
    group: 'messages',
    priority: 'normal',
    title: `${proName} moved the date of ${milestoneTitle}`,
    body: 'Open it to see the new date and the reason.',
    deepLink: `/record/${projectId}/milestones/${milestoneId}`,
  }),
  /** NTF-96 (W4.01): the other side added a snag or an issue to the job. Never the snag's detail. */
  issueRaised: (
    actorName: string,
    issueTitle: string,
    projectId: string,
    issueId: string,
  ): InAppCopy => ({
    code: 'NTF-96',
    group: 'messages',
    priority: 'high',
    title: `${actorName} added a snag: ${issueTitle}`,
    body: 'Open it to see the photos, the owner and the due date.',
    deepLink: `/record/${projectId}/issues/${issueId}`,
  }),
  /**
   * NTF-97 (W4.01): the owner marked a snag fixed; the other side checks it. Also the once-a-day
   * reminder of a fixed snag waiting for them.
   */
  issueFixed: (
    actorName: string,
    issueTitle: string,
    projectId: string,
    issueId: string,
    nudge = false,
  ): InAppCopy => ({
    code: 'NTF-97',
    group: 'messages',
    priority: 'high',
    title: nudge
      ? `${actorName} is waiting for you to check ${issueTitle}`
      : `${actorName} marked ${issueTitle} fixed`,
    body: 'Open it to see the fix photo, then accept or reopen.',
    deepLink: `/record/${projectId}/issues/${issueId}`,
  }),
  /** NTF-98 (W4.01): the other side reopened a fixed snag. */
  issueReopened: (
    actorName: string,
    issueTitle: string,
    projectId: string,
    issueId: string,
  ): InAppCopy => ({
    code: 'NTF-98',
    group: 'messages',
    priority: 'high',
    title: `${actorName} reopened ${issueTitle}`,
    body: 'Open it to see the reason.',
    deepLink: `/record/${projectId}/issues/${issueId}`,
  }),
  /**
   * NTF-99 (W4.02): the professional asked for handover; the homeowner checks each line, the open
   * items and the pack. NTF-40 (the pack is ready) is written by the worker (`@tatva/core`).
   */
  handoverRequested: (proName: string, projectTitle: string, projectId: string): InAppCopy => ({
    code: 'NTF-99',
    group: 'messages',
    priority: 'high',
    title: `${proName} requested handover for ${projectTitle}`,
    body: 'Open it to check each line, the open items and the handover pack.',
    deepLink: `/record/${projectId}/handover`,
  }),
  /**
   * NTF-41 (W4.03): the homeowner accepted handover and the job closed; to the professional. States the
   * fact only (no money moves through Tatva, D-PR-01).
   */
  projectClosed: (homeownerName: string, projectTitle: string, projectId: string): InAppCopy => ({
    code: 'NTF-41',
    group: 'messages',
    priority: 'normal',
    title: `${homeownerName} accepted handover. ${projectTitle} is closed.`,
    body: 'The record and the handover pack stay in Tatva for you both.',
    deepLink: `/record/${projectId}`,
  }),
};
