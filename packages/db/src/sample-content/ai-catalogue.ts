import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EVENT_SCHEMA_VERSION, RightsRecord, SERVER_EVENT_PROPS } from '@tatva/contracts';
import {
  libraryTransition,
  rightsCompleteness,
  type LibraryChecklist,
  type LibraryFacts,
  type LibraryStatusName,
  type RightsFields,
  type RightsSourceKind,
} from '@tatva/core';
import { keys, sizesOf, type Storage, type Variant } from '@tatva/storage';
import type { Sql, TransactionSql } from 'postgres';
import { LIBRARY_HOLDER_USER_ID } from '../schema';
import { contentType, encodePhoto, VARIANTS, type GuardOptions } from './index';

/**
 * Tatva AI catalogue import (D-AIC-01, 28 Nov 2026). Publishes interior images that Tatva generated
 * with the Gemini API from its own text-only briefs (no input image) into the content library, one
 * Studio design each, labelled "Made with Tatva AI", and groups them in one live collection per room.
 *
 * Rights: source "Tatva AI studio" (channel `tatva_editorial`), a `tatva-commission` licence held by
 * Tatva Environment: display, commercial use and edits allowed; AI features and AI training NOT
 * allowed (the provider-terms and Claude-authored-prompt questions are open, TATVA-DOCS/AI-ECOSYSTEM/15).
 * The file is Tatva-owned, so the graph accepts the AI concept (D-AIC-01) and the design carries the
 * `ai_concept` label everywhere.
 *
 * Input: a directory with `manifest.json` ({ items: [{ key, file, title, summary, room_type,
 * category, collection }] }) and the image files. Images are re-encoded by `encodePhoto` into the
 * same rungs as J-12, with the `original` rung at full pixel size.
 *
 * Guards: APP_ENV and RAILWAY_ENVIRONMENT_NAME must both be `staging` (tests: APP_ENV=test with
 * allowTestDatabase). Idempotent by `provider_asset_id` = item key; a re-run skips published items.
 * Prints only counts and ids. Rollback: move an asset to `removed` in the console (hides its design),
 * or set a collection to `unpublished`.
 */

export const AI_SOURCE_NAME = 'Tatva AI studio';
export const AI_ATTRIBUTION =
  'Made with Tatva AI. A generated design idea, not a photo of a real home.';
const AGREEMENT = 'Tatva-generated images: Gemini API, Tatva text briefs only, 28 Nov 2026';
const CHECKLIST: LibraryChecklist = {
  people_shown: false,
  model_release: false,
  no_watermark: true,
  interior: true,
  not_ai_stock: false,
};
const PATH: readonly LibraryStatusName[] = [
  'uploaded',
  'metadata_pending',
  'under_review',
  'approved',
  'published',
];
const REASON = (step: string) => `Tatva AI catalogue import (D-AIC-01): ${step}`;

export class AiCatalogueRefused extends Error {
  override name = 'AiCatalogueRefused';
}

type Env = Readonly<Record<string, string | undefined>>;

export function assertAiCatalogueEnvironment(env: Env, opts: GuardOptions = {}): void {
  if (opts.allowTestDatabase === true && env.APP_ENV === 'test') return;
  if (env.APP_ENV !== 'staging' || env.RAILWAY_ENVIRONMENT_NAME !== 'staging') {
    throw new AiCatalogueRefused(
      `the AI catalogue import runs only on staging (APP_ENV ${JSON.stringify(env.APP_ENV ?? null)}, RAILWAY_ENVIRONMENT_NAME ${JSON.stringify(env.RAILWAY_ENVIRONMENT_NAME ?? null)})`,
    );
  }
}

export interface AiCatalogueItem {
  key: string;
  file: string;
  title: string;
  summary: string;
  room_type: string;
  category: string;
  collection: { slug: string; title: string; dek: string; node_slug: string | null };
}

export interface AiCatalogueResult {
  published: number;
  skipped: number;
  collections: number;
  items: { key: string; assetId: string; designId: string | null }[];
}

interface FactsRow {
  status: LibraryStatusName;
  source_id: string | null;
  licence_id: string | null;
  content_kind: string;
  title: string | null;
  duplicate: boolean | null;
  hotlink_only: boolean | null;
  allowed_display: boolean | null;
  allowed_commercial: boolean | null;
  l_started: boolean | null;
  l_expired: boolean | null;
  l_evidence: boolean | null;
  attribution_text: string | null;
  file_id: string | null;
  scan_status: string | null;
  moderation_status: string | null;
  f_deleted: boolean | null;
  width: number | null;
  height: number | null;
  rights: RightsFields | null;
  file_source_kind: RightsSourceKind | null;
  category_status: string | null;
  licensed_content: boolean | null;
  min_edge: { feed?: number; editorial?: number } | null;
}

/** The graph facts, read as the API and worker read them (asset already locked). */
async function factsOf(
  tx: TransactionSql,
  assetId: string,
): Promise<{ status: LibraryStatusName; facts: LibraryFacts }> {
  const [r] = await tx<FactsRow[]>`
    SELECT a.status::text AS status, a.source_id, a.licence_id, a.content_kind, a.title,
           (a.quality ? 'duplicate_of') AS duplicate,
           l.hotlink_only, l.allowed_display, l.allowed_commercial,
           l.starts_at <= now() AS l_started,
           (l.expires_at IS NOT NULL AND l.expires_at <= now()) AS l_expired,
           (l.evidence_file_id IS NOT NULL OR s.agreement_ref IS NOT NULL) AS l_evidence,
           l.attribution_text,
           f.id AS file_id, f.scan_status::text AS scan_status,
           f.moderation_status::text AS moderation_status, f.deleted_at IS NOT NULL AS f_deleted,
           f.width, f.height, f.rights, f.source_kind AS file_source_kind,
           c.status::text AS category_status,
           (SELECT (value ->> 'enabled')::boolean FROM settings WHERE key = 'features.licensed_content') AS licensed_content,
           (SELECT value FROM settings WHERE key = 'library.min_long_edge') AS min_edge
      FROM library_assets a
      LEFT JOIN content_licences l ON l.id = a.licence_id
      LEFT JOIN content_sources s ON s.id = a.source_id
      LEFT JOIN files f ON f.id = a.file_id
      LEFT JOIN studio_categories c ON c.id = a.category_id
     WHERE a.id = ${assetId}`;
  const row = r!;
  const need =
    row.content_kind === 'editorial'
      ? (row.min_edge?.editorial ?? 1600)
      : (row.min_edge?.feed ?? 1200);
  const long = row.width !== null && row.height !== null ? Math.max(row.width, row.height) : null;
  const ai = row.content_kind === 'ai_concept';
  return {
    status: row.status,
    facts: {
      source: row.source_id !== null,
      licence:
        row.licence_id === null
          ? null
          : {
              hotlink_only: Boolean(row.hotlink_only),
              allowed_display: Boolean(row.allowed_display),
              allowed_commercial: Boolean(row.allowed_commercial),
              started: Boolean(row.l_started),
              expired: Boolean(row.l_expired),
              evidence: Boolean(row.l_evidence),
              attribution_text: row.attribution_text !== null,
            },
      file:
        row.file_id === null
          ? null
          : {
              clean: row.scan_status === 'clean',
              approved: row.moderation_status === 'approved',
              removed: Boolean(row.f_deleted) || row.moderation_status === 'removed',
              too_small: long === null || long < need,
              rights_snapshot:
                row.rights !== null &&
                (row.rights as Record<string, unknown>).licence_record_id === row.licence_id,
              rights_missing: rightsCompleteness(row.file_source_kind ?? 'licensed', row.rights)
                .missing,
              external: row.file_source_kind === 'licensed',
            },
      title: row.title !== null,
      category: row.category_status === null ? null : { active: row.category_status === 'active' },
      content_kind_refused: ai && row.file_source_kind !== 'tatva_owned',
      tatva_ai_concept: ai && row.file_source_kind === 'tatva_owned',
      checklist: CHECKLIST,
      duplicate: Boolean(row.duplicate),
      licensed_content: Boolean(row.licensed_content),
    },
  };
}

async function trail(
  tx: TransactionSql,
  assetId: string,
  from: LibraryStatusName | null,
  to: LibraryStatusName,
  reason: string,
  action = 'library.transition',
): Promise<void> {
  await tx`
    INSERT INTO library_asset_events (asset_id, from_status, to_status, actor_type, reason)
    VALUES (${assetId}, ${from}::library_asset_status, ${to}::library_asset_status, 'system', ${reason})`;
  await tx`
    INSERT INTO audit_log (actor_type, action, entity_type, entity_id, before, after, reason)
    VALUES ('system', ${action}, 'library_asset', ${assetId},
            ${JSON.stringify({ status: from })}::jsonb, ${JSON.stringify({ status: to })}::jsonb, ${reason})`;
  if (from === null) return;
  const props = SERVER_EVENT_PROPS.library_asset_transitioned.parse({
    asset_id: assetId,
    from_status: from,
    to_status: to,
  });
  await tx`
    INSERT INTO analytics_events (event_id, name, schema_version, source, actor_type, entity_id, props, occurred_at, forward_state)
    VALUES (gen_random_uuid(), 'library_asset_transitioned', ${EVENT_SCHEMA_VERSION.library_asset_transitioned}, 'server',
            'system', ${assetId}, ${JSON.stringify(props)}::jsonb, now(), 'never')`;
}

async function step(
  tx: TransactionSql,
  assetId: string,
  key: string,
  to: LibraryStatusName,
): Promise<void> {
  const { status: from, facts } = await factsOf(tx, assetId);
  const verdict = libraryTransition(from, to, facts, 'system');
  if (!verdict.ok)
    throw new AiCatalogueRefused(
      `${key}: the graph refused ${from} to ${to}: ${verdict.missing.join(', ')}`,
    );
  if (to === 'approved') {
    await tx`
      UPDATE files SET moderation_status = 'approved',
             rights = jsonb_set(rights, '{model_release}', ${JSON.stringify({ present: false })}::jsonb)
       WHERE id = (SELECT file_id FROM library_assets WHERE id = ${assetId})`;
    await tx`UPDATE library_assets SET checklist = ${JSON.stringify(CHECKLIST)}::jsonb WHERE id = ${assetId}`;
  }
  if (to === 'published') {
    const [a] = await tx<
      {
        file_id: string;
        category_id: string;
        title: string;
        summary: string | null;
        studio_design_id: string | null;
        licence_id: string;
        agreement_ref: string | null;
      }[]
    >`
      SELECT a.file_id, a.category_id, a.title, a.summary, a.studio_design_id, a.licence_id, s.agreement_ref
        FROM library_assets a JOIN content_sources s ON s.id = a.source_id WHERE a.id = ${assetId}`;
    const attribution = {
      creator: 'Tatva Environment',
      licence_id: a!.licence_id,
      source_ref: key,
      consent_ref: a!.agreement_ref,
      label: 'ai_concept',
    };
    let designId = a!.studio_design_id;
    if (designId === null) {
      const [d] = await tx<{ id: string }[]>`
        INSERT INTO studio_designs (source_kind, file_id, category_id, title, summary, attribution, is_seed, status, published_at)
        VALUES ('licensed', ${a!.file_id}, ${a!.category_id}, ${a!.title}, ${a!.summary},
                ${JSON.stringify(attribution)}::jsonb, false, 'published', now())
        RETURNING id`;
      designId = d!.id;
    } else {
      await tx`UPDATE studio_designs SET status = 'published', published_at = now(), attribution = ${JSON.stringify(attribution)}::jsonb WHERE id = ${designId}`;
    }
    await tx`UPDATE studio_designs SET search_text = studio_search_text(id) WHERE id = ${designId}`;
    await tx`UPDATE library_assets SET studio_design_id = ${designId}, published_at = now() WHERE id = ${assetId}`;
  }
  await tx`UPDATE library_assets SET status = ${to}::library_asset_status WHERE id = ${assetId}`;
  await trail(tx, assetId, from, to, REASON(`${from} to ${to}`));
}

/** The source and licence, made once and found again by name and attribution text. */
async function sourceAndLicence(
  tx: TransactionSql,
): Promise<{ sourceId: string; licenceId: string; created: Date; reviewDue: Date }> {
  const [src] = await tx<{ id: string }[]>`
    SELECT id FROM content_sources WHERE channel = 'tatva_editorial' AND name = ${AI_SOURCE_NAME} ORDER BY created_at LIMIT 1`;
  const sourceId =
    src?.id ??
    (
      await tx<{ id: string }[]>`
        INSERT INTO content_sources (channel, name, agreement_ref, notes)
        VALUES ('tatva_editorial', ${AI_SOURCE_NAME}, ${AGREEMENT},
                'Images Tatva generated with AI from its own text briefs. Shown only with the Made with Tatva AI label (D-AIC-01).')
        RETURNING id`
    )[0]!.id;
  const [lic] = await tx<{ id: string; created_at: Date; review_due_at: Date }[]>`
    SELECT id, created_at, review_due_at FROM content_licences
     WHERE source_id = ${sourceId} AND licence_type = 'tatva-commission' AND attribution_text = ${AI_ATTRIBUTION}
       AND NOT hotlink_only AND (expires_at IS NULL OR expires_at > now()) AND review_due_at > now()
     ORDER BY created_at LIMIT 1`;
  const licence =
    lic ??
    (
      await tx<{ id: string; created_at: Date; review_due_at: Date }[]>`
        INSERT INTO content_licences (source_id, licence_type, rights_holder, allowed_display, allowed_commercial,
                                      allowed_edit, allowed_ai_features, allowed_ai_training, attribution_required,
                                      attribution_text, review_due_at)
        VALUES (${sourceId}, 'tatva-commission', 'Tatva Environment', true, true, true, false, false, true,
                ${AI_ATTRIBUTION}, now() + interval '365 days')
        RETURNING id, created_at, review_due_at`
    )[0]!;
  return {
    sourceId,
    licenceId: licence.id,
    created: licence.created_at,
    reviewDue: licence.review_due_at,
  };
}

export async function runAiCatalogue(
  sql: Sql,
  storage: Storage,
  dir: string,
  opts: GuardOptions & { env?: Env } = {},
): Promise<AiCatalogueResult> {
  assertAiCatalogueEnvironment(opts.env ?? process.env, opts);
  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as {
    items: AiCatalogueItem[];
  };
  const result: AiCatalogueResult = { published: 0, skipped: 0, collections: 0, items: [] };

  for (const item of manifest.items) {
    const [existing] = await sql<
      { id: string; status: LibraryStatusName; studio_design_id: string | null }[]
    >`
      SELECT a.id, a.status::text AS status, a.studio_design_id FROM library_assets a
        JOIN content_sources s ON s.id = a.source_id
       WHERE a.provider_asset_id = ${item.key} AND s.name = ${AI_SOURCE_NAME}`;
    if (existing?.status === 'published') {
      result.skipped++;
      result.items.push({
        key: item.key,
        assetId: existing.id,
        designId: existing.studio_design_id,
      });
      continue;
    }
    let file: {
      id: string;
      photo: Awaited<ReturnType<typeof encodePhoto>>;
      variants: Record<string, string>;
    } | null = null;
    if (!existing) {
      const photo = await encodePhoto(readFileSync(join(dir, item.file)));
      const id = randomUUID();
      const variants: Partial<Record<Variant, string>> = {};
      for (const v of VARIANTS) {
        variants[v] = keys.variant(id, v);
        await storage.write(variants[v], photo.rungs[v].bytes, contentType(v));
      }
      file = { id, photo, variants };
    }
    const done = await sql.begin(async (tx) => {
      let assetId: string;
      if (existing) {
        assetId = existing.id;
        await tx`SELECT id FROM library_assets WHERE id = ${assetId} FOR UPDATE`;
      } else {
        const { sourceId, licenceId, created, reviewDue } = await sourceAndLicence(tx);
        const rights = RightsRecord.parse({
          licence_id: 'tatva-commission',
          licence_record_id: licenceId,
          source_id: item.key,
          author: 'Tatva Environment',
          attribution_text: AI_ATTRIBUTION,
          pulled_at: new Date(created).toISOString(),
          review_due_at: new Date(reviewDue).toISOString(),
          allowed_ai_features: false,
          allowed_ai_training: false,
          hotlink_only: false,
          model_release: { present: false },
        });
        const f = file!;
        await tx`
          INSERT INTO files (id, owner_user_id, purpose, visibility, storage_key, mime, sniffed_mime, size_bytes, width,
                             height, sha256, variants, variants_meta, scan_status, moderation_status, exif_stripped,
                             upload_completed_at, source_kind, rights)
          VALUES (${f.id}, ${LIBRARY_HOLDER_USER_ID}, 'library_asset', 'private', ${f.variants.original!}, 'image/jpeg',
                  'image/jpeg', ${f.photo.rungs.original.bytes.length}, ${f.photo.width}, ${f.photo.height}, ${f.photo.sha256},
                  ${JSON.stringify(f.variants)}::jsonb, ${JSON.stringify(sizesOf(f.photo.rungs))}::jsonb, 'clean', 'pending',
                  true, now(), 'tatva_owned', ${JSON.stringify(rights)}::jsonb)`;
        const [category] = await tx<
          { id: string }[]
        >`SELECT id FROM studio_categories WHERE slug = ${item.category}::citext`;
        if (!category)
          throw new AiCatalogueRefused(`${item.key}: no Studio category ${item.category}`);
        const create = libraryTransition(
          null,
          'licensed',
          {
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
            file: null,
            title: false,
            category: null,
            content_kind_refused: false,
            licensed_content: false,
          },
          'system',
        );
        if (!create.ok)
          throw new AiCatalogueRefused(`${item.key}: create refused: ${create.missing.join(', ')}`);
        const [a] = await tx<{ id: string }[]>`
          INSERT INTO library_assets (status, source_id, licence_id, file_id, provider_asset_id, title, summary, room_type,
                                      category_id, content_kind, quality)
          VALUES ('licensed', ${sourceId}, ${licenceId}, ${f.id}, ${item.key}, ${item.title}, ${item.summary},
                  ${item.room_type}::room_type, ${category.id}, 'ai_concept',
                  ${JSON.stringify({ width: f.photo.width, height: f.photo.height, generator: 'gemini-nano-banana-2.1' })}::jsonb)
          RETURNING id`;
        assetId = a!.id;
        await trail(
          tx,
          assetId,
          null,
          'licensed',
          REASON('create in licensed'),
          'library.asset_create',
        );
      }
      const [now] = await tx<
        { status: LibraryStatusName }[]
      >`SELECT status::text AS status FROM library_assets WHERE id = ${assetId}`;
      const at = PATH.indexOf(now!.status);
      if (at === -1 && now!.status !== 'licensed')
        throw new AiCatalogueRefused(
          `${item.key}: asset is ${now!.status}; the import only walks forward`,
        );
      for (const to of PATH.slice(at + 1)) await step(tx, assetId, item.key, to);
      const [fin] = await tx<
        { studio_design_id: string | null }[]
      >`SELECT studio_design_id FROM library_assets WHERE id = ${assetId}`;
      return { assetId, designId: fin!.studio_design_id };
    });
    result.published++;
    result.items.push({ key: item.key, ...done });
  }

  // One live collection per room, items in manifest order, each flagged made_with_ai.
  const [staff] = await sql<{ id: string }[]>`
    SELECT id FROM staff WHERE role = 'super_admin' ORDER BY created_at LIMIT 1`;
  if (!staff) throw new AiCatalogueRefused('no super_admin staff row to own the collections');
  const bySlug = new Map<string, { meta: AiCatalogueItem['collection']; assetIds: string[] }>();
  for (const item of manifest.items) {
    const r = result.items.find((x) => x.key === item.key)!;
    const g = bySlug.get(item.collection.slug) ?? { meta: item.collection, assetIds: [] };
    g.assetIds.push(r.assetId);
    bySlug.set(item.collection.slug, g);
  }
  for (const [slug, g] of bySlug) {
    await sql.begin(async (tx) => {
      const [node] = g.meta.node_slug
        ? await tx<
            { id: string }[]
          >`SELECT id FROM taxonomy_nodes WHERE slug = ${g.meta.node_slug} ORDER BY created_at LIMIT 1`
        : [];
      const [col] = await tx<{ id: string }[]>`
        INSERT INTO collections (slug, title, dek, kind, primary_node_id, status, published_at, created_by_staff_id)
        VALUES (${slug}, ${g.meta.title}, ${g.meta.dek}, 'editorial', ${node?.id ?? null}, 'live', now(), ${staff.id})
        ON CONFLICT (slug) DO UPDATE SET title = EXCLUDED.title, dek = EXCLUDED.dek
        RETURNING id`;
      let pos = 0;
      for (const assetId of g.assetIds) {
        await tx`
          INSERT INTO collection_items (collection_id, library_asset_id, position, made_with_ai, added_by_staff_id)
          VALUES (${col!.id}, ${assetId}, ${pos++}, true, ${staff.id})
          ON CONFLICT (collection_id, library_asset_id) DO NOTHING`;
      }
    });
    result.collections++;
  }
  return result;
}
