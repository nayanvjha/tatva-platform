import { Inject, Injectable } from '@nestjs/common';
import {
  AADHAAR_UNMASKED_NOTE,
  type AdminVerificationCase,
  type AdminVerificationCoa,
  type AdminVerificationDocument,
  type AdminVerificationReference,
  type CoaCheck,
  type DocumentDecision,
  type ReferenceOutcomeUpdate,
  type RevealRequest,
  type RevealResult,
  type VerificationDecision,
  type VerificationDecisionResult,
  type VerificationReasonCode,
} from '@tatva/contracts';
import {
  ntf10Verified,
  ntf11NeedsMore,
  ntf12Rejected,
  ntf49ChangeApproved,
  ntf50ChangeNotApproved,
  verificationDecisionDedupeKey,
  verificationReasonText,
} from '@tatva/core';
import { type DbHandle, schema } from '@tatva/db';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { StaffActor } from '../../common/access/current-user.decorator';
import { ServerEventsService } from '../../common/analytics/server-events.service';
import { AuditService } from '../../common/audit/audit.service';
import type { Tx } from '../../common/database/transaction';
import { ApiError } from '../../common/errors/api-error';
import { FIELD_CRYPTO, type FieldCrypto } from '../../common/field-crypto';
import { DB } from '../../infra/infra.module';
import { NotificationService } from '../notifications/notification.service';
import { ProfessionalsService } from '../professionals/professionals.service';
import { proposedField } from '../verification/rereview';
import {
  decisionBlockers,
  decisionNeedsReasonCode,
  erasesReferenceContacts,
  referenceNeedsReplacement,
} from '../verification/rules';
import { caseTransition, type CaseEvent } from '../verification/state';
import type { CaseRow } from '../verification/verification-reads';
import { VerificationViews } from '../verification/verification-views';
import { AdminVerificationViews, documentFileState } from './admin-verification-views';

type ReferenceItem = schema.VerificationReferenceItem;
type ProRow = typeof schema.professionals.$inferSelect;

const HOUR_MS = 3_600_000;
const EVENT: Record<VerificationDecision['outcome'], CaseEvent> = {
  verified: 'decide_verified',
  needs_more: 'decide_needs_more',
  rejected: 'decide_rejected',
};

/**
 * Staff verification writes and the audited reads (P7-PLAN §5 routes 7 to 12; SRS §14; D-P7-10,
 * D-P7-11, D-P7-25, D-P7-34). Every write is one transaction with its audit row (the staff reason
 * from the header). Item decisions need an open `pending` case; a decided case is immutable and
 * answers 409 `INVALID_STATE` naming who decided first. Numbers and phones are never logged or
 * audited; the reveal returns one value with `no-store`.
 */
@Injectable()
export class AdminVerificationService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    @Inject(FIELD_CRYPTO) private readonly crypto: FieldCrypto,
    private readonly read: AdminVerificationViews,
    private readonly views: VerificationViews,
    private readonly professionals: ProfessionalsService,
    private readonly notifications: NotificationService,
    private readonly audit: AuditService,
    private readonly events: ServerEventsService,
  ) {}

  /** Route 7: the audit row with the access reason is written before any case data is read. */
  async open(staff: StaffActor, id: string, reason: string): Promise<AdminVerificationCase> {
    const c = await this.read.caseRow(id);
    await this.db.db.transaction((tx) =>
      this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'verification.read_private',
        entityType: 'verification_case',
        entityId: c.id,
        after: { status: c.status, kind: c.kind },
      }),
    );
    return this.read.case(c.id);
  }

  /**
   * Route 8: one ID number or reference phone, audited with the access reason (D-P7-25). Erased
   * values answer 409 `INVALID_STATE`; a document without a number answers 404.
   */
  async reveal(
    staff: StaffActor,
    id: string,
    body: RevealRequest,
    reason: string,
  ): Promise<RevealResult> {
    if (!this.crypto.configured) {
      throw new ApiError('SERVICE_UNAVAILABLE', { reason: 'verification_keys_not_configured' });
    }
    return this.db.db.transaction(async (tx) => {
      const c = await this.read.caseRow(id, tx);
      let result: RevealResult;
      if (body.field === 'id_number') {
        const [doc] = await tx
          .select()
          .from(schema.verificationDocuments)
          .where(
            and(
              eq(schema.verificationDocuments.id, body.document_id),
              eq(schema.verificationDocuments.caseId, c.id),
            ),
          );
        if (!doc) throw new ApiError('NOT_FOUND');
        if (!doc.idNumberEnc || doc.encKeyVersion === null) {
          // The photo ID carries no number (D-P7-03); an erased number cannot be shown.
          if (c.status === 'withdrawn') throw new ApiError('INVALID_STATE', { reason: 'erased' });
          throw new ApiError('NOT_FOUND', { reason: 'no_number' });
        }
        result = {
          field: 'id_number',
          target_id: doc.id,
          value: this.crypto.open('vdoc.id_number', doc.idNumberEnc, doc.encKeyVersion),
        };
        await this.audit.write(tx, {
          actor: { actorType: 'staff', actorId: staff.staffId, reason },
          action: 'verification.reveal_id_number',
          entityType: 'verification_case',
          entityId: c.id,
          after: { document_id: doc.id, doc_type: doc.docType },
        });
      } else {
        const item = c.referencesData[body.reference_index];
        if (!item) throw new ApiError('NOT_FOUND');
        if (item.erased_at || !item.phone_enc || item.enc_key_version === null) {
          throw new ApiError('INVALID_STATE', { reason: 'erased' });
        }
        result = {
          field: 'reference_phone',
          target_id: String(body.reference_index),
          value: this.crypto.openText('vref.phone', item.phone_enc, item.enc_key_version),
        };
        await this.audit.write(tx, {
          actor: { actorType: 'staff', actorId: staff.staffId, reason },
          action: 'verification.reveal_reference_phone',
          entityType: 'verification_case',
          entityId: c.id,
          after: { reference_index: body.reference_index },
        });
      }
      return result;
    });
  }

  /**
   * Route 9: a decision on one document (D-P7-34). A photo still being checked cannot be decided;
   * a blocked or deleted photo can only be sent back. An unmasked Aadhaar image is sent back with
   * the fixed note and its photos are deleted at once (MVP-D-083, D-P7-04).
   */
  async decideDocument(
    staff: StaffActor,
    id: string,
    documentId: string,
    body: DocumentDecision,
    reason: string,
  ): Promise<AdminVerificationDocument> {
    if (body.status !== 'accepted' && !body.reason_code) throw new ApiError('REASON_CODE_REQUIRED');
    return this.db.db.transaction(async (tx) => {
      const c = await this.lockOpenCase(id, tx);
      const [doc] = await tx
        .select()
        .from(schema.verificationDocuments)
        .where(
          and(
            eq(schema.verificationDocuments.id, documentId),
            eq(schema.verificationDocuments.caseId, c.id),
          ),
        )
        .for('update');
      if (!doc) throw new ApiError('NOT_FOUND');
      const files = await this.read.files([doc], tx);
      const state = documentFileState(doc, files);
      if (state === 'scanning') throw new ApiError('FILE_NOT_READY', { file_state: state });
      if ((state === 'blocked' || state === 'deleted') && body.status !== 'needs_more') {
        throw new ApiError('FILE_NOT_READY', { file_state: state });
      }
      const now = new Date();
      const note = body.aadhaar_unmasked ? AADHAAR_UNMASKED_NOTE : (body.note ?? null);
      const [row] = await tx
        .update(schema.verificationDocuments)
        .set({
          status: body.status,
          reasonCode: body.status === 'accepted' ? null : body.reason_code!,
          note: body.status === 'accepted' ? null : note || null,
          decidedAt: now,
          decidedByStaffId: staff.staffId,
        })
        .where(eq(schema.verificationDocuments.id, doc.id))
        .returning();
      if (body.aadhaar_unmasked) {
        const ids = [doc.fileId, doc.backFileId].filter((x): x is string => !!x);
        if (ids.length > 0) {
          await tx
            .update(schema.files)
            .set({ deletedAt: now })
            .where(and(inArray(schema.files.id, ids), isNull(schema.files.deletedAt)));
        }
      }
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'verification.document_decide',
        entityType: 'verification_case',
        entityId: c.id,
        before: { document_id: doc.id, status: doc.status },
        after: {
          document_id: doc.id,
          status: body.status,
          reason_code: body.reason_code ?? null,
          aadhaar_unmasked: Boolean(body.aadhaar_unmasked),
        },
      });
      const names = await this.read.staffNames([staff.staffId], tx);
      return this.read.document(row!, await this.read.files([row!], tx), names);
    });
  }

  /** Route 10: a reference call outcome; not confirmed and unreachable must be replaced (D-14-4). */
  async recordReference(
    staff: StaffActor,
    id: string,
    index: number,
    body: ReferenceOutcomeUpdate,
    reason: string,
  ): Promise<AdminVerificationReference> {
    return this.db.db.transaction(async (tx) => {
      const c = await this.lockOpenCase(id, tx);
      const item = c.referencesData[index];
      if (!item) throw new ApiError('NOT_FOUND');
      if (item.erased_at) throw new ApiError('INVALID_STATE', { reason: 'erased' });
      const next: ReferenceItem = {
        ...item,
        outcome: body.outcome,
        outcome_note: body.outcome_note || null,
        needs_replacement: referenceNeedsReplacement(body.outcome),
        contacted_at: new Date().toISOString(),
        contacted_by_staff_id: staff.staffId,
      };
      const refs = c.referencesData.map((r, i) => (i === index ? next : r));
      await tx
        .update(schema.verificationCases)
        .set({ referencesData: refs })
        .where(eq(schema.verificationCases.id, c.id));
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'verification.reference_update',
        entityType: 'verification_case',
        entityId: c.id,
        before: { reference_index: index, outcome: item.outcome },
        after: { reference_index: index, outcome: body.outcome },
      });
      const names = await this.read.staffNames([staff.staffId], tx);
      return this.read.reference(next, index, names);
    });
  }

  /** Route 11: the COA register check for a case whose professional holds a COA category. */
  async recordCoa(
    staff: StaffActor,
    id: string,
    body: CoaCheck,
    reason: string,
  ): Promise<AdminVerificationCoa> {
    const today = new Date().toISOString().slice(0, 10);
    if (body.checked_on > today) {
      throw new ApiError('VALIDATION_FAILED', {
        fields: [{ path: 'checked_on', rule: 'not_in_future' }],
      });
    }
    return this.db.db.transaction(async (tx) => {
      const c = await this.lockOpenCase(id, tx);
      const pro = await this.professional(c.professionalId, tx);
      const held = await this.views.heldCategories(pro, tx);
      if (!held.some((h) => h.requiresRegistration === 'coa')) {
        throw new ApiError('ACTION_NOT_APPLICABLE', { reason: 'no_coa_category' });
      }
      const [row] = await tx
        .update(schema.verificationCases)
        .set({
          coaResult: body.result,
          coaCheckedOn: body.checked_on,
          coaCheckedByStaffId: staff.staffId,
        })
        .where(eq(schema.verificationCases.id, c.id))
        .returning();
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'professional.coa_check',
        entityType: 'verification_case',
        entityId: c.id,
        before: { result: c.coaResult },
        after: { result: body.result, checked_on: body.checked_on, note: body.note ?? null },
      });
      const names = await this.read.staffNames([staff.staffId], tx);
      return this.read.coa(row!, true, names);
    });
  }

  /**
   * Route 12: approve, ask for more or reject (SRS §14.4, D-P7-11). One transaction: case and
   * professional locked (professional first, as the owner routes lock), the state machine and the
   * decision rules, then the case, the professional's status, the COA record, reference erasure
   * on a final outcome (D-P7-10), the history row, the audit row, the in-app notice, the server
   * events and the completeness list. A re-review applies or drops its proposed change.
   */
  async decide(
    staff: StaffActor,
    id: string,
    body: VerificationDecision,
    reason: string,
  ): Promise<VerificationDecisionResult> {
    if (decisionNeedsReasonCode(body.outcome) && !body.reason_code) {
      throw new ApiError('REASON_CODE_REQUIRED');
    }
    const standard = await this.views.standard();
    const decidedId = await this.db.db.transaction(async (tx) => {
      const peek = await this.read.caseRow(id, tx);
      const pro = await this.lockProfessional(peek.professionalId, tx);
      const [c] = await tx
        .select()
        .from(schema.verificationCases)
        .where(eq(schema.verificationCases.id, id))
        .for('update');
      if (c!.status !== 'pending') {
        throw new ApiError('INVALID_STATE', await this.read.decidedFirst(c!, tx));
      }
      const next = caseTransition({
        kind: c!.kind,
        caseStatus: c!.status,
        professionalStatus: pro.verificationStatus,
        event: EVENT[body.outcome],
      });
      if (!next) throw new ApiError('INVALID_STATE', { reason: 'professional_status' });

      const docs = await this.views.documents(c!.id, tx);
      const files = await this.read.files(docs, tx);
      const held = await this.views.heldCategories(pro, tx);
      const coaRequired = held.some((h) => h.requiresRegistration === 'coa');
      const rules = decisionBlockers(body.outcome, {
        kind: c!.kind,
        documents: docs.map((d) => ({ status: d.status, fileState: documentFileState(d, files) })),
        references: c!.referencesData.map((r) => ({ outcome: r.outcome })),
        referencesRequired: standard.referencesRequired,
        coaRequired,
        coaResult: c!.coaResult,
      });
      if (rules.includes('coa_not_matched')) throw new ApiError('COA_CHECK_REQUIRED');
      if (rules.length > 0) throw new ApiError('DECISION_INCOMPLETE', { rules });

      const now = new Date();
      const erase = erasesReferenceContacts(body.outcome);
      const refs = erase ? c!.referencesData.map((r) => eraseReference(r, now)) : c!.referencesData;
      await tx
        .update(schema.verificationCases)
        .set({
          status: next.caseStatus,
          decidedAt: now,
          decidedByStaffId: staff.staffId,
          decisionReasonCode: body.outcome === 'verified' ? null : body.reason_code!,
          decisionNote: body.note || null,
          referencesData: refs,
        })
        .where(eq(schema.verificationCases.id, c!.id));

      const firstVerification = pro.verifiedAt === null;
      if (c!.kind === 'initial') {
        await tx
          .update(schema.professionals)
          .set({
            verificationStatus: next.professionalStatus,
            ...(body.outcome === 'verified' && firstVerification ? { verifiedAt: now } : {}),
          })
          .where(eq(schema.professionals.id, pro.id));
      } else if (body.outcome === 'verified' && c!.proposedChanges) {
        await this.professionals.applyProposedChanges(tx, pro.id, c!.proposedChanges);
      }
      if (body.outcome === 'verified' && c!.coaResult && c!.coaCheckedOn) {
        await tx
          .update(schema.professionals)
          .set({
            coaCheckedAt: new Date(`${c!.coaCheckedOn}T00:00:00.000Z`),
            coaCheckedByStaffId: c!.coaCheckedByStaffId,
          })
          .where(eq(schema.professionals.id, pro.id));
      }

      const kind =
        c!.kind === 're_review' && body.outcome !== 'needs_more'
          ? body.outcome === 'verified'
            ? 'change_verified'
            : 'change_not_approved'
          : body.outcome;
      const [event] = await tx
        .insert(schema.verificationEvents)
        .values({
          professionalId: pro.id,
          caseId: c!.id,
          kind,
          staffId: staff.staffId,
          reasonCode: body.outcome === 'verified' ? null : body.reason_code!,
        })
        .returning({ id: schema.verificationEvents.id });

      const sentBack =
        docs.filter((d) => d.status === 'needs_more' || d.status === 'rejected').length +
        c!.referencesData.filter((r) => r.needs_replacement).length;
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: c!.kind === 're_review' ? 'verification.decide_rereview' : 'verification.decide',
        entityType: 'verification_case',
        entityId: c!.id,
        before: { status: c!.status, professional_status: pro.verificationStatus },
        after: {
          status: next.caseStatus,
          professional_status: next.professionalStatus,
          reason_code: body.reason_code ?? null,
          items_sent_back: sentBack,
          references_erased: erase,
        },
      });

      await this.notify(tx, pro, c!, body, event!.id, sentBack);

      const reasonCodes = new Set<VerificationReasonCode>();
      if (body.reason_code) reasonCodes.add(body.reason_code);
      for (const d of docs) if (d.reasonCode) reasonCodes.add(d.reasonCode);
      const hours = Math.max(0, Math.floor((now.getTime() - c!.submittedAt.getTime()) / HOUR_MS));
      await this.events.write(tx, { staffId: staff.staffId }, 'verification_decided', {
        case_id: c!.id,
        professional_id: pro.id,
        outcome: body.outcome,
        reason_codes: [...reasonCodes],
        docs_needing_action: sentBack,
        coa_checked: c!.coaResult !== null,
        hours_since_submitted: hours,
      });
      if (c!.kind === 'initial' && body.outcome === 'verified') {
        const [localities] = await tx
          .select({ n: sql<number>`count(*)::int` })
          .from(schema.professionalLocalities)
          .where(eq(schema.professionalLocalities.professionalId, pro.id));
        await this.events.write(
          tx,
          { system: true, subjectUserId: pro.userId, role: 'professional' },
          'professional_verified',
          {
            professional_id: pro.id,
            category_id: pro.primaryCategoryId,
            locality_count: Number(localities?.n ?? 0),
            is_first_verification: firstVerification,
            hours_since_submitted: hours,
          },
        );
      }
      // A rejection puts verification back on the list; anything else keeps it off (D-P7-41).
      await this.professionals.refreshMissing(pro.id, tx);
      return c!.id;
    });
    return {
      case: await this.read.case(decidedId),
      next_case_id: await this.read.nextCaseId(decidedId),
    };
  }

  /** NTF-10, 11 or 12; a re-review NTF-49, 50 or 11 (D-P7-14). In-app only until P11. */
  private async notify(
    tx: Tx,
    pro: ProRow,
    c: CaseRow,
    body: VerificationDecision,
    decisionId: string,
    sentBack: number,
  ): Promise<void> {
    const reasonText = verificationReasonText(body.reason_code ?? null, body.note ?? null);
    const field = proposedField(c.proposedChanges) ?? 'business_name';
    const copy =
      body.outcome === 'needs_more'
        ? ntf11NeedsMore(sentBack)
        : c.kind === 're_review'
          ? body.outcome === 'verified'
            ? ntf49ChangeApproved(field)
            : ntf50ChangeNotApproved(field, reasonText)
          : body.outcome === 'verified'
            ? ntf10Verified()
            : ntf12Rejected(reasonText);
    await this.notifications.emit(tx, {
      userId: pro.userId,
      copy,
      entity: { type: 'verification_case', id: c.id },
      dedupeKey: verificationDecisionDedupeKey(copy.code, c.id, decisionId),
    });
  }

  /**
   * The case locked for an item decision; only a `pending` case takes one. Anything else answers
   * 409 `INVALID_STATE` with who decided first (the ADM-24 banner).
   */
  private async lockOpenCase(id: string, tx: Tx): Promise<CaseRow> {
    const [c] = await tx
      .select()
      .from(schema.verificationCases)
      .where(eq(schema.verificationCases.id, id))
      .for('update');
    if (!c) throw new ApiError('NOT_FOUND');
    if (c.status !== 'pending')
      throw new ApiError('INVALID_STATE', await this.read.decidedFirst(c, tx));
    return c;
  }

  private async lockProfessional(id: string, tx: Tx): Promise<ProRow> {
    const [row] = await tx
      .select()
      .from(schema.professionals)
      .where(eq(schema.professionals.id, id))
      .for('update');
    if (!row) throw new ApiError('NOT_FOUND');
    return row;
  }

  private async professional(id: string, tx: Tx): Promise<ProRow> {
    const [row] = await tx
      .select()
      .from(schema.professionals)
      .where(eq(schema.professionals.id, id));
    if (!row) throw new ApiError('NOT_FOUND');
    return row;
  }
}

/** A reference after a final decision: the outcome stays, the contact data goes (D-P7-10). */
export function eraseReference(r: ReferenceItem, now: Date): ReferenceItem {
  if (r.erased_at) return r;
  return {
    ...r,
    name_enc: null,
    phone_enc: null,
    phone_last4: null,
    enc_key_version: null,
    outcome_note: null,
    erased_at: now.toISOString(),
  };
}
