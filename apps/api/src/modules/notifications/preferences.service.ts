import { Inject, Injectable } from '@nestjs/common';
import type {
  Badges,
  NotificationPreferences,
  PreferenceGroup,
  PreferencesQuery,
  UpdatePreferences,
} from '@tatva/contracts';
import { emailGroups, OFFABLE_GROUPS, type PushGroup, smsGroups } from '@tatva/core';
import { type DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ServerEventsService } from '../../common/analytics/server-events.service';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import { DevicesService } from './devices.service';
import { NoticeEmailService } from './notice-email.service';
import { NoticeSmsService } from './notice-sms.service';

/** A-19 row order (main sheet): what the member chooses first, then what is always on. */
const ORDER: readonly PushGroup[] = ['messages', 'security', 'account', 'verification', 'safety'];

/**
 * Notification preferences and badges (08 lines 827 to 872, D-P11-06, D-P11-11, D-P11-26).
 * Push, from W4.05 email and from W4.06 SMS per group; quiet hours are not built. A missing
 * preference row means enabled; only `messages` can be turned off, everything else keeps the account
 * safe and answers 422. Email rows exist only for groups with an email code (EMAIL_CODES leaves the
 * locked groups out), only while email notices are on, and only for a caller that asks with
 * `channels=email`, so an installed build that parses the answer strictly sees no change. SMS rows
 * follow the same rule (W4.06): only groups with an SMS code that has a template id now, only while
 * SMS notices are on, and only for a caller whose `channels` names `sms`; a build that asks for
 * `email` alone never sees an SMS row or field.
 */
@Injectable()
export class PreferencesService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly devices: DevicesService,
    private readonly events: ServerEventsService,
    private readonly email: NoticeEmailService,
    private readonly sms: NoticeSmsService,
  ) {}

  async get(userId: string, query: PreferencesQuery = {}): Promise<NotificationPreferences> {
    const roles = (await this.db.db.execute(sql`
      SELECT role FROM user_roles WHERE user_id = ${userId}`)) as unknown as { role: string }[];
    const isPro = roles.some((r) => r.role === 'professional');
    const off = (await this.db.db.execute(sql`
      SELECT event_group, channel::text AS channel FROM notification_preferences
       WHERE user_id = ${userId} AND channel IN ('push', 'email', 'sms') AND NOT enabled`)) as unknown as {
      event_group: string;
      channel: string;
    }[];
    const disabled = new Set(off.map((r) => `${r.channel}:${r.event_group}`));
    const shown = ORDER.filter((g) => g !== 'verification' || isPro);
    const groups = shown.map((group): PreferenceGroup => ({
      group,
      channel: 'push',
      enabled: !disabled.has(`push:${group}`),
      locked: !OFFABLE_GROUPS.has(group),
    }));
    const [pushAvailable, device] = await Promise.all([
      this.devices.pushAvailable(userId),
      this.devices.ownState(userId, query.installation_id),
    ]);
    let result: NotificationPreferences = { groups, push_available: pushAvailable, device };
    const asked = new Set((query.channels ?? '').split(',').filter(Boolean));
    if (asked.has('email')) {
      if (!this.email.on) {
        result = { ...result, email_available: false, email: null };
      } else {
        const withEmail = new Set(emailGroups(await this.email.settings()));
        for (const group of shown.filter((g) => withEmail.has(g))) {
          groups.push({
            group,
            channel: 'email',
            enabled: !disabled.has(`email:${group}`),
            locked: !OFFABLE_GROUPS.has(group),
          });
        }
        const email = await this.email.state(userId);
        result = { ...result, email_available: email.status === 'verified', email };
      }
    }
    if (asked.has('sms')) {
      if (!this.sms.on) {
        result = { ...result, sms_available: false, sms: null };
      } else {
        const withSms = new Set(smsGroups(await this.sms.codesNow()));
        for (const group of shown.filter((g) => withSms.has(g))) {
          groups.push({
            group,
            channel: 'sms',
            enabled: !disabled.has(`sms:${group}`),
            locked: !OFFABLE_GROUPS.has(group),
          });
        }
        const sms = await this.sms.target(userId);
        result = { ...result, sms_available: sms !== null && withSms.size > 0, sms };
      }
    }
    return result;
  }

  async update(
    actor: UserActor,
    body: UpdatePreferences,
    query: PreferencesQuery = {},
  ): Promise<NotificationPreferences> {
    const withEmail = this.email.on ? new Set(emailGroups(await this.email.settings())) : null;
    const withSms = this.sms.on ? new Set(smsGroups(await this.sms.codesNow())) : null;
    for (const g of body.groups) {
      if (!(ORDER as readonly string[]).includes(g.group)) {
        throw new ApiError('VALIDATION_FAILED', { field: 'groups' });
      }
      if (!OFFABLE_GROUPS.has(g.group as PushGroup)) {
        throw new ApiError('LOCKED_PREFERENCE', { group: g.group });
      }
      // An email row only for a group that can carry email now, and only while email is on.
      if (g.channel === 'email' && !withEmail?.has(g.group as PushGroup)) {
        throw new ApiError('VALIDATION_FAILED', { field: 'channel' });
      }
      // W4.06: an SMS row likewise only for a group that can carry SMS now.
      if (g.channel === 'sms' && !withSms?.has(g.group as PushGroup)) {
        throw new ApiError('VALIDATION_FAILED', { field: 'channel' });
      }
    }
    await this.db.db.transaction(async (tx) => {
      for (const g of body.groups) {
        const channel = g.channel ?? 'push';
        const changed = (await tx.execute(sql`
          INSERT INTO notification_preferences (user_id, event_group, channel, enabled)
          VALUES (${actor.userId}, ${g.group}::notification_group, ${channel}::notification_channel, ${g.enabled})
          ON CONFLICT (user_id, event_group, channel) DO UPDATE SET enabled = EXCLUDED.enabled
            WHERE notification_preferences.enabled IS DISTINCT FROM EXCLUDED.enabled
          RETURNING 1`)) as unknown as unknown[];
        // A row that was already in that state is no change and no event; a first save of the
        // default ("on") is still recorded, since the member chose it.
        if (changed.length > 0) {
          await this.events.write(
            tx,
            { userId: actor.userId, role: actor.activeRole },
            'notification_pref_changed',
            { notification_key: g.group as 'messages', channel, enabled: g.enabled },
          );
        }
      }
    });
    return this.get(actor.userId, query);
  }

  /**
   * The three counts the app draws (D-P11-11): unread notices for the bell, and for the active
   * role the unread messages and the conversations holding them (the Messages tab). Hidden
   * messages and the member's own never count, as in GET /conversations.
   */
  async badges(actor: UserActor): Promise<Badges> {
    const me = actor.userId;
    const [n] = (await this.db.db.execute(sql`
      SELECT count(*)::int AS n FROM notifications
       WHERE user_id = ${me} AND read_at IS NULL`)) as unknown as { n: number }[];
    const side = actor.activeRole;
    if (!side) {
      return { notifications: n?.n ?? 0, messages: 0, conversations_with_unread: 0 };
    }
    const mine = side === 'homeowner' ? sql`c.homeowner_user_id = ${me}` : sql`pr.user_id = ${me}`;
    const marker =
      side === 'homeowner'
        ? sql.raw('c.homeowner_last_read_message_id')
        : sql.raw('c.professional_last_read_message_id');
    const [m] = (await this.db.db.execute(sql`
      SELECT coalesce(sum(u.n), 0)::int AS messages, count(*) FILTER (WHERE u.n > 0)::int AS conversations
        FROM conversations c
        JOIN professionals pr ON pr.id = c.professional_id
        LEFT JOIN messages mk ON mk.id = ${marker}
        CROSS JOIN LATERAL (
          SELECT count(*)::int AS n FROM messages um
           WHERE um.conversation_id = c.id AND um.moderation_hidden_at IS NULL
             AND um.sender_user_id IS DISTINCT FROM ${me}
             AND (mk.id IS NULL OR (um.created_at, um.id) > (mk.created_at, mk.id))) u
       WHERE ${mine}`)) as unknown as { messages: number; conversations: number }[];
    return {
      notifications: n?.n ?? 0,
      messages: m?.messages ?? 0,
      conversations_with_unread: m?.conversations ?? 0,
    };
  }
}
