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
