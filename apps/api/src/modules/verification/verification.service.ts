import { Inject, Injectable, Logger } from '@nestjs/common';
import { normalisePhone } from '@tatva/core';
import {
  checkIdNumber,
  ID_NUMBER_RULE_BY_DOC_TYPE,
  idNumberLast4,
  normaliseIdNumber,
  ResubmitVerification,
  SubmitVerification,
  UUID_PATTERN,
  type ValidationFieldIssue,
  type VerificationDocType,
  type VerificationStatusView,
} from '@tatva/contracts';
import { type DbHandle, schema } from '@tatva/db';
import {
  VERIFICATION_SLA_JOB,
  verificationSlaJobId,
  type VerificationSlaData,
} from '@tatva/storage';
import type { Queue } from 'bullmq';
import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ServerEventsService } from '../../common/analytics/server-events.service';
import { AuditService } from '../../common/audit/audit.service';
import type { Tx } from '../../common/database/transaction';
import { ApiError } from '../../common/errors/api-error';
import { FIELD_CRYPTO, type FieldCrypto } from '../../common/field-crypto';
import { IdempotencyService } from '../../common/idempotency/idempotency.service';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { DB, MAINTENANCE_JOBS } from '../../infra/infra.module';
import { PortfolioViews } from '../portfolio/portfolio-views';
import { ProfessionalsService } from '../professionals/professionals.service';
import type { RequirementsStandard } from './requirements';
import { evaluateSubmission, nothingMissing, type SubmittedDocument } from './rules';
import { caseTransition, refusalCode } from './state';
import { firstProjectPhotos, latestCase, type CaseRow } from './verification-reads';
import { VerificationViews, type ProRow } from './verification-views';

type VerificationReferenceItem = schema.VerificationReferenceItem;

const UNIQUE_VIOLATION = '23505';
const HOUR_MS = 3_600_000;

type Result = { status: number; body: VerificationStatusView; replayed: boolean };
type FileRow = typeof schema.files.$inferSelect;

/** A document's photos as the request names them, with where they sit in the body. */
interface PhotoRef {
  index: number;
  fileId: string;
  backFileId: string | undefined;
}

/**
 * Professional verification writes (P7-PLAN §5 routes 2 and 3; SRS §14; D-P7-03 to D-P7-11).
 * Each is one transaction: the professional row is locked, the case state machine decides,
 * documents and references are sealed (D-P7-02), and the audit row, the history row and the
 * `verification_submitted` event are written with it. The SLA job (J-08) is enqueued after
 * commit. ID numbers and reference phones are never logged, audited or returned.
 */
@Injectable()
export class VerificationService {
  private readonly logger = new Logger(VerificationService.name);

  constructor(
    @Inject(DB) private readonly db: DbHandle,
    @Inject(MAINTENANCE_JOBS) private readonly maintenance: Queue<VerificationSlaData>,
    @Inject(FIELD_CRYPTO) private readonly crypto: FieldCrypto,
    private readonly views: VerificationViews,
    private readonly portfolio: PortfolioViews,
    private readonly professionals: ProfessionalsService,
    private readonly audit: AuditService,
    private readonly events: ServerEventsService,
    private readonly idempotency: IdempotencyService,
  ) {}

  /** Route 2: POST /professionals/me/verification (VERIFY-003 to VERIFY-007). */
  async submit(actor: UserActor, raw: unknown, idempotencyKey: string | undefined) {
    const body = await this.parse(actor.userId, new ZodPipe(SubmitVerification), raw);
    this.requireKeys();
    const standard = await this.views.standard();
    const slaHours = await this.views.slaHours();
    let created: CaseRow | null = null;
    let result: Result;
    try {
      result = await this.db.db.transaction(async (tx) => {
        const pro = await this.lockProfessional(actor.userId, tx);
        return this.idempotency.run(
          tx,
          {
            userId: actor.userId,
            scope: 'POST /professionals/me/verification',
            key: idempotencyKey,
            body,
          },
          async () => {
            const latest = await latestCase(tx, pro.id);
            const next = caseTransition({
              kind: 'initial',
              caseStatus: latest?.status ?? null,
              professionalStatus: pro.verificationStatus,
              event: 'submit',
            });
            if (!next) throw new ApiError(refusalCode('submit', latest?.status ?? null));

            const photos = body.documents.map((d, index) => ({
              index,
              fileId: d.file_id,
              backFileId: d.back_file_id,
            }));
            const files = await this.checkFiles(actor.userId, photos, standard, tx);
            const held = await this.views.heldCategories(pro, tx);
            const coaRequired = held.some((c) => c.requiresRegistration === 'coa');
            const evaluation = evaluateSubmission({
              standard,
              businessName: pro.businessName,
              documents: body.documents.map(toSubmitted),
              referencesCount: body.references.length,
              firstProject: {
                state: await this.portfolio.firstProjectState(pro.id, tx),
                attachedPhotos: await firstProjectPhotos(tx, pro.id),
              },
              coaRequired,
              coaNumberOnProfile: Boolean(pro.coaRegistrationNo),
            });
            const fields: ValidationFieldIssue[] = evaluation.problems.map((p) => ({
              path: `documents.${p.index}`,
              rule: p.rule,
            }));
            if (body.references.length > standard.referencesRequired) {
              fields.push({ path: 'references', rule: 'too_many_references' });
            }
            fields.push(...(await this.ownNumber(actor.userId, body.references, tx)));
            if (fields.length > 0) throw new ApiError('VALIDATION_FAILED', { fields });
            if (!nothingMissing(evaluation.missing)) {
              throw new ApiError('MISSING_DOCUMENTS', evaluation.missing);
            }
            if (evaluation.coaMissing) throw new ApiError('COA_REQUIRED');

            const now = new Date();
            const [row] = await tx
              .insert(schema.verificationCases)
              .values({
                professionalId: pro.id,
                kind: 'initial',
                status: next.caseStatus,
                requirementsVersion: standard.version,
                referencesData: body.references.map((r) => this.sealReference(r)),
                submittedAt: now,
                slaDueAt: new Date(now.getTime() + slaHours * HOUR_MS),
              })
              .returning();
            created = row!;
            await tx.insert(schema.verificationDocuments).values(
              body.documents.map((d) => ({
                caseId: row!.id,
                slot: d.slot,
                docType: d.doc_type,
                fileId: d.file_id,
                backFileId: d.back_file_id ?? null,
                ...this.sealNumber(d.doc_type, d.id_number),
              })),
            );
            await tx
              .update(schema.professionals)
              .set({ verificationStatus: next.professionalStatus })
              .where(eq(schema.professionals.id, pro.id));
            await tx.insert(schema.verificationEvents).values({
              professionalId: pro.id,
              caseId: row!.id,
              kind: 'submitted',
            });
            const docTypes = body.documents.map((d) => d.doc_type);
            await this.audit.write(tx, {
              actor: { actorType: 'user', actorId: actor.userId },
              action: 'verification.submit',
              entityType: 'verification_case',
              entityId: row!.id,
              after: {
                doc_types: docTypes,
                references_count: body.references.length,
                requirements_version: standard.version,
                photos: files.length,
              },
            });
            await this.events.write(
              tx,
              { userId: actor.userId, role: 'professional' },
              'verification_submitted',
              {
                professional_id: pro.id,
                case_id: row!.id,
                doc_types: docTypes,
                is_resubmission: false,
                category_id: pro.primaryCategoryId,
                requires_registration: coaRequired,
              },
            );
            await this.professionals.refreshMissing(pro.id, tx);
            return {
              status: 201,
              resourceType: 'verification_case',
              resourceId: row!.id,
              body: await this.views.status(await this.reload(pro.id, tx), tx),
            };
          },
          async () => this.views.status(await this.reload(pro.id, tx), tx),
        );
      });
    } catch (err) {
      // A concurrent submit won `verification_open_uq` (MIG-04): one open case per professional.
      if (pgCode(err) === UNIQUE_VIOLATION) throw new ApiError('VERIFICATION_OPEN');
      throw err;
    }
    if (created) await this.enqueueSla(created);
    return result;
  }

  /**
   * Route 3: POST /professionals/me/verification/documents (VERIFY-017). Only the items sent
   * back are replaced; accepted items and confirmed references stay. The clock restarts. It
   * never answers 409 `VERIFICATION_OPEN`: with nothing waiting for the owner it is
   * `NO_OPEN_CASE`.
   */
  async resubmit(actor: UserActor, raw: unknown, idempotencyKey: string | undefined) {
    const body = await this.parse(actor.userId, new ZodPipe(ResubmitVerification), raw);
    this.requireKeys();
    const standard = await this.views.standard();
    const slaHours = await this.views.slaHours();
    let changed: CaseRow | null = null;
    const result: Result = await this.db.db.transaction(async (tx) => {
      const pro = await this.lockProfessional(actor.userId, tx);
      return this.idempotency.run(
        tx,
        {
          userId: actor.userId,
          scope: 'POST /professionals/me/verification/documents',
          key: idempotencyKey,
          body,
        },
        async () => {
          const c = await latestCase(tx, pro.id);
          const next = c
            ? caseTransition({
                kind: c.kind,
                caseStatus: c.status,
                professionalStatus: pro.verificationStatus,
                event: 'resubmit',
              })
            : null;
          if (!c || !next) throw new ApiError(refusalCode('resubmit', c?.status ?? null));
          const [locked] = await tx
            .select()
            .from(schema.verificationCases)
            .where(eq(schema.verificationCases.id, c.id))
            .for('update');

          const docs = await this.views.documents(c.id, tx);
          const byId = new Map(docs.map((d) => [d.id, d]));
          const fields: ValidationFieldIssue[] = [];
          const replaced = new Set<string>();
          body.documents.forEach((d, i) => {
            const doc = byId.get(d.replaces_document_id);
            if (!doc) throw new ApiError('NOT_FOUND', { reason: 'document_not_found' });
            if (replaced.has(doc.id)) {
              fields.push({ path: `documents.${i}.replaces_document_id`, rule: 'document_twice' });
            }
            replaced.add(doc.id);
            if (doc.status !== 'needs_more' && doc.status !== 'rejected') {
              throw new ApiError('DOCUMENT_NOT_REPLACEABLE', {
                document_index: i,
                status: doc.status,
              });
            }
          });
          const refs = locked!.referencesData;
          const replacedRefs = new Set<number>();
          body.references.forEach((r, i) => {
            const item = refs[r.replaces_index];
            if (!item) {
              fields.push({ path: `references.${i}.replaces_index`, rule: 'unknown_reference' });
              return;
            }
            if (replacedRefs.has(r.replaces_index)) {
              fields.push({ path: `references.${i}.replaces_index`, rule: 'reference_twice' });
            }
            replacedRefs.add(r.replaces_index);
            if (!item.needs_replacement) {
              throw new ApiError('DOCUMENT_NOT_REPLACEABLE', {
                reference_index: r.replaces_index,
              });
            }
          });

          // Each replacement fits the standard (another document of the same slot may be chosen).
          const merged = body.documents.map((d) => ({
            slot: byId.get(d.replaces_document_id)!.slot,
            docType: d.doc_type ?? byId.get(d.replaces_document_id)!.docType,
            hasIdNumber: d.id_number !== undefined,
            hasBackPhoto: d.back_file_id !== undefined,
          }));
          const evaluation = evaluateSubmission({
            standard,
            businessName: pro.businessName,
            documents: merged,
            referencesCount: standard.referencesRequired,
            firstProject: { state: 'published', attachedPhotos: Number.MAX_SAFE_INTEGER },
            coaRequired: false,
            coaNumberOnProfile: true,
          });
          for (const p of evaluation.problems) {
            fields.push({ path: `documents.${p.index}`, rule: p.rule });
          }
          // The contract checks a number's format only when the request names the type.
          merged.forEach((m, i) => {
            const number = body.documents[i]!.id_number;
            const rule = ID_NUMBER_RULE_BY_DOC_TYPE[m.docType as VerificationDocType];
            if (number !== undefined && rule && checkIdNumber(rule, number) !== 'ok') {
              fields.push({ path: `documents.${i}.id_number`, rule: 'id_number_format' });
            }
          });
          fields.push(...(await this.ownNumber(actor.userId, body.references, tx)));
          // A new reference may not repeat a reference that stays.
          const kept = refs
            .map((item, index) => ({ item, index }))
            .filter(({ index, item }) => !replacedRefs.has(index) && !item.erased_at);
          const keptPhones = new Set(kept.map(({ item }) => this.openPhone(item)));
          body.references.forEach((r, i) => {
            if (keptPhones.has(r.phone)) {
              fields.push({ path: `references.${i}.phone`, rule: 'same_phone_twice' });
            }
          });
          if (fields.length > 0) throw new ApiError('VALIDATION_FAILED', { fields });

          // Every flagged item must come back (422 names what is still missing).
          const flaggedDocs = docs.filter(
            (d) => d.status === 'needs_more' || d.status === 'rejected',
          );
          const missingSlots = flaggedDocs.filter((d) => !replaced.has(d.id)).map((d) => d.slot);
          const missingRefs = refs.filter(
            (item, index) => item.needs_replacement && !replacedRefs.has(index),
          ).length;
          if (missingSlots.length > 0 || missingRefs > 0) {
            throw new ApiError('MISSING_DOCUMENTS', {
              slots: missingSlots,
              references_missing: missingRefs,
              first_project: false,
            });
          }

          const photos: PhotoRef[] = body.documents.map((d, index) => ({
            index,
            fileId: d.file_id,
            backFileId: d.back_file_id,
          }));
          await this.checkFiles(actor.userId, photos, standard, tx);

          const now = new Date();
          const oldFiles: string[] = [];
          for (const d of body.documents) {
            const doc = byId.get(d.replaces_document_id)!;
            const docType = d.doc_type ?? doc.docType;
            for (const f of [doc.fileId, doc.backFileId]) if (f) oldFiles.push(f);
            await tx
              .update(schema.verificationDocuments)
              .set({
                docType,
                fileId: d.file_id,
                backFileId: d.back_file_id ?? null,
                ...this.sealNumber(docType, d.id_number),
                status: 'pending',
                reasonCode: null,
                note: null,
                decidedAt: null,
                decidedByStaffId: null,
                replacedAt: now,
              })
              .where(eq(schema.verificationDocuments.id, doc.id));
          }
          // The replaced photos have no other use: they go now, not when J-15 finds them (D-P7-60).
          if (oldFiles.length > 0) {
            await tx
              .update(schema.files)
              .set({ deletedAt: now })
              .where(and(inArray(schema.files.id, oldFiles), isNull(schema.files.deletedAt)));
          }
          const nextRefs: VerificationReferenceItem[] = refs.map((item, index) => {
            const replacement = body.references.find((r) => r.replaces_index === index);
            return replacement ? this.sealReference(replacement) : item;
          });
          const [row] = await tx
            .update(schema.verificationCases)
            .set({
              status: next.caseStatus,
              referencesData: nextRefs,
              submittedAt: now,
              slaDueAt: new Date(now.getTime() + slaHours * HOUR_MS),
              slaAlertedAt: null,
            })
            .where(eq(schema.verificationCases.id, c.id))
            .returning();
          changed = row!;
          if (next.professionalStatus !== pro.verificationStatus) {
            await tx
              .update(schema.professionals)
              .set({ verificationStatus: next.professionalStatus })
              .where(eq(schema.professionals.id, pro.id));
          }
          await tx.insert(schema.verificationEvents).values({
            professionalId: pro.id,
            caseId: c.id,
            kind: 'resubmitted',
          });
          const docTypes = body.documents.map(
            (d) => d.doc_type ?? (byId.get(d.replaces_document_id)!.docType as VerificationDocType),
          );
          await this.audit.write(tx, {
            actor: { actorType: 'user', actorId: actor.userId },
            action: 'verification.resubmit',
            entityType: 'verification_case',
            entityId: c.id,
            after: {
              doc_types: docTypes,
              references_replaced: body.references.length,
            },
          });
          const held = await this.views.heldCategories(pro, tx);
          await this.events.write(
            tx,
            { userId: actor.userId, role: 'professional' },
            'verification_submitted',
            {
              professional_id: pro.id,
              case_id: c.id,
              doc_types: docTypes,
              is_resubmission: true,
              category_id: pro.primaryCategoryId,
              requires_registration: held.some((h) => h.requiresRegistration === 'coa'),
            },
          );
          await this.professionals.refreshMissing(pro.id, tx);
          return {
            status: 200,
            resourceType: 'verification_case',
            resourceId: c.id,
            body: await this.views.status(await this.reload(pro.id, tx), tx),
          };
        },
        async () => this.views.status(await this.reload(pro.id, tx), tx),
      );
    });
    if (changed) await this.enqueueSla(changed);
    return result;
  }

  // ---------------------------------------------------------------------------------------------

  /**
   * The contract first (400 with rule names only). An ID number shaped like an Aadhaar number is
   * refused before anything is stored, and the photos sent with it are deleted at once, since
   * they are likely an unmasked Aadhaar card (MVP-D-083, D-P7-04, D-P7-57).
   */
  private async parse<T>(userId: string, pipe: ZodPipe<T>, raw: unknown): Promise<T> {
    try {
      return pipe.transform(raw);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'VALIDATION_FAILED') {
        const fields = (err.details.fields ?? []) as ValidationFieldIssue[];
        const indexes = fields
          .filter((f) => f.rule === 'aadhaar_not_accepted')
          .map((f) => /^documents\.(\d+)\.id_number$/.exec(String(f.path))?.[1])
          .filter((i): i is string => i !== undefined)
          .map(Number);
        if (indexes.length > 0) await this.deleteRefusedPhotos(userId, raw, indexes);
      }
      throw err;
    }
  }

  /** Marks the caller's own unattached verification photos of the refused documents deleted. */
  private async deleteRefusedPhotos(userId: string, raw: unknown, indexes: number[]) {
    const documents = (raw as { documents?: unknown } | null)?.documents;
    if (!Array.isArray(documents)) return;
    const ids = indexes
      .flatMap((i) => {
        const d = documents[i] as { file_id?: unknown; back_file_id?: unknown } | undefined;
        return [d?.file_id, d?.back_file_id];
      })
      .filter((v): v is string => typeof v === 'string' && UUID_PATTERN.test(v));
    if (ids.length === 0) return;
    await this.db.db
      .update(schema.files)
      .set({ deletedAt: sql`now()` })
      .where(
        and(
          inArray(schema.files.id, ids),
          eq(schema.files.ownerUserId, userId),
          eq(schema.files.purpose, 'verification'),
          isNull(schema.files.deletedAt),
          sql`NOT EXISTS (SELECT 1 FROM verification_documents d
                WHERE d.file_id = ${schema.files.id} OR d.back_file_id = ${schema.files.id})`,
        ),
      );
  }

  /** Local without keys answers 503; staging and production refuse to boot without them. */
  private requireKeys(): void {
    if (!this.crypto.configured) {
      throw new ApiError('SERVICE_UNAVAILABLE', { reason: 'verification_keys_not_configured' });
    }
  }

  private async lockProfessional(userId: string, tx: Tx): Promise<ProRow> {
    const [row] = await tx
      .select()
      .from(schema.professionals)
      .where(and(eq(schema.professionals.userId, userId), isNull(schema.professionals.deletedAt)))
      .for('update');
    if (!row) throw new ApiError('NOT_FOUND', { reason: 'not_started' });
    return row;
  }

  private async reload(professionalId: string, tx: Tx): Promise<ProRow> {
    const [row] = await tx
      .select()
      .from(schema.professionals)
      .where(eq(schema.professionals.id, professionalId));
    return row!;
  }

  /**
   * Every photo is the caller's own `verification` file (404 otherwise, as for another owner's
   * id), not deleted, of an allowed type, uploaded and not blocked (422 `FILE_NOT_READY`), and
   * used once: not twice in the request and not by any other document. A file still being
   * scanned is accepted; staff cannot verify until it is clean (D-P7-11).
   */
  private async checkFiles(
    userId: string,
    photos: PhotoRef[],
    standard: RequirementsStandard,
    tx: Tx,
  ): Promise<FileRow[]> {
    const fields: ValidationFieldIssue[] = [];
    const seen = new Set<string>();
    const ids: string[] = [];
    for (const p of photos) {
      for (const [id, path] of [
        [p.fileId, `documents.${p.index}.file_id`],
        [p.backFileId, `documents.${p.index}.back_file_id`],
      ] as const) {
        if (!id) continue;
        if (seen.has(id)) fields.push({ path, rule: 'same_file_twice' });
        seen.add(id);
        ids.push(id);
      }
    }
    if (fields.length > 0) throw new ApiError('VALIDATION_FAILED', { fields });
    const rows = await tx
      .select()
      .from(schema.files)
      .where(inArray(schema.files.id, ids))
      .for('update');
    const byId = new Map(rows.map((f) => [f.id, f]));
    for (const id of ids) {
      const f = byId.get(id);
      if (!f || f.ownerUserId !== userId || f.purpose !== 'verification' || f.deletedAt) {
        throw new ApiError('NOT_FOUND', { reason: 'file_not_found' });
      }
    }
    for (const id of ids) {
      const f = byId.get(id)!;
      if (!f.uploadCompletedAt || f.scanStatus === 'blocked') {
        throw new ApiError('FILE_NOT_READY', { scan_status: f.scanStatus });
      }
      if (!standard.mimeAllowed.includes(f.mime)) {
        throw new ApiError('VALIDATION_FAILED', {
          fields: [{ path: 'documents', rule: 'mime_not_allowed' }],
        });
      }
    }
    const used = await tx
      .select({ id: schema.verificationDocuments.id })
      .from(schema.verificationDocuments)
      .where(
        or(
          inArray(schema.verificationDocuments.fileId, ids),
          inArray(schema.verificationDocuments.backFileId, ids),
        ),
      )
      .limit(1);
    if (used.length > 0) throw new ApiError('FILE_IN_USE', { used_as: 'verification' });
    return rows;
  }

  /** A reference may not be the applicant's own number (SRS §14.5). */
  private async ownNumber(
    userId: string,
    references: { phone: string }[],
    tx: Tx,
  ): Promise<ValidationFieldIssue[]> {
    if (references.length === 0) return [];
    const [user] = await tx
      .select({ phone: schema.users.phone })
      .from(schema.users)
      .where(eq(schema.users.id, userId));
    const own = user?.phone ? normalisePhone(user.phone) : null;
    return references.flatMap((r, i) =>
      own && r.phone === own ? [{ path: `references.${i}.phone`, rule: 'own_number' }] : [],
    );
  }

  private sealReference(r: {
    name: string;
    phone: string;
    relation: string;
  }): VerificationReferenceItem {
    const name = this.crypto.sealToText('vref.name', r.name);
    const phone = this.crypto.sealToText('vref.phone', r.phone);
    return {
      name_enc: name.sealed,
      phone_enc: phone.sealed,
      phone_last4: r.phone.slice(-4),
      enc_key_version: phone.version,
      relation: r.relation,
      outcome: 'pending',
      outcome_note: null,
      needs_replacement: false,
      contacted_at: null,
      contacted_by_staff_id: null,
      erased_at: null,
    };
  }

  private openPhone(item: VerificationReferenceItem): string | null {
    if (!item.phone_enc || item.enc_key_version === null) return null;
    return this.crypto.openText('vref.phone', item.phone_enc, item.enc_key_version);
  }

  /** The sealed number, its blind index, last 4 and key version together, or all null. */
  private sealNumber(docType: string, idNumber: string | undefined) {
    if (idNumber === undefined) {
      return { idNumberEnc: null, idNumberHmac: null, idNumberLast4: null, encKeyVersion: null };
    }
    const value = normaliseIdNumber(idNumber);
    const sealed = this.crypto.seal('vdoc.id_number', value);
    return {
      idNumberEnc: sealed.sealed,
      idNumberHmac: this.crypto.blindIndex(docType, value),
      idNumberLast4: idNumberLast4(value),
      encKeyVersion: sealed.version,
    };
  }

  /**
   * After commit: the J-08 delayed job at `sla_due_at` (D-P7-15). A lost enqueue is logged, not
   * an error: the 15-minute sweeper (phase 2.3) catches every case past its clock.
   */
  private async enqueueSla(c: CaseRow): Promise<void> {
    try {
      await this.maintenance.add(
        VERIFICATION_SLA_JOB,
        { caseId: c.id, dueAt: c.slaDueAt.toISOString() },
        {
          jobId: verificationSlaJobId(c.id, c.slaDueAt),
          delay: Math.max(0, c.slaDueAt.getTime() - Date.now()),
          removeOnComplete: true,
          removeOnFail: 100,
        },
      );
    } catch (err) {
      this.logger.error(
        { case_id: c.id, err: err instanceof Error ? err.message : 'unknown' },
        'verification sla enqueue failed',
      );
    }
  }
}

function toSubmitted(d: SubmitVerification['documents'][number]): SubmittedDocument {
  return {
    slot: d.slot,
    docType: d.doc_type,
    hasIdNumber: d.id_number !== undefined,
    hasBackPhoto: d.back_file_id !== undefined,
  };
}

function pgCode(err: unknown): string | undefined {
  let current: unknown = err;
  for (let depth = 0; depth < 3 && current; depth += 1) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === 'string') return code;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}
