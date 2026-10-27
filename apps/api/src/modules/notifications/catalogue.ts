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
};
