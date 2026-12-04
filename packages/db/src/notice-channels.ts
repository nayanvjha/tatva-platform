/**
 * The facts an email (W4.05) or SMS (W4.06) notice decision needs, read the same way when the notice
 * is written (API and worker writers, inside their transaction) and again just before sending (the
 * worker's channel job). The rule itself is `channelDecision` in `@tatva/core`; this file only reads.
 * Push keeps its own reader (`pushFacts`), unchanged.
 */
import {
  channelDecision,
  EMAIL_CODES,
  EMAIL_TEMPLATE_VERSION,
  emailChannelSettings,
  SMS_CODES,
  SMS_TEMPLATE_VERSION,
  smsChannelSettings,
  smsCodesNow,
} from '@tatva/core';
import { blockedBetweenSql } from './blocks';
import type { SqlRunner } from './portfolio-hold';

/** The delivery channels that go to an address rather than a device. */
export type NoticeChannel = 'email' | 'sms';

export interface ChannelFacts {
  state: 'pending_consent' | 'active' | 'suspended' | 'deletion_pending' | 'deleted';
  /** A block either way between the actor and the recipient (NQA-06); false with no actor. */
  blocked: boolean;
  /** No preference row of this channel turns the group off (a missing row is on). */
  groupEnabled: boolean;
  /** The latest consent row naming the optional `notifications` purpose gave it (D-P11-07). */
  consented: boolean;
  /**
   * The channel has somewhere safe to go: for email a verified address (never an unverified one,
   * W4.05 section D), for SMS the account phone.
   */
  addressReady: boolean;
}

/** $1 recipient, $2 actor (nullable), $3 group, $4 channel. */
const FACTS_SQL = `
  SELECT u.status::text AS state,
         ${blockedBetweenSql('u.id', 'a.id')} AS blocked,
         NOT EXISTS (SELECT 1 FROM notification_preferences p
                      WHERE p.user_id = u.id AND p.event_group = $3::notification_group
                        AND p.channel = $4::notification_channel AND NOT p.enabled) AS group_enabled,
         coalesce((SELECT c.action = 'given' FROM consents c
                    WHERE c.user_id = u.id AND 'notifications' = ANY (c.purposes)
                    ORDER BY c.created_at DESC, c.id DESC LIMIT 1), false) AS consented,
         CASE $4::text
           WHEN 'email' THEN u.email IS NOT NULL AND u.email_verified_at IS NOT NULL
           WHEN 'sms' THEN u.phone IS NOT NULL
           ELSE false
         END AS address_ready
    FROM users u
    LEFT JOIN users a ON a.id = $2::uuid
   WHERE u.id = $1::uuid`;

export async function channelFacts(
  run: SqlRunner,
  channel: NoticeChannel,
  userId: string,
  actorUserId: string | null,
  group: string,
): Promise<ChannelFacts | null> {
  const [row] = await run(FACTS_SQL, [userId, actorUserId, group, channel]);
  if (!row) return null;
  return {
    state: row.state as ChannelFacts['state'],
    blocked: Boolean(row.blocked),
    groupEnabled: Boolean(row.group_enabled),
    consented: Boolean(row.consented),
    addressReady: Boolean(row.address_ready),
  };
}

/** The raw `notifications.channels` setting (seed 115), or null; `@tatva/core` parses it. */
export async function noticeChannelsSetting(run: SqlRunner): Promise<unknown> {
  const [row] = await run(`SELECT value FROM settings WHERE key = 'notifications.channels'`, []);
  return row?.value ?? null;
}

/** A whole number from `limits.rate`, or the fallback when the key is missing or not a number. */
export async function rateLimitValue(
  run: SqlRunner,
  key: string,
  fallback: number,
): Promise<number> {
  const [row] = await run(`SELECT value -> $1::text AS v FROM settings WHERE key = 'limits.rate'`, [
    key,
  ]);
  const v = Number(row?.v);
  return Number.isInteger(v) && v > 0 ? v : fallback;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The id after `/{segment}/` in a notice's deep link, e.g. the milestone in `/record/p/milestones/m`. */
export function linkId(deepLink: string | null, segment: string): string | null {
  if (!deepLink) return null;
  const parts = deepLink.split('/');
  const i = parts.indexOf(segment);
  const id = i >= 0 ? parts[i + 1] : undefined;
  return id && UUID.test(id) ? id : null;
}

/**
 * Whether the thing a notice is about is still true when its email or SMS goes (W4.05 section D,
 * AC-04). Project-record notices all carry entity `project`; the milestone or snag they name is the
 * id in the deep link. A code with no rule of its own only needs its project or plan to exist.
 *
 * - NTF-71, NTF-72, NTF-76 (an estimate to review): an estimate of the project is still `sent`.
 * - NTF-93 (a milestone to confirm): that milestone is still `submitted`.
 * - NTF-97 (a snag to check): that snag is still `fixed`.
 * - NTF-99 (handover to review): the project is still in `handover`.
 * - NTF-91 (a sample to approve): the plan exists (the notice does not name the sample).
 * - NTF-82 (a site visit to make, W4.06): that visit is still `requested`.
 */
export async function noticeStillTrue(
  run: SqlRunner,
  notice: {
    code: string;
    entityType: string | null;
    entityId: string | null;
    deepLink: string | null;
  },
): Promise<boolean> {
  const { code, entityType, entityId } = notice;
  if (!entityType || !entityId) return true;
  const one = async (text: string, params: unknown[]) => (await run(text, params)).length > 0;
  if (entityType === 'project') {
    switch (code) {
      case 'NTF-71':
      case 'NTF-72':
      case 'NTF-76':
        return one(
          `SELECT 1 FROM project_estimates WHERE project_id = $1::uuid AND status = 'sent' LIMIT 1`,
          [entityId],
        );
      case 'NTF-93': {
        const m = linkId(notice.deepLink, 'milestones');
        return m
          ? one(
              `SELECT 1 FROM project_milestones
                WHERE id = $1::uuid AND project_id = $2::uuid AND status = 'submitted'`,
              [m, entityId],
            )
          : false;
      }
      case 'NTF-97': {
        const i = linkId(notice.deepLink, 'issues');
        return i
          ? one(
              `SELECT 1 FROM project_issues
                WHERE id = $1::uuid AND project_id = $2::uuid AND status = 'fixed'`,
              [i, entityId],
            )
          : false;
      }
      case 'NTF-99':
        return one(`SELECT 1 FROM projects WHERE id = $1::uuid AND status = 'handover'`, [
          entityId,
        ]);
      default:
        return one(`SELECT 1 FROM projects WHERE id = $1::uuid`, [entityId]);
    }
  }
  if (entityType === 'home_plan') {
    if (code === 'NTF-82') {
      const v = linkId(notice.deepLink, 'visit');
      return v
        ? one(
            `SELECT 1 FROM site_visits WHERE id = $1::uuid AND plan_id = $2::uuid AND status = 'requested'`,
            [v, entityId],
          )
        : false;
    }
    return one(`SELECT 1 FROM home_plans WHERE id = $1::uuid AND deleted_at IS NULL`, [entityId]);
  }
  return true;
}

/** Notice emails or texts the person was sent on this channel in the last 24 hours (the daily cap). */
export async function channelSentToday(
  run: SqlRunner,
  channel: NoticeChannel,
  userId: string,
): Promise<number> {
  const [row] = await run(
    `SELECT count(*)::int AS n FROM notification_deliveries d
       JOIN notifications n ON n.id = d.notification_id
      WHERE n.user_id = $1::uuid AND d.channel = $2::notification_channel AND d.status = 'sent'
        AND d.sent_at > now() - interval '24 hours'`,
    [userId, channel],
  );
  return Number(row?.n ?? 0);
}

/**
 * Notice SMS sent in the last 24 hours about one job (W4.06 per-job cap): every SMS of any person
 * whose notice names the same entity. A job is the project for project-record codes and the plan for
 * a site visit (NTF-82), whose notice names the plan.
 */
export async function channelSentForEntity(
  run: SqlRunner,
  channel: NoticeChannel,
  entityType: string,
  entityId: string,
): Promise<number> {
  const [row] = await run(
    `SELECT count(*)::int AS n FROM notification_deliveries d
       JOIN notifications n ON n.id = d.notification_id
      WHERE n.entity_type = $1 AND n.entity_id = $2::uuid
        AND d.channel = $3::notification_channel AND d.status = 'sent'
        AND d.sent_at > now() - interval '24 hours'`,
    [entityType, entityId, channel],
  );
  return Number(row?.n ?? 0);
}

/**
 * The name a notice SMS carries (W4.06), read at send time from the actor: the professional's
 * business name (else display name) for codes the professional causes, the first word of the
 * member's name for codes the homeowner causes. Null when there is no actor or the account is gone;
 * `smsSafeName` in `@tatva/core` then checks it and falls back.
 */
export async function smsActorName(
  run: SqlRunner,
  code: string,
  actorUserId: string | null,
): Promise<string | null> {
  const entry = SMS_CODES[code];
  if (!entry || !actorUserId) return null;
  if (entry.side === 'professional') {
    const [row] = await run(
      `SELECT coalesce(nullif(btrim(p.business_name), ''), p.display_name) AS name
         FROM professionals p JOIN users u ON u.id = p.user_id
        WHERE p.user_id = $1::uuid AND p.deleted_at IS NULL AND u.status <> 'deleted'
        ORDER BY p.created_at LIMIT 1`,
      [actorUserId],
    );
    return (row?.name as string | null | undefined) ?? null;
  }
  const [row] = await run(
    `SELECT split_part(btrim(name), ' ', 1) AS name FROM users
      WHERE id = $1::uuid AND status <> 'deleted'`,
    [actorUserId],
  );
  return (row?.name as string | null | undefined) || null;
}

/**
 * The SMS half of the outbox (W4.06), beside `queueEmailDelivery` and shared the same way: in the
 * notice's transaction, one queued SMS row when the code is in SMS_CODES, kept by the staff setting,
 * has a DLT template id (`templates`, from MSG91_NOTICE_TEMPLATES), and the person is active, has the
 * account phone, and the group's SMS preference, consent and no block allow it. The row waits
 * `send_delay_min` (estimate) so a person in the app reads the notice there first. The caller checks
 * first that SMS is on for the service (SMS_NOTICE_PROVIDER not disabled). Returns whether a row was
 * written.
 */
export async function queueSmsDelivery(
  run: SqlRunner,
  input: { notificationId: string; userId: string; actorUserId: string | null; code: string },
  templates: Readonly<Record<string, string>>,
): Promise<boolean> {
  const entry = SMS_CODES[input.code];
  if (!entry) return false;
  const settings = smsChannelSettings(await noticeChannelsSetting(run));
  if (!smsCodesNow(settings, templates).has(input.code)) return false;
  const facts = await channelFacts(run, 'sms', input.userId, input.actorUserId, entry.group);
  if (!facts) return false;
  const decision = channelDecision({
    channel: 'sms',
    code: input.code,
    codeAllowed: true,
    recipientState: facts.state,
    blocked: facts.blocked,
    groupEnabled: facts.groupEnabled,
    consented: facts.consented,
    addressReady: facts.addressReady,
  });
  if (decision !== 'send') return false;
  const rows = await run(
    `INSERT INTO notification_deliveries (notification_id, channel, template_version, status, next_attempt_at)
     VALUES ($1::uuid, 'sms', $2::int, 'queued', now() + make_interval(mins => $3::int))
     ON CONFLICT (notification_id, channel) WHERE channel <> 'push' DO NOTHING
     RETURNING id`,
    [input.notificationId, SMS_TEMPLATE_VERSION, settings.sendDelayMin],
  );
  return rows.length > 0;
}

/**
 * The email half of the outbox (W4.05), shared by the API's `NotificationService.emit` and the
 * worker's `emitMemberNotice`: in the notice's own transaction, one queued email row when the code
 * may go by email now, the person has a verified address and the group's email preference, consent
 * and no block allow it. The row waits `send_delay_min` (estimate) so a person active in the app
 * reads the notice there first; the worker's sweeper picks it up when due. The caller checks first
 * that email is on for the service (EMAIL_PROVIDER, D-S2-4502). Returns whether a row was written.
 */
export async function queueEmailDelivery(
  run: SqlRunner,
  input: { notificationId: string; userId: string; actorUserId: string | null; code: string },
): Promise<boolean> {
  const entry = EMAIL_CODES[input.code];
  if (!entry) return false;
  const settings = emailChannelSettings(await noticeChannelsSetting(run));
  if (!settings.codes.has(input.code)) return false;
  const facts = await channelFacts(run, 'email', input.userId, input.actorUserId, entry.group);
  if (!facts) return false;
  const decision = channelDecision({
    channel: 'email',
    code: input.code,
    codeAllowed: true,
    recipientState: facts.state,
    blocked: facts.blocked,
    groupEnabled: facts.groupEnabled,
    consented: facts.consented,
    addressReady: facts.addressReady,
  });
  if (decision !== 'send') return false;
  const rows = await run(
    `INSERT INTO notification_deliveries (notification_id, channel, template_version, status, next_attempt_at)
     VALUES ($1::uuid, 'email', $2::int, 'queued', now() + make_interval(mins => $3::int))
     ON CONFLICT (notification_id, channel) WHERE channel <> 'push' DO NOTHING
     RETURNING id`,
    [input.notificationId, EMAIL_TEMPLATE_VERSION, settings.sendDelayMin],
  );
  return rows.length > 0;
}
