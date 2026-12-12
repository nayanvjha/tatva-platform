import { randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  PROJECT_ACTIVITY_PAGE_MAX,
  type ProjectActivityGroup,
  type ProjectActivityItem,
  type ProjectActivityPage,
  type ProjectActivityQuery,
  type ProjectCancelCode,
  type ProjectEventKind,
  type ProjectSide,
} from '@tatva/contracts';
import { type DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import type { UserActor } from '../../common/access/current-user.decorator';
import { decodeCursor, encodeCursor, inputHash } from '../../common/pagination/cursor';
import { ENV, type Env } from '../../config/env';
import { DB } from '../../infra/infra.module';
import { isoSql } from '../discovery/cards';
import { ProjectRecordService } from './project-record.service';
import { homeownerNameOf, proNameOf, type ProjectRow } from './project-record.views';

/**
 * P0.2 activity: one job's history for either of its two people, newest first, read from
 * `project_events`. That table is already the job's event log: append-only for the API, indexed on
 * `(project_id, created_at)`, and written in the same transaction as every project write (estimate
 * sent, accepted, declined; milestone started, submitted, moved, confirmed; snags; handover; close;
 * the deletion job's cancel). So this is a read service only: no new table and no new write path.
 * Every kind and its writer is listed in ACTIVITY.md beside this file.
 *
 * Authorisation is `ProjectRecordService.project` with no seat, exactly as `GET /projects/{id}`:
 * NOT_FOUND while `features.project_record` is off and to anyone who is not the homeowner or the
 * professional of the job; ROLE_REQUIRED when the active role is not the reader's side.
 *
 * Rows are rebuilt from an allowlist per kind (`ALLOWED`), never passed through: free text (reasons,
 * notes), file and approval ids and handover line keys stay out. The professional's draft-estimate
 * work (`project_updated` with a `change` other than `created`) is shown to the professional only,
 * because the homeowner never sees a draft (project-record.views.ts, `side === 'homeowner'`).
 */

/** The parts of a payload a row may show. */
type Part = 'version' | 'fields' | 'milestone' | 'issue' | 'move' | 'dates' | 'cancel_code';

/** Keyed by every kind, so a new enum value fails to compile until it is classified here. */
const ALLOWED: Record<ProjectEventKind, { group: ProjectActivityGroup; parts: readonly Part[] }> = {
  project_proposed: { group: 'estimate', parts: ['version'] },
  estimate_sent: { group: 'estimate', parts: ['version'] },
  estimate_accepted: { group: 'estimate', parts: ['version'] },
  estimate_declined: { group: 'estimate', parts: ['version'] },
  change_sent: { group: 'estimate', parts: ['version'] },
  change_accepted: { group: 'estimate', parts: ['version'] },
  project_cancelled: { group: 'project', parts: ['cancel_code'] },
  project_updated: { group: 'project', parts: ['fields', 'version'] },
  milestone_started: { group: 'milestone', parts: ['milestone'] },
  milestone_submitted: { group: 'milestone', parts: ['milestone'] },
  milestone_confirmed: { group: 'milestone', parts: ['milestone'] },
  milestone_date_moved: { group: 'milestone', parts: ['milestone', 'dates'] },
  evidence_added: { group: 'milestone', parts: ['milestone'] },
  issue_raised: { group: 'issue', parts: ['issue', 'move'] },
  issue_updated: { group: 'issue', parts: ['issue', 'move'] },
  issue_fixed: { group: 'issue', parts: ['issue', 'move'] },
  issue_accepted: { group: 'issue', parts: ['issue', 'move'] },
  issue_reopened: { group: 'issue', parts: ['issue', 'move'] },
  milestone_issue_raised: { group: 'issue', parts: ['milestone', 'issue'] },
  handover_requested: { group: 'handover', parts: ['version', 'move'] },
  handover_line_checked: { group: 'handover', parts: ['move'] },
  handover_withdrawn: { group: 'handover', parts: ['move'] },
  handover_returned: { group: 'handover', parts: ['issue', 'move'] },
  project_closed: { group: 'handover', parts: ['version', 'move'] },
};

/** `project_updated` field names either side sees. */
const SHARED_FIELDS = new Set(['title', 'board', 'design']);
/** `project_updated` changes that are the professional's draft-estimate work. */
const DRAFT_CHANGES = new Set(['estimate_filled_from_plan', 'estimate_recalculated_from_plan']);
const CANCEL_CODES = new Set<string>(['by_homeowner', 'by_professional', 'account_closed']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATUS = /^[a-z_]{1,20}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface ActivityRow {
  id: string;
  kind: string;
  actor_user_id: string | null;
  payload: Record<string, unknown> | null;
  created_at: string;
  /** Full-precision instant for the cursor (rows of one transaction share `created_at`). */
  sort_at: string;
  milestone_title: string | null;
  issue_title: string | null;
}

type People = Pick<
  ProjectRow,
  | 'homeowner_user_id'
  | 'pro_user_id'
  | 'professional_name'
  | 'pro_deleted'
  | 'pro_user_status'
  | 'pro_business_name'
  | 'pro_display_name'
  | 'ho_status'
  | 'ho_name'
>;

const str = (v: unknown, re: RegExp): string | null =>
  typeof v === 'string' && re.test(v) ? v : null;

/** Whether the homeowner may see a `project_updated` row: only shared changes, never draft work. */
function sharedUpdate(p: Record<string, unknown>): boolean {
  return !('change' in p) || p.change === 'created';
}

/**
 * One row as `reader` may see it, or null when the row is not for that side (or is malformed).
 * Pure: unit-tested in project-activity.test.ts.
 */
export function activityItem(
  row: ActivityRow,
  people: People,
  me: string,
  reader: ProjectSide,
): ProjectActivityItem | null {
  const rule = ALLOWED[row.kind as ProjectEventKind];
  if (!rule) return null;
  const p = row.payload && typeof row.payload === 'object' ? row.payload : {};
  const has = (part: Part) => rule.parts.includes(part);

  let fields: string[] = [];
  if (row.kind === 'project_updated') {
    if (reader === 'homeowner' && !sharedUpdate(p)) return null;
    if (p.change === 'created') fields = ['created'];
    else if (typeof p.change === 'string' && DRAFT_CHANGES.has(p.change)) fields = [p.change];
    else if (Array.isArray(p.fields)) {
      fields = p.fields.filter((f): f is string => typeof f === 'string' && SHARED_FIELDS.has(f));
    }
    if (fields.length === 0) return null;
    fields = fields.slice(0, 8);
  }

  const versionKey = row.kind === 'project_updated' ? 'design_version' : 'version';
  const v = p[versionKey];
  const version =
    has('version') && typeof v === 'number' && Number.isInteger(v) && v >= 1 ? v : null;

  const mid = has('milestone') ? str(p.milestone_id, UUID) : null;
  const iid = has('issue') ? str(p.issue_id, UUID) : null;
  const cancel =
    has('cancel_code') && typeof p.cancel_code === 'string' && CANCEL_CODES.has(p.cancel_code)
      ? (p.cancel_code as ProjectCancelCode)
      : null;

  let actor: ProjectActivityItem['actor'] = null;
  if (row.actor_user_id !== null && row.actor_user_id === people.homeowner_user_id) {
    actor = {
      side: 'homeowner',
      display_name: homeownerNameOf(people as ProjectRow).name,
      is_me: row.actor_user_id === me,
    };
  } else if (row.actor_user_id !== null && row.actor_user_id === people.pro_user_id) {
    actor = {
      side: 'professional',
      display_name: proNameOf(people as ProjectRow),
      is_me: row.actor_user_id === me,
    };
  }

  return {
    id: row.id,
    kind: row.kind as ProjectEventKind,
    group: rule.group,
    actor,
    version,
    fields,
    milestone: mid ? { id: mid, title: row.milestone_title } : null,
    issue: iid ? { id: iid, title: row.issue_title } : null,
    from: has('move') ? str(p.from, STATUS) : null,
    to: has('move') ? str(p.to, STATUS) : null,
    from_date: has('dates') ? str(p.from_date, DATE) : null,
    to_date: has('dates') ? str(p.to_date, DATE) : null,
    cancel_code: cancel,
    created_at: row.created_at,
  };
}

@Injectable()
export class ProjectActivityService {
  private readonly cursorKey: Buffer;

  constructor(
    @Inject(DB) private readonly db: DbHandle,
    @Inject(ENV) env: Env,
    private readonly records: ProjectRecordService,
  ) {
    this.cursorKey = env.DISCOVERY_CURSOR_KEY
      ? Buffer.from(env.DISCOVERY_CURSOR_KEY, 'base64')
      : randomBytes(32);
  }

  async list(
    actor: UserActor,
    id: string,
    query: ProjectActivityQuery,
  ): Promise<ProjectActivityPage> {
    await this.records.assertOn();
    const { row, side } = await this.records.project(this.db.db, actor, id);
    const limit = Math.min(query.limit ?? 20, PROJECT_ACTIVITY_PAGE_MAX);
    // A cursor is bound to this job and this side, so it cannot be replayed elsewhere.
    const hash = inputHash({ list: 'project_activity', project: row.id, side });
    const after = query.cursor ? decodeCursor(this.cursorKey, query.cursor, hash) : null;
    const page = after
      ? sql`AND (e.created_at, e.id) < (${after.k[0] as string}::timestamptz, ${after.id}::uuid)`
      : sql``;
    // Mirrors `activityItem`'s homeowner rule in SQL so pages stay full.
    const hidden =
      side === 'homeowner'
        ? sql`AND NOT (e.kind = 'project_updated' AND (e.payload->'change') IS NOT NULL
                       AND e.payload->>'change' IS DISTINCT FROM 'created')`
        : sql``;
    const rows = (await this.db.db.execute(sql`
      SELECT e.id, e.kind::text AS kind, e.actor_user_id, e.payload,
             ${sql.raw(isoSql('e.created_at'))} AS created_at,
             to_char(e.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS sort_at,
             m.title AS milestone_title, i.title AS issue_title
        FROM project_events e
        LEFT JOIN project_milestones m
          ON m.project_id = e.project_id AND m.id::text = e.payload->>'milestone_id'
        LEFT JOIN project_issues i
          ON i.project_id = e.project_id AND i.id::text = e.payload->>'issue_id'
       WHERE e.project_id = ${row.id} ${hidden} ${page}
       ORDER BY e.created_at DESC, e.id DESC
       LIMIT ${limit + 1}`)) as unknown as ActivityRow[];
    const slice = rows.slice(0, limit);
    const last = slice.at(-1);
    return {
      data: slice
        .map((r) => activityItem(r, row, actor.userId, side))
        .filter((x): x is ProjectActivityItem => x !== null),
      next_cursor:
        rows.length > limit && last
          ? encodeCursor(this.cursorKey, { k: [last.sort_at], id: last.id }, hash)
          : null,
    };
  }
}
