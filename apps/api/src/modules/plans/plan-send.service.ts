import { Inject, Injectable } from '@nestjs/common';
import { type ConversationPlan, type Message, type SendPlanToConversation } from '@tatva/contracts';
import { screenText } from '@tatva/core';
import { reraCarpetArea } from '@tatva/design';
import type { DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import { ServerEventsService } from '../../common/analytics/server-events.service';
import type { UserActor } from '../../common/access/current-user.decorator';
import { AuditService } from '../../common/audit/audit.service';
import { ApiError } from '../../common/errors/api-error';
import { ENV, type Env } from '../../config/env';
import { DB } from '../../infra/infra.module';
import { ConversationsService } from '../conversations/conversations.service';
import { planAccess } from './plan-access';
import { toShared } from './plan-shares.service';
import { PlansService } from './plans.service';

const firstName = (name: string | null | undefined) => name?.trim().split(/\s+/)[0] || null;

/** The professional's web view of a plan sent into their conversation (D-BF-1400 route family). */
export const conversationPlanPath = (conversationId: string, planId: string) =>
  `/studio/plan/received/${conversationId}/${planId}`;

/**
 * BF-140 running DS-061: send a saved plan into a conversation with a professional, and the
 * professional's read of it. Conversations, not leads (the marketing `POST /leads` route is not
 * used). Owner only. A `plan_shares` row of kind `conversation` gives the read; the `plan` card is a
 * snapshot with no scene and no phone number. No payment, quote, contract or acceptance is made.
 * The hand-off pack (DXF, BOQ without rates, PDF) waits on BF-160's pack builder (records SKIPPED).
 */
@Injectable()
export class PlanSendService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(ENV) private readonly env: Env,
    private readonly plans: PlansService,
    private readonly conversations: ConversationsService,
    private readonly audit: AuditService,
    private readonly events: ServerEventsService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  async send(
    actor: UserActor,
    planId: string,
    body: SendPlanToConversation,
    key: string | undefined,
  ): Promise<{ status: number; body: Message; replayed: boolean }> {
    await this.plans.assertOn();
    const me = actor.userId;
    if (body.note && screenText(body.note) !== null) throw new ApiError('BLOCKED_TEXT');
    // Owner first: anyone else (an editor included) is 404 before the conversation is looked at.
    await planAccess(this.db, me, planId, 'owner');
    try {
      return await this.conversations.sharePlan(
        actor,
        body.conversation_id,
        planId,
        async (tx, info) => {
          const { plan } = await planAccess(tx, me, planId, 'owner', true);
          const detail = this.plans.toDetail(plan);
          const [live] = (await tx.execute(sql`
            SELECT id FROM plan_shares
             WHERE plan_id = ${planId} AND kind = 'conversation'
               AND conversation_id = ${info.conversationId} AND revoked_at IS NULL
             LIMIT 1`)) as unknown as { id: string }[];
          let shareId = live?.id;
          if (!shareId) {
            const [row] = (await tx.execute(sql`
              INSERT INTO plan_shares (plan_id, kind, conversation_id, created_by)
              VALUES (${planId}, 'conversation', ${info.conversationId}, ${me})
              RETURNING id`)) as unknown as { id: string }[];
            shareId = row!.id;
          }
          const carpet = reraCarpetArea(detail.scene).value_mm2;
          const card = {
            type: 'plan',
            plan_id: planId,
            share_id: shareId,
            title: detail.title,
            version: detail.current_version,
            rooms_count: detail.scene.rooms.length,
            carpet_area_m2: carpet === null ? null : Math.round(carpet / 10_000) / 100,
            status: detail.status,
          };
          const link = `${this.env.PUBLIC_WEB_URL ?? ''}${conversationPlanPath(info.conversationId, planId)}`;
          const fallback = `${info.senderFirstName} sent a plan: ${detail.title}. Open it on the web: ${link}`;
          await this.audit.write(tx, {
            actor: { actorType: 'user', actorId: me },
            action: 'plan_share.conversation_send',
            entityType: 'home_plan',
            entityId: planId,
            after: { share_id: shareId, conversation_id: info.conversationId },
          });
          await this.events.write(
            tx,
            { userId: me, role: actor.activeRole },
            'plan_sent_to_professional',
            { plan_id: planId, conversation_id: info.conversationId },
          );
          return { card, fallback: fallback.slice(0, 4000) };
        },
        body.note,
        key,
      );
    } catch (err) {
      // The conversation's refusal in the plan's own words (declined, blocked, not a participant).
      if (err instanceof ApiError && err.code === 'BOARD_SHARE_TARGET_INVALID')
        throw new ApiError('PLAN_SEND_TARGET_INVALID', err.details);
      throw err;
    }
  }

  /**
   * The professional's (or the homeowner's) read through the conversation: a participant of the
   * conversation, a live conversation share, a plan not deleted. The current version only, with the
   * homeowner's first name and the version that was sent. Anything else is 404.
   */
  async byConversation(
    actor: UserActor,
    conversationId: string,
    planId: string,
  ): Promise<ConversationPlan> {
    await this.plans.assertOn();
    const me = actor.userId;
    const rows = (await this.db.execute(sql`
      SELECT p.id, p.title, p.current_version, p.updated_at, v.scene, v.findings, v.errors,
             v.warnings, v.status, ou.name AS owner_name,
             (SELECT (m.card->>'version')::int FROM messages m
               WHERE m.conversation_id = c.id AND m.kind::text = 'plan' AND m.card->>'share_id' = s.id::text
               ORDER BY m.created_at DESC LIMIT 1) AS sent_version
        FROM plan_shares s
        JOIN conversations c ON c.id = s.conversation_id
        JOIN professionals pr ON pr.id = c.professional_id
        JOIN home_plans p ON p.id = s.plan_id AND p.deleted_at IS NULL
        JOIN home_plan_versions v ON v.plan_id = p.id AND v.version = p.current_version
        JOIN users ou ON ou.id = p.owner_user_id
       WHERE s.plan_id = ${planId} AND s.conversation_id = ${conversationId}
         AND s.kind = 'conversation' AND s.revoked_at IS NULL
         AND (c.homeowner_user_id = ${me} OR pr.user_id = ${me})
       LIMIT 1`)) as unknown as (Parameters<PlansService['toDetail']>[0] & {
      owner_name: string | null;
      sent_version: number | null;
    })[];
    const row = rows[0];
    if (!row) throw new ApiError('NOT_FOUND');
    const detail = this.plans.toDetail(row);
    return {
      ...toShared(detail),
      homeowner_first_name: firstName(row.owner_name),
      sent_version: row.sent_version ?? detail.current_version,
    };
  }
}
