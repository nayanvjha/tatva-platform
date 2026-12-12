import {
  BRIEF_FALLBACK_TEXT,
  DOCUMENT_FALLBACK_TEXT,
  type DocumentCardPayload,
  type BriefCardPayload,
  type CategoryRef,
  type ConversationDetail,
  type ConversationSummary,
  type Counterpart,
  type EnquiryDeclineReason,
  type LocalityRef,
  type Message,
  type PlanCardPayload,
  type ProjectEventCardPayload,
  type ProjectShareCardPayload,
  type SystemEvent,
} from '@tatva/contracts';
import {
  callLinkHostLabel,
  canDecline,
  readOnlyReason,
  reenquiryAfter,
  type ConversationStatus,
  type MemberState,
  type ParticipantSide,
} from '@tatva/core';
import { blockedBetweenSql, professionalPublicSql, type schema } from '@tatva/db';
import type { Storage } from '@tatva/storage';
import { sql, type SQL } from 'drizzle-orm';
import type { Tx } from '../../common/database/transaction';
import { clientDrawsKind } from '../../common/request-context';
import { isoSql } from '../discovery/cards';
import { publicImage, type PublicFile } from '../discovery/images';

/** Something that runs drizzle SQL: the database or a transaction. */
export interface Runner {
  execute: Tx['execute'];
}

/** The member reading: their user id and which side of the conversation they are on. */
export interface Viewer {
  userId: string;
  side: ParticipantSide;
  /** The viewer's own account state (MVP-D-080: suspended members read only). */
  state: MemberState;
}

/** One conversation as the views need it, for one viewer. Instants are ISO strings. */
export interface ConversationRow {
  id: string;
  status: ConversationStatus;
  origin: 'enquiry' | 'consultation';
  homeowner_user_id: string;
  professional_id: string;
  pro_user_id: string;
  declined_reason_code: EnquiryDeclineReason | null;
  declined_note: string | null;
  declined_at: string | null;
  first_reply_at: string | null;
  reopened_at: string | null;
  last_message_at: string | null;
  created_at: string;
  ho_status: string;
  ho_name: string | null;
  pro_user_status: string;
  pro_deleted: boolean;
  slug: string;
  display_name: string;
  pro_public: boolean;
  /** A block between the two participants, either way (SAFETY-003); never which way. */
  blocked: boolean;
  cover: PublicFile | null;
  category: CategoryRef | null;
  locality: LocalityRef | null;
  last_message: {
    kind: Message['kind'];
    body: string | null;
    sender_user_id: string | null;
    hidden: boolean;
    /** MB-3: the board name of a still-shared board card, for the M-01 preview. */
    card_title?: string | null;
    created_at: string;
  } | null;
  unread_count: number;
}

const iso = (column: string) => sql.raw(isoSql(column));

/**
 * The columns every conversation read selects, for the member `me`. The unread count is the
 * messages after the viewer's own read marker that the viewer did not send, not hidden (D-P9-19).
 * The cover is the professional's own approved cover only (no project lookup in a list).
 */
export function conversationColumns(me: string): SQL {
  return sql`
    c.id, c.status, c.origin, c.homeowner_user_id, c.professional_id, pr.user_id AS pro_user_id,
    c.declined_reason_code, c.declined_note,
    ${iso('c.declined_at')} AS declined_at, ${iso('c.first_reply_at')} AS first_reply_at,
    ${iso('c.reopened_at')} AS reopened_at, ${iso('c.last_message_at')} AS last_message_at,
    ${iso('c.created_at')} AS created_at,
    hu.status AS ho_status, hu.name AS ho_name, pu.status AS pro_user_status,
    (pr.deleted_at IS NOT NULL) AS pro_deleted, pr.slug, pr.display_name,
    ${sql.raw(professionalPublicSql('pr', 'pu'))} AS pro_public,
    ${sql.raw(blockedBetweenSql('c.homeowner_user_id', 'pr.user_id'))} AS blocked,
    (SELECT json_build_object('id', cf.id, 'variants', cf.variants, 'variants_meta', cf.variants_meta)
       FROM files cf
      WHERE cf.id = pr.cover_file_id AND cf.scan_status = 'clean' AND cf.exif_stripped
        AND cf.moderation_status = 'approved' AND cf.deleted_at IS NULL
        AND pr.deleted_at IS NULL) AS cover,
    (SELECT json_build_object('id', cat.id, 'slug', cat.slug, 'name', cat.name)
       FROM categories cat WHERE cat.id = c.category_id) AS category,
    (SELECT json_build_object('id', loc.id, 'slug', loc.slug, 'name', loc.name)
       FROM localities loc WHERE loc.id = c.locality_id) AS locality,
    (SELECT json_build_object('kind', lm.kind, 'body', lm.body, 'sender_user_id', lm.sender_user_id,
                              'hidden', lm.moderation_hidden_at IS NOT NULL,
                              'card_title', CASE WHEN lm.kind = 'board' AND EXISTS (
                                  SELECT 1 FROM board_shares lbs JOIN boards lb ON lb.id = lbs.board_id
                                   WHERE lbs.id = (lm.card->>'share_id')::uuid
                                     AND lbs.revoked_at IS NULL AND lb.deleted_at IS NULL)
                                THEN lm.card->>'title'
                                WHEN lm.kind IN ('brief', 'document', 'project_event', 'plan') THEN lm.card->>'title'
                                WHEN lm.kind::text = 'project_share' THEN lm.card->>'project_name' END,
                              'created_at', ${iso('lm.created_at')})
       FROM messages lm WHERE lm.conversation_id = c.id
      ORDER BY lm.created_at DESC, lm.id DESC LIMIT 1) AS last_message,
    (SELECT count(*)::int FROM messages um
       LEFT JOIN messages mk ON mk.id = CASE WHEN c.homeowner_user_id = ${me}
                                             THEN c.homeowner_last_read_message_id
                                             ELSE c.professional_last_read_message_id END
      WHERE um.conversation_id = c.id AND um.moderation_hidden_at IS NULL
        AND um.sender_user_id IS DISTINCT FROM ${me}
        AND (mk.id IS NULL OR (um.created_at, um.id) > (mk.created_at, mk.id))) AS unread_count`;
}

/** The joins `conversationColumns` needs. */
export const CONVERSATION_JOINS = sql`
  FROM conversations c
  JOIN professionals pr ON pr.id = c.professional_id
  JOIN users pu ON pu.id = pr.user_id
  JOIN users hu ON hu.id = c.homeowner_user_id`;

/** A conversation the member takes part in, or null (non-participants read as not found). */
export async function loadConversation(
  runner: Runner,
  id: string,
  me: string,
  lock = false,
): Promise<ConversationRow | null> {
  const rows = await runner.execute(sql`
    SELECT ${conversationColumns(me)} ${CONVERSATION_JOINS}
    WHERE c.id = ${id} AND (c.homeowner_user_id = ${me} OR pr.user_id = ${me})
    ${lock ? sql`FOR UPDATE OF c` : sql``}`);
  return (rows[0] as unknown as ConversationRow | undefined) ?? null;
}

/**
 * Whether either member has blocked the other (SAFETY-003). Two lookups, each on an index; the
 * result never says which way (D-P10-04).
 */
export async function blockedBetween(runner: Runner, a: string, b: string): Promise<boolean> {
  const [row] = (await runner.execute(sql`
    SELECT EXISTS (SELECT 1 FROM blocks WHERE blocker_user_id = ${a} AND blocked_user_id = ${b})
        OR EXISTS (SELECT 1 FROM blocks WHERE blocker_user_id = ${b} AND blocked_user_id = ${a})
           AS blocked`)) as unknown as { blocked: boolean }[];
  return row?.blocked === true;
}

/** `users.status` as a member state; a deleted professional profile counts as deleted. */
export function memberState(status: string, profileDeleted = false): MemberState {
  if (profileDeleted || status === 'deleted') return 'deleted';
  if (status === 'suspended') return 'suspended';
  if (status === 'deletion_pending') return 'deletion_pending';
  return 'active';
}

export const sideOf = (row: ConversationRow, me: string): ParticipantSide =>
  row.homeowner_user_id === me ? 'homeowner' : 'professional';

export function counterpartState(row: ConversationRow, side: ParticipantSide): MemberState {
  return side === 'homeowner'
    ? memberState(row.pro_user_status, row.pro_deleted)
    : memberState(row.ho_status);
}

/** The first word of a member's name, for notification copy (11 `{ho_first_name}`). */
export const firstName = (name: string | null) => name?.trim().split(/\s+/)[0] || 'A homeowner';

async function counterpartOf(
  row: ConversationRow,
  viewer: Viewer,
  storage: Storage,
): Promise<Counterpart> {
  if (viewer.side === 'professional') {
    const gone = row.ho_status === 'deleted';
    return { kind: 'homeowner', name: gone ? null : row.ho_name, is_former_member: gone };
  }
  const gone = row.pro_deleted || row.pro_user_status === 'deleted';
  return {
    kind: 'professional',
    professional_id: row.professional_id,
    slug: row.slug,
    display_name: gone ? '' : row.display_name,
    cover:
      gone || !row.cover ? null : await publicImage(storage, row.cover, 'thumb', row.display_name),
    is_former_member: gone,
    available: row.pro_public,
  };
}

function lastMessageOf(row: ConversationRow, me: string): ConversationSummary['last_message'] {
  const m = row.last_message;
  if (!m) return null;
  const visibleText = m.kind === 'text' && !m.hidden;
  // MB-3 (D-MB3-08): a still-shared board card previews its board name ("Shared a board: {title}").
  const boardTitle = m.kind === 'board' && !m.hidden && m.card_title ? m.card_title : null;
  // TB-3 (D-TB-31): a brief previews its title for an app that draws briefs, else the plain line as
  // a text message, so an app without the update still parses its inbox.
  if (m.kind === 'brief') {
    const draws = clientDrawsKind('brief');
    return {
      snippet: m.hidden
        ? null
        : draws
          ? `Shared a design brief: ${m.card_title ?? 'Brief'}`.slice(0, 100)
          : BRIEF_FALLBACK_TEXT.slice(0, 100),
      kind: draws ? 'brief' : 'text',
      sender_is_me: m.sender_user_id === me,
      created_at: m.created_at,
    };
  }
  // TB-11 (D-TB-104): a document previews its title for an app that draws documents, as a brief does.
  if (m.kind === 'document') {
    const draws = clientDrawsKind('document');
    return {
      snippet: m.hidden
        ? null
        : draws
          ? `Shared a document: ${m.card_title ?? 'Document'}`.slice(0, 100)
          : DOCUMENT_FALLBACK_TEXT.slice(0, 100),
      kind: draws ? 'document' : 'text',
      sender_is_me: m.sender_user_id === me,
      created_at: m.created_at,
    };
  }
  // PR-1 (D-PR1-05, D-PR1-30): a project card previews its project title for an app that draws it; any
  // other app gets the stored plain line as a text message, as a document does.
  if (m.kind === 'project_event') {
    const draws = clientDrawsKind('project_event');
    return {
      snippet: m.hidden
        ? null
        : draws
          ? `Project: ${m.card_title ?? 'Project'}`.slice(0, 100)
          : (m.body?.slice(0, 100) ?? null),
      kind: draws ? 'project_event' : 'text',
      sender_is_me: m.sender_user_id === me,
      created_at: m.created_at,
    };
  }
  // EC-018 (D-EC-1804): no app draws a room redesign card yet, so every app gets the plain line.
  if ((m.kind as string) === 'redesign') {
    return {
      snippet: m.hidden ? null : (m.body?.slice(0, 100) ?? null),
      kind: 'text',
      sender_is_me: m.sender_user_id === me,
      created_at: m.created_at,
    };
  }
  // BF-140 (DS-061): a plan previews its title for an app that draws plans; any other app gets the
  // stored plain line as a text message, as a project card does.
  if (m.kind === 'plan') {
    const draws = clientDrawsKind('plan');
    return {
      snippet: m.hidden
        ? null
        : draws
          ? `Sent a plan: ${m.card_title ?? 'Plan'}`.slice(0, 100)
          : (m.body?.slice(0, 100) ?? null),
      kind: draws ? 'plan' : 'text',
      sender_is_me: m.sender_user_id === me,
      created_at: m.created_at,
    };
  }
  // P2.5: a shared project previews its name for an app that draws the card; any other app gets the
  // stored plain line as a text message, as a plan does.
  if (m.kind === 'project_share') {
    const draws = clientDrawsKind('project_share');
    return {
      snippet: m.hidden
        ? null
        : draws
          ? `Shared a project: ${m.card_title ?? 'Project'}`.slice(0, 100)
          : (m.body?.slice(0, 100) ?? null),
      kind: draws ? 'project_share' : 'text',
      sender_is_me: m.sender_user_id === me,
      created_at: m.created_at,
    };
  }
  return {
    snippet: visibleText && m.body ? m.body.slice(0, 100) : (boardTitle?.slice(0, 100) ?? null),
    kind: m.kind,
    sender_is_me: m.sender_user_id === me,
    created_at: m.created_at,
  };
}

function readOnlyOf(row: ConversationRow, viewer: Viewer) {
  return readOnlyReason({
    status: row.status,
    side: viewer.side,
    senderState: viewer.state,
    counterpartState: counterpartState(row, viewer.side),
    blocked: row.blocked,
  });
}

export async function toSummary(
  row: ConversationRow,
  viewer: Viewer,
  storage: Storage,
): Promise<ConversationSummary> {
  return {
    id: row.id,
    status: row.status,
    origin: row.origin,
    counterpart: await counterpartOf(row, viewer, storage),
    category: row.category,
    locality: row.locality,
    last_message: lastMessageOf(row, viewer.userId),
    last_message_at: row.last_message_at,
    unread_count: Number(row.unread_count),
    can_send: readOnlyOf(row, viewer) === null,
    read_only_reason: readOnlyOf(row, viewer),
    has_open_consultation: false,
    created_at: row.created_at,
    enquiry_at: row.reopened_at ?? row.created_at,
  };
}

export async function toDetail(
  row: ConversationRow,
  viewer: Viewer,
  storage: Storage,
  reenquiryAfterDays: number,
): Promise<ConversationDetail> {
  const declined =
    row.declined_at && row.declined_reason_code
      ? {
          reason_code: row.declined_reason_code,
          note: row.declined_note,
          declined_at: row.declined_at,
        }
      : null;
  const after =
    viewer.side === 'homeowner' && row.status === 'declined' && row.declined_at
      ? reenquiryAfter(new Date(row.declined_at), reenquiryAfterDays).toISOString()
      : null;
  return {
    ...(await toSummary(row, viewer, storage)),
    declined,
    reenquiry_after: after,
    can_decline: canDecline(row.status, viewer.side) && viewer.state === 'active' && !row.blocked,
    counterpart_last_read_at: null,
    consultations: [],
  };
}

/** One message as `messages` returns it. */
export interface MessageRow {
  id: string;
  kind: Message['kind'];
  sender_user_id: string | null;
  body: string | null;
  client_msg_id: string | null;
  system_event: SystemEvent | null;
  hidden: boolean;
  hidden_state: Message['hidden_state'];
  /** Present on reads for a viewer: an open report by them on this message (D-P10-25). */
  reported_by_me?: boolean;
  replaced: boolean;
  created_at: string;
  /** MB-3: the stored card of a `board` message, whether its share still resolves, its cover file. */
  card?: schema.BoardCardSnapshot | null;
  /** TB-3: on a `brief` message, whether the sender's brief run is gone (deleted or erased). */
  brief_run_gone?: boolean | null;
  card_active?: boolean | null;
  card_cover?: PublicFile | null;
  /** BF-140 (DS-061): on a `plan` card, the plan's current version while the share is live, else null. */
  plan_live_version?: number | null;
}

/**
 * MB-3: a board card still opens while its share is not revoked, the board is not deleted and the
 * owner's account is active (a suspended owner's shares stop resolving, prompt 04 section 10).
 */
const BOARD_CARD_ACTIVE = sql`CASE WHEN m.kind = 'board' THEN coalesce((
    SELECT bs.revoked_at IS NULL AND b.deleted_at IS NULL AND ou.status = 'active'
      FROM board_shares bs JOIN boards b ON b.id = bs.board_id JOIN users ou ON ou.id = b.owner_user_id
     WHERE bs.id = (m.card->>'share_id')::uuid), false) END`;

/**
 * The columns a message read selects; `replaced` when a newer call link exists (D-P12-05).
 * `hidden_state` follows the latest hold or hide on the message: an automated hold is
 * `under_review`, a staff hide (P14) `removed` (SRS C-27, D-P10-12).
 */
export const MESSAGE_COLUMNS = sql`
  m.id, m.kind, m.sender_user_id, m.body, m.client_msg_id, m.system_event,
  (m.moderation_hidden_at IS NOT NULL) AS hidden,
  CASE WHEN m.moderation_hidden_at IS NULL THEN NULL
       ELSE COALESCE((SELECT CASE ma.action WHEN 'hide' THEN 'removed' ELSE 'under_review' END
                      FROM moderation_actions ma
                      WHERE ma.target_type = 'message' AND ma.target_id = m.id
                        AND ma.action IN ('hold', 'hide')
                      ORDER BY ma.created_at DESC LIMIT 1), 'under_review') END AS hidden_state,
  (m.kind = 'call_link' AND EXISTS (
     SELECT 1 FROM messages nm WHERE nm.conversation_id = m.conversation_id AND nm.kind = 'call_link'
        AND (nm.created_at, nm.id) > (m.created_at, m.id))) AS replaced,
  ${iso('m.created_at')} AS created_at,
  m.card,
  ${BOARD_CARD_ACTIVE} AS card_active,
  CASE WHEN m.kind = 'board' THEN (
    SELECT json_build_object('id', cf.id, 'variants', cf.variants, 'variants_meta', cf.variants_meta)
      FROM files cf
     WHERE cf.id = (m.card->>'cover_file_id')::uuid AND cf.deleted_at IS NULL
       AND cf.scan_status = 'clean' AND cf.exif_stripped AND cf.moderation_status = 'approved') END
    AS card_cover,
  CASE WHEN m.kind = 'brief' THEN NOT EXISTS (
    SELECT 1 FROM ai_runs br WHERE br.id = (m.card->>'run_id')::uuid AND br.deleted_at IS NULL) END
    AS brief_run_gone,
  CASE WHEN m.kind = 'plan' THEN (
    SELECT hp.current_version FROM plan_shares ps JOIN home_plans hp ON hp.id = ps.plan_id
     WHERE ps.id = (m.card->>'share_id')::uuid AND ps.revoked_at IS NULL AND hp.deleted_at IS NULL) END
    AS plan_live_version`;

/** The viewer's open report on each message, for the "You reported this message." line. */
export function reportedByMe(me: string): SQL {
  return sql`EXISTS (SELECT 1 FROM reports rp
                      WHERE rp.reporter_user_id = ${me} AND rp.target_type = 'message'
                        AND rp.target_id = m.id AND rp.status IN ('open', 'in_review')) AS reported_by_me`;
}

/**
 * A message for the viewer (08 line 1785): `body` only for visible text, the call link only for
 * that kind, `client_msg_id` only on the viewer's own messages, never a sender id.
 */
export function toMessage(row: MessageRow, me: string): Message {
  if (row.kind === 'brief') return toBriefMessage(row, me, plainMessage(row, me));
  if (row.kind === 'document') return toDocumentMessage(row, plainMessage(row, me));
  if (row.kind === 'project_event') return toProjectEventMessage(row, plainMessage(row, me));
  if (row.kind === 'plan') return toPlanMessage(row, plainMessage(row, me));
  if (row.kind === 'project_share') return toProjectShareMessage(row, plainMessage(row, me));
  // EC-018 (D-EC-1804): a room redesign is the stored plain line with its web link, for every app.
  if ((row.kind as string) === 'redesign') {
    const base = plainMessage(row, me);
    return { ...base, kind: 'text', body: row.hidden ? null : row.body };
  }
  return plainMessage(row, me);
}

/**
 * PR-1 (D-PR1-05): a `project_event` message. A client that lists the kind in `x-tatva-message-kinds` gets
 * kind `project_event` and the card; any other client gets kind `text` with the stored plain line, so an
 * older build shows a sentence and its strict parser keeps working.
 */
function toProjectEventMessage(row: MessageRow, base: Message): Message {
  if (!clientDrawsKind('project_event') || !row.card) {
    return { ...base, kind: 'text', body: row.hidden ? null : row.body };
  }
  return {
    ...base,
    kind: 'project_event',
    body: null,
    ...(row.hidden ? {} : { project_event: row.card as unknown as ProjectEventCardPayload }),
  };
}

/**
 * BF-140 (DS-061): a `plan` message. A client that lists `plan` in `x-tatva-message-kinds` gets the
 * snapshot with `shared` and `current_version` worked out now; any other client gets kind `text` with
 * the stored plain line ("{first name} sent a plan: {title}. Open it on the web: {link}").
 */
function toPlanMessage(row: MessageRow, base: Message): Message {
  if (!clientDrawsKind('plan') || !row.card) {
    return { ...base, kind: 'text', body: row.hidden ? null : row.body };
  }
  const stored = row.card as unknown as Omit<PlanCardPayload, 'shared' | 'current_version'>;
  const live = row.plan_live_version ?? null;
  return {
    ...base,
    kind: 'plan',
    body: null,
    ...(row.hidden ? {} : { plan: { ...stored, shared: live !== null, current_version: live } }),
  };
}

/**
 * P2.5: a `project_share` message. A client that lists `project_share` in `x-tatva-message-kinds`
 * gets the snapshot (project name and what was shared at send); any other client gets kind `text`
 * with the stored plain line. What can still be opened is read live from the share route.
 */
function toProjectShareMessage(row: MessageRow, base: Message): Message {
  if (!clientDrawsKind('project_share') || !row.card) {
    return { ...base, kind: 'text', body: row.hidden ? null : row.body };
  }
  return {
    ...base,
    kind: 'project_share',
    body: null,
    ...(row.hidden ? {} : { project_share: row.card as unknown as ProjectShareCardPayload }),
  };
}

/**
 * TB-11 (D-TB-104): a `document` message. A client that draws documents gets kind `document` and the
 * frozen snapshot; any other client gets a plain `text` line, as for a brief.
 */
function toDocumentMessage(row: MessageRow, base: Message): Message {
  if (!clientDrawsKind('document') || !row.card) {
    return { ...base, kind: 'text', body: row.hidden ? null : DOCUMENT_FALLBACK_TEXT };
  }
  return {
    ...base,
    kind: 'document',
    body: null,
    ...(row.hidden ? {} : { document: row.card as unknown as DocumentCardPayload }),
  };
}

function plainMessage(row: MessageRow, me: string): Message {
  const mine = row.sender_user_id === me;
  const showCallLink = row.kind === 'call_link' && !row.hidden && row.body;
  return {
    id: row.id,
    kind: row.kind,
    sender: row.sender_user_id === null ? 'system' : mine ? 'me' : 'counterpart',
    body: row.kind === 'text' && !row.hidden ? row.body : null,
    call_link: showCallLink
      ? {
          url: row.body!,
          host_label: callLinkHostLabel(new URL(row.body!).hostname),
          replaced: row.replaced,
        }
      : null,
    system_event: row.kind === 'system' ? row.system_event : null,
    attachments: [],
    hidden: row.hidden,
    hidden_state: row.hidden ? (row.hidden_state ?? 'under_review') : null,
    reported_by_me: row.reported_by_me === true,
    client_msg_id: mine ? row.client_msg_id : null,
    created_at: row.created_at,
    ...(row.kind === 'board' && row.card ? { card: boardCardOf(row) } : {}),
  };
}

/**
 * TB-3 (D-TB-30, D-TB-31): a `brief` message. A client that draws briefs gets kind `brief` and the
 * frozen snapshot (`run_deleted` only for the sender); any other client gets the same message as a
 * plain `text` line, so strict parsers of `Message` keep working.
 */
function toBriefMessage(row: MessageRow, me: string, base: Message): Message {
  const mine = row.sender_user_id === me;
  if (!clientDrawsKind('brief') || !row.card) {
    return { ...base, kind: 'text', body: row.hidden ? null : BRIEF_FALLBACK_TEXT };
  }
  const snapshot = row.card as unknown as Omit<BriefCardPayload, 'run_deleted'>;
  return {
    ...base,
    kind: 'brief',
    body: null,
    ...(row.hidden
      ? {}
      : { brief: { ...snapshot, run_deleted: mine && row.brief_run_gone === true } }),
  };
}

/**
 * The card as the viewer sees it; a card that no longer opens carries no board name, count, room
 * or cover (prompt 61 "No longer shared"). The cover is signed by `withCardCovers`.
 */
function boardCardOf(row: MessageRow): NonNullable<Message['card']> {
  const card = row.card!;
  const active = row.card_active === true;
  return {
    board_id: card.board_id,
    share_id: card.share_id,
    title: active ? card.title : '',
    item_count: active ? card.item_count : 0,
    room_type: active
      ? ((card.room_type as NonNullable<Message['card']>['room_type']) ?? null)
      : null,
    cover: null,
    state: active ? 'active' : 'revoked',
  };
}

/** Signs the cover of each active board card (MB-3); other messages pass through. */
export async function withCardCovers(
  rows: readonly MessageRow[],
  messages: Message[],
  storage: Storage,
): Promise<Message[]> {
  for (let i = 0; i < messages.length; i += 1) {
    const m = messages[i]!;
    const row = rows[i]!;
    if (m.card && m.card.state === 'active' && row.card_cover) {
      m.card = {
        ...m.card,
        cover: await publicImage(storage, row.card_cover, 'thumb', m.card.title),
      };
    }
  }
  return messages;
}

export async function loadMessage(
  runner: Runner,
  id: string,
): Promise<MessageRow & { conversation_id: string }> {
  const rows = await runner.execute(
    sql`SELECT ${MESSAGE_COLUMNS}, m.conversation_id FROM messages m WHERE m.id = ${id}`,
  );
  return rows[0] as unknown as MessageRow & { conversation_id: string };
}
