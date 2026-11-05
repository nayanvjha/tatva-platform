import { createHash, randomUUID } from 'node:crypto';
import { LIBRARY_IMPORT_LICENCES, RightsRecord, type LibraryImportRefusal } from '@tatva/contracts';
import { LIBRARY_HOLDER_USER_ID } from '@tatva/db';
import { keys, sniffImage, type LibraryImportData, type Storage } from '@tatva/storage';
import type { Sql } from 'postgres';
import { systemLibraryMove, writeLibraryTrail } from './library-moves';

/**
 * J-36 library import (Track C Part 3, TC3.4; D-TC-51), on demand from
 * `POST /admin/studio/library/import` (super admin), one attempt, on the maintenance queue.
 *
 * It refuses, in this order, before any provider is asked anything: production (`APP_ENV`,
 * `RAILWAY_ENVIRONMENT_NAME` or `NODE_ENV`, as the licence dry run); `features.licensed_content`
 * off; a source that is unknown, not a licensed provider or not active; a never-list name; a
 * licence that is unknown, of another source, hotlink-only, without display or commercial use,
 * expired or not started, or of a type outside the dry-run allowlist without the Tatva licences; no
 * adapter for the source; and the hourly pace (`limits.rate.library_import_per_hour`). Then, up to
 * the cap (`library.import.max_per_run`, or the smaller cap asked), each item becomes a holder-owned
 * `library_asset` file (source kind `licensed`, the licence snapshot as its rights record) and a
 * `library_assets` row created in `licensed` and moved to `uploaded`, with its provenance; J-12 is
 * queued. A provider id already known for the source, or seen twice in the run, is skipped as a
 * duplicate; a sha256 match with a library or portfolio file, or removed content, is stored with
 * `quality.duplicate_of`, so staff decide. Nothing is ever published by the job.
 *
 * Only `FixtureProvider` exists in this Part: no real provider adapter, no provider key, no network.
 * The item's page URL is stored as text and never fetched.
 */
/** One search hit from a provider. `fetch` returns the image bytes (a fixture's own buffer here). */
export interface ProviderItem {
  provider_asset_id: string;
  /** The provider's page for the image: provenance only, stored as text, never fetched. */
  page_url: string;
  author: string;
  /** The licence name the provider states; must equal the licence row's type. */
  licence_name: string;
  width: number;
  height: number;
  fetch(): Promise<Buffer>;
}

/** A provider adapter. A real one would call the provider's API; none exists in this Part. */
export interface LibraryProvider {
  readonly name: string;
  search(query: string, page: number): Promise<ProviderItem[]>;
}

/** The only adapter in this Part: answers from items it was given; never opens a connection. */
export class FixtureProvider implements LibraryProvider {
  readonly calls: { query: string; page: number }[] = [];

  constructor(
    readonly name: string,
    private readonly items: ProviderItem[],
    private readonly pageSize = 50,
  ) {}

  search(query: string, page: number): Promise<ProviderItem[]> {
    this.calls.push({ query, page });
    const start = (page - 1) * this.pageSize;
    return Promise.resolve(this.items.slice(start, start + this.pageSize));
  }
}

/** Adapters by source name, compared without case. Empty in the deployed worker (D-TC-51). */
export type ProviderRegistry = ReadonlyMap<string, LibraryProvider>;

export interface LibraryImportDeps {
  sql: Sql;
  storage: Pick<Storage, 'write'>;
  providers: ProviderRegistry;
  env: { APP_ENV?: string; NODE_ENV?: string; RAILWAY_ENVIRONMENT_NAME?: string };
  /** Queues J-12 for a stored file. */
  enqueueProcess: (fileId: string) => Promise<void>;
  log?: { info: (o: object, m: string) => void; warn: (o: object, m: string) => void };
}

export interface LibraryImportResult {
  run_id: string;
  refused?: LibraryImportRefusal;
  stored: number;
  duplicates: number;
  skipped: number;
  failed: number;
}

const NEVER_LIST = /(pinterest|instagram|houzz)/i;
const MAX_BYTES = 15_728_640;
const MAX_PAGES = 5;

/** Production by any of the environment names the platform uses (`licence-dry-run.mjs`). */
export function isProduction(env: LibraryImportDeps['env']): boolean {
  return [
    env.APP_ENV,
    env.RAILWAY_ENVIRONMENT_NAME,
    env.NODE_ENV === 'production' ? 'production' : '',
  ]
    .map((v) => String(v ?? '').toLowerCase())
    .includes('production');
}

interface SourceRow {
  id: string;
  channel: string;
  name: string;
  status: string;
}
interface LicenceRow {
  id: string;
  source_id: string;
  licence_type: string;
  rights_holder: string;
  creator_name: string | null;
  attribution_text: string | null;
  hotlink_only: boolean;
  allowed_display: boolean;
  allowed_commercial: boolean;
  allowed_ai_features: boolean;
  allowed_ai_training: boolean;
  started: boolean;
  expired: boolean;
  expires_at: Date | null;
  review_due_at: Date;
}

/** The refusal the job would give now, or null when it may run (also read by the API route). */
export async function importRefusal(
  sql: Sql,
  env: LibraryImportDeps['env'],
  providers: ProviderRegistry,
  sourceId: string,
  licenceId: string,
): Promise<{
  refusal: LibraryImportRefusal | null;
  source?: SourceRow;
  licence?: LicenceRow;
  provider?: LibraryProvider;
}> {
  if (isProduction(env)) return { refusal: 'production' };
  const [flag] = await sql<{ enabled: boolean | null }[]>`
    SELECT (value ->> 'enabled')::boolean AS enabled FROM settings
     WHERE key = 'features.licensed_content'`;
  if (!flag?.enabled) return { refusal: 'licensed_content_off' };
  const [source] = await sql<SourceRow[]>`
    SELECT id, channel::text AS channel, name, status FROM content_sources WHERE id = ${sourceId}`;
  if (!source) return { refusal: 'source_not_found' };
  if (source.channel !== 'licensed_provider') return { refusal: 'source_not_provider' };
  if (source.status !== 'active') return { refusal: 'source_not_active' };
  if (NEVER_LIST.test(source.name)) return { refusal: 'never_list' };
  const [licence] = await sql<LicenceRow[]>`
    SELECT id, source_id, licence_type, rights_holder, creator_name, attribution_text, hotlink_only,
           allowed_display, allowed_commercial, allowed_ai_features, allowed_ai_training,
           starts_at <= now() AS started,
           (expires_at IS NOT NULL AND expires_at <= now()) AS expired, expires_at, review_due_at
      FROM content_licences WHERE id = ${licenceId}`;
  if (!licence) return { refusal: 'licence_not_found' };
  if (licence.source_id !== source.id) return { refusal: 'licence_source_mismatch' };
  if (licence.hotlink_only) return { refusal: 'licence_hotlink_only' };
  if (!licence.allowed_display) return { refusal: 'licence_display_not_allowed' };
  if (!licence.allowed_commercial) return { refusal: 'licence_commercial_not_allowed' };
  if (licence.expired) return { refusal: 'licence_expired' };
  if (!licence.started) return { refusal: 'licence_not_started' };
  if (!(LIBRARY_IMPORT_LICENCES as readonly string[]).includes(licence.licence_type)) {
    return { refusal: 'licence_type_not_allowed' };
  }
  const provider = providers.get(source.name.toLowerCase());
  if (!provider) return { refusal: 'no_adapter' };
  if (NEVER_LIST.test(provider.name)) return { refusal: 'never_list' };
  const [pace] = await sql<{ limit: number | null; ran: number }[]>`
    SELECT (SELECT (value ->> 'library_import_per_hour')::int FROM settings
             WHERE key = 'limits.rate') AS limit,
           (SELECT count(*)::int FROM audit_log
             WHERE action = 'library.import_run' AND created_at > now() - interval '1 hour'
               AND after ->> 'refused' IS NULL) AS ran`;
  if (pace!.ran >= (pace!.limit ?? 1)) return { refusal: 'pace' };
  return { refusal: null, source, licence, provider };
}

export async function runLibraryImport(
  deps: LibraryImportDeps,
  data: LibraryImportData,
): Promise<LibraryImportResult> {
  const { sql } = deps;
  const result: LibraryImportResult = {
    run_id: data.runId,
    stored: 0,
    duplicates: 0,
    skipped: 0,
    failed: 0,
  };
  const check = await importRefusal(sql, deps.env, deps.providers, data.sourceId, data.licenceId);
  if (check.refusal || !check.source || !check.licence || !check.provider) {
    result.refused = check.refusal ?? 'no_adapter';
    await runAudit(sql, data, result);
    return result;
  }
  const { source, licence, provider } = check;
  const [setting] = await sql<{ max: number | null }[]>`
    SELECT (value ->> 'max_per_run')::int AS max FROM settings WHERE key = 'library.import'`;
  const cap = Math.min(data.cap ?? Number.MAX_SAFE_INTEGER, setting?.max ?? 20);
  const seen = new Set<string>();

  outer: for (const query of data.queries) {
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const items = await provider.search(query, page);
      if (items.length === 0) break;
      for (const item of items) {
        if (result.stored >= cap) break outer;
        if (item.licence_name !== licence.licence_type) {
          result.skipped += 1;
          continue;
        }
        if (seen.has(item.provider_asset_id)) {
          result.duplicates += 1;
          continue;
        }
        seen.add(item.provider_asset_id);
        const [known] = await sql<{ one: number }[]>`
          SELECT 1 AS one FROM library_assets
           WHERE source_id = ${source.id} AND provider_asset_id = ${item.provider_asset_id}`;
        if (known) {
          result.duplicates += 1;
          continue;
        }
        try {
          const stored = await storeItem(deps, data, source, licence, item, query);
          if (stored === 'failed') result.failed += 1;
          else {
            result.stored += 1;
            if (stored === 'duplicate') result.duplicates += 1;
          }
        } catch (err) {
          result.failed += 1;
          deps.log?.warn(
            { runId: data.runId, error: err instanceof Error ? err.name : 'unknown' },
            'library import item failed',
          );
        }
      }
    }
  }
  await runAudit(sql, data, result);
  return result;
}

async function storeItem(
  deps: LibraryImportDeps,
  data: LibraryImportData,
  source: SourceRow,
  licence: LicenceRow,
  item: ProviderItem,
  query: string,
): Promise<'stored' | 'duplicate' | 'failed'> {
  const bytes = await item.fetch();
  if (bytes.length === 0 || bytes.length > MAX_BYTES) return 'failed';
  const mime = sniffImage(bytes);
  if (!mime) return 'failed';
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const [dup] = await deps.sql<{ id: string }[]>`
    SELECT id FROM files
     WHERE sha256 = ${sha256} AND deleted_at IS NULL AND purpose IN ('library_asset', 'portfolio')
     ORDER BY created_at LIMIT 1`;
  const [removed] = await deps.sql<{ id: string }[]>`
    SELECT id::text AS id FROM removed_fingerprints WHERE sha256 = ${sha256} LIMIT 1`;
  const duplicateOf = dup?.id ?? (removed ? `removed:${removed.id}` : null);
  const pulledAt = new Date().toISOString();
  const rights = RightsRecord.parse(
    stripUndefined({
      licence_id: licence.licence_type,
      licence_record_id: licence.id,
      source_url: item.page_url,
      source_id: item.provider_asset_id,
      author: item.author,
      attribution_text: licence.attribution_text ?? undefined,
      pulled_at: pulledAt,
      expires_at: licence.expires_at ? new Date(licence.expires_at).toISOString() : undefined,
      review_due_at: new Date(licence.review_due_at).toISOString(),
      allowed_ai_features: licence.allowed_ai_features,
      allowed_ai_training: licence.allowed_ai_training,
      hotlink_only: licence.hotlink_only,
      model_release: { present: false },
    }),
  );
  const fileId = randomUUID();
  const key = keys.incoming(fileId);
  await deps.storage.write(key, bytes, mime);
  const quality = {
    width: item.width,
    height: item.height,
    bytes: bytes.length,
    ...(duplicateOf ? { duplicate_of: duplicateOf } : {}),
    provenance: {
      provider: deps.providers.get(source.name.toLowerCase())?.name ?? source.name,
      query,
      page_url: item.page_url,
      pulled_at: pulledAt,
      run_id: data.runId,
    },
  };
  const moved = await deps.sql.begin(async (tx) => {
    await tx`
      INSERT INTO files (id, owner_user_id, purpose, storage_key, mime, size_bytes, sha256,
                         moderation_status, upload_completed_at, source_kind, rights)
      VALUES (${fileId}, ${LIBRARY_HOLDER_USER_ID}, 'library_asset', ${key}, ${mime}, ${bytes.length},
              ${sha256}, 'pending', now(), 'licensed', ${JSON.stringify(rights)}::jsonb)`;
    const [asset] = await tx<{ id: string }[]>`
      INSERT INTO library_assets (status, source_id, licence_id, file_id, provider_asset_id,
                                  original_creator, quality)
      VALUES ('licensed', ${source.id}, ${licence.id}, ${fileId}, ${item.provider_asset_id},
              ${item.author.slice(0, 200)}, ${JSON.stringify(quality)}::jsonb)
      RETURNING id`;
    const reason = `Imported by J-36 run ${data.runId}`;
    await writeLibraryTrail(tx, asset!.id, null, 'licensed', reason, {
      action: 'library.asset_create',
      details: { provenance: quality.provenance },
    });
    const up = await systemLibraryMove(tx, asset!.id, 'uploaded', reason);
    if (!up.ok) throw new Error(`refused: ${up.missing.join(',')}`);
    return true;
  });
  if (!moved) return 'failed';
  await deps.enqueueProcess(fileId);
  return duplicateOf ? 'duplicate' : 'stored';
}

function stripUndefined(o: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
}

/** One `library.import_run` row per run, refused or not (the pace counts the runs that ran). */
async function runAudit(sql: Sql, data: LibraryImportData, result: LibraryImportResult) {
  const after = result.refused
    ? { run_id: data.runId, refused: result.refused, staff_id: data.staffId }
    : {
        run_id: data.runId,
        stored: result.stored,
        duplicates: result.duplicates,
        skipped: result.skipped,
        failed: result.failed,
        staff_id: data.staffId,
      };
  await sql`
    INSERT INTO audit_log (actor_type, action, entity_type, entity_id, after, reason)
    VALUES ('system', 'library.import_run', 'content_source', ${data.sourceId},
            ${JSON.stringify(after)}::jsonb, ${'Library import run ' + data.runId})`;
}
