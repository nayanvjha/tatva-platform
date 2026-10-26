import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  AdminIdeasQuery,
  AdminRemovalQuery,
  AdminStylesQuery,
  CreateRemovalRequest,
  CreateStyle,
  ResolveRemovalRequest,
  RetireStyle,
  UpdateFileRights,
  UpdateStyle,
  type AdminIdeaList,
  type AdminStyle,
  type AdminStyleList,
  type FileRightsResult,
  type FileTagRemoveResult,
  type IdeasExclusionResult,
  type RemovalRequest,
  type RemovalRequestList,
} from '@tatva/contracts';
import { Access } from '../../common/access/access.decorator';
import { CurrentStaff, type StaffActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { ActionReason } from '../../common/http/action-reason';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { ContentOpsService } from './content-ops.service';
import { StylesAdminService } from './styles-admin.service';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });
const ALL = ['ops', 'support', 'super_admin'] as const;
const OPS = ['ops', 'super_admin'] as const;
const SUPER = ['super_admin'] as const;

/**
 * MB-6 content operations (TATVA-DOCS/22-MOODBOARD-ROADMAP-PROMPTS/07 section 8): styles, Ideas
 * exclusion, the staff Ideas list, the rights record, removal requests and tag removal. Every write
 * needs `X-Action-Reason`; support reads the lists.
 */
@Controller('admin')
export class AdminContentController {
  constructor(
    private readonly styles: StylesAdminService,
    private readonly content: ContentOpsService,
  ) {}

  @Get('taxonomy/styles')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: ALL })
  async listStyles(
    @Query(new ZodPipe(AdminStylesQuery)) query: AdminStylesQuery,
  ): Promise<AdminStyleList> {
    return { data: await this.styles.list(query) };
  }

  @Post('taxonomy/styles')
  @HttpCode(201)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  createStyle(
    @CurrentStaff() staff: StaffActor,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(CreateStyle)) body: CreateStyle,
  ): Promise<AdminStyle> {
    return this.styles.create(staff, body, reason);
  }

  @Patch('taxonomy/styles/:id')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  updateStyle(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(UpdateStyle)) body: UpdateStyle,
  ): Promise<AdminStyle> {
    return this.styles.update(staff, id, body, reason);
  }

  @Post('taxonomy/styles/:id/publish')
  @HttpCode(200)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: SUPER })
  publishStyle(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @ActionReason('C1') reason: string,
  ): Promise<AdminStyle> {
    return this.styles.publish(staff, id, reason);
  }

  @Post('taxonomy/styles/:id/retire')
  @HttpCode(200)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: SUPER })
  retireStyle(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @ActionReason('C2') reason: string,
    @Body(new ZodPipe(RetireStyle)) body: RetireStyle,
  ): Promise<AdminStyle> {
    return this.styles.retire(staff, id, body, reason);
  }

  @Post('portfolio-images/:id/ideas-exclusion')
  @HttpCode(200)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  exclude(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @ActionReason('R') reason: string,
  ): Promise<IdeasExclusionResult> {
    return this.content.setExclusion(staff, id, true, reason);
  }

  @Delete('portfolio-images/:id/ideas-exclusion')
  @HttpCode(200)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  include(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @ActionReason('R') reason: string,
  ): Promise<IdeasExclusionResult> {
    return this.content.setExclusion(staff, id, false, reason);
  }

  @Get('ideas')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: ALL })
  ideas(@Query(new ZodPipe(AdminIdeasQuery)) query: AdminIdeasQuery): Promise<AdminIdeaList> {
    return this.content.listIdeas(query);
  }

  @Patch('files/:id/rights')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  rights(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(UpdateFileRights)) body: UpdateFileRights,
  ): Promise<FileRightsResult> {
    return this.content.updateRights(staff, id, body.rights, reason);
  }

  @Get('removal-requests')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: ALL })
  removals(
    @Query(new ZodPipe(AdminRemovalQuery)) query: AdminRemovalQuery,
  ): Promise<RemovalRequestList> {
    return this.content.listRemovals(query);
  }

  @Post('removal-requests')
  @HttpCode(201)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  createRemoval(
    @CurrentStaff() staff: StaffActor,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(CreateRemovalRequest)) body: CreateRemovalRequest,
  ): Promise<RemovalRequest> {
    return this.content.createRemoval(staff, body, reason);
  }

  @Post('removal-requests/:id/acknowledge')
  @HttpCode(200)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  acknowledge(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @ActionReason('R') reason: string,
  ): Promise<RemovalRequest> {
    return this.content.acknowledgeRemoval(staff, id, reason);
  }

  @Post('removal-requests/:id/resolve')
  @HttpCode(200)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  resolve(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @ActionReason('C1') reason: string,
    @Body(new ZodPipe(ResolveRemovalRequest)) body: ResolveRemovalRequest,
  ): Promise<RemovalRequest> {
    return this.content.resolveRemoval(staff, id, body, reason);
  }

  @Delete('file-tags/:fileId/:tagId')
  @HttpCode(200)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  removeTag(
    @CurrentStaff() staff: StaffActor,
    @Param('fileId', uuid) fileId: string,
    @Param('tagId', uuid) tagId: string,
    @ActionReason('R') reason: string,
  ): Promise<FileTagRemoveResult> {
    return this.content.removeTag(staff, fileId, tagId, reason);
  }
}
