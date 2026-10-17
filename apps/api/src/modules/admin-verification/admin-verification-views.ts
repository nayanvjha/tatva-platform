import { Inject, Injectable } from '@nestjs/common';
import {
  VERIFICATION_LIMITS,
  type AdminVerificationCase,
  type AdminVerificationCoa,
  type AdminVerificationDocument,
  type AdminVerificationList,
  type AdminVerificationQuery,
  type AdminVerificationReference,
  type DecidedFirstDetails,
  type VerificationDocType,
} from '@tatva/contracts';
import { type DbHandle, schema } from '@tatva/db';
import {
  and,
  asc,
  desc,
  eq,
  ilike,
  inArray,
  isNull,
  lt,
  not,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { ApiError } from '../../common/errors/api-error';
import { FIELD_CRYPTO, type FieldCrypto } from '../../common/field-crypto';
import { DB } from '../../infra/infra.module';
import type { FileState } from '../verification/rules';
import type { CaseRow, DocumentRow, Runner } from '../verification/verification-reads';
import { VerificationViews } from '../verification/verification-views';

type ProRow = typeof schema.professionals.$inferSelect;
type FileRow = typeof schema.files.$inferSelect;
type ReferenceItem = schema.VerificationReferenceItem;

const OPEN = new Set(['pending', 'needs_more']);
const DECIDED = new Set(['needs_more', 'verified', 'rejected']);
/** History rows ADM-24 lists under "Previous decisions": staff and system outcomes, not submits. */
const DECISION_KINDS: ReadonlySet<string> = new Set([
  'needs_more',
  'verified',
  'rejected',
  'withdrawn',
  'suspended',
  'reinstated',
  'change_verified',
  'change_not_approved',
]);
/** An ISO instant from SQL, so raw expressions read like the query builder's dates. */
const iso = (expr: SQL) => sql<string | null>`to_char(${expr} AT TIME ZONE 'UTC',
  'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

/**
 * Staff read models for verification (P7-PLAN §5 routes 6 and 7, ADM-03 and ADM-24). Reference
 * names are opened for staff; phones and ID numbers are never in these shapes (masked to the last
 * 4) and come only through the audited reveal. Duplicate flags name the kind of match only.
 */
@Injectable()
export class AdminVerificationViews {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    @Inject(FIELD_CRYPTO) private readonly crypto: FieldCrypto,
    private readonly views: VerificationViews,
  ) {}

  // -------------------------------------------------------------------------------------------
  // Route 6: the queue
  // -------------------------------------------------------------------------------------------

  /** GET /admin/verifications (ADM-03; no audit, VERIFY-008). */
  async queue(q: AdminVerificationQuery): Promise<AdminVerificationList> {
    const vc = schema.verificationCases;
    const pr = schema.professionals;
    const filters: (SQL | undefined)[] = [eq(vc.status, q.status)];
    // ADM-03 reads a pending case whose new copy has arrived as "Re-review" (D-P7-115), so the
    // Kind filter follows the same rule: re-review cases plus resubmitted initial ones.
    const resubmitted = sql`(${vc.status} = 'pending' AND EXISTS (SELECT 1
      FROM verification_documents d WHERE d.case_id = ${vc.id} AND d.replaced_at IS NOT NULL))`;
    if (q.kind === 're_review') filters.push(or(eq(vc.kind, 're_review'), resubmitted));
    if (q.kind === 'initial') filters.push(and(eq(vc.kind, 'initial'), not(resubmitted)));
    if (q.past_24h === 'true') filters.push(eq(vc.status, 'pending'), lt(vc.slaDueAt, sql`now()`));
    if (q.q) {
      const like = `%${q.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      filters.push(or(ilike(pr.displayName, like), ilike(pr.businessName, like)));
    }
    const where = and(...filters);
    const open = OPEN.has(q.status);
    const sort = q.sort ?? (open ? 'waiting' : 'newest');
    const order =
      sort === 'waiting'
        ? [asc(vc.submittedAt), asc(vc.id)]
        : open
          ? [desc(vc.submittedAt), desc(vc.id)]
          : [desc(vc.decidedAt), desc(vc.id)];
    const size = VERIFICATION_LIMITS.queue_page_size;
    const rows = await this.db.db
      .select({
        c: vc,
        proId: pr.id,
        displayName: pr.displayName,
        businessName: pr.businessName,
        categoryId: schema.categories.id,
        categoryName: schema.categories.name,
        decidedByName: schema.staff.name,
        documentsCount: sql<number>`(SELECT count(*)::int FROM verification_documents d
          WHERE d.case_id = ${vc.id})`,
        documentsScanning: sql<number>`(SELECT count(*)::int FROM verification_documents d
          JOIN files f ON f.id = d.file_id OR f.id = d.back_file_id
          WHERE d.case_id = ${vc.id} AND f.deleted_at IS NULL AND f.scan_status = 'pending')`,
        replacedAt: iso(
          sql`(SELECT max(d.replaced_at) FROM verification_documents d WHERE d.case_id = ${vc.id})`,
        ),
        requiresCoa: sql<boolean>`EXISTS (SELECT 1 FROM categories cc
          WHERE cc.requires_registration = 'coa'
            AND (cc.id = ${pr.primaryCategoryId} OR cc.id IN (
              SELECT pc.category_id FROM professional_categories pc
               WHERE pc.professional_id = ${pr.id})))`,
      })
      .from(vc)
      .innerJoin(pr, eq(pr.id, vc.professionalId))
      .innerJoin(schema.categories, eq(schema.categories.id, pr.primaryCategoryId))
      .leftJoin(schema.staff, eq(schema.staff.id, vc.decidedByStaffId))
      .where(where)
      .orderBy(...order)
      .limit(size)
      .offset((q.page - 1) * size);
    const [total] = await this.db.db
      .select({ n: sql<number>`count(*)::int` })
      .from(vc)
      .innerJoin(pr, eq(pr.id, vc.professionalId))
      .where(where);
    const now = Date.now();
    const items: AdminVerificationList['items'] = [];
    for (const r of rows) {
      const c = r.c;
      const end = OPEN.has(c.status) ? now : (c.decidedAt?.getTime() ?? now);
      items.push({
        id: c.id,
        kind: c.kind,
        status: c.status,
        professional: {
          id: r.proId,
          display_name: r.displayName,
          business_name: r.businessName,
          primary_category: { id: r.categoryId, name: r.categoryName },
        },
        submitted_at: c.submittedAt.toISOString(),
        waiting_s: Math.max(0, Math.floor((end - c.submittedAt.getTime()) / 1000)),
        sla_due_at: c.slaDueAt.toISOString(),
        sla_breached: c.status === 'pending' && c.slaDueAt.getTime() < now,
        replaced_at: c.status === 'pending' ? r.replacedAt : null,
        documents_count: Number(r.documentsCount),
        documents_scanning: Number(r.documentsScanning),
        possible_duplicate: (await this.views.possibleDuplicates(c.id)).length > 0,
        requires_coa: Boolean(r.requiresCoa),
        decided_at: DECIDED.has(c.status) && c.decidedAt ? c.decidedAt.toISOString() : null,
        decided_by_name: DECIDED.has(c.status) ? r.decidedByName : null,
      });
    }
    return { items, counts: await this.counts(), total: Number(total?.n ?? 0), page: q.page };
  }

  /** Tab and rail badge counts (NTF-07 and NTF-09 are this count, D-P7-14, D-P7-55). */
  async counts(): Promise<AdminVerificationList['counts']> {
    const [row] = await this.db.db.execute<{ pending: number; needs_more: number; late: number }>(
      sql`SELECT
            count(*) FILTER (WHERE status = 'pending')::int AS pending,
            count(*) FILTER (WHERE status = 'needs_more')::int AS needs_more,
            count(*) FILTER (WHERE status = 'pending' AND sla_due_at < now())::int AS late
          FROM verification_cases`,
    );
    return {
      pending: Number(row?.pending ?? 0),
      needs_more: Number(row?.needs_more ?? 0),
      past_24h: Number(row?.late ?? 0),
    };
  }

  /** The oldest pending case other than this one, for "Next case" (D-P7-43). */
  async nextCaseId(exceptId: string, runner: Runner = this.db.db): Promise<string | null> {
    const [row] = await runner
      .select({ id: schema.verificationCases.id })
      .from(schema.verificationCases)
      .where(
        and(
          eq(schema.verificationCases.status, 'pending'),
          sql`${schema.verificationCases.id} <> ${exceptId}`,
        ),
      )
      .orderBy(asc(schema.verificationCases.submittedAt), asc(schema.verificationCases.id))
      .limit(1);
    return row?.id ?? null;
  }

  // -------------------------------------------------------------------------------------------
  // Route 7: the case
  // -------------------------------------------------------------------------------------------

  async caseRow(id: string, runner: Runner = this.db.db): Promise<CaseRow> {
    const [row] = await runner
      .select()
      .from(schema.verificationCases)
      .where(eq(schema.verificationCases.id, id));
    if (!row) throw new ApiError('NOT_FOUND');
    return row;
  }

  /** The full case for ADM-24. The caller writes the `verification.read_private` audit row first. */
  async case(id: string, runner: Runner = this.db.db): Promise<AdminVerificationCase> {
    const c = await this.caseRow(id, runner);
    const [pro] = await runner
      .select()
      .from(schema.professionals)
      .where(eq(schema.professionals.id, c.professionalId));
    if (!pro) throw new ApiError('NOT_FOUND');
    const standard = await this.views.standard();
    const docs = await this.views.documents(c.id, runner);
    const order = standard.slots.map((s) => s.slot);
    const rank = (slot: string) => (order.includes(slot) ? order.indexOf(slot) : order.length);
    docs.sort((a, b) => rank(a.slot) - rank(b.slot));
    const files = await this.files(docs, runner);
    const staffIds = new Set<string>();
    if (c.decidedByStaffId) staffIds.add(c.decidedByStaffId);
    if (c.coaCheckedByStaffId) staffIds.add(c.coaCheckedByStaffId);
    for (const d of docs) if (d.decidedByStaffId) staffIds.add(d.decidedByStaffId);
    for (const r of c.referencesData)
      if (r.contacted_by_staff_id) staffIds.add(r.contacted_by_staff_id);
    const events = await runner
      .select()
      .from(schema.verificationEvents)
      .where(eq(schema.verificationEvents.professionalId, pro.id))
      .orderBy(asc(schema.verificationEvents.createdAt), asc(schema.verificationEvents.id));
    for (const e of events) if (e.staffId) staffIds.add(e.staffId);
    const names = await this.staffNames([...staffIds], runner);
    const held = await this.views.heldCategories(pro, runner);
    const categories = await runner
      .select({
        id: schema.categories.id,
        name: schema.categories.name,
        coa: schema.categories.requiresRegistration,
      })
      .from(schema.categories)
      .where(
        inArray(
          schema.categories.id,
          held.map((h) => h.id),
        ),
      );
    const categoryOrder = [pro.primaryCategoryId, ...held.map((h) => h.id)];
    categories.sort((a, b) => categoryOrder.indexOf(a.id) - categoryOrder.indexOf(b.id));
    const localities = await runner
      .select({ id: schema.localities.id, name: schema.localities.name })
      .from(schema.professionalLocalities)
      .innerJoin(
        schema.localities,
        eq(schema.localities.id, schema.professionalLocalities.localityId),
      )
      .where(eq(schema.professionalLocalities.professionalId, pro.id))
      .orderBy(asc(schema.localities.sortOrder));
    const [portfolio] = await runner
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.portfolioProjects)
      .where(
        and(
          eq(schema.portfolioProjects.professionalId, pro.id),
          isNull(schema.portfolioProjects.deletedAt),
        ),
      );
    const [deletion] = await runner
      .select({ at: schema.dataRequests.requestedAt, after: schema.dataRequests.executeAfter })
      .from(schema.dataRequests)
      .where(
        and(
          eq(schema.dataRequests.userId, pro.userId),
          eq(schema.dataRequests.kind, 'deletion'),
          eq(schema.dataRequests.status, 'pending'),
        ),
      );
    const decided = DECIDED.has(c.status) && c.decidedAt && c.decidedByStaffId;
    const coaRequired = held.some((h) => h.requiresRegistration === 'coa');
    return {
      id: c.id,
      kind: c.kind,
      status: c.status,
      requirements_version: c.requirementsVersion,
      requirements_is_placeholder: standard.isPlaceholder,
      submitted_at: c.submittedAt.toISOString(),
      sla_due_at: c.slaDueAt.toISOString(),
      sla_breached: c.status === 'pending' && c.slaDueAt.getTime() < Date.now(),
      decided: decided
        ? { name: names.get(c.decidedByStaffId!) ?? 'Former staff', at: c.decidedAt!.toISOString() }
        : null,
      decision_reason_code: DECIDED.has(c.status) ? c.decisionReasonCode : null,
      decision_note: DECIDED.has(c.status) ? c.decisionNote : null,
      decision_reason: DECIDED.has(c.status) ? await this.decisionReason(c.id, runner) : null,
      professional: {
        id: pro.id,
        display_name: pro.displayName,
        business_name: pro.businessName,
        categories: categories.map((cat) => ({
          id: cat.id,
          name: cat.name,
          requires_coa: cat.coa === 'coa',
        })),
        primary_category_id: pro.primaryCategoryId,
        localities,
        years_experience: pro.yearsExperience,
        gstin_last4: pro.gstin ? pro.gstin.slice(-4) : null,
        coa_registration_no: pro.coaRegistrationNo,
        portfolio_count: Number(portfolio?.n ?? 0),
        verification_status: pro.verificationStatus,
        deletion_requested_at: deletion?.at ? deletion.at.toISOString() : null,
        erase_after: deletion?.after ? deletion.after.toISOString() : null,
      },
      documents: docs.map((d) => this.document(d, files, names)),
      references: c.referencesData.map((r, index) => this.reference(r, index, names)),
      coa: this.coa(c, coaRequired, names),
      possible_duplicates: await this.views.possibleDuplicates(c.id, runner),
      previous_decisions: events
        .filter((e) => DECISION_KINDS.has(e.kind))
        .map((e) => ({
          kind: e.kind,
          at: e.createdAt.toISOString(),
          by_name: e.staffId ? (names.get(e.staffId) ?? 'Former staff') : null,
          reason_code: e.reasonCode,
        })),
      proposed_change: await this.proposedChange(c, runner),
      preview: await this.preview(pro, runner),
    };
  }

  /** The per-document shape (route 9 answers with it). */
  document(
    d: DocumentRow,
    files: Map<string, FileRow>,
    names: Map<string, string>,
  ): AdminVerificationDocument {
    return {
      id: d.id,
      slot: d.slot,
      doc_type: d.docType as VerificationDocType,
      file_id: d.fileId,
      back_file_id: d.backFileId,
      file_state: documentFileState(d, files),
      uploaded_at: d.fileId ? (files.get(d.fileId)?.createdAt.toISOString() ?? null) : null,
      has_id_number: d.idNumberEnc !== null,
      id_number_last4: d.idNumberLast4,
      status: d.status,
      reason_code: d.reasonCode,
      note: d.note,
      decided:
        d.decidedAt && d.decidedByStaffId
          ? { name: names.get(d.decidedByStaffId) ?? 'Former staff', at: d.decidedAt.toISOString() }
          : null,
      replaced_at: d.replacedAt ? d.replacedAt.toISOString() : null,
    };
  }

  /** The masked reference (route 10 answers with it): the name opened, the phone never. */
  reference(
    r: ReferenceItem,
    index: number,
    names: Map<string, string>,
  ): AdminVerificationReference {
    return {
      index,
      name:
        !r.erased_at && r.name_enc && r.enc_key_version !== null && this.crypto.configured
          ? this.crypto.openText('vref.name', r.name_enc, r.enc_key_version)
          : null,
      relation: r.relation,
      phone_last4: r.erased_at ? null : r.phone_last4,
      outcome: r.outcome,
      outcome_note: r.outcome_note,
      needs_replacement: r.needs_replacement,
      contacted:
        r.contacted_at && r.contacted_by_staff_id
          ? {
              name: names.get(r.contacted_by_staff_id) ?? 'Former staff',
              at: new Date(r.contacted_at).toISOString(),
            }
          : null,
      erased_at: r.erased_at ? new Date(r.erased_at).toISOString() : null,
    };
  }

  coa(c: CaseRow, required: boolean, names: Map<string, string>): AdminVerificationCoa {
    return {
      required,
      result: c.coaResult,
      checked_on: c.coaCheckedOn,
      checked_by_name: c.coaCheckedByStaffId
        ? (names.get(c.coaCheckedByStaffId) ?? 'Former staff')
        : null,
    };
  }

  /** The reason the last decision on this case was recorded with (its audit row). */
  private async decisionReason(caseId: string, runner: Runner): Promise<string | null> {
    const [row] = await runner
      .select({ reason: schema.auditLog.reason })
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.entityType, 'verification_case'),
          eq(schema.auditLog.entityId, caseId),
          inArray(schema.auditLog.action, ['verification.decide', 'verification.decide_rereview']),
        ),
      )
      .orderBy(desc(schema.auditLog.id))
      .limit(1);
    return row?.reason ?? null;
  }

  /** The files behind the documents (front and second photo), by id. */
  async files(docs: DocumentRow[], runner: Runner = this.db.db): Promise<Map<string, FileRow>> {
    const ids = docs.flatMap((d) => [d.fileId, d.backFileId]).filter((x): x is string => !!x);
    if (ids.length === 0) return new Map();
    const rows = await runner.select().from(schema.files).where(inArray(schema.files.id, ids));
    return new Map(rows.map((f) => [f.id, f]));
  }

  async staffNames(ids: string[], runner: Runner = this.db.db): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const rows = await runner
      .select({ id: schema.staff.id, name: schema.staff.name })
      .from(schema.staff)
      .where(inArray(schema.staff.id, ids));
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  /** 409 `INVALID_STATE` details for the "Colleague decided first" banner. */
  async decidedFirst(c: CaseRow, runner: Runner = this.db.db): Promise<DecidedFirstDetails> {
    const names = c.decidedByStaffId
      ? await this.staffNames([c.decidedByStaffId], runner)
      : new Map<string, string>();
    return {
      reason: 'already_decided',
      status: c.status,
      decided_by: c.decidedByStaffId ? (names.get(c.decidedByStaffId) ?? null) : null,
      decided_at: c.decidedAt ? c.decidedAt.toISOString() : null,
    };
  }

  /** A re-review's change as ops compare it: the public value and the proposal. */
  private async proposedChange(
    c: CaseRow,
    runner: Runner,
  ): Promise<AdminVerificationCase['proposed_change']> {
    if (c.kind !== 're_review' || !c.proposedChanges) return null;
    const [field, raw] = Object.entries(c.proposedChanges)[0] ?? [];
    if (!field || !raw) return null;
    const change = raw as { from: unknown; to: unknown };
    if (field === 'primary_category' || field === 'coa_category') {
      const label = async (v: unknown) => {
        const set = v as { primary_category_id?: string; additional_category_ids?: string[] };
        const ids = [set.primary_category_id, ...(set.additional_category_ids ?? [])].filter(
          (x): x is string => typeof x === 'string',
        );
        if (ids.length === 0) return null;
        const rows = await runner
          .select({ id: schema.categories.id, name: schema.categories.name })
          .from(schema.categories)
          .where(inArray(schema.categories.id, ids));
        const byId = new Map(rows.map((r) => [r.id, r.name]));
        return ids.map((id) => byId.get(id) ?? id).join(', ');
      };
      return { field, from: await label(change.from), to: await label(change.to) };
    }
    const text = (v: unknown) => (typeof v === 'string' ? v : null);
    return { field, from: text(change.from), to: text(change.to) };
  }

  /**
   * What homeowners would see once verified (ADM-24 side panel): the profile text, the cover and
   * the published projects with their visible photos. Images are opened through
   * `GET /admin/files/{id}` (D-P7-29).
   */
  private async preview(pro: ProRow, runner: Runner): Promise<AdminVerificationCase['preview']> {
    const projects = await runner
      .select({ id: schema.portfolioProjects.id, title: schema.portfolioProjects.title })
      .from(schema.portfolioProjects)
      .where(
        and(
          eq(schema.portfolioProjects.professionalId, pro.id),
          eq(schema.portfolioProjects.status, 'published'),
          isNull(schema.portfolioProjects.deletedAt),
          isNull(schema.portfolioProjects.moderationHiddenAt),
        ),
      )
      .orderBy(desc(schema.portfolioProjects.publishedAt), asc(schema.portfolioProjects.id));
    const images =
      projects.length === 0
        ? []
        : await runner
            .select({
              projectId: schema.portfolioImages.projectId,
              fileId: schema.portfolioImages.fileId,
            })
            .from(schema.portfolioImages)
            .innerJoin(schema.files, eq(schema.files.id, schema.portfolioImages.fileId))
            .where(
              and(
                inArray(
                  schema.portfolioImages.projectId,
                  projects.map((p) => p.id),
                ),
                isNull(schema.portfolioImages.moderationHiddenAt),
                isNull(schema.files.deletedAt),
              ),
            )
            .orderBy(asc(schema.portfolioImages.sortOrder));
    return {
      headline: pro.headline,
      bio: pro.bio,
      cover_file_id: pro.coverFileId,
      projects: projects.map((p) => ({
        id: p.id,
        title: p.title,
        image_file_ids: images.filter((i) => i.projectId === p.id).map((i) => i.fileId),
      })),
    };
  }
}

/** The worst state of a document's photos: deleted, blocked, scanning, else ready. */
export function documentFileState(d: DocumentRow, files: Map<string, FileRow>): FileState {
  const states = [d.fileId, d.backFileId]
    .filter((id, i) => i === 0 || id !== null)
    .map((id): FileState => {
      const f = id ? files.get(id) : undefined;
      if (!f || f.deletedAt) return 'deleted';
      if (f.scanStatus === 'blocked') return 'blocked';
      if (f.scanStatus !== 'clean' || !f.uploadCompletedAt) return 'scanning';
      return 'ready';
    });
  for (const s of ['deleted', 'blocked', 'scanning'] as const) if (states.includes(s)) return s;
  return 'ready';
}
