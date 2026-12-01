import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import {
  AdminKnowledgeQuery,
  AdminKnowledgeRelationQuery,
  KnowledgeRelationReviewRequest,
  type AdminKnowledgeRelation,
  type AdminKnowledgeRelationList,
  CreateKnowledgeDraft,
  KnowledgeKey,
  KnowledgeKind,
  KnowledgeRegion,
  KnowledgeSearchQuery,
  KnowledgeTransitionRequest,
  UpdateKnowledgeDraft,
  type AdminKnowledgeList,
  type AdminKnowledgeRow,
  type KnowledgeSearchResult,
} from '@tatva/contracts';
import { z } from 'zod';
import { Access } from '../../common/access/access.decorator';
import { CurrentStaff, type StaffActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { ActionReason } from '../../common/http/action-reason';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { KnowledgeAdminService } from './knowledge-admin.service';
import { KnowledgeRelationsAdminService } from './knowledge-relations-admin.service';
import { KnowledgeService } from './knowledge.service';

const kindPipe = new ZodPipe(KnowledgeKind);
const keyPipe = new ZodPipe(KnowledgeKey);
const idPipe = new ZodPipe(z.uuid());
const RegionQuery = z.object({ region: KnowledgeRegion.optional() }).strict();
/** Staff search: the internal query with `materials` as a comma list in the URL. */
const AdminSearchQuery = z
  .object({
    text: z.string().max(300).optional(),
    kind: KnowledgeKind.optional(),
    room_type: z.string().max(40).optional(),
    style: z.string().max(40).optional(),
    materials: z.string().max(400).optional(),
    budget_band: z.enum(['economy', 'mid', 'premium']).optional(),
    region: KnowledgeRegion.optional(),
    limit: z.coerce.number().int().min(1).max(20).optional(),
  })
  .strict();

/** Ops and Super admin read, draft, edit and mark tested; approve, activate and retire are Super admin. */
const READ = { realm: 'admin', auth: 'staff', staffRoles: ['ops', 'super_admin'] } as const;

/**
 * IE-M4 design relations for staff: read (Ops and Super admin) and review (Super admin). A review
 * writes an `audit_log` row in its transaction. Registered before `AdminKnowledgeController` so
 * its fixed `relations` paths are matched first.
 */
@Controller('admin/ai/knowledge/relations')
export class AdminKnowledgeRelationsController {
  constructor(private readonly relations: KnowledgeRelationsAdminService) {}

  @Get()
  @Access(READ)
  list(
    @Query(new ZodPipe(AdminKnowledgeRelationQuery)) q: AdminKnowledgeRelationQuery,
  ): Promise<AdminKnowledgeRelationList> {
    return this.relations.list(q);
  }

  @Post(':id/review')
  @Access(READ)
  @HttpCode(200)
  review(
    @CurrentStaff() staff: StaffActor,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(KnowledgeRelationReviewRequest)) body: KnowledgeRelationReviewRequest,
    @ActionReason('C1') reason: string,
  ): Promise<AdminKnowledgeRelation> {
    if (staff.role !== 'super_admin') throw new ApiError('STAFF_ROLE_REQUIRED');
    return this.relations.review({ staffId: staff.staffId, reason }, id, body);
  }
}

/**
 * AI3-04 staff knowledge console (`/console/ai/knowledge`). Every write takes an `X-Action-Reason`
 * and writes an `audit_log` row in its transaction. There is no member route: retrieval stays
 * inside AI workflows (`KnowledgeService`) and this staff search, which shows what a workflow
 * would retrieve.
 */
@Controller('admin/ai/knowledge')
export class AdminKnowledgeController {
  constructor(
    private readonly admin: KnowledgeAdminService,
    private readonly knowledge: KnowledgeService,
  ) {}

  @Get()
  @Access(READ)
  list(
    @Query(new ZodPipe(AdminKnowledgeQuery)) q: AdminKnowledgeQuery,
  ): Promise<AdminKnowledgeList> {
    return this.admin.list(q);
  }

  @Get('search')
  @Access(READ)
  async search(
    @Query(new ZodPipe(AdminSearchQuery)) q: z.infer<typeof AdminSearchQuery>,
  ): Promise<KnowledgeSearchResult> {
    const parsed = KnowledgeSearchQuery.safeParse({
      ...q,
      text: q.text ?? '',
      materials: q.materials
        ? q.materials
            .split(',')
            .map((m) => m.trim())
            .filter(Boolean)
        : undefined,
    });
    if (!parsed.success) {
      throw new ApiError('VALIDATION_FAILED', { fields: [{ path: 'query', rule: 'search' }] });
    }
    return { data: await this.knowledge.search(parsed.data) };
  }

  @Get(':kind/:key')
  @Access(READ)
  versions(
    @Param('kind', kindPipe) kind: KnowledgeKind,
    @Param('key', keyPipe) key: string,
    @Query(new ZodPipe(RegionQuery)) q: z.infer<typeof RegionQuery>,
  ): Promise<AdminKnowledgeList> {
    return this.admin.versions(kind, key, q.region ?? null);
  }

  @Post(':kind/:key/versions')
  @Access(READ)
  @HttpCode(201)
  draft(
    @CurrentStaff() staff: StaffActor,
    @Param('kind', kindPipe) kind: KnowledgeKind,
    @Param('key', keyPipe) key: string,
    @Body(new ZodPipe(CreateKnowledgeDraft)) body: CreateKnowledgeDraft,
    @ActionReason('R') reason: string,
  ): Promise<AdminKnowledgeRow> {
    return this.admin.createDraft({ staffId: staff.staffId, reason }, kind, key, body);
  }

  @Patch('items/:id')
  @Access(READ)
  @HttpCode(200)
  edit(
    @CurrentStaff() staff: StaffActor,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(UpdateKnowledgeDraft)) body: UpdateKnowledgeDraft,
    @ActionReason('R') reason: string,
  ): Promise<AdminKnowledgeRow> {
    return this.admin.updateDraft({ staffId: staff.staffId, reason }, id, body);
  }

  /** `tested` is Ops and Super admin; `approved`, `active` and `retired` are Super admin only. */
  @Post('items/:id/status')
  @Access(READ)
  @HttpCode(200)
  status(
    @CurrentStaff() staff: StaffActor,
    @Param('id', idPipe) id: string,
    @Body(new ZodPipe(KnowledgeTransitionRequest)) body: KnowledgeTransitionRequest,
    @ActionReason('C1') reason: string,
  ): Promise<AdminKnowledgeRow> {
    if (body.to !== 'tested' && staff.role !== 'super_admin') {
      throw new ApiError('STAFF_ROLE_REQUIRED');
    }
    return this.admin.transition({ staffId: staff.staffId, reason }, id, body);
  }
}
