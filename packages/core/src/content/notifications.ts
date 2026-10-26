/**
 * MB-6 member notices (in-app only; the codes are not push codes). Copy carries no staff reason
 * and no image (prompt 07 sections 5.2, 5.5, 5.7). Group `verification` is the locked G2 group
 * ("Verification, moderation and account standing") that NTF-14, NTF-15 and NTF-33 already use.
 */
import { portfolioProjectLink } from '../notifications';

interface ContentCopy {
  code: string;
  group: 'verification';
  priority: 'low' | 'normal' | 'high' | 'critical';
  title: string;
  body: string | null;
  deepLink: string;
}

/** NTF-71: staff took a photo out of Ideas (it stays on the profile). */
export function ntf71IdeasExcluded(projectId: string): ContentCopy {
  return {
    code: 'NTF-71',
    group: 'verification',
    priority: 'normal',
    title: 'One of your photos is no longer shown in Ideas.',
    body: 'It is still on your profile. Contact support if you think this is a mistake.',
    deepLink: portfolioProjectLink(projectId),
  };
}

/** NTF-71 again when staff put the photo back (same code, the opposite fact). */
export function ntf71IdeasIncluded(projectId: string): ContentCopy {
  return {
    code: 'NTF-71',
    group: 'verification',
    priority: 'low',
    title: 'One of your photos is shown in Ideas again.',
    body: null,
    deepLink: portfolioProjectLink(projectId),
  };
}

/** NTF-72: staff removed a tag from a photo; the staff reason is never included. */
export function ntf72TagRemoved(tagName: string, projectId: string): ContentCopy {
  return {
    code: 'NTF-72',
    group: 'verification',
    priority: 'low',
    title: `A tag on your photo was removed: ${tagName}.`,
    body: 'Tags help people find your work. You can add tags that fit the photo.',
    deepLink: portfolioProjectLink(projectId),
  };
}

/** NTF-73: content removed after a removal request (owner withdrawals are not notified). */
export function ntf73ContentRemoved(projectId: string): ContentCopy {
  return {
    code: 'NTF-73',
    group: 'verification',
    priority: 'high',
    title: 'We removed content you posted after a request we received.',
    body: 'Contact support if you want to know more or think this is a mistake.',
    deepLink: portfolioProjectLink(projectId),
  };
}

export const ntf71DedupeKey = (imageId: string, excluded: boolean, at: string) =>
  `ntf71:${imageId}:${excluded ? 'out' : 'in'}:${at}`;
export const ntf72DedupeKey = (fileId: string, tagId: string) => `ntf72:${fileId}:${tagId}`;
export const ntf73DedupeKey = (removalRequestId: string, target: string) =>
  `ntf73:${removalRequestId}:${target}`;
