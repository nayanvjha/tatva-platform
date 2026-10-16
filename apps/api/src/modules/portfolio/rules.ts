import type {
  CannotPublishReason,
  ImageStage,
  PortfolioStatus,
  ProjectPublicReason,
  PublicReason,
} from '@tatva/contracts';
import { PORTFOLIO_LIMITS } from '@tatva/contracts';

/**
 * Pure portfolio rules (P6-PLAN §5, T06, as amended by P6-PLAN-ADDENDUM B1). No database, no
 * clock: the service reads the rows and asks these functions. The visibility rules have an SQL
 * twin in `@tatva/db` (`visibility.ts`) for the worker and the P8 public routes; the parity test
 * (`apps/api/test/portfolio-visibility.test.ts`) runs both over the same fixtures.
 */

/** What the owner rule needs to know about a professional and their account. */
export interface OwnerFacts {
  userStatus: string;
  verificationStatus: string;
  /** At least one held category (primary or additional) is active. */
  hasActiveCategory: boolean;
}

/** Why a professional is not public (PROFILE-015: unverified is never public), or null. */
export function ownerPublicReason(o: OwnerFacts): PublicReason | null {
  if (o.userStatus === 'deletion_pending') return 'deletion_pending';
  if (o.userStatus === 'suspended') return 'account_suspended';
  if (o.verificationStatus === 'suspended') return 'verification_suspended';
  if (o.verificationStatus !== 'verified') return 'not_verified';
  if (!o.hasActiveCategory) return 'no_active_category';
  return null;
}

/** What the public profile rule needs beyond the owner facts. */
export interface ProfileFacts extends OwnerFacts {
  /** `professionals.deleted_at` (erasure tombstones the row). */
  deletedAt: Date | null;
}

/**
 * A professional's public profile may be served (D-P7-18): not deleted, account active, and the
 * owner rule holds, so only verified professionals are ever public. P8 answers 404 otherwise.
 * Mirrors `professionalPublicSql` in `@tatva/db`.
 */
export function professionalPublic(p: ProfileFacts): boolean {
  return p.deletedAt === null && p.userStatus === 'active' && ownerPublicReason(p) === null;
}

/** The file columns the image rules read (`files`). */
export interface FileFacts {
  scanStatus: 'pending' | 'clean' | 'blocked';
  moderationStatus: 'pending' | 'approved' | 'flagged' | 'removed' | 'not_applicable';
  exifStripped: boolean;
  deletedAt: Date | null;
}

/** One portfolio image with its file. */
export interface ImageFacts {
  /** Hidden by staff (`portfolio_images.moderation_hidden_at`, P14). */
  moderationHiddenAt: Date | null;
  file: FileFacts;
}

/**
 * The derived stage of one image (P6-N3). Order matters: a staff hide or a deleted file reads as
 * removed whatever the file says; the worker's refusal wins over moderation; a file the worker
 * has not finished (scan pending, or metadata not yet removed) is still checking.
 */
export function imageStage(img: ImageFacts): ImageStage {
  const f = img.file;
  if (img.moderationHiddenAt !== null || f.deletedAt !== null) return 'removed';
  if (f.scanStatus === 'blocked') return 'blocked';
  if (f.moderationStatus === 'removed') return 'removed';
  if (f.scanStatus === 'pending' || !f.exifStripped) return 'checking';
  if (f.moderationStatus === 'flagged') return 'held';
  if (f.moderationStatus === 'approved') return 'ready';
  // `pending` (staff review, D-RW-04). `not_applicable` cannot occur for a portfolio file
  // (`files_not_moderated_ck`); it is never ready either.
  return 'waiting_for_review';
}

/**
 * A ready image: clean, metadata removed, approved and not hidden by moderation. Pending staff
 * review is not ready (D-RW-04). Mirrors `readyImageSql`.
 */
export function imageReady(img: ImageFacts): boolean {
  return imageStage(img) === 'ready';
}

/** Stages that count toward P-05's three photos (addendum B1: held, removed, blocked do not). */
export const STAGES_COUNTED_FOR_ONBOARDING: ReadonlySet<ImageStage> = new Set([
  'checking',
  'waiting_for_review',
  'ready',
]);

/**
 * Stages for which the owner gets 5-minute signed links (P6-N14, addendum B3): the file is clean,
 * metadata-free and not removed. Public links (P8) are for `ready` images in public projects only.
 */
export const STAGES_WITH_OWNER_LINKS: ReadonlySet<ImageStage> = new Set([
  'waiting_for_review',
  'held',
  'ready',
]);

/** Title length as PostgreSQL `char_length` counts it (code points, not UTF-16 units). */
function titleLength(title: string): number {
  return Array.from(title).length;
}

export interface PublishFacts {
  title: string;
  /** `rights_confirmed_at` is set after this request's own change. */
  rightsConfirmed: boolean;
  /** `moderation_hidden_at` is set ("Removed by Tatva"). */
  moderationHidden: boolean;
  images: ImageFacts[];
}

/**
 * Every unmet publish rule, all together (PORTFOLIO-009 acceptance 1; UT-05), in the order of
 * `CannotPublishReason`. An empty list means the project may be published.
 */
export function evaluatePublish(p: PublishFacts): CannotPublishReason[] {
  const reasons: CannotPublishReason[] = [];
  if (p.images.length === 0) reasons.push('NO_IMAGE');
  else if (!p.images.some(imageReady)) reasons.push('IMAGES_NOT_READY');
  if (!p.rightsConfirmed) reasons.push('RIGHTS_NOT_CONFIRMED');
  const length = titleLength(p.title);
  if (length < PORTFOLIO_LIMITS.title_min || length > PORTFOLIO_LIMITS.title_max) {
    reasons.push('TITLE_INVALID');
  }
  if (p.moderationHidden) reasons.push('MODERATION_HIDDEN');
  return reasons;
}

/** The project columns the visibility rule reads (`portfolio_projects`). */
export interface ProjectFacts {
  status: PortfolioStatus;
  moderationHiddenAt: Date | null;
  deletedAt: Date | null;
}

/**
 * Why homeowners cannot see a project, or null when they can: the project's own state first,
 * then the owner's reason. A deleted project is never public; its status is `draft` after the
 * owner's delete, so it reads as `draft`.
 */
export function projectPublicReason(
  project: ProjectFacts,
  ownerReason: PublicReason | null,
): ProjectPublicReason | null {
  if (project.moderationHiddenAt !== null) return 'removed_by_tatva';
  if (project.deletedAt !== null) return 'draft';
  if (project.status === 'held_for_review') return 'held_for_review';
  if (project.status === 'hidden') return 'hidden';
  if (project.status === 'draft') return 'draft';
  return ownerReason;
}

/** Published, not deleted, not removed by Tatva, owner public. Mirrors `projectPublicSql`. */
export function projectPublic(project: ProjectFacts, ownerReason: PublicReason | null): boolean {
  return projectPublicReason(project, ownerReason) === null;
}

/** A homeowner may see this image: ready, in a public project. Mirrors `imagePublicSql`. */
export function imagePublic(
  img: ImageFacts,
  project: ProjectFacts,
  ownerReason: PublicReason | null,
): boolean {
  return imageReady(img) && projectPublic(project, ownerReason);
}

/**
 * The effective cover: the chosen image while it is ready, else the first ready image by
 * `sort_order` (then id), else null. Images of other projects are never considered.
 */
export function effectiveCover<T extends ImageFacts & { id: string; sortOrder: number }>(
  coverImageId: string | null,
  images: readonly T[],
): string | null {
  const chosen = coverImageId ? images.find((i) => i.id === coverImageId) : undefined;
  if (chosen && imageReady(chosen)) return chosen.id;
  const first = [...images]
    .filter(imageReady)
    .sort((a, b) => a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0];
  return first?.id ?? null;
}
