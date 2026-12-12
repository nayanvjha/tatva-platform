import { randomUUID } from 'node:crypto';
import {
  PlanBrief,
  type EnquiryProjectShare,
  type EnquiryProjectShareInput,
  type EnquiryProjectShareItem,
  type ProjectShareCardItem,
  type ProjectShareCardPayload,
} from '@tatva/contracts';
import { blockedBetweenSql } from '@tatva/db';
import { sql } from 'drizzle-orm';
import type { Tx } from '../../common/database/transaction';
import { ApiError } from '../../common/errors/api-error';
import { projectAccess } from '../projects/project-access';
import { firstName, type Runner } from './conversation-views';

/**
 * P2.5 design parity (screens 083 to 087): parts of a home project shared with an enquiry, in the
 * transaction that starts it.
 *
 * Grants are the existing conversation shares, never a new one: each board gets (or reuses) its
 * `board_shares` row of kind `conversation`, read on B-06 (`SharesService.resolveShared`); each
 * plan its `plan_shares` row of kind `conversation`, read through `/plans/by-conversation`. Only
 * the project's owner shares, and only items that belong to that project and to them. The brief is
 * a snapshot of the project's PlanBrief (no phone, email or address fields exist on it). The
 * `enquiry_project_shares` record groups the act for the card and the professional's list.
 */

const fail = (field: string, rule: string) =>
  new ApiError('VALIDATION_FAILED', { field: `project_share.${field}`, rule });

export interface ProjectShareGates {
  /** `sharing` (EC-003): no new board share while it is off, as `POST /boards/:id/shares`. */
  boards: boolean;
  /** `plan_generation` (Plan Studio): no plan send while it is off, as `POST /plans/:id/send`. */
  plans: boolean;
}

export async function attachProjectShare(
  tx: Tx,
  args: {
    me: string;
    conversationId: string;
    input: EnquiryProjectShareInput;
    senderFirstName: string | null;
    gates: ProjectShareGates;
  },
): Promise<{ shareId: string; messageId: string }> {
  const { me, conversationId, input, gates } = args;
  // Owner only: an editor, a member or a stranger gets the same 404 as a missing project.
  const head = await projectAccess(tx, me, input.project_id, 'owner', { lock: true });
  if (head.archived) throw fail('project_id', 'archived');
  if (input.board_ids.length > 0 && !gates.boards) throw new ApiError('NOT_FOUND');
  if (input.plan_ids.length > 0 && !gates.plans) throw new ApiError('NOT_FOUND');

  let brief: PlanBrief | null = null;
  if (input.brief) {
    const [p] = (await tx.execute(sql`
      SELECT brief FROM home_projects WHERE id = ${input.project_id}`)) as unknown as {
      brief: unknown;
    }[];
    const parsed = p?.brief ? PlanBrief.safeParse(p.brief) : null;
    if (!parsed?.success) throw fail('brief', 'missing');
    brief = parsed.data;
  }

  // Boards on this project (a live `board` asset) that the sharer owns.
  const boards = input.board_ids.length
    ? ((await tx.execute(sql`
        SELECT b.id, b.name FROM boards b
         WHERE b.id IN (${sql.join(
           input.board_ids.map((id) => sql`${id}::uuid`),
           sql`, `,
         )})
           AND b.owner_user_id = ${me} AND b.deleted_at IS NULL
           AND EXISTS (SELECT 1 FROM project_assets pa
                        WHERE pa.project_id = ${input.project_id} AND pa.kind = 'board'
                          AND pa.board_id = b.id AND pa.deleted_at IS NULL)
         FOR UPDATE OF b`)) as unknown as { id: string; name: string }[])
    : [];
  if (boards.length !== input.board_ids.length) throw fail('board_ids', 'not_on_project');

  // Plans in this project, saved at least once, that the sharer owns.
  const plans = input.plan_ids.length
    ? ((await tx.execute(sql`
        SELECT p.id, p.title, p.current_version FROM home_plans p
         WHERE p.id IN (${sql.join(
           input.plan_ids.map((id) => sql`${id}::uuid`),
           sql`, `,
         )})
           AND p.project_id = ${input.project_id} AND p.owner_user_id = ${me}
           AND p.deleted_at IS NULL AND p.current_version >= 1
         FOR UPDATE OF p`)) as unknown as { id: string; title: string; current_version: number }[])
    : [];
  if (plans.length !== input.plan_ids.length) throw fail('plan_ids', 'not_on_project');

  const [share] = (await tx.execute(sql`
    INSERT INTO enquiry_project_shares (conversation_id, project_id, shared_by, project_name, brief)
    VALUES (${conversationId}, ${input.project_id}, ${me}, ${head.name},
            ${brief ? JSON.stringify(brief) : null}::jsonb)
    RETURNING id`)) as unknown as { id: string }[];
  const shareId = share!.id;

  const items: ProjectShareCardItem[] = brief ? [{ kind: 'brief' }] : [];
  let position = 0;
  // In the order the homeowner ticked them.
  for (const id of input.board_ids) {
    const b = boards.find((x) => x.id === id)!;
    const boardShareId = await boardShare(tx, me, b.id, conversationId);
    await tx.execute(sql`
      INSERT INTO enquiry_project_share_items (share_id, kind, board_share_id, title, position)
      VALUES (${shareId}, 'board', ${boardShareId}, ${b.name.slice(0, 120)}, ${position++})`);
    items.push({ kind: 'board', board_id: b.id, title: b.name.slice(0, 120) });
  }
  for (const id of input.plan_ids) {
    const p = plans.find((x) => x.id === id)!;
    const planShareId = await planShare(tx, me, p.id, conversationId);
    await tx.execute(sql`
      INSERT INTO enquiry_project_share_items
        (share_id, kind, plan_share_id, title, plan_version, position)
      VALUES (${shareId}, 'plan', ${planShareId}, ${p.title.slice(0, 120)}, ${p.current_version},
              ${position++})`);
    items.push({
      kind: 'plan',
      plan_id: p.id,
      title: p.title.slice(0, 120),
      version: p.current_version,
    });
  }

  const card: ProjectShareCardPayload = {
    type: 'project_share',
    share_id: shareId,
    project_name: head.name,
    items,
  };
  const [msg] = (await tx.execute(sql`
    INSERT INTO messages (conversation_id, sender_user_id, kind, body, card, client_msg_id, created_at)
    VALUES (${conversationId}, ${me}, 'project_share'::message_kind,
            ${fallbackLine(args.senderFirstName, head.name, items)}, ${JSON.stringify(card)}::jsonb,
            ${randomUUID()}, clock_timestamp())
    RETURNING id`)) as unknown as { id: string }[];
  return { shareId, messageId: msg!.id };
}

/** One live conversation share per board and conversation (D-MB3-09): reuse it, else make it. */
async function boardShare(tx: Tx, me: string, boardId: string, conversationId: string) {
  const [live] = (await tx.execute(sql`
    SELECT id FROM board_shares
     WHERE board_id = ${boardId} AND conversation_id = ${conversationId} AND kind = 'conversation'
       AND revoked_at IS NULL`)) as unknown as { id: string }[];
  if (live) return live.id;
  const [row] = (await tx.execute(sql`
    INSERT INTO board_shares (board_id, kind, conversation_id, created_by)
    VALUES (${boardId}, 'conversation', ${conversationId}, ${me}) RETURNING id`)) as unknown as {
    id: string;
  }[];
  return row!.id;
}

/** As `PlanSendService.send`: reuse the plan's live conversation share, else make one. */
async function planShare(tx: Tx, me: string, planId: string, conversationId: string) {
  const [live] = (await tx.execute(sql`
    SELECT id FROM plan_shares
     WHERE plan_id = ${planId} AND kind = 'conversation' AND conversation_id = ${conversationId}
       AND revoked_at IS NULL
     LIMIT 1`)) as unknown as { id: string }[];
  if (live) return live.id;
  const [row] = (await tx.execute(sql`
    INSERT INTO plan_shares (plan_id, kind, conversation_id, created_by)
    VALUES (${planId}, 'conversation', ${conversationId}, ${me}) RETURNING id`)) as unknown as {
    id: string;
  }[];
  return row!.id;
}

/** The plain line an app without the card shows ("Ananya shared a project: Rao residence ..."). */
export function fallbackLine(
  sender: string | null,
  projectName: string,
  items: ProjectShareCardItem[],
): string {
  const parts = items.map((i) =>
    i.kind === 'brief'
      ? 'the brief'
      : i.kind === 'board'
        ? `board ${i.title}`
        : `plan ${i.title}, version ${i.version}`,
  );
  return `${sender ?? 'The homeowner'} shared a project: ${projectName} (${parts.join('; ')}).`.slice(
    0,
    4000,
  );
}

interface ShareRow {
  id: string;
  conversation_id: string;
  project_name: string;
  brief: unknown;
  shared_at: string;
  owner_name: string | null;
}

interface ItemRow {
  kind: 'board' | 'plan';
  title: string;
  plan_version: number | null;
  board_id: string | null;
  plan_id: string | null;
  available: boolean;
}

/**
 * `GET /conversations/:id/project-shares/:shareId`: either participant of the conversation, else
 * 404 (never says whether the share exists). Each board or plan is `available` only while its own
 * share row is live and the item is not deleted, which is exactly when B-06 or the plan read would
 * answer. A blocked pair reads nothing (as B-06).
 */
export async function loadProjectShare(
  runner: Runner,
  me: string,
  conversationId: string,
  shareId: string,
): Promise<EnquiryProjectShare> {
  const [row] = (await runner.execute(sql`
    SELECT s.id, s.conversation_id, s.project_name, s.brief,
           to_char(s.shared_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS".000Z"') AS shared_at,
           ou.name AS owner_name
      FROM enquiry_project_shares s
      JOIN conversations c ON c.id = s.conversation_id
      JOIN professionals pr ON pr.id = c.professional_id
      JOIN users ou ON ou.id = s.shared_by
     WHERE s.id = ${shareId} AND s.conversation_id = ${conversationId}
       AND (c.homeowner_user_id = ${me} OR pr.user_id = ${me})
       AND NOT ${sql.raw(blockedBetweenSql('c.homeowner_user_id', 'pr.user_id'))}
     LIMIT 1`)) as unknown as ShareRow[];
  if (!row) throw new ApiError('NOT_FOUND');
  const rows = (await runner.execute(sql`
    SELECT i.kind, i.title, i.plan_version,
           bs.board_id, ps.plan_id,
           CASE WHEN i.kind = 'board'
                THEN bs.revoked_at IS NULL AND b.deleted_at IS NULL AND bu.status = 'active'
                ELSE ps.revoked_at IS NULL AND p.deleted_at IS NULL END AS available
      FROM enquiry_project_share_items i
      LEFT JOIN board_shares bs ON bs.id = i.board_share_id
      LEFT JOIN boards b ON b.id = bs.board_id
      LEFT JOIN users bu ON bu.id = b.owner_user_id
      LEFT JOIN plan_shares ps ON ps.id = i.plan_share_id
      LEFT JOIN home_plans p ON p.id = ps.plan_id
     WHERE i.share_id = ${row.id}
     ORDER BY i.position`)) as unknown as ItemRow[];
  const items: EnquiryProjectShareItem[] = [];
  const brief = row.brief ? PlanBrief.safeParse(row.brief) : null;
  if (brief?.success) items.push({ kind: 'brief', brief: brief.data });
  for (const r of rows) {
    if (r.kind === 'board' && r.board_id) {
      items.push({ kind: 'board', board_id: r.board_id, title: r.title, available: r.available });
    } else if (r.kind === 'plan' && r.plan_id) {
      items.push({
        kind: 'plan',
        plan_id: r.plan_id,
        title: r.title,
        version: r.plan_version ?? 1,
        available: r.available,
      });
    }
  }
  if (items.length === 0) throw new ApiError('NOT_FOUND');
  return {
    id: row.id,
    conversation_id: row.conversation_id,
    project_name: row.project_name,
    homeowner_first_name: firstName(row.owner_name),
    shared_at: row.shared_at,
    items,
  };
}
