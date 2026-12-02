import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  AI_EVALUATION_PURPOSE,
  CreateRevisionReason,
  PREFERENCE_PAIR_CONSENT_VERSION,
  REVISION_REASON_CONSENT_VERSION,
  type DesignRevisionView,
  type RevisionObjectKind,
} from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import { FeatureFlagsService } from '../settings/feature-flags.service';

type Sql = DbHandle['sql'];

interface RevisionRow {
  id: string;
  object_kind: RevisionObjectKind;
  object_id: string;
  from_version: number | null;
  to_version: number;
  reason_code: DesignRevisionView['reason_code'];
  consent_state: DesignRevisionView['consent_state'];
  created_at: Date | string;
}

const iso = (d: Date | string) => (d instanceof Date ? d : new Date(d)).toISOString();

export function toRevisionView(r: RevisionRow): DesignRevisionView {
  return {
    id: r.id,
    object_kind: r.object_kind,
    object_id: r.object_id,
    from_version: r.from_version,
    to_version: r.to_version,
    reason_code: r.reason_code,
    consent_state: r.consent_state,
    created_at: iso(r.created_at),
  };
}

/** A revision is version 2 or later; a number past any real version answers 404, not a DB error. */
export function revisionNumberOk(n: number): boolean {
  return Number.isSafeInteger(n) && n >= 2 && n <= 1_000_000;
}

/**
 * Whether a member's account consent covers evaluation: their newest `consents` row naming the
 * `ai_evaluation` purpose must be a grant. Pure, so the rule is unit tested without a database.
 */
export function evaluationConsentGranted(
  rows: readonly { action: string; purposes: readonly string[] }[],
): boolean {
  const newest = rows.find((r) => r.purposes.includes(AI_EVALUATION_PURPOSE));
  return newest?.action === 'given';
}

/**
 * The rejected side of each pair for a keep: every other output of the same run that made a
 * picture. Pure, so the pairing is unit tested without a database.
 */
export function pairsForKeep(
  chosenId: string,
  outputs: readonly { id: string; file_id: string | null }[],
): { chosen: string; rejected: string }[] {
  return outputs
    .filter((o) => o.id !== chosenId && o.file_id !== null)
    .map((o) => ({ chosen: chosenId, rejected: o.id }));
}

/**
 * AI3-12 dataset signals (42/03 sections 2.4 and 5). Every write is behind
 * `features.dataset_signals` and needs consent:
 * - a revision reason is one tap by a professional on a version they saved themselves (the tap is
 *   the consent for that answer; only the code is kept);
 * - a preference pair is written inside the workspace keep only while the member's account consent
 *   for `ai_evaluation` is a grant, and it never fails the keep.
 * Owner checks answer 404 before the body is read, as the neighbouring workspace routes do.
 */
@Injectable()
export class DatasetSignalsService {
  private readonly log = new Logger(DatasetSignalsService.name);

  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly features: FeatureFlagsService,
  ) {}

  /** `POST /design/projects/:id/versions/:version/revision-reason`. */
  async designRevision(
    actor: UserActor,
    projectId: string,
    version: number,
    body: unknown,
  ): Promise<{ view: DesignRevisionView; created: boolean }> {
    await this.features.assertOn('dataset_signals');
    if (!revisionNumberOk(version)) throw new ApiError('NOT_FOUND');
    const [row] = await this.db.sql<{ version: number }[]>`
      SELECT v.version FROM design_projects p
        JOIN design_versions v ON v.project_id = p.id
       WHERE p.id = ${projectId} AND p.owner_user_id = ${actor.userId} AND p.deleted_at IS NULL
         AND v.version = ${version} AND v.version >= 2 AND v.created_by = ${actor.userId}`;
    if (!row) throw new ApiError('NOT_FOUND');
    return this.record(actor, 'design', projectId, version, body);
  }

  /** `POST /canvas/documents/:id/versions/:n/revision-reason`: only a version the caller saved. */
  async canvasRevision(
    actor: UserActor,
    documentId: string,
    number: number,
    body: unknown,
  ): Promise<{ view: DesignRevisionView; created: boolean }> {
    await this.features.assertOn('dataset_signals');
    if (!revisionNumberOk(number)) throw new ApiError('NOT_FOUND');
    const [row] = await this.db.sql<{ number: number }[]>`
      SELECT v.number FROM canvas_versions v
        JOIN canvas_documents d ON d.id = v.document_id AND d.deleted_at IS NULL
       WHERE v.document_id = ${documentId} AND v.number = ${number} AND v.number >= 2
         AND v.made_by = ${actor.userId}`;
    if (!row) throw new ApiError('NOT_FOUND');
    return this.record(actor, 'canvas', documentId, number, body);
  }

  private async record(
    actor: UserActor,
    kind: RevisionObjectKind,
    objectId: string,
    version: number,
    body: unknown,
  ): Promise<{ view: DesignRevisionView; created: boolean }> {
    // Only professionals are asked why (42/03 section 2.4: the professional-process signal).
    if (actor.activeRole !== 'professional') throw new ApiError('FORBIDDEN');
    const parsed = CreateRevisionReason.safeParse(body);
    if (!parsed.success) throw new ApiError('VALIDATION_FAILED');
    const [inserted] = await this.db.sql<RevisionRow[]>`
      INSERT INTO design_revisions (object_kind, object_id, from_version, to_version, actor_id,
                                    actor_role, reason_code, consent_basis, consent_version)
      VALUES (${kind}, ${objectId}, ${version - 1}, ${version}, ${actor.userId}, 'professional',
              ${parsed.data.reason_code}, 'item_tap', ${REVISION_REASON_CONSENT_VERSION})
      ON CONFLICT (object_kind, object_id, to_version, actor_id) DO NOTHING
      RETURNING id, object_kind, object_id, from_version, to_version, reason_code, consent_state,
                created_at`;
    if (inserted) return { view: toRevisionView(inserted), created: true };
    // The first tap stands: a second tap answers the kept reason.
    const [kept] = await this.db.sql<RevisionRow[]>`
      SELECT id, object_kind, object_id, from_version, to_version, reason_code, consent_state,
             created_at
        FROM design_revisions
       WHERE object_kind = ${kind} AND object_id = ${objectId} AND to_version = ${version}
         AND actor_id = ${actor.userId}`;
    if (!kept) throw new ApiError('NOT_FOUND');
    return { view: toRevisionView(kept), created: false };
  }

  /**
   * Called after a workspace keep has committed. Writes one pair per other output of the run while
   * the flag is on and the member's evaluation consent is a grant. Best effort: any failure is
   * logged (without ids of the person) and the keep still answers 200.
   */
  async pairsOnKeep(actor: UserActor, projectId: string, outputId: string): Promise<number> {
    try {
      if (!(await this.features.isOn('dataset_signals'))) return 0;
      if (!(await this.consentGranted(this.db.sql, actor.userId))) return 0;
      const outputs = await this.db.sql<{ id: string; file_id: string | null }[]>`
        SELECT o.id, o.file_id FROM ai_run_outputs o
         WHERE o.run_id = (SELECT run_id FROM ai_run_outputs WHERE id = ${outputId})`;
      const pairs = pairsForKeep(outputId, outputs);
      let written = 0;
      for (const p of pairs) {
        const rows = await this.db.sql`
          INSERT INTO ai_preference_pairs (owner_id, project_id, chosen_output_id, rejected_output_id,
                                           consent_version)
          VALUES (${actor.userId}, ${projectId}, ${p.chosen}, ${p.rejected},
                  ${PREFERENCE_PAIR_CONSENT_VERSION})
          ON CONFLICT (chosen_output_id, rejected_output_id) DO NOTHING
          RETURNING id`;
        written += rows.length;
      }
      return written;
    } catch (e) {
      this.log.warn(`preference pairs not written: ${(e as Error).name}`);
      return 0;
    }
  }

  private async consentGranted(sql: Sql, userId: string): Promise<boolean> {
    const rows = await sql<{ action: string; purposes: string[] }[]>`
      SELECT action::text AS action, purposes FROM consents
       WHERE user_id = ${userId} AND ${AI_EVALUATION_PURPOSE} = ANY (purposes)
       ORDER BY created_at DESC, id DESC LIMIT 1`;
    return evaluationConsentGranted(rows);
  }
}
