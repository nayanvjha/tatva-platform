import { ROOM_LABEL as CORE_ROOM_LABEL } from '@tatva/core';
import {
  AddPortfolioImage,
  CannotPublishDetails,
  CreatePortfolioProject,
  DeleteImageQuery,
  PORTFOLIO_LIMITS,
  PortfolioImage,
  PortfolioImageOrder,
  PortfolioProjectDetail,
  PortfolioProjectList,
  UpdatePortfolioImage,
  UpdatePortfolioImageResult,
  UpdatePortfolioProject,
  type CannotPublishReason,
  type PortfolioProjectOwn,
  type RoomType,
} from '@tatva/contracts';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import { api, ApiError, NetworkError } from './api';
import { messageFor } from './errors';

/**
 * The app's portfolio data layer (P6-PLAN T26 as amended by the addendum): the nine owner routes
 * validated with the contracts schemas, the list and project hooks, and every error and publish
 * reason in the sheet's words (SRS §13.8 where the sheet has none).
 */
const BASE = '/professionals/me/portfolio-projects';
const path = (...parts: string[]) => [BASE, ...parts.map(encodeURIComponent)].join('/');
const NoContent = z.undefined();

export const portfolioApi = {
  list: async () => api.request(BASE, { schema: PortfolioProjectList }).then((r) => r.data),
  get: async (id: string) => api.request(path(id), { schema: PortfolioProjectDetail }),
  /** Idempotency-Key required: keep one key per screen session so a retry never makes two. */
  create: async (body: CreatePortfolioProject, idempotencyKey: string, screenId?: string) =>
    api.request(BASE, {
      method: 'POST',
      body: CreatePortfolioProject.parse(body),
      idempotencyKey,
      screenId,
      schema: PortfolioProjectDetail,
    }),
  update: async (id: string, body: UpdatePortfolioProject) =>
    api.request(path(id), {
      method: 'PATCH',
      body: UpdatePortfolioProject.parse(body),
      schema: PortfolioProjectDetail,
    }),
  remove: async (id: string) => api.request(path(id), { method: 'DELETE', schema: NoContent }),
  /** Idempotency-Key required: one key per uploaded file, reused when the attach is retried. */
  addImage: async (id: string, body: AddPortfolioImage, idempotencyKey: string) =>
    api.request(path(id, 'images'), {
      method: 'POST',
      body: AddPortfolioImage.parse(body),
      idempotencyKey,
      schema: PortfolioImage,
    }),
  updateImage: async (id: string, imageId: string, body: UpdatePortfolioImage) =>
    api
      .request(path(id, 'images', imageId), {
        method: 'PATCH',
        body: UpdatePortfolioImage.parse(body),
        schema: UpdatePortfolioImageResult,
      })
      .then((r) => r.images),
  orderImages: async (id: string, imageIds: string[]) =>
    api.request(path(id, 'images', 'order'), {
      method: 'PATCH',
      body: PortfolioImageOrder.parse({ image_ids: imageIds }),
      schema: NoContent,
    }),
  /** `thenStatus` moves a published project out of view when its last visible photo goes. */
  removeImage: async (id: string, imageId: string, thenStatus?: 'draft' | 'hidden') => {
    const query = DeleteImageQuery.parse(thenStatus ? { then_status: thenStatus } : {});
    const suffix = query.then_status ? `?then_status=${query.then_status}` : '';
    return api.request(`${path(id, 'images', imageId)}${suffix}`, {
      method: 'DELETE',
      schema: NoContent,
    });
  },
};

/* -------------------------------------------------------------------------------------------- */
/* Hooks                                                                                          */
/* -------------------------------------------------------------------------------------------- */

/** The last list read in this session, for "You can read what is already loaded" offline. */
let cachedList: PortfolioProjectOwn[] | null = null;
export const cachedProjects = () => cachedList;
/** Test hook: forget the session's last list. */
export function resetProjectsCache(): void {
  cachedList = null;
}

/** P-13: the owner's projects, newest first as the API orders them. */
export function useProjects() {
  const [projects, setProjects] = useState<PortfolioProjectOwn[] | undefined>(
    () => cachedList ?? undefined,
  );
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let active = true;
    portfolioApi
      .list()
      .then((list) => {
        cachedList = list;
        if (active) {
          setProjects(list);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (active) setError(messageFor(err));
      });
    return () => {
      active = false;
    };
  }, [version]);
  const reload = useCallback(() => {
    setError(null);
    setProjects(undefined);
    setVersion((v) => v + 1);
  }, []);
  /** Re-reads without clearing what is on screen (return from P-14, after an action). */
  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  return {
    projects,
    setProjects,
    error,
    reload,
    refresh,
    loading: projects === undefined && !error,
  };
}

/**
 * Polling (D-P6-05 as amended by P6-N5): one detail poll for the whole project every 3 s while
 * some attached photo is `checking` (the worker's seconds), stopping after 90 s. It never polls
 * for `waiting_for_review`, which lasts until ops decide. Focus and `refresh` start a new window.
 */
export const PROJECT_POLL_MS = 3_000;
export const PROJECT_POLL_LIMIT_MS = 90_000;

export const hasChecking = (p: Pick<PortfolioProjectDetail, 'images'> | null | undefined) =>
  !!p?.images.some((i) => i.file_state.stage === 'checking');

const byOrder = (a: PortfolioImage, b: PortfolioImage) =>
  a.sort_order - b.sort_order || a.id.localeCompare(b.id);

/**
 * P-05 and P-14: one project with its photos. Owner links in it last 5 minutes: the hook
 * refetches the project (focus, `refresh`, polling) rather than caching links.
 */
export function useProject(id: string | null) {
  const [project, setProject] = useState<PortfolioProjectDetail | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  /** Start of the current poll window (set by the first read, focus and `refresh`). */
  const windowStart = useRef<number | null>(null);
  const seq = useRef(0);
  const focusedOnce = useRef(false);

  useEffect(() => {
    if (!id) return;
    const mine = ++seq.current;
    portfolioApi
      .get(id)
      .then((p) => {
        if (mine !== seq.current) return;
        windowStart.current ??= Date.now();
        setProject(p);
        setError(null);
        setErrorCode(null);
      })
      .catch((err: unknown) => {
        if (mine !== seq.current) return;
        setError(portfolioErrorCopy(err));
        setErrorCode(err instanceof ApiError ? err.code : null);
      });
  }, [id, version]);

  const checking = hasChecking(project);
  useEffect(() => {
    if (!id || !checking || windowStart.current === null) return;
    if (Date.now() - windowStart.current >= PROJECT_POLL_LIMIT_MS) return;
    const timer = setTimeout(() => setVersion((v) => v + 1), PROJECT_POLL_MS);
    return () => clearTimeout(timer);
  }, [id, checking, project]);

  const refresh = useCallback(() => {
    windowStart.current = Date.now();
    setVersion((v) => v + 1);
  }, []);
  const reload = useCallback(() => {
    windowStart.current = Date.now();
    setError(null);
    setErrorCode(null);
    setProject(undefined);
    setVersion((v) => v + 1);
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (!focusedOnce.current) {
        focusedOnce.current = true;
        return;
      }
      refresh();
    }, [refresh]),
  );

  /** An image the screen just attached or changed, merged without a round trip. */
  const mergeImage = useCallback((image: PortfolioImage) => {
    if (image.file_state.stage === 'checking') windowStart.current = Date.now();
    setProject((p) =>
      p ? { ...p, images: [...p.images.filter((i) => i.id !== image.id), image].sort(byOrder) } : p,
    );
  }, []);

  const dropImage = useCallback((imageId: string) => {
    setProject((p) => (p ? { ...p, images: p.images.filter((i) => i.id !== imageId) } : p));
  }, []);

  /** No id yet (P-05 before the draft exists): an empty, loaded state. */
  const current = id ? project : null;
  return {
    project: current,
    setProject,
    error: id ? error : null,
    errorCode: id ? errorCode : null,
    notFound: !!id && errorCode === 'NOT_FOUND',
    loading: !!id && project === undefined && !error,
    reload,
    refresh,
    mergeImage,
    dropImage,
  };
}

/* -------------------------------------------------------------------------------------------- */
/* Labels                                                                                         */
/* -------------------------------------------------------------------------------------------- */

/** Room type words, shared with the web (@tatva/core, P8 phase 3.5). */
export const ROOM_LABEL: Readonly<Record<RoomType, string>> = CORE_ROOM_LABEL;

/** "Kitchen · Sector 56 · 2026" (pro-portfolio card meta, F8): the parts that exist. */
export function projectMeta(
  p: Pick<PortfolioProjectOwn, 'room_type' | 'locality' | 'year'>,
): string {
  return [p.room_type ? ROOM_LABEL[p.room_type] : null, p.locality?.name ?? null, p.year]
    .filter((x) => x !== null && x !== undefined && x !== '')
    .join(' · ');
}

/**
 * The words after the photo count on a P-13 card: "1 photo held for review" (sheet) and
 * "{m} being checked" (P6-N4) for photos still checking or waiting for staff review; both when
 * both apply, held first (D-P6-72). Null when neither.
 */
export function projectExtra(
  p: Pick<PortfolioProjectOwn, 'held_image_count' | 'checking_image_count'>,
): string | null {
  const parts: string[] = [];
  if (p.held_image_count > 0)
    parts.push(
      p.held_image_count === 1
        ? '1 photo held for review'
        : `${p.held_image_count} photos held for review`,
    );
  if (p.checking_image_count > 0) parts.push(`${p.checking_image_count} being checked`);
  return parts.length ? parts.join(' · ') : null;
}

/* -------------------------------------------------------------------------------------------- */
/* Copy                                                                                           */
/* -------------------------------------------------------------------------------------------- */

/**
 * Rights confirmation (MVP-D-032, D-P6-40). PLACEHOLDER: counsel writes the final wording. The
 * sheet's annotation "[Placeholder: this wording is counsel's.]" is not shown in the app.
 */
export const RIGHTS_CONFIRMATION =
  'I have the right to publish these photos, and anyone shown in them agreed.';

const MAX = PORTFOLIO_LIMITS.images_per_project_max;

/**
 * MVP-T27: the in-app help for portfolio upload (onboarding P-05 and the project editor P-14). Each
 * line restates a rule the app or the server already applies (3 photos to start, the per-project
 * limit, location removal, the staff check, the rights tick); the composition tips are PROPOSED.
 * The staff side of the same steps is `docs/runbooks/professional-onboarding.md`.
 */
export const PORTFOLIO_HELP = {
  open: 'Photo tips',
  title: 'Photos that work well',
  tips: [
    'Use photos of finished work you did yourself.',
    'Start with at least 3 photos from one project.',
    `A project can have up to ${PORTFOLIO_LIMITS.images_per_project_max} photos. Choose your best.`,
    'Show the whole space: stand in a corner or the doorway, in daylight or with all the lights on.', // PROPOSED
    'Leave out client names, addresses and documents.', // PROPOSED
    'Only add photos you have the right to publish. Ask anyone shown in them first.',
    'Location data is removed from every photo.',
    // The same words as PORTFOLIO_COPY.waitingForReview.
    'New photos appear on your profile after they are checked.',
  ],
  close: 'Done',
} as const;

/** Fixed lines from the pro-portfolio and media-upload sheets. */
export const PORTFOLIO_COPY = {
  /** P-14 "8 Limit", SRS §13.8 `LIMIT_REACHED`. */
  limit: `A project can have up to ${MAX} photos. Remove one to add another.`,
  /** P-05 "11 Limit reached". */
  limitOnboarding: `A project can have up to ${MAX} photos.`,
  /** The Add tile's reason while offline (P-05 "10 Offline", P-14 "Connection lost"). */
  offlineUpload: 'Connect to the internet to upload.',
  /** P-05 "8 Not accepted": the tile is removed; nothing about the reason is shown. */
  blocked: 'This file could not be accepted. Choose a different photo.',
  /** P-05 and P-14 "Duplicate skipped" (PROPOSED in the sheet). */
  duplicate: 'That photo is already in this project.',
  /** P-05 and P-14 "Locked" note under the grid. */
  locationRemoved: 'Location data is removed from every photo.',
  /** P-14 grid line while any photo waits for staff review (addendum B1). */
  waitingForReview: 'New photos appear on your profile after they are checked.',
  /** P-14 "Project not available", SRS §13.8 404. */
  notAvailableTitle: "This project isn't available",
  notAvailableBody: 'It may have been deleted.',
  notAvailable: "This project isn't available. It may have been deleted.",
  /** P-13 "Could not load". */
  loadFailedTitle: "We couldn't load your projects",
  loadFailedBody: 'Try again.',
  /** P-14 Arrange, SRS §13.8 `ORDER_MISMATCH`. */
  orderFailed: "We couldn't save the new order. Try again.",
  /** P-14 "Publish failed". */
  publishFailedTitle: "We couldn't publish",
  publishFailedBody: 'Your project is saved as a draft. Try again.',
  /** P-14 "Publish blocked". */
  publishBlockedTitle: "This project can't be published yet",
  publishBlockedBody: 'Fix these and publish again.',
  /** P-13 delete failed inside the dialog (global-states, P6-N12). */
  deleteFailedTitle: "We couldn't delete this project",
  deleteFailedBody: 'Try again.',
  /** P-14 "6 Leaving with transfers running" and P-05 leave (title and body PROPOSED). */
  leaveTitle: 'Uploads in progress will stop',
  leaveBody: 'Photos that finished uploading are saved.',
  /** P-14 and P-05 banner body after a drop. */
  droppedBody: 'The connection dropped partway through. Your other photos are saved.',
  /** P-14 "Connection lost, after reconnect" (PROPOSED). */
  tryAllAgain: 'Try all again',
} as const;

/** P-13 "Action failed, toast". */
export const actionFailed = (title: string) => `We couldn't update '${title}'. Try again.`;

/** Banner title after uploads stopped or failed: "One photo didn't upload", "2 photos ...". */
export const notUploadedTitle = (n: number) =>
  n === 1 ? "One photo didn't upload" : `${n} photos didn't upload`;

/** P-14 "1 Slot limit, fallback Toast" (PROPOSED). */
export const pickerDropped = (added: number) =>
  `A project can have up to ${MAX} photos. ${added} ${added === 1 ? 'was' : 'were'} added.`;

/** Minutes until uploads may start again, from 429 `RATE_LIMITED` `details.retry_after_s`. */
export function rateLimitMinutes(err: unknown): number | null {
  if (!(err instanceof ApiError) || err.code !== 'RATE_LIMITED') return null;
  const s = err.details.retry_after_s;
  return typeof s === 'number' && s > 0 ? Math.max(1, Math.ceil(s / 60)) : 1;
}

/**
 * P-05 "Too many uploads this hour" (one line) and P-14 "7 Rate limit" (title and message).
 * Minutes come from the server.
 */
export function rateLimitCopy(minutes: number) {
  const title = "You've uploaded many photos in the last hour.";
  const message = `You can add more in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`;
  return { title, message, line: `${title} ${message}` };
}

/**
 * One line per unmet publish rule, P-14 "Publish blocked" order (sheet rows for photos, rights
 * and name; SRS §13.3 rule 4 for the rest).
 */
export const CANNOT_PUBLISH_COPY: Record<CannotPublishReason, string> = {
  NO_IMAGE: 'Add at least one photo.',
  IMAGES_NOT_READY: 'Add at least one photo that has finished checking.',
  RIGHTS_NOT_CONFIRMED: 'Confirm you have the right to publish these photos.',
  TITLE_INVALID: 'Give the project a name of 3 to 80 characters.',
  MODERATION_HIDDEN: "Tatva hid this project. It can't be published again.",
};

/** Where each reason's "Fix" goes on P-14 (step 1 Photos, step 3 Details); none for removed. */
export const CANNOT_PUBLISH_FIX: Record<CannotPublishReason, 1 | 3 | null> = {
  NO_IMAGE: 1,
  IMAGES_NOT_READY: 1,
  RIGHTS_NOT_CONFIRMED: 3,
  TITLE_INVALID: 3,
  MODERATION_HIDDEN: null,
};

const REASON_ORDER: CannotPublishReason[] = [
  'MODERATION_HIDDEN',
  'NO_IMAGE',
  'IMAGES_NOT_READY',
  'RIGHTS_NOT_CONFIRMED',
  'TITLE_INVALID',
];

/** The reasons of a 422 `CANNOT_PUBLISH` in display order, or null for any other error. */
export function cannotPublishReasons(err: unknown): CannotPublishReason[] | null {
  if (!(err instanceof ApiError) || err.code !== 'CANNOT_PUBLISH') return null;
  const parsed = CannotPublishDetails.safeParse(err.details);
  if (!parsed.success) return null;
  return REASON_ORDER.filter((r) => parsed.data.reasons.includes(r));
}

/**
 * P-05 Continue (SRS PORTFOLIO-003 step 6, addendum C1): a refusal whose only reason is that no
 * photo has finished checking still continues, because staff review keeps photos pending.
 */
export const onlyWaitingForPhotos = (err: unknown) => {
  const reasons = cannotPublishReasons(err);
  return reasons !== null && reasons.length === 1 && reasons[0] === 'IMAGES_NOT_READY';
};

/** Inline field errors for a 400 `VALIDATION_FAILED` on the project or a photo (P-14 Details). */
const FIELD_COPY: Record<string, string> = {
  title: CANNOT_PUBLISH_COPY.TITLE_INVALID,
  description: `Use ${PORTFOLIO_LIMITS.description_max} characters or fewer.`,
  year: `Choose a year from ${PORTFOLIO_LIMITS.year_min} to this year.`,
  locality_id: 'Choose a locality from the list.',
  service_ids: 'Choose your services again.',
  caption: `Use ${PORTFOLIO_LIMITS.caption_max} characters or fewer.`,
  crop: "We couldn't save the crop. Try again.",
};

export function portfolioFieldErrors(err: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!(err instanceof ApiError)) return out;
  if (err.code === 'VALIDATION_FAILED') {
    const fields = (err.details.fields ?? []) as { path: string }[];
    for (const f of fields) {
      const key = f.path.split('.')[0] ?? f.path;
      out[key] = FIELD_COPY[key] ?? 'Check this field.';
    }
  }
  if (err.code === 'CATEGORY_NOT_HELD')
    out.category_id = 'Choose a category. The earlier one is no longer on your profile.';
  if (err.code === 'CATEGORY_INACTIVE')
    out.category_id = 'One of your choices is no longer offered. Choose another.';
  if (err.code === 'SERVICE_NOT_IN_CATEGORY')
    out.service_ids = 'Your categories changed. Review your services.';
  return out;
}

/**
 * Every portfolio error in the sheet's words (SRS §13.8 where the sheet has none). The publish
 * reasons have their own list (`CANNOT_PUBLISH_COPY`); this gives the one-line summary.
 */
export function portfolioErrorCopy(err: unknown): string {
  if (err instanceof NetworkError) return messageFor(err);
  if (!(err instanceof ApiError)) return messageFor(err);
  const rule = typeof err.details.rule === 'string' ? err.details.rule : null;
  switch (err.code) {
    case 'NOT_FOUND':
      return PORTFOLIO_COPY.notAvailable;
    case 'LIMIT_REACHED':
      return PORTFOLIO_COPY.limit;
    case 'ORDER_MISMATCH':
      return PORTFOLIO_COPY.orderFailed;
    case 'PAIR_INVALID':
      return 'Pick two different photos from this project.';
    case 'CANNOT_PUBLISH': {
      const reasons = cannotPublishReasons(err) ?? [];
      return reasons.length === 1
        ? CANNOT_PUBLISH_COPY[reasons[0]!]
        : PORTFOLIO_COPY.publishBlockedTitle;
    }
    case 'PROJECT_HELD':
      return 'This project is being reviewed by Tatva. You can still edit it or delete it.';
    case 'PUBLISHING_SUSPENDED':
      return 'Publishing is paused on your account. Contact support.';
    case 'FILE_NOT_READY':
      return rule === 'blocked' || rule === 'removed'
        ? PORTFOLIO_COPY.blocked
        : "We couldn't add this photo. Try again.";
    case 'FILE_IN_USE':
      return 'This photo is used in a portfolio project. Remove it there first.';
    case 'INVALID_STATE':
      if (rule === 'already_attached') return PORTFOLIO_COPY.duplicate;
      if (rule === 'attached_elsewhere')
        return 'That photo is in another project. Choose a different photo.';
      if (rule === 'removed_by_tatva') return CANNOT_PUBLISH_COPY.MODERATION_HIDDEN;
      return 'This project changed. Reload it and try again.';
    case 'CATEGORY_NOT_HELD':
      return 'Choose a category. The earlier one is no longer on your profile.';
    case 'VALIDATION_FAILED':
      return 'Check the highlighted fields.';
    case 'RATE_LIMITED':
      return rateLimitCopy(rateLimitMinutes(err) ?? 1).line;
    case 'IDEMPOTENCY_IN_PROGRESS':
      return 'Still saving. Try again in a moment.';
    default:
      return messageFor(err);
  }
}
