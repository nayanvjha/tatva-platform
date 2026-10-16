import { Inject, Injectable } from '@nestjs/common';
import type { Me, NextStep } from '@tatva/contracts';
import { phoneLast2 } from '@tatva/core';
import { type DbHandle, schema } from '@tatva/db';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import { LegalNoticesService } from './legal-notices.service';

type Runner = DbHandle['db'] | Parameters<Parameters<DbHandle['db']['transaction']>[0]>[0];

export interface ConsentState {
  required: boolean;
  reason: 'first_consent' | 'material_change' | null;
  noticeIds: string[];
}

/** Builds the `Me` resource (08 §2.2) and the post-sign-in route (`next`). */
@Injectable()
export class MeService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly notices: LegalNoticesService,
  ) {}

  /** What consent the user still owes: first consent while pending, or a material notice change. */
  async consentState(
    userId: string,
    status: string,
    runner: Runner = this.db.db,
  ): Promise<ConsentState> {
    const current = await this.notices.current('en');
    if (status === 'pending_consent') {
      return { required: true, reason: 'first_consent', noticeIds: current.map((n) => n.id) };
    }
    const material = current.filter((n) => n.material_change);
    if (material.length === 0) return { required: false, reason: null, noticeIds: [] };
    const given = await runner
      .select({ noticeId: schema.consents.noticeId })
      .from(schema.consents)
      .where(
        and(
          eq(schema.consents.userId, userId),
          eq(schema.consents.action, 'given'),
          inArray(
            schema.consents.noticeId,
            material.map((n) => n.id),
          ),
        ),
      );
    const have = new Set(given.map((g) => g.noticeId));
    const missing = material.filter((n) => !have.has(n.id)).map((n) => n.id);
    return missing.length > 0
      ? { required: true, reason: 'material_change', noticeIds: missing }
      : { required: false, reason: null, noticeIds: [] };
  }

  async build(userId: string, runner: Runner = this.db.db): Promise<Me> {
    const [user] = await runner.select().from(schema.users).where(eq(schema.users.id, userId));
    if (!user || user.status === 'deleted' || !user.phone) throw new ApiError('SESSION_EXPIRED');
    const roles = await runner
      .select({ role: schema.userRoles.role })
      .from(schema.userRoles)
      .where(eq(schema.userRoles.userId, userId));
    const consent = await this.consentState(userId, user.status, runner);
    const [pro] = await runner
      .select({
        id: schema.professionals.id,
        slug: schema.professionals.slug,
        verificationStatus: schema.professionals.verificationStatus,
        onboardingStep: schema.professionals.onboardingStep,
        onboardingCompletedAt: schema.professionals.onboardingCompletedAt,
        deletedAt: schema.professionals.deletedAt,
      })
      .from(schema.professionals)
      .where(eq(schema.professionals.userId, userId));
    const professional = pro && !pro.deletedAt ? pro : null;
    const [deletion] = await runner
      .select()
      .from(schema.dataRequests)
      .where(
        and(
          eq(schema.dataRequests.userId, userId),
          eq(schema.dataRequests.kind, 'deletion'),
          inArray(schema.dataRequests.status, ['pending', 'processing', 'exception']),
        ),
      )
      .orderBy(desc(schema.dataRequests.requestedAt))
      .limit(1);
    const roleList = roles.map((r) => r.role).sort();
    return {
      id: user.id,
      name: user.name,
      phone_last2: phoneLast2(user.phone),
      email: user.email,
      email_verified: user.emailVerifiedAt !== null,
      email_pending: user.email !== null && user.emailVerifiedAt === null,
      locale: user.locale,
      roles: roleList,
      active_role: user.activeRole,
      status: user.status,
      push_quiet_hours: user.pushQuietHours,
      contact_warning_seen: user.contactWarningSeenAt !== null,
      consent: {
        required: consent.required,
        reason: consent.reason,
        notice_ids: consent.noticeIds,
      },
      onboarding: {
        name_done: user.name !== null,
        role_done: user.activeRole !== null,
        // Homeowner and professional onboarding are built in P4.
        homeowner_done: roleList.includes('homeowner') ? user.homeownerOnboardedAt !== null : null,
        // P-01 until the first save (P-02) creates the row; then the saved step.
        professional_step: roleList.includes('professional')
          ? (professional?.onboardingStep ?? 'P-01')
          : null,
        professional_done: roleList.includes('professional')
          ? professional?.onboardingCompletedAt != null
          : null,
      },
      // A suspended member who asked for deletion keeps the hold on record (restore returns them
      // to suspended), so the hold is still reported while the deletion is pending (A-17
      // "Deletion also scheduled").
      suspension:
        (user.status === 'suspended' || user.status === 'deletion_pending') &&
        user.suspendedAt &&
        user.suspensionReasonCode
          ? { reason_code: user.suspensionReasonCode, since: user.suspendedAt.toISOString() }
          : null,
      deletion: deletion
        ? {
            request_id: deletion.id,
            status: deletion.status,
            requested_at: deletion.requestedAt.toISOString(),
            execute_after: deletion.executeAfter?.toISOString() ?? null,
          }
        : null,
      professional: professional
        ? {
            id: professional.id,
            slug: professional.slug,
            verification_status: professional.verificationStatus,
          }
        : null,
      created_at: user.createdAt.toISOString(),
    };
  }

  /** Where the app goes after sign-in or consent (08 §2.1 POST /auth/otp/verify `next`). */
  next(me: Me): NextStep {
    if (me.status === 'suspended' || me.suspension) return 'suspended';
    if (me.status === 'deletion_pending') return 'restore';
    if (me.consent.required) return 'consent';
    if (!me.onboarding.name_done) return 'name';
    if (!me.onboarding.role_done) return 'role';
    return 'home';
  }
}
