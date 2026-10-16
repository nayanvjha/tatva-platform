import { describe, expect, it } from 'vitest';
import {
  effectiveCover,
  evaluatePublish,
  type FileFacts,
  type ImageFacts,
  imagePublic,
  imageReady,
  imageStage,
  ownerPublicReason,
  type ProjectFacts,
  projectPublic,
  projectPublicReason,
  STAGES_COUNTED_FOR_ONBOARDING,
  STAGES_WITH_OWNER_LINKS,
} from './rules';

const NOW = new Date('2026-10-16T08:00:00Z');

const file = (over: Partial<FileFacts> = {}): FileFacts => ({
  scanStatus: 'clean',
  moderationStatus: 'approved',
  exifStripped: true,
  deletedAt: null,
  ...over,
});
const img = (over: Partial<FileFacts> = {}, hidden = false): ImageFacts => ({
  moderationHiddenAt: hidden ? NOW : null,
  file: file(over),
});
const ready = img();
const waiting = img({ moderationStatus: 'pending' });

describe('imageStage (P6-N3)', () => {
  it('maps every server fact to one stage', () => {
    expect(imageStage(img({ scanStatus: 'pending', exifStripped: false }))).toBe('checking');
    expect(imageStage(img({ exifStripped: false }))).toBe('checking');
    expect(imageStage(waiting)).toBe('waiting_for_review');
    expect(imageStage(img({ moderationStatus: 'flagged' }))).toBe('held');
    expect(imageStage(img({ moderationStatus: 'removed' }))).toBe('removed');
    expect(imageStage(img({ scanStatus: 'blocked', moderationStatus: 'pending' }))).toBe('blocked');
    expect(imageStage(ready)).toBe('ready');
  });

  it('reads a staff-hidden image or a deleted file as removed', () => {
    expect(imageStage(img({}, true))).toBe('removed');
    expect(imageStage(img({ deletedAt: NOW }))).toBe('removed');
  });

  it('treats only approved, clean, metadata-free and visible images as ready', () => {
    expect(imageReady(ready)).toBe(true);
    // Pending staff review is not ready (D-RW-04).
    expect(imageReady(waiting)).toBe(false);
    expect(imageReady(img({ moderationStatus: 'not_applicable' }))).toBe(false);
    expect(imageReady(img({}, true))).toBe(false);
  });

  it('counts checking, waiting and ready toward P-05; links for waiting, held and ready', () => {
    expect([...STAGES_COUNTED_FOR_ONBOARDING].sort()).toEqual([
      'checking',
      'ready',
      'waiting_for_review',
    ]);
    expect([...STAGES_WITH_OWNER_LINKS].sort()).toEqual(['held', 'ready', 'waiting_for_review']);
  });
});

describe('evaluatePublish (UT-05)', () => {
  const base = {
    title: 'Modular kitchen',
    rightsConfirmed: true,
    moderationHidden: false,
    images: [ready],
  };

  it('allows a project with a ready image, rights and a valid title', () => {
    expect(evaluatePublish(base)).toEqual([]);
    // One ready image is enough; others may still be waiting.
    expect(evaluatePublish({ ...base, images: [waiting, ready] })).toEqual([]);
  });

  it('names each reason alone', () => {
    expect(evaluatePublish({ ...base, images: [] })).toEqual(['NO_IMAGE']);
    expect(evaluatePublish({ ...base, images: [waiting] })).toEqual(['IMAGES_NOT_READY']);
    expect(evaluatePublish({ ...base, images: [img({}, true)] })).toEqual(['IMAGES_NOT_READY']);
    expect(evaluatePublish({ ...base, rightsConfirmed: false })).toEqual(['RIGHTS_NOT_CONFIRMED']);
    expect(evaluatePublish({ ...base, title: 'Ab' })).toEqual(['TITLE_INVALID']);
    expect(evaluatePublish({ ...base, title: 'x'.repeat(81) })).toEqual(['TITLE_INVALID']);
    expect(evaluatePublish({ ...base, moderationHidden: true })).toEqual(['MODERATION_HIDDEN']);
  });

  it('tells no image apart from images not ready', () => {
    expect(evaluatePublish({ ...base, images: [] })).not.toContain('IMAGES_NOT_READY');
    expect(evaluatePublish({ ...base, images: [waiting] })).not.toContain('NO_IMAGE');
  });

  it('returns every reason together', () => {
    expect(
      evaluatePublish({ title: 'A', rightsConfirmed: false, moderationHidden: true, images: [] }),
    ).toEqual(['NO_IMAGE', 'RIGHTS_NOT_CONFIRMED', 'TITLE_INVALID', 'MODERATION_HIDDEN']);
    expect(
      evaluatePublish({
        title: 'A',
        rightsConfirmed: false,
        moderationHidden: true,
        images: [waiting],
      }),
    ).toEqual(['IMAGES_NOT_READY', 'RIGHTS_NOT_CONFIRMED', 'TITLE_INVALID', 'MODERATION_HIDDEN']);
  });

  it('counts title length in characters as the database does', () => {
    // Each emoji is one character but two UTF-16 units; String.length would double count it.
    expect(evaluatePublish({ ...base, title: '😀😀😀' })).toEqual([]);
    expect(evaluatePublish({ ...base, title: '😀'.repeat(80) })).toEqual([]);
    expect(evaluatePublish({ ...base, title: '😀'.repeat(81) })).toEqual(['TITLE_INVALID']);
  });
});

describe('ownerPublicReason (PROFILE-015)', () => {
  const owner = { userStatus: 'active', verificationStatus: 'verified', hasActiveCategory: true };

  it('is null for an active, verified owner with an active category', () => {
    expect(ownerPublicReason(owner)).toBeNull();
  });

  it('names the first reason in the documented order', () => {
    expect(ownerPublicReason({ ...owner, userStatus: 'deletion_pending' })).toBe(
      'deletion_pending',
    );
    expect(ownerPublicReason({ ...owner, userStatus: 'suspended' })).toBe('account_suspended');
    expect(ownerPublicReason({ ...owner, verificationStatus: 'suspended' })).toBe(
      'verification_suspended',
    );
    expect(ownerPublicReason({ ...owner, verificationStatus: 'pending' })).toBe('not_verified');
    expect(ownerPublicReason({ ...owner, hasActiveCategory: false })).toBe('no_active_category');
    expect(
      ownerPublicReason({
        userStatus: 'suspended',
        verificationStatus: 'pending',
        hasActiveCategory: false,
      }),
    ).toBe('account_suspended');
  });
});

describe('projectPublic', () => {
  const published: ProjectFacts = {
    status: 'published',
    moderationHiddenAt: null,
    deletedAt: null,
  };

  it('needs a published, live project and a public owner', () => {
    expect(projectPublicReason(published, null)).toBeNull();
    expect(projectPublic(published, null)).toBe(true);
    expect(projectPublicReason(published, 'not_verified')).toBe('not_verified');
  });

  it('puts the project state before the owner reason', () => {
    expect(projectPublicReason({ ...published, status: 'draft' }, 'not_verified')).toBe('draft');
    expect(projectPublicReason({ ...published, status: 'hidden' }, null)).toBe('hidden');
    expect(projectPublicReason({ ...published, status: 'held_for_review' }, null)).toBe(
      'held_for_review',
    );
    expect(
      projectPublicReason({ ...published, status: 'hidden', moderationHiddenAt: NOW }, null),
    ).toBe('removed_by_tatva');
    expect(projectPublicReason({ ...published, status: 'draft', deletedAt: NOW }, null)).toBe(
      'draft',
    );
  });

  it('shows an image only when it is ready and its project is public', () => {
    expect(imagePublic(ready, published, null)).toBe(true);
    expect(imagePublic(waiting, published, null)).toBe(false);
    expect(imagePublic(ready, published, 'not_verified')).toBe(false);
    expect(imagePublic(ready, { ...published, status: 'hidden' }, null)).toBe(false);
  });
});

describe('effectiveCover', () => {
  const a = { id: 'a', sortOrder: 2, ...ready };
  const b = { id: 'b', sortOrder: 1, ...waiting };
  const c = { id: 'c', sortOrder: 3, ...ready };

  it('keeps the chosen cover while it is ready', () => {
    expect(effectiveCover('c', [a, b, c])).toBe('c');
  });

  it('falls back to the first ready image by sort order', () => {
    expect(effectiveCover('b', [a, b, c])).toBe('a');
    expect(effectiveCover(null, [c, b, a])).toBe('a');
    expect(effectiveCover('elsewhere', [a, c])).toBe('a');
  });

  it('is null when no image is ready', () => {
    expect(effectiveCover('b', [b])).toBeNull();
    expect(effectiveCover(null, [])).toBeNull();
  });
});

describe('completeness item order shared with the worker', () => {
  it('MISSING_ITEM_ORDER in @tatva/db is the contracts MissingItem list', async () => {
    const { MISSING_ITEM_ORDER } = await import('@tatva/db');
    const { MissingItem } = await import('@tatva/contracts');
    expect([...MISSING_ITEM_ORDER]).toEqual(MissingItem.options);
  });
});
