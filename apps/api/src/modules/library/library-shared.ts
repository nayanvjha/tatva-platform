import type {
  ContentChannel,
  ContentSourceStatus,
  LibraryAsset,
  LibraryAssetEvent,
  LibraryAssetStatus,
  LibraryContentKind,
  LibraryLicence,
  LibrarySource,
  LicenceId,
  RoomType,
} from '@tatva/contracts';
import { sql } from 'drizzle-orm';

/** Shared row shapes and mappers of the content library module (TC3.2). */

export const UNIQUE_VIOLATION = '23505';
export const FOREIGN_KEY_VIOLATION = '23503';
export const CHECK_VIOLATION = '23514';

export const pgCode = (err: unknown) => {
  const e = err as { code?: string; cause?: { code?: string } };
  return e?.code ?? e?.cause?.code;
};

type Instant = string | Date;
const iso = (d: Instant) => new Date(d).toISOString();
const isoOrNull = (d: Instant | null) => (d === null ? null : iso(d));

/**
 * The kind tag a published design carries (D-TC-48): written to `studio_designs.attribution.label` at
 * publish and shown by the member reader (TC3.3), so both always agree.
 */
export function labelFor(
  channel: string | null,
  kind: string,
  fileKind: string | null,
): 'ai_concept' | 'product_photo' | 'tatva_editorial' | 'licensed' {
  // D-AIC-01: an AI concept is always labelled as one, whatever its channel or file.
  if (kind === 'ai_concept') return 'ai_concept';
  if (kind === 'product_photo' || channel === 'manufacturer') return 'product_photo';
  if (channel === 'tatva_editorial' || fileKind === 'tatva_owned') return 'tatva_editorial';
  return 'licensed';
}

/** The never-list (D-TC-39): no Pinterest, Instagram or Houzz name or URL, as the 0031 CHECKs. */
export const NEVER_LIST_NAME = /(pinterest|instagram|houzz)/i;
export const NEVER_LIST_URL = /(pinterest\.|instagram\.com|houzz\.)/i;

/** Channels refused in this Part (D-TC-58): member posts (Phase 7) and AI sources (Phase 11). */
export const REFUSED_CHANNELS: ReadonlySet<ContentChannel> = new Set(['member', 'ai_generated']);

/** The Tatva licences: a file under one is `tatva_owned`, every other file `licensed`. */
export const TATVA_LICENCE_TYPES: ReadonlySet<string> = new Set([
  'tatva-commission',
  'tatva-assignment',
]);

export interface SourceRow {
  id: string;
  channel: ContentChannel;
  name: string;
  agreement_ref: string | null;
  professional_id: string | null;
  status: ContentSourceStatus;
  notes: string | null;
  created_by_staff: string | null;
  created_at: Instant;
  updated_at: Instant;
}

export const SOURCE_COLUMNS = sql`s.id, s.channel::text AS channel, s.name, s.agreement_ref,
  s.professional_id, s.status, s.notes, s.created_by_staff, s.created_at, s.updated_at`;

export function toSource(r: SourceRow): LibrarySource {
  return {
    id: r.id,
    channel: r.channel,
    name: r.name,
    agreement_ref: r.agreement_ref,
    professional_id: r.professional_id,
    status: r.status,
    notes: r.notes,
    created_by_staff: r.created_by_staff,
    created_at: iso(r.created_at),
    updated_at: iso(r.updated_at),
  };
}

export interface LicenceRow {
  id: string;
  source_id: string;
  licence_type: LicenceId;
  rights_holder: string;
  creator_name: string | null;
  original_source_url: string | null;
  allowed_display: boolean;
  allowed_commercial: boolean;
  allowed_edit: boolean;
  allowed_ai_features: boolean;
  allowed_ai_training: boolean;
  attribution_required: boolean;
  attribution_text: string | null;
  attribution_url: string | null;
  hotlink_only: boolean;
  starts_at: Instant;
  expires_at: Instant | null;
  review_due_at: Instant;
  takedown_contact: string | null;
  evidence_file_id: string | null;
  created_by_staff: string | null;
  created_at: Instant;
  updated_at: Instant;
}

export const LICENCE_COLUMNS = sql`l.id, l.source_id, l.licence_type, l.rights_holder, l.creator_name,
  l.original_source_url, l.allowed_display, l.allowed_commercial, l.allowed_edit,
  l.allowed_ai_features, l.allowed_ai_training, l.attribution_required, l.attribution_text,
  l.attribution_url, l.hotlink_only, l.starts_at, l.expires_at, l.review_due_at, l.takedown_contact,
  l.evidence_file_id, l.created_by_staff, l.created_at, l.updated_at`;

export function toLicence(r: LicenceRow): LibraryLicence {
  return {
    ...r,
    starts_at: iso(r.starts_at),
    expires_at: isoOrNull(r.expires_at),
    review_due_at: iso(r.review_due_at),
    created_at: iso(r.created_at),
    updated_at: iso(r.updated_at),
  };
}

export interface AssetRow {
  id: string;
  status: LibraryAssetStatus;
  source_id: string | null;
  licence_id: string | null;
  file_id: string | null;
  reference_url: string | null;
  original_creator: string | null;
  provider_asset_id: string | null;
  title: string | null;
  summary: string | null;
  room_type: RoomType | null;
  category_id: string | null;
  research_notes: string | null;
  trend_label: string | null;
  home_type_band: LibraryAsset['home_type_band'];
  budget_band: LibraryAsset['budget_band'];
  room_size_band: LibraryAsset['room_size_band'];
  content_kind: LibraryContentKind;
  product: Record<string, unknown> | null;
  quality: Record<string, unknown> | null;
  checklist: Record<string, unknown> | null;
  studio_design_id: string | null;
  approved_by_staff: string | null;
  published_at: Instant | null;
  expires_at: Instant | null;
  removed_at: Instant | null;
  created_by_staff: string | null;
  created_at: Instant;
  updated_at: Instant;
}

export const ASSET_COLUMNS = sql`a.id, a.status::text AS status, a.source_id, a.licence_id, a.file_id,
  a.reference_url, a.original_creator, a.provider_asset_id, a.title, a.summary,
  a.room_type::text AS room_type, a.category_id, a.research_notes, a.trend_label,
  a.home_type_band::text AS home_type_band, a.budget_band::text AS budget_band,
  a.room_size_band::text AS room_size_band, a.content_kind,
  a.product, a.quality, a.checklist, a.studio_design_id, a.approved_by_staff, a.published_at,
  a.expires_at, a.removed_at, a.created_by_staff, a.created_at, a.updated_at`;

export function toAsset(r: AssetRow): LibraryAsset {
  return {
    ...r,
    published_at: isoOrNull(r.published_at),
    expires_at: isoOrNull(r.expires_at),
    removed_at: isoOrNull(r.removed_at),
    created_at: iso(r.created_at),
    updated_at: iso(r.updated_at),
  };
}

export interface EventRow {
  id: string | number;
  asset_id: string;
  from_status: LibraryAssetStatus | null;
  to_status: LibraryAssetStatus;
  actor_type: 'staff' | 'system';
  staff_id: string | null;
  reason: string;
  details: Record<string, unknown> | null;
  created_at: Instant;
}

export function toEvent(r: EventRow): LibraryAssetEvent {
  return { ...r, id: Number(r.id), created_at: iso(r.created_at) };
}
