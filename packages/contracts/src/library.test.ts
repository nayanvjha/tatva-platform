import { describe, expect, it } from 'vitest';
import { LicenceId, RightsRecord } from './content';
import { FilePurpose, SERVER_ONLY_PURPOSES } from './files';
import {
  LibraryAsset,
  LibraryAssetEvent,
  LibraryContentKind,
  LibraryLicence,
  LibrarySource,
} from './library';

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
