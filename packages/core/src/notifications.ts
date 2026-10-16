/**
 * Notification copy shared by the API and the worker (D-P6-12, MVP-D-100: constants in code).
 * Wording from 11 §2 (NTF catalogue). Plain values only, so this package stays free of
 * framework and schema imports; the API's `InAppCopy` type accepts these objects as they are.
 */

export interface SharedInAppCopy {
  code: string;
  /** A `NotificationGroup` value from `@tatva/contracts`. */
  group: 'verification';
  priority: 'low' | 'normal' | 'high';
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
