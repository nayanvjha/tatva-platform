import { describe, expect, it } from 'vitest';
import {
  LIBRARY_EDGES,
  libraryTransition,
  type LibraryFacts,
  type LibraryStatusName,
} from './library-graph';

const STATUSES: LibraryStatusName[] = [
  'research_reference',
  'awaiting_permission',
  'permission_granted',
  'licensed',
  'uploaded',
  'metadata_pending',
  'under_review',
  'approved',
  'published',
  'rejected',
  'expired',
  'takedown_requested',
  'removed',
];

/** Facts that satisfy every edge. */
const ALL_GOOD: LibraryFacts = {
  source: true,
  licence: {
    hotlink_only: false,
    allowed_display: true,
    allowed_commercial: true,
    started: true,
    expired: false,
    evidence: true,
    attribution_text: true,
  },
  file: {
    clean: true,
    approved: true,
    removed: false,
    too_small: false,
    rights_snapshot: true,
    rights_missing: [],
    external: false,
  },
  title: true,
  category: { active: true },
  content_kind_refused: false,
  checklist: {
    people_shown: false,
    model_release: false,
    no_watermark: true,
    interior: true,
    not_ai_stock: true,
  },
  duplicate: false,
  licensed_content: false,
  two_person_blocked: false,
  removal_rejected: true,
  relinked_or_review_due: true,
};

const ALLOWED: [LibraryStatusName | null, LibraryStatusName, 'any' | 'system'][] = [
  [null, 'research_reference', 'any'],
  [null, 'licensed', 'any'],
  ['research_reference', 'awaiting_permission', 'any'],
  ['awaiting_permission', 'permission_granted', 'any'],
  ['permission_granted', 'licensed', 'any'],
  ['licensed', 'uploaded', 'system'],
  ['uploaded', 'metadata_pending', 'system'],
  ['metadata_pending', 'under_review', 'any'],
  ['under_review', 'approved', 'any'],
  ['under_review', 'rejected', 'any'],
  ['approved', 'rejected', 'any'],
  ['approved', 'published', 'any'],
  ['published', 'expired', 'system'],
  ['published', 'takedown_requested', 'system'],
  ['takedown_requested', 'published', 'system'],
  ['published', 'removed', 'any'],
  ['takedown_requested', 'removed', 'any'],
  ['expired', 'removed', 'any'],
  ['approved', 'under_review', 'any'],
  ['published', 'under_review', 'any'],
  ['expired', 'under_review', 'any'],
];

const key = (from: LibraryStatusName | null, to: LibraryStatusName) => `${from ?? 'create'}>${to}`;

describe('libraryTransition: the edges (D-TC-42)', () => {
  it('lists exactly the planned edges', () => {
    expect(LIBRARY_EDGES.map((e) => key(e.from, e.to)).sort()).toEqual(
      ALLOWED.map(([f, t]) => key(f, t)).sort(),
    );
  });

  it('allows every planned edge with good facts, to the right actor', () => {
    for (const [from, to, who] of ALLOWED) {
      expect(libraryTransition(from, to, ALL_GOOD, 'system'), key(from, to)).toEqual({ ok: true });
      expect(libraryTransition(from, to, ALL_GOOD, 'staff'), key(from, to)).toEqual(
        who === 'system' ? { ok: false, missing: ['system_only'] } : { ok: true },
      );
    }
  });

  it('refuses every other pair: final from removed or rejected, else edge_not_allowed', () => {
    const allowed = new Set(ALLOWED.map(([f, t]) => key(f, t)));
    for (const from of [null, ...STATUSES]) {
      for (const to of STATUSES) {
        if (allowed.has(key(from, to))) continue;
        const expected =
          from === 'removed' || from === 'rejected' ? ['final'] : ['edge_not_allowed'];
        expect(libraryTransition(from, to, ALL_GOOD, 'system'), key(from, to)).toEqual({
          ok: false,
          missing: expected,
        });
      }
    }
  });

  it('keeps removed and rejected final', () => {
    for (const to of STATUSES) {
      expect(libraryTransition('removed', to, ALL_GOOD, 'system')).toEqual({
        ok: false,
        missing: ['final'],
      });
      expect(libraryTransition('rejected', to, ALL_GOOD, 'staff')).toEqual({
        ok: false,
        missing: ['final'],
      });
    }
  });
});

describe('libraryTransition: named missing items', () => {
  const lic = ALL_GOOD.licence!;
  const file = ALL_GOOD.file!;

  it('needs a source to ask permission and a licence with evidence to record it', () => {
    expect(
      libraryTransition(
        'research_reference',
        'awaiting_permission',
        { ...ALL_GOOD, source: false },
        'staff',
      ),
    ).toEqual({ ok: false, missing: ['source'] });
    expect(
      libraryTransition(
        'awaiting_permission',
        'permission_granted',
        { ...ALL_GOOD, licence: null },
        'staff',
      ),
    ).toEqual({ ok: false, missing: ['licence'] });
    expect(
      libraryTransition(
        'awaiting_permission',
        'permission_granted',
        { ...ALL_GOOD, licence: { ...lic, evidence: false } },
        'staff',
      ),
    ).toEqual({ ok: false, missing: ['licence_evidence'] });
  });

  it('stops a hotlink-only licence before licensed, on every route there', () => {
    const facts = { ...ALL_GOOD, licence: { ...lic, hotlink_only: true } };
    for (const from of [null, 'permission_granted'] as const) {
      expect(libraryTransition(from, 'licensed', facts, 'staff')).toEqual({
        ok: false,
        missing: ['licence_hotlink_only'],
      });
    }
    expect(libraryTransition('approved', 'published', facts, 'staff')).toEqual({
      ok: false,
      missing: ['licence_hotlink_only'],
    });
  });

  it('names each licence problem at licensed', () => {
    const cases: [Partial<typeof lic>, string][] = [
      [{ allowed_display: false }, 'licence_display_not_allowed'],
      [{ allowed_commercial: false }, 'licence_commercial_not_allowed'],
      [{ expired: true }, 'licence_expired'],
      [{ started: false }, 'licence_not_started'],
    ];
    for (const [over, name] of cases) {
      expect(
        libraryTransition(
          'permission_granted',
          'licensed',
          { ...ALL_GOOD, licence: { ...lic, ...over } },
          'staff',
        ),
      ).toEqual({ ok: false, missing: [name] });
    }
    expect(libraryTransition(null, 'licensed', { ...ALL_GOOD, source: false }, 'staff')).toEqual({
      ok: false,
      missing: ['source'],
    });
  });

  it('needs the file and its snapshot on upload, a clean big-enough file after J-12', () => {
    expect(
      libraryTransition('licensed', 'uploaded', { ...ALL_GOOD, file: null }, 'system'),
    ).toEqual({
      ok: false,
      missing: ['file'],
    });
    expect(
      libraryTransition(
        'licensed',
        'uploaded',
        { ...ALL_GOOD, file: { ...file, rights_snapshot: false } },
        'system',
      ),
    ).toEqual({ ok: false, missing: ['rights_snapshot'] });
    expect(
      libraryTransition(
        'uploaded',
        'metadata_pending',
        { ...ALL_GOOD, file: { ...file, clean: false } },
        'system',
      ),
    ).toEqual({ ok: false, missing: ['file_not_clean'] });
    expect(
      libraryTransition(
        'uploaded',
        'metadata_pending',
        { ...ALL_GOOD, file: { ...file, too_small: true } },
        'system',
      ),
    ).toEqual({ ok: false, missing: ['file_too_small'] });
  });

  it('needs a title, an active category and an allowed kind for review', () => {
    expect(
      libraryTransition(
        'metadata_pending',
        'under_review',
        { ...ALL_GOOD, title: false, category: null, content_kind_refused: true },
        'staff',
      ),
    ).toEqual({ ok: false, missing: ['title', 'category', 'content_kind_refused'] });
    expect(
      libraryTransition(
        'metadata_pending',
        'under_review',
        { ...ALL_GOOD, category: { active: false } },
        'staff',
      ),
    ).toEqual({ ok: false, missing: ['category_not_active'] });
  });

  it('refuses approve without the checklist, or with people shown and no release (D-TC-44)', () => {
    expect(
      libraryTransition('under_review', 'approved', { ...ALL_GOOD, checklist: null }, 'staff'),
    ).toEqual({
      ok: false,
      missing: ['checklist'],
    });
    const c = ALL_GOOD.checklist!;
    expect(
      libraryTransition(
        'under_review',
        'approved',
        { ...ALL_GOOD, checklist: { ...c, people_shown: true, model_release: false } },
        'staff',
      ),
    ).toEqual({ ok: false, missing: ['model_release'] });
    expect(
      libraryTransition(
        'under_review',
        'approved',
        { ...ALL_GOOD, checklist: { ...c, people_shown: true, model_release: true } },
        'staff',
      ),
    ).toEqual({ ok: true });
    expect(
      libraryTransition(
        'under_review',
        'approved',
        {
          ...ALL_GOOD,
          checklist: { ...c, no_watermark: false, interior: false, not_ai_stock: false },
          duplicate: true,
          file: { ...file, rights_missing: ['author'] },
        },
        'staff',
      ),
    ).toEqual({
      ok: false,
      missing: ['watermark', 'not_interior', 'ai_stock', 'duplicate', 'rights_incomplete:author'],
    });
  });

  it('accepts a Tatva-owned AI concept without the "not AI stock" answer, never another AI file (D-AIC-01)', () => {
    const c = {
      people_shown: false,
      model_release: false,
      no_watermark: true,
      interior: true,
      not_ai_stock: false,
    };
    expect(
      libraryTransition(
        'under_review',
        'approved',
        { ...ALL_GOOD, checklist: c, tatva_ai_concept: true },
        'system',
      ),
    ).toEqual({ ok: true });
    expect(
      libraryTransition('under_review', 'approved', { ...ALL_GOOD, checklist: c }, 'system'),
    ).toEqual({ ok: false, missing: ['ai_stock'] });
    expect(
      libraryTransition(
        'metadata_pending',
        'under_review',
        { ...ALL_GOOD, content_kind_refused: true },
        'system',
      ),
    ).toEqual({ ok: false, missing: ['content_kind_refused'] });
  });

  it('gives exactly one missing name for each publish requirement broken alone (D-TC-43)', () => {
    const cases: [Partial<LibraryFacts>, string][] = [
      [{ file: { ...file, rights_missing: ['model_release'] } }, 'rights_incomplete:model_release'],
      [{ licence: { ...lic, expired: true } }, 'licence_expired'],
      [{ licence: { ...lic, allowed_display: false } }, 'licence_display_not_allowed'],
      [{ licence: { ...lic, allowed_commercial: false } }, 'licence_commercial_not_allowed'],
      [{ licence: { ...lic, started: false } }, 'licence_not_started'],
      [{ licence: { ...lic, attribution_text: false } }, 'attribution_text'],
      [{ category: { active: false } }, 'category_not_active'],
      [{ category: null }, 'category'],
      [{ title: false }, 'title'],
      [{ file: { ...file, clean: false } }, 'file_not_clean'],
      [{ file: { ...file, approved: false } }, 'file_not_approved'],
      [{ file: { ...file, removed: true } }, 'file_removed'],
      [{ file: { ...file, too_small: true } }, 'file_too_small'],
      [{ file: { ...file, external: true }, licensed_content: false }, 'licensed_content_off'],
      [{ two_person_blocked: true }, 'two_person'],
      [{ file: null }, 'file'],
      [{ licence: null }, 'licence'],
    ];
    for (const [over, name] of cases) {
      expect(
        libraryTransition('approved', 'published', { ...ALL_GOOD, ...over }, 'staff'),
        name,
      ).toEqual({
        ok: false,
        missing: [name],
      });
    }
    // An external file publishes once the switch is on; the pilot (system) is never two-person bound.
    expect(
      libraryTransition(
        'approved',
        'published',
        { ...ALL_GOOD, file: { ...file, external: true }, licensed_content: true },
        'staff',
      ),
    ).toEqual({ ok: true });
    expect(
      libraryTransition(
        'approved',
        'published',
        { ...ALL_GOOD, two_person_blocked: true },
        'system',
      ),
    ).toEqual({ ok: true });
  });

  it('returns a takedown to published only on a rejected removal request, with the publish list', () => {
    expect(
      libraryTransition(
        'takedown_requested',
        'published',
        { ...ALL_GOOD, removal_rejected: false },
        'system',
      ),
    ).toEqual({ ok: false, missing: ['removal_not_rejected'] });
    expect(
      libraryTransition(
        'takedown_requested',
        'published',
        { ...ALL_GOOD, licence: { ...lic, expired: true } },
        'system',
      ),
    ).toEqual({ ok: false, missing: ['licence_expired'] });
    expect(libraryTransition('takedown_requested', 'published', ALL_GOOD, 'staff')).toEqual({
      ok: false,
      missing: ['system_only'],
    });
  });

  it('applies the two-person rule to a staff removal and needs a re-link or review for under_review', () => {
    expect(
      libraryTransition('published', 'removed', { ...ALL_GOOD, two_person_blocked: true }, 'staff'),
    ).toEqual({
      ok: false,
      missing: ['two_person'],
    });
    expect(
      libraryTransition(
        'published',
        'removed',
        { ...ALL_GOOD, two_person_blocked: true },
        'system',
      ),
    ).toEqual({
      ok: true,
    });
    expect(
      libraryTransition(
        'published',
        'under_review',
        { ...ALL_GOOD, relinked_or_review_due: false },
        'staff',
      ),
    ).toEqual({ ok: false, missing: ['relink_or_review_due'] });
  });
});
