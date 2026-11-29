import {
  libraryTransition,
  rightsCompleteness,
  type LibraryFacts,
  type LibraryStatusName,
  type RightsFields,
  type RightsSourceKind,
} from '@tatva/core';
import { EVENT_SCHEMA_VERSION, SERVER_EVENT_PROPS } from '@tatva/contracts';
import type { TransactionSql } from 'postgres';

/**
 * System moves of a library asset from the worker (Track C Part 3, TC3.4; D-TC-42, D-TC-50 to
 * D-TC-54): J-35 expiry, J-34 review, J-12 `uploaded` to `metadata_pending` and J-36 import. The
 * graph is the one pure function in `@tatva/core`; the facts are read here the way the API's
 * `LibraryAssetsService` reads them, in the caller's transaction. A move writes, in that
 * transaction: the asset, the design hidden when leaving `published`, one `library_asset_events`
 * row, one system `audit_log` row and the `library_asset_transitioned` server event (never
 * forwarded, as the API writes it). A create writes the event and audit row only, as the API does.
 */

interface FactsRow {
  status: LibraryStatusName;
  source_id: string | null;
  licence_id: string | null;
  content_kind: string;
  title: string | null;
  studio_design_id: string | null;
  duplicate: boolean;
  l_id: string | null;
  hotlink_only: boolean | null;
  allowed_display: boolean | null;
  allowed_commercial: boolean | null;
  l_started: boolean | null;
  l_expired: boolean | null;
  l_evidence: boolean | null;
  attribution_text: string | null;
  l_review_due: boolean | null;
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

export interface LibraryAssetState {
  status: LibraryStatusName;
  studioDesignId: string | null;
  facts: LibraryFacts;
}

/** The minimum long edge for a content kind (`library.min_long_edge`, CP-18, PROPOSED values). */
export function minLongEdge(
  setting: { feed?: number; editorial?: number } | null | undefined,
  contentKind: string,
): number {
  const feed = setting?.feed ?? 1200;
  const editorial = setting?.editorial ?? 1600;
  return contentKind === 'editorial' ? editorial : feed;
}

/** The asset's status and every graph fact, with the asset row locked. Null when unknown. */
export async function readLibraryState(
  tx: TransactionSql,
  assetId: string,
): Promise<LibraryAssetState | null> {
  const [locked] = await tx<{ id: string }[]>`
    SELECT id FROM library_assets WHERE id = ${assetId} FOR UPDATE`;
  if (!locked) return null;
  const [r] = await tx<FactsRow[]>`
    SELECT a.status::text AS status, a.source_id, a.licence_id, a.content_kind, a.title,
           a.studio_design_id, (a.quality ? 'duplicate_of') AS duplicate,
           l.id AS l_id, l.hotlink_only, l.allowed_display, l.allowed_commercial,
           l.starts_at <= now() AS l_started,
           (l.expires_at IS NOT NULL AND l.expires_at <= now()) AS l_expired,
           (l.evidence_file_id IS NOT NULL OR s.agreement_ref IS NOT NULL) AS l_evidence,
           l.attribution_text, l.review_due_at <= now() AS l_review_due,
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
  const need = minLongEdge(row.min_edge, row.content_kind);
  const long = row.width !== null && row.height !== null ? Math.max(row.width, row.height) : null;
  const facts: LibraryFacts = {
    source: row.source_id !== null,
    licence:
      row.l_id === null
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
    content_kind_refused:
      row.content_kind === 'ai_concept' && row.file_source_kind !== 'tatva_owned',
    tatva_ai_concept: row.content_kind === 'ai_concept' && row.file_source_kind === 'tatva_owned',
    duplicate: Boolean(row.duplicate),
    licensed_content: Boolean(row.licensed_content),
    relinked_or_review_due: Boolean(row.l_review_due),
  };
  return { status: row.status, studioDesignId: row.studio_design_id, facts };
}

export type MoveResult = { ok: true; from: LibraryStatusName } | { ok: false; missing: string[] };

/**
 * One system move inside the caller's transaction. Refused moves change nothing and say why; the
 * caller decides whether a refusal matters (J-12 leaves a too-small file in `uploaded`).
 */
export async function systemLibraryMove(
  tx: TransactionSql,
  assetId: string,
  to: LibraryStatusName,
  reason: string,
  options: { action?: string; details?: Record<string, unknown> } = {},
): Promise<MoveResult> {
  const state = await readLibraryState(tx, assetId);
  if (!state) return { ok: false, missing: ['asset'] };
  const from = state.status;
  const verdict = libraryTransition(from, to, state.facts, 'system');
  if (!verdict.ok) return verdict;
  if (from === 'published' && state.studioDesignId) {
    // Any move away from published hides the design in the same transaction (D-TC-50).
    await tx`UPDATE studio_designs SET status = 'hidden' WHERE id = ${state.studioDesignId}`;
  }
  await tx`UPDATE library_assets SET status = ${to}::library_asset_status WHERE id = ${assetId}`;
  await writeLibraryTrail(tx, assetId, from, to, reason, {
    action: options.action,
    details: options.details,
  });
  return { ok: true, from };
}

/** The event, the system audit row and the server event of one move (or a create, `from` null). */
export async function writeLibraryTrail(
  tx: TransactionSql,
  assetId: string,
  from: LibraryStatusName | null,
  to: LibraryStatusName,
  reason: string,
  options: { action?: string; details?: Record<string, unknown> } = {},
): Promise<void> {
  const details = options.details ?? null;
  await tx`
    INSERT INTO library_asset_events (asset_id, from_status, to_status, actor_type, reason, details)
    VALUES (${assetId}, ${from}::library_asset_status, ${to}::library_asset_status, 'system',
            ${reason}, ${details === null ? null : JSON.stringify(details)}::jsonb)`;
  await tx`
    INSERT INTO audit_log (actor_type, action, entity_type, entity_id, before, after, reason)
    VALUES ('system', ${options.action ?? 'library.transition'}, 'library_asset', ${assetId},
            ${JSON.stringify({ status: from })}::jsonb, ${JSON.stringify({ status: to })}::jsonb,
            ${reason})`;
  // A create has no `from`; as in the API, only a move between two statuses is a server event.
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
