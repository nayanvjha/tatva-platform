import { Inject, Injectable } from '@nestjs/common';
import type { CreateLead, LeadCreated } from '@tatva/contracts';
import { normalisePhone } from '@tatva/core';
import { type DbHandle, schema } from '@tatva/db';
import { ServerEventsService } from '../../common/analytics/server-events.service';
import { AuditService } from '../../common/audit/audit.service';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';

const invalid = (path: string, rule: string) =>
  new ApiError('VALIDATION_FAILED', { fields: [{ path, rule }] });

/**
 * `POST /leads` (08 §2.16, SEO-011, MVP-D-037): a marketing website form submission, stored only.
 * The lead, its audit row (actor system, no personal values) and the guest event
 * `lead_submitted` (never forwarded) commit together. No consents row is written: the lead has
 * no user; `consent_notice_id` records the notice shown. NTF-45 (email to ops) is not sent while
 * the email channel is cut (MVP-D-119); ops read leads with a database script for now.
 */
@Injectable()
export class LeadsService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly audit: AuditService,
    private readonly events: ServerEventsService,
  ) {}

  async create(body: CreateLead): Promise<LeadCreated> {
    const phone = body.phone === undefined ? null : normalisePhone(body.phone);
    if (body.phone !== undefined && !phone) throw invalid('phone', 'phone_invalid');
    const sql = this.db.sql;
    if (body.category_id) {
      const [c] =
        await sql`SELECT 1 FROM categories WHERE id = ${body.category_id} AND status = 'active'`;
      if (!c) throw invalid('category_id', 'unknown_category');
    }
    if (body.locality_id) {
      const [l] = await sql`SELECT 1 FROM localities WHERE id = ${body.locality_id} AND active`;
      if (!l) throw invalid('locality_id', 'unknown_locality');
    }
    // A current or earlier notice (08 §2.16, D-P8-26).
    const [n] = await sql`SELECT 1 FROM legal_notices WHERE id = ${body.consent_notice_id}`;
    if (!n) throw invalid('consent_notice_id', 'unknown_notice');

    const utm = body.utm && Object.values(body.utm).some((v) => v) ? body.utm : null;
    return this.db.db.transaction(async (tx) => {
      const [lead] = await tx
        .insert(schema.leads)
        .values({
          kind: body.kind,
          name: body.name ?? null,
          phone,
          email: body.email ?? null,
          categoryId: body.category_id ?? null,
          localityId: body.locality_id ?? null,
          message: body.message ?? null,
          source: body.source ?? null,
          utm: utm as Record<string, string> | null,
          consentNoticeId: body.consent_notice_id,
        })
        .returning({ id: schema.leads.id });
      await this.audit.write(tx, {
        actor: { actorType: 'system' },
        action: 'lead.create',
        entityType: 'lead',
        entityId: lead!.id,
        after: {
          kind: body.kind,
          category_id: body.category_id ?? null,
          locality_id: body.locality_id ?? null,
        },
      });
      await this.events.write(tx, { guest: true }, 'lead_submitted', {
        lead_kind: body.kind,
        category_id: body.category_id ?? null,
        locality_id: body.locality_id ?? null,
        utm_source: utm?.source ?? null,
        utm_medium: utm?.medium ?? null,
        utm_campaign: utm?.campaign ?? null,
      });
      return { lead_id: lead!.id };
    });
  }
}
