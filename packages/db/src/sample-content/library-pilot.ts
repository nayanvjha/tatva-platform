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
import { contentType, encodePhoto, SAMPLE_PHOTOS_DIR, VARIANTS, type GuardOptions } from './index';

/**
 * The staging library pilot (Track C Part 3, TC3.5; D-TC-56). It makes one Tatva-owned test design
 * so the founder's walk shows the "Tatva editorial" label and the attribution footer without a
 * staff sign-in: the source "Tatva editorial", a `tatva-assignment` licence with the attribution
 * text below, and one library asset over a holder-owned copy of a photo from the repo's own sample
 * set (`sample-content/photos`), walked along the core graph (`libraryTransition`) to `published`
 * as the system actor, with a reason on every move.
 *
 * Guards (every one throws `LibraryPilotRefused` before any read or write):
 * - `APP_ENV` must be `staging` (tests: `APP_ENV=test` with `allowTestDatabase`, as sample content);
 * - `RAILWAY_ENVIRONMENT_NAME` must be `staging`;
 * - `ADMIN_ORIGINS` must name the staging console host and nothing else, and `PUBLIC_WEB_URL`, when
 *   set, must be the staging public host: any other host (production, local, a new environment)
 *   is refused, so the script runs on the staging api service only.
 *
 * It never loads an external image (the bytes are read from the repo), never fetches any URL and
 * prints nothing but counts and row ids: no codes, tokens, keys or signed links. Idempotent by the
 * fixed provider id `staging-pilot-1`: a second run finds the asset and changes nothing; a run cut
 * short carries on from the status it reached. Rollback (TC3-PLAN.md section 11): move the asset to
 * `removed` in the console, which hides its design.
 */

export const PILOT_PROVIDER_ID = 'staging-pilot-1';
export const PILOT_SOURCE_NAME = 'Tatva editorial';
export const PILOT_ATTRIBUTION = 'Photo for Tatva (staging test image)';
export const PILOT_PHOTO = 'balcony-plants-view';
export const PILOT_TITLE = 'Planted balcony, Tatva editorial test';
export const PILOT_SUMMARY =
  "Staging test image for the content library walk, from Tatva's own sample photos. Not a real client's home.";
export const PILOT_CATEGORY = 'balconies';
/** The staging hosts (docs/deploy.md, rebuilt 24 Oct 2026): public and console. */
export const STAGING_PUBLIC_HOST = 'edge-staging-32ac.up.railway.app';
export const STAGING_CONSOLE_HOST = 'edge-admin-staging-990c.up.railway.app';

const CHECKLIST: LibraryChecklist = {
  people_shown: false,
  model_release: false,
  no_watermark: true,
  interior: true,
  not_ai_stock: true,
};
/** The walk after the create, in order. */
const PATH: readonly LibraryStatusName[] = [
  'uploaded',
  'metadata_pending',
  'under_review',
  'approved',
  'published',
];
const REASON = (step: string) => `Staging library pilot (D-TC-56): ${step}`;

export class LibraryPilotRefused extends Error {
  override name = 'LibraryPilotRefused';
}

type Env = Readonly<Record<string, string | undefined>>;

const hostOf = (value: string): string | null => {
  try {
    return new URL(value.trim()).host.toLowerCase();
  } catch {
    return null;
  }
};

/**
 * Throws unless this process runs on the staging api service (or an explicit test run against a
 * temp database). Reads only the variables named; never prints their values except host names.
 */
export function assertPilotEnvironment(env: Env, opts: GuardOptions = {}): void {
  const appEnv = env.APP_ENV;
  if (opts.allowTestDatabase === true && appEnv === 'test') return;
  if (appEnv !== 'staging') {
    throw new LibraryPilotRefused(
      `the library pilot runs only on staging (APP_ENV is ${JSON.stringify(appEnv ?? null)})`,
    );
  }
  const railway = env.RAILWAY_ENVIRONMENT_NAME;
  if (railway !== 'staging') {
    throw new LibraryPilotRefused(
      `the library pilot runs only in the Railway staging environment (RAILWAY_ENVIRONMENT_NAME is ${JSON.stringify(railway ?? null)})`,
    );
  }
  const consoles = (env.ADMIN_ORIGINS ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter((o) => o.length > 0)
    .map(hostOf);
  if (consoles.length === 0 || consoles.some((h) => h !== STAGING_CONSOLE_HOST)) {
    throw new LibraryPilotRefused(
      `the library pilot refuses every host but staging (console hosts: ${consoles.map((h) => h ?? 'unreadable').join(', ') || 'none'})`,
    );
  }
  if (env.PUBLIC_WEB_URL !== undefined && env.PUBLIC_WEB_URL.trim() !== '') {
    const web = hostOf(env.PUBLIC_WEB_URL);
    if (web !== STAGING_PUBLIC_HOST) {
      throw new LibraryPilotRefused(
        `the library pilot refuses every host but staging (public host: ${web ?? 'unreadable'})`,
      );
    }
  }
}

export interface PilotResult {
  /** True when this run made the asset; false when it already existed. */
  created: boolean;
  assetId: string;
  designId: string | null;
  status: LibraryStatusName;
  /** The moves this run made, in order. */
  moves: LibraryStatusName[];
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

/** The graph facts, read the way the API and the worker read them (asset already locked). */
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
           (SELECT (value ->> 'enabled')::boolean FROM settings
             WHERE key = 'features.licensed_content') AS licensed_content,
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
      content_kind_refused: row.content_kind === 'ai_concept',
      checklist: CHECKLIST,
      duplicate: Boolean(row.duplicate),
      licensed_content: Boolean(row.licensed_content),
    },
  };
}

/** The library event, the system audit row and (for a move) the server event, as the API writes them. */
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
            ${JSON.stringify({ status: from })}::jsonb, ${JSON.stringify({ status: to })}::jsonb,
            ${reason})`;
  if (from === null) return;
  const props = SERVER_EVENT_PROPS.library_asset_transitioned.parse({
    asset_id: assetId,
    from_status: from,
    to_status: to,
  });
  await tx`
    INSERT INTO analytics_events (event_id, name, schema_version, source, actor_type, entity_id,
                                  props, occurred_at, forward_state)
    VALUES (gen_random_uuid(), 'library_asset_transitioned',
            ${EVENT_SCHEMA_VERSION.library_asset_transitioned}, 'server', 'system', ${assetId},
            ${JSON.stringify(props)}::jsonb, now(), 'never')`;
}

/** One move along the graph as the system actor; throws with the missing list on a refusal. */
async function step(tx: TransactionSql, assetId: string, to: LibraryStatusName): Promise<void> {
  const { status: from, facts } = await factsOf(tx, assetId);
  const verdict = libraryTransition(from, to, facts, 'system');
  if (!verdict.ok) {
    throw new LibraryPilotRefused(
      `the graph refused ${from} to ${to}: ${verdict.missing.join(', ')}`,
    );
  }
  if (to === 'approved') {
    await tx`
      UPDATE files SET moderation_status = 'approved',
             rights = jsonb_set(rights, '{model_release}', ${JSON.stringify({ present: CHECKLIST.model_release })}::jsonb)
       WHERE id = (SELECT file_id FROM library_assets WHERE id = ${assetId})`;
    await tx`
      UPDATE library_assets SET checklist = ${JSON.stringify(CHECKLIST)}::jsonb WHERE id = ${assetId}`;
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
        rights_holder: string;
        agreement_ref: string | null;
        evidence_file_id: string | null;
      }[]
    >`
      SELECT a.file_id, a.category_id, a.title, a.summary, a.studio_design_id, a.licence_id,
             l.rights_holder, s.agreement_ref, l.evidence_file_id
        FROM library_assets a
        JOIN content_licences l ON l.id = a.licence_id
        JOIN content_sources s ON s.id = a.source_id
       WHERE a.id = ${assetId}`;
    const attribution = {
      creator: a!.rights_holder,
      licence_id: a!.licence_id,
      source_ref: PILOT_PROVIDER_ID,
      consent_ref: a!.evidence_file_id ?? a!.agreement_ref,
      label: 'tatva_editorial',
    };
    let designId = a!.studio_design_id;
    if (designId === null) {
      const [d] = await tx<{ id: string }[]>`
        INSERT INTO studio_designs (source_kind, file_id, category_id, title, summary, attribution,
                                    is_seed, status, published_at)
        VALUES ('licensed', ${a!.file_id}, ${a!.category_id}, ${a!.title}, ${a!.summary},
                ${JSON.stringify(attribution)}::jsonb, true, 'published', now())
        RETURNING id`;
      designId = d!.id;
    } else {
      await tx`
        UPDATE studio_designs SET status = 'published', published_at = now(),
               attribution = ${JSON.stringify(attribution)}::jsonb
         WHERE id = ${designId}`;
    }
    await tx`UPDATE studio_designs SET search_text = studio_search_text(id) WHERE id = ${designId}`;
    await tx`
      UPDATE library_assets SET studio_design_id = ${designId}, published_at = now()
       WHERE id = ${assetId}`;
  }
  await tx`UPDATE library_assets SET status = ${to}::library_asset_status WHERE id = ${assetId}`;
  await trail(tx, assetId, from, to, REASON(`${from} to ${to}`));
}

/**
 * Runs the pilot: the source, the licence, the holder-owned file and the asset, then the walk to
 * `published`. One transaction for the rows; the photo's derivatives are written to the private
 * bucket first (only when the asset does not exist yet).
 */
export async function runLibraryPilot(
  sql: Sql,
  storage: Storage,
  opts: GuardOptions & { env?: Env; photosDir?: string } = {},
): Promise<PilotResult> {
  assertPilotEnvironment(opts.env ?? process.env, opts);

  const [existing] = await sql<{ id: string; status: LibraryStatusName }[]>`
    SELECT a.id, a.status::text AS status FROM library_assets a
      JOIN content_sources s ON s.id = a.source_id
     WHERE a.provider_asset_id = ${PILOT_PROVIDER_ID} AND s.channel = 'tatva_editorial'
       AND s.name = ${PILOT_SOURCE_NAME}`;

  // The photo is encoded and stored only when there is no asset yet, so a repeat run is cheap.
  let file: {
    id: string;
    photo: Awaited<ReturnType<typeof encodePhoto>>;
    variants: Record<string, string>;
  } | null = null;
  if (!existing) {
    const bytes = readFileSync(join(opts.photosDir ?? SAMPLE_PHOTOS_DIR, `${PILOT_PHOTO}.jpg`));
    const photo = await encodePhoto(bytes);
    const id = randomUUID();
    const variants: Partial<Record<Variant, string>> = {};
    for (const v of VARIANTS) {
      variants[v] = keys.variant(id, v);
      await storage.write(variants[v], photo.rungs[v].bytes, contentType(v));
    }
    file = { id, photo, variants: variants };
  }

  return sql.begin(async (tx) => {
    let assetId: string;
    let created = false;
    const moves: LibraryStatusName[] = [];
    if (existing) {
      assetId = existing.id;
      await tx`SELECT id FROM library_assets WHERE id = ${assetId} FOR UPDATE`;
    } else {
      const [src] = await tx<{ id: string }[]>`
        SELECT id FROM content_sources
         WHERE channel = 'tatva_editorial' AND name = ${PILOT_SOURCE_NAME}
         ORDER BY created_at LIMIT 1`;
      const sourceId =
        src?.id ??
        (
          await tx<{ id: string }[]>`
            INSERT INTO content_sources (channel, name, agreement_ref, notes)
            VALUES ('tatva_editorial', ${PILOT_SOURCE_NAME}, 'Tatva staging pilot (own photos)',
                    'Made by the staging library pilot (D-TC-56).')
            RETURNING id`
        )[0]!.id;
      const [lic] = await tx<{ id: string }[]>`
        SELECT id FROM content_licences
         WHERE source_id = ${sourceId} AND licence_type = 'tatva-assignment'
           AND attribution_text = ${PILOT_ATTRIBUTION} AND NOT hotlink_only
           AND (expires_at IS NULL OR expires_at > now()) AND review_due_at > now()
         ORDER BY created_at LIMIT 1`;
      const licence =
        lic ??
        (
          await tx<{ id: string }[]>`
            INSERT INTO content_licences (source_id, licence_type, rights_holder, allowed_display,
                                          allowed_commercial, allowed_edit, attribution_required,
                                          attribution_text, review_due_at)
            VALUES (${sourceId}, 'tatva-assignment', 'Tatva Environment', true, true, true, true,
                    ${PILOT_ATTRIBUTION}, now() + interval '365 days')
            RETURNING id`
        )[0]!;
      const [l] = await tx<{ created_at: Date; review_due_at: Date; expires_at: Date | null }[]>`
        SELECT created_at, review_due_at, expires_at FROM content_licences WHERE id = ${licence.id}`;
      // The licence snapshot (D-TC-40), complete for a Tatva-owned file.
      const rights = RightsRecord.parse({
        licence_id: 'tatva-assignment',
        licence_record_id: licence.id,
        source_id: PILOT_PROVIDER_ID,
        author: 'Tatva Environment',
        attribution_text: PILOT_ATTRIBUTION,
        pulled_at: new Date(l!.created_at).toISOString(),
        review_due_at: new Date(l!.review_due_at).toISOString(),
        ...(l!.expires_at ? { expires_at: new Date(l!.expires_at).toISOString() } : {}),
        allowed_ai_features: false,
        allowed_ai_training: false,
        hotlink_only: false,
        model_release: { present: false },
      });
      const f = file!;
      await tx`
        INSERT INTO files (id, owner_user_id, purpose, visibility, storage_key, mime, sniffed_mime,
                           size_bytes, width, height, sha256, variants, variants_meta, scan_status,
                           moderation_status, exif_stripped, upload_completed_at, source_kind, rights)
        VALUES (${f.id}, ${LIBRARY_HOLDER_USER_ID}, 'library_asset', 'private', ${f.variants.original!},
                'image/jpeg', 'image/jpeg', ${f.photo.rungs.original.bytes.length}, ${f.photo.width},
                ${f.photo.height}, ${f.photo.sha256}, ${JSON.stringify(f.variants)}::jsonb,
                ${JSON.stringify(sizesOf(f.photo.rungs))}::jsonb, 'clean', 'pending', true, now(),
                'tatva_owned', ${JSON.stringify(rights)}::jsonb)`;
      const [category] = await tx<{ id: string }[]>`
        SELECT id FROM studio_categories WHERE slug = ${PILOT_CATEGORY}::citext`;
      if (!category) {
        throw new LibraryPilotRefused(`the Studio category ${PILOT_CATEGORY} is not in the seeds`);
      }
      // The create, as staff or J-36 would make it: straight into `licensed` on the licence.
      const createFacts: LibraryFacts = {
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
      };
      const create = libraryTransition(null, 'licensed', createFacts, 'system');
      if (!create.ok) throw new LibraryPilotRefused(`create refused: ${create.missing.join(', ')}`);
      const [a] = await tx<{ id: string }[]>`
        INSERT INTO library_assets (status, source_id, licence_id, file_id, provider_asset_id,
                                    title, summary, room_type, category_id, content_kind, quality)
        VALUES ('licensed', ${sourceId}, ${licence.id}, ${f.id}, ${PILOT_PROVIDER_ID}, ${PILOT_TITLE},
                ${PILOT_SUMMARY}, 'balcony', ${category.id}, 'editorial',
                ${JSON.stringify({ width: f.photo.width, height: f.photo.height, photo: PILOT_PHOTO })}::jsonb)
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
      created = true;
    }

    const [now] = await tx<{ status: LibraryStatusName }[]>`
      SELECT status::text AS status FROM library_assets WHERE id = ${assetId}`;
    if (now!.status !== 'published') {
      const at = PATH.indexOf(now!.status);
      if (at === -1 && now!.status !== 'licensed') {
        // Removed, rejected, expired or taken down: the pilot never brings an asset back.
        throw new LibraryPilotRefused(
          `the pilot asset is ${now!.status}; the pilot only walks it forward to published`,
        );
      }
      for (const to of PATH.slice(at + 1)) {
        await step(tx, assetId, to);
        moves.push(to);
      }
    }
    const [done] = await tx<{ status: LibraryStatusName; studio_design_id: string | null }[]>`
      SELECT status::text AS status, studio_design_id FROM library_assets WHERE id = ${assetId}`;
    return {
      created,
      assetId,
      designId: done!.studio_design_id,
      status: done!.status,
      moves,
    };
  });
}
