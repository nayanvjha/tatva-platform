import { Injectable } from '@nestjs/common';
import { schema } from '@tatva/db';
import { currentRequestId } from '../request-context';
import type { Tx } from '../database/transaction';
import { redactForAudit } from './redact';

export type AuditEntry =
  | { actorType: 'system'; actorId?: undefined; reason?: string }
  | { actorType: 'user'; actorId: string; reason?: string }
  | { actorType: 'staff'; actorId: string; reason: string };

export interface AuditWrite {
  actor: AuditEntry;
  /** Dotted action name, e.g. "staff.bootstrap_super_admin". */
  action: string;
  entityType: string;
  entityId?: string | null;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  ip?: string | null;
  userAgent?: string | null;
}

/**
 * Writes one audit_log row inside the caller's transaction (08 §1.14): if the audit insert
 * fails, the business change fails with it. audit_log is append-only at the database level.
 */
@Injectable()
export class AuditService {
  async write(tx: Tx, entry: AuditWrite): Promise<void> {
    if (!/^[a-z][a-z0-9_]*(\.[a-z0-9][a-z0-9_]*)+$/.test(entry.action)) {
      throw new Error(`audit action must be dotted snake_case: ${entry.action}`);
    }
    await tx.insert(schema.auditLog).values({
      actorType: entry.actor.actorType,
      actorId: entry.actor.actorId ?? null,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      before: redactForAudit(entry.before),
      after: redactForAudit(entry.after),
      reason: entry.actor.reason ?? null,
      requestId: currentRequestId() ?? null,
      ip: entry.ip ?? null,
      userAgent: entry.userAgent ?? null,
    });
  }
}
