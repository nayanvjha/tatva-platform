import { describe, expect, it } from 'vitest';
import { LicenceId, RightsRecord } from './content';
import { FilePurpose, SERVER_ONLY_PURPOSES } from './files';
import { ERROR_STATUS } from './errors';
import {
  CreateLibraryAsset,
  CreateLibraryLicence,
  CreateLibrarySource,
  LibraryAssetsQuery,
  LibraryTransitionRequest,
  UpdateLibraryAsset,
  UpdateLibraryLicence,
  LibraryAsset,
  LibraryAssetEvent,
  LibraryContentKind,
  LibraryLicence,
  LibrarySource,
  LIBRARY_IMPORT_LICENCES,
  LibraryImportRefusal,
  LibraryImportRequest,
  LibraryAssetList,
  LibraryBulkRequest,
  LibraryBulkResult,
  LibraryDuplicate,
  LibraryDuplicateList,
} from './library';
import {
  LibraryDesign,
  LibraryDesignDetail,
  LibraryDesignLabel,
  StudioDesign,
  StudioFeedItem,
  StudioFeedList,
} from './studio';

const at = '2026-11-06T00:00:00.000Z';
const uuid = '7a7e11b0-0000-4000-8000-000000000001';

describe('content library rights record (TC3.1, D-TC-39, D-TC-40)', () => {
  it('widens LicenceId with the four agreements and still admits no NC or ND licence', () => {
    expect(LicenceId.options).toEqual([
      'pixabay',
      'pexels',
      'unsplash',
      'cc-by-4.0',
      'cc-by-sa-4.0',
      'cc0',
      'pdm',
      'tatva-commission',
      'tatva-assignment',
      'written-licence',
      'contributor-agreement',
      'manufacturer-agreement',
      'creator-agreement',
    ]);
    for (const bad of ['cc-by-nc-4.0', 'cc-by-nd-4.0', 'pinterest', 'instagram', 'houzz']) {
      expect(LicenceId.safeParse(bad).success).toBe(false);
    }
  });

  it('accepts the optional snapshot fields and keeps every existing record valid', () => {
    expect(
      RightsRecord.parse({
        licence_id: 'creator-agreement',
        licence_record_id: uuid,
        author: 'A creator',
        attribution_text: 'Photo by A creator for Tatva',
        review_due_at: at,
        allowed_ai_features: false,
        allowed_ai_training: false,
        hotlink_only: false,
      }).licence_record_id,
    ).toBe(uuid);
    // SAMPLE_RIGHTS (packages/db sample content) still parses unchanged.
    expect(
      RightsRecord.safeParse({
        licence_id: 'tatva-assignment',
        author: 'Tatva (design asset library)',
        model_release: { present: false },
        restrictions: 'Staging sample content only.',
      }).success,
    ).toBe(true);
  });

  it('refuses unknown keys, a non-uuid licence row and non-boolean flags', () => {
    expect(RightsRecord.safeParse({ licence_id: 'cc0', contact: 'x' }).success).toBe(false);
    expect(RightsRecord.safeParse({ licence_record_id: 'licence-1' }).success).toBe(false);
    expect(RightsRecord.safeParse({ hotlink_only: 'no' }).success).toBe(false);
    expect(RightsRecord.safeParse({ allowed_ai_training: 1 }).success).toBe(false);
  });

  it('adds library_asset as a server-only file purpose (0030)', () => {
    expect(FilePurpose.options).toContain('library_asset');
    expect(SERVER_ONLY_PURPOSES).toContain('library_asset');
  });
});

describe('content library row shapes (0031)', () => {
  const source = {
    id: uuid,
    channel: 'tatva_editorial',
    name: 'Tatva editorial',
    agreement_ref: null,
    professional_id: null,
    status: 'active',
    notes: null,
    created_by_staff: null,
    created_at: at,
    updated_at: at,
  };
  const licence = {
    id: uuid,
    source_id: uuid,
    licence_type: 'tatva-assignment',
    rights_holder: 'Tatva Environment',
    creator_name: null,
    original_source_url: null,
    allowed_display: true,
    allowed_commercial: true,
    allowed_edit: false,
    allowed_ai_features: false,
    allowed_ai_training: false,
    attribution_required: true,
    attribution_text: 'Photo for Tatva',
    attribution_url: null,
    hotlink_only: false,
    starts_at: at,
    expires_at: null,
    review_due_at: at,
    takedown_contact: null,
    evidence_file_id: null,
    created_by_staff: null,
    created_at: at,
    updated_at: at,
  };
  const asset = {
    id: uuid,
    status: 'research_reference',
    source_id: null,
    licence_id: null,
    file_id: null,
    reference_url: 'https://example.com/page',
    original_creator: null,
    provider_asset_id: null,
    title: null,
    summary: null,
    room_type: null,
    category_id: null,
    research_notes: null,
    trend_label: null,
    home_type_band: null,
    budget_band: null,
    room_size_band: null,
    content_kind: 'editorial',
    product: null,
    quality: null,
    checklist: null,
    studio_design_id: null,
    approved_by_staff: null,
    published_at: null,
    expires_at: null,
    removed_at: null,
    created_by_staff: null,
    created_at: at,
    updated_at: at,
  };
  const event = {
    id: 1,
    asset_id: uuid,
    from_status: null,
    to_status: 'research_reference',
    actor_type: 'system',
    staff_id: null,
    reason: 'Created',
    details: null,
    created_at: at,
  };

  it('parses each row and refuses an unknown key', () => {
    for (const [schema, row] of [
      [LibrarySource, source],
      [LibraryLicence, licence],
      [LibraryAsset, asset],
      [LibraryAssetEvent, event],
    ] as const) {
      expect(schema.safeParse(row).success).toBe(true);
      expect(schema.safeParse({ ...row, contact: 'x' }).success).toBe(false);
    }
  });

  it('holds the column rules: licence names, content kinds, title length, actor', () => {
    expect(LibraryLicence.safeParse({ ...licence, licence_type: 'cc-by-nc-4.0' }).success).toBe(
      false,
    );
    expect(LibraryContentKind.options).toEqual([
      'editorial',
      'product_photo',
      'designer_concept',
      'ai_concept',
    ]);
    expect(LibraryAsset.safeParse({ ...asset, title: 'ab' }).success).toBe(false);
    expect(LibraryAsset.safeParse({ ...asset, summary: 'y'.repeat(281) }).success).toBe(false);
    expect(LibraryAssetEvent.safeParse({ ...event, actor_type: 'member' }).success).toBe(false);
  });
});

describe('content library admin bodies (TC3.2)', () => {
  const sid = '7a7e11b0-0000-4000-8000-0000000000bb';
  const licence = {
    source_id: sid,
    licence_type: 'tatva-assignment',
    rights_holder: 'Tatva Environment',
    allowed_commercial: true,
    allowed_edit: false,
    attribution_required: true,
    attribution_text: 'Photo for Tatva',
    review_due_at: at,
  };

  it('fills the licence defaults and needs attribution text when attribution is required', () => {
    const parsed = CreateLibraryLicence.parse(licence);
    expect(parsed).toMatchObject({
      allowed_display: true,
      allowed_ai_features: false,
      allowed_ai_training: false,
      hotlink_only: false,
    });
    const { attribution_text: _t, ...noText } = licence;
    expect(CreateLibraryLicence.safeParse(noText).success).toBe(false);
    expect(
      CreateLibraryLicence.safeParse({ ...licence, licence_type: 'cc-by-nc-4.0' }).success,
    ).toBe(false);
    expect(
      CreateLibraryLicence.safeParse({ ...licence, attribution_url: 'http://x.test' }).success,
    ).toBe(false);
  });

  it('lets a licence patch touch only expiry, review date and takedown contact', () => {
    expect(UpdateLibraryLicence.safeParse({ expires_at: at }).success).toBe(true);
    expect(UpdateLibraryLicence.safeParse({}).success).toBe(false);
    expect(UpdateLibraryLicence.safeParse({ allowed_commercial: false }).success).toBe(false);
    expect(UpdateLibraryLicence.safeParse({ attribution_text: 'x' }).success).toBe(false);
  });

  it('creates a research reference or a licensed asset, nothing else', () => {
    expect(
      CreateLibraryAsset.safeParse({
        status: 'research_reference',
        reference_url: 'https://in.pinterest.com/pin/1',
      }).success,
    ).toBe(true);
    expect(
      CreateLibraryAsset.safeParse({
        status: 'licensed',
        source_id: sid,
        licence_id: sid,
        content_kind: 'editorial',
      }).success,
    ).toBe(true);
    expect(CreateLibraryAsset.safeParse({ status: 'published' }).success).toBe(false);
    expect(CreateLibraryAsset.safeParse({ status: 'licensed', source_id: sid }).success).toBe(
      false,
    );
    expect(CreateLibrarySource.safeParse({ channel: 'member', name: 'Members' }).success).toBe(
      true,
    );
  });

  it('checks patches, queries and transitions strictly', () => {
    expect(UpdateLibraryAsset.safeParse({}).success).toBe(false);
    expect(UpdateLibraryAsset.safeParse({ title: 'ab' }).success).toBe(false);
    expect(UpdateLibraryAsset.safeParse({ status: 'published' }).success).toBe(false);
    expect(LibraryAssetsQuery.parse({}).page).toBe(1);
    expect(LibraryAssetsQuery.safeParse({ expiring_days: '91' }).success).toBe(false);
    expect(
      LibraryTransitionRequest.safeParse({
        to_status: 'approved',
        checklist: { people_shown: true, model_release: true, no_watermark: true, interior: true },
      }).success,
    ).toBe(false);
  });

  it('fixes the library error statuses', () => {
    expect({
      LIBRARY_TRANSITION_REFUSED: ERROR_STATUS.LIBRARY_TRANSITION_REFUSED,
      LIBRARY_SOURCE_NOT_FOUND: ERROR_STATUS.LIBRARY_SOURCE_NOT_FOUND,
      LIBRARY_LICENCE_NOT_FOUND: ERROR_STATUS.LIBRARY_LICENCE_NOT_FOUND,
      LIBRARY_CHANNEL_REFUSED: ERROR_STATUS.LIBRARY_CHANNEL_REFUSED,
      LICENCE_IMMUTABLE: ERROR_STATUS.LICENCE_IMMUTABLE,
      LIBRARY_IMPORT_REFUSED: ERROR_STATUS.LIBRARY_IMPORT_REFUSED,
    }).toEqual({
      LIBRARY_TRANSITION_REFUSED: 409,
      LIBRARY_SOURCE_NOT_FOUND: 404,
      LIBRARY_LICENCE_NOT_FOUND: 404,
      LIBRARY_CHANNEL_REFUSED: 422,
      LICENCE_IMMUTABLE: 409,
      LIBRARY_IMPORT_REFUSED: 409,
    });
  });
});

describe('the rights-first reader shapes (TC3.3, D-TC-46 to D-TC-48)', () => {
  const image = {
    file_id: '00000000-0000-4000-8000-0000000000f1',
    display: '/api/v1/public/images/00000000-0000-4000-8000-0000000000f1/display/0a1b2c3d',
    thumb: null,
    w400: null,
    w800: null,
    width: 2400,
    height: 1600,
    placeholder_hash: null,
    alt: 'A teak pooja niche, from Tatva editorial',
  };
  const library = {
    id: '00000000-0000-4000-8000-0000000000d1',
    title: 'A teak pooja niche',
    summary: null,
    category: { slug: 'pooja-corners', name: 'Pooja corners' },
    is_seed: false,
    published_at: '2026-11-06T10:00:00.000Z',
    label: 'tatva_editorial',
    source_name: 'Tatva editorial',
    attribution: { text: 'Photo for Tatva', url: null },
    room: 'pooja',
    image,
  };

  it('LibraryDesign is strict, carries no maker and admits only the four kind tags', () => {
    expect(LibraryDesign.parse(library).label).toBe('tatva_editorial');
    // D-AIC-01: `ai_concept` joins the tags for Tatva-generated images.
    expect(LibraryDesignLabel.options).toEqual([
      'licensed',
      'product_photo',
      'tatva_editorial',
      'ai_concept',
    ]);
    expect(LibraryDesign.parse({ ...library, label: 'ai_concept' }).label).toBe('ai_concept');
    expect(LibraryDesign.safeParse({ ...library, label: 'sample' }).success).toBe(false);
    expect(LibraryDesign.safeParse({ ...library, professional: { id: library.id } }).success).toBe(
      false,
    );
    expect(LibraryDesign.safeParse({ ...library, idea: {} }).success).toBe(false);
    expect(
      LibraryDesign.safeParse({ ...library, attribution: { text: 'x', url: 'not a url' } }).success,
    ).toBe(false);
  });

  it('StudioFeedItem is a union by kind, and a library design never parses as StudioDesign', () => {
    const item = StudioFeedItem.parse({ kind: 'library_design', design: library });
    expect(item.kind).toBe('library_design');
    expect(StudioFeedItem.safeParse({ kind: 'idea_design', design: library }).success).toBe(false);
    expect(StudioDesign.safeParse(library).success).toBe(false);
    expect(StudioFeedList.parse({ data: [item], next_cursor: null }).data).toHaveLength(1);
    const detail = LibraryDesignDetail.parse({ ...library, colours: [], related: [item] });
    expect(detail.related).toHaveLength(1);
    expect(LibraryDesignDetail.safeParse({ ...library, colours: [] }).success).toBe(false);
  });
});

describe('the import request (TC3.4, D-TC-51)', () => {
  const body = {
    source_id: '00000000-0000-4000-8000-0000000000a1',
    licence_id: '00000000-0000-4000-8000-0000000000a2',
    queries: ['pooja room'],
  };
  it('takes one to ten short queries and an optional cap, nothing else', () => {
    expect(LibraryImportRequest.parse(body).queries).toEqual(['pooja room']);
    expect(LibraryImportRequest.safeParse({ ...body, queries: [] }).success).toBe(false);
    expect(
      LibraryImportRequest.safeParse({ ...body, queries: Array(11).fill('kitchen') }).success,
    ).toBe(false);
    expect(LibraryImportRequest.safeParse({ ...body, queries: ['x'.repeat(61)] }).success).toBe(
      false,
    );
    expect(LibraryImportRequest.safeParse({ ...body, cap: 0 }).success).toBe(false);
    expect(LibraryImportRequest.safeParse({ ...body, url: 'https://x.test' }).success).toBe(false);
  });
  it('allows only the provider licences, never a Tatva or agreement licence', () => {
    expect([...LIBRARY_IMPORT_LICENCES]).toEqual([
      'pixabay',
      'pexels',
      'unsplash',
      'cc-by-4.0',
      'cc-by-sa-4.0',
      'cc0',
      'pdm',
    ]);
    expect(LibraryImportRefusal.options).toContain('production');
    expect(LibraryImportRefusal.options).toContain('licensed_content_off');
  });
});

describe('bulk, duplicates and the list counts (TC3.5, D-TC-54, D-TC-55)', () => {
  const ids = (n: number) =>
    Array.from({ length: n }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
  it('bulk takes 1 to 200 distinct ids and at least one change', () => {
    expect(LibraryBulkRequest.parse({ ids: ids(200), to_status: 'rejected' }).ids).toHaveLength(
      200,
    );
    expect(LibraryBulkRequest.safeParse({ ids: ids(201), to_status: 'rejected' }).success).toBe(
      false,
    );
    expect(LibraryBulkRequest.safeParse({ ids: [], to_status: 'rejected' }).success).toBe(false);
    expect(LibraryBulkRequest.safeParse({ ids: [uuid, uuid], to_status: 'rejected' }).success).toBe(
      false,
    );
    expect(LibraryBulkRequest.safeParse({ ids: ids(1) }).success).toBe(false);
    expect(LibraryBulkRequest.safeParse({ ids: ids(1), category_slug: 'Bad Slug' }).success).toBe(
      false,
    );
    expect(LibraryBulkRequest.safeParse({ ids: ids(1), checklist: {} }).success).toBe(false);
    const result = LibraryBulkResult.parse({
      data: [
        {
          id: uuid,
          ok: false,
          status: null,
          code: 'LIBRARY_TRANSITION_REFUSED',
          missing: ['checklist'],
        },
      ],
      done: 0,
      refused: 1,
    });
    expect(result.refused).toBe(1);
  });
  it('a duplicate pair names its match and whether the mark holds approval', () => {
    const pair = {
      asset_id: uuid,
      asset_status: 'under_review',
      asset_title: null,
      file_id: uuid,
      other_kind: 'removed',
      other_id: uuid,
      other_asset_id: null,
      match: 'near',
      distance: 4,
      marked: true,
    };
    expect(LibraryDuplicate.parse(pair).other_kind).toBe('removed');
    expect(LibraryDuplicate.safeParse({ ...pair, distance: 65 }).success).toBe(false);
    expect(LibraryDuplicate.safeParse({ ...pair, other_kind: 'post' }).success).toBe(false);
    expect(LibraryDuplicateList.parse({ data: [pair], total: 1, page: 1 }).total).toBe(1);
  });
  it('the asset list carries a count for every status', () => {
    const counts = Object.fromEntries(
      [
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
      ].map((k) => [k, 0]),
    );
    expect(LibraryAssetList.parse({ data: [], total: 0, page: 1, counts }).counts.published).toBe(
      0,
    );
    const { removed: _, ...short } = counts;
    expect(LibraryAssetList.safeParse({ data: [], total: 0, page: 1, counts: short }).success).toBe(
      false,
    );
  });
});
