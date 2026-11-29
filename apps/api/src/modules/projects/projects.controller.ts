import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import {
  LibraryQuery,
  ProjectAssetCreate,
  ProjectAssetListQuery,
  ProjectAssetPatch,
  ProjectImageQuery,
  ProjectMemberInvite,
  ProjectMemberPatch,
  type HomeProjectJobList,
  type ProjectAsset,
  type ProjectAssetList,
  type ProjectCoverResult,
  type ProjectMember,
  type ProjectMemberList,
  type SpineProjectList,
} from '@tatva/contracts';
import type { Response } from 'express';
import { Access, WebSession } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { MEMBER_READ, MEMBER_WRITE } from '../../common/access/policies';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { ProjectAssetsService } from './project-assets.service';
import { ProjectJobsService } from './project-jobs.service';
import { ProjectMembersService } from './project-members.service';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('PROJECT_NOT_FOUND') });
/** Reads 120 per minute per member; writes 60; invitations 20 (targets, as the plan buckets). */
const L_LIST = { id: 'projects.assets.list', limit: 120, windowS: 60, key: 'user' } as const;
const L_WRITE = { id: 'projects.assets.write', limit: 60, windowS: 60, key: 'user' } as const;
const L_INVITE = { id: 'projects.members.invite', limit: 20, windowS: 60, key: 'user' } as const;
const L_MEMBERS = { id: 'projects.members.write', limit: 60, windowS: 60, key: 'user' } as const;
/** Picture reads: a grid draws up to 24 at once, so 600 a minute per member (a target). */
const L_IMAGE = { id: 'projects.assets.image', limit: 600, windowS: 60, key: 'user' } as const;

/**
 * G-10 (API_PLAN section 3): project assets, members, invitations, the member's project list and
 * the shared library. Behind `features.project_spine` (404 FEATURE_OFF when off) and the web
 * session. Access is the shared member policy (TD-08); the role on the project is decided by
 * `projectAccess` in the services, so professionals reach projects only as members.
 */
@Controller()
@WebSession()
export class ProjectsController {
  constructor(
    private readonly assets: ProjectAssetsService,
    private readonly members: ProjectMembersService,
    private readonly jobs: ProjectJobsService,
  ) {}

  @Get('me/projects')
  @Access(MEMBER_READ)
  @RateLimit(L_LIST)
  async projects(@CurrentUser() actor: UserActor): Promise<SpineProjectList> {
    await this.assets.assertOn();
    await this.members.attachPending(this.assets.runner, actor.userId);
    return this.assets.projects(actor);
  }

  @Get('me/library')
  @Access(MEMBER_READ)
  @RateLimit(L_LIST)
  library(
    @CurrentUser() actor: UserActor,
    @Query(new ZodPipe(LibraryQuery)) q: LibraryQuery,
  ): Promise<ProjectAssetList> {
    return this.assets.library(actor, q);
  }

  @Get('home-projects/:id/assets')
  @Access(MEMBER_READ)
  @RateLimit(L_LIST)
  list(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Query(new ZodPipe(ProjectAssetListQuery)) q: ProjectAssetListQuery,
  ): Promise<ProjectAssetList> {
    return this.assets.list(actor, id, q);
  }

  @Post('home-projects/:id/assets')
  @Access(MEMBER_WRITE)
  @RateLimit(L_WRITE)
  async create(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(ProjectAssetCreate)) body: ProjectAssetCreate,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ProjectAsset> {
    const result = await this.assets.create(actor, id, body, key);
    res.status(result.status);
    if (result.replayed) res.setHeader('Idempotent-Replayed', 'true');
    return result.body;
  }

  @Patch('home-projects/:id/assets/:assetId')
  @Access(MEMBER_WRITE)
  @RateLimit(L_WRITE)
  update(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('assetId', uuid) assetId: string,
    @Body(new ZodPipe(ProjectAssetPatch)) body: ProjectAssetPatch,
  ): Promise<ProjectAsset> {
    return this.assets.update(actor, id, assetId, body);
  }

  @Delete('home-projects/:id/assets/:assetId')
  @Access(MEMBER_WRITE)
  @RateLimit(L_WRITE)
  @HttpCode(204)
  async remove(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('assetId', uuid) assetId: string,
  ): Promise<void> {
    await this.assets.remove(actor, id, assetId);
  }

  /** G-10 gap: 302 to a two-minute signed picture link, for someone on the project only (else 404). */
  @Get('home-projects/:id/assets/:assetId/image')
  @Access(MEMBER_READ)
  @RateLimit(L_IMAGE)
  async image(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('assetId', uuid) assetId: string,
    @Query(new ZodPipe(ProjectImageQuery)) q: ProjectImageQuery,
    @Res() res: Response,
  ): Promise<void> {
    const url = await this.assets.assetImage(actor, id, assetId, q.variant);
    res.setHeader('Cache-Control', 'private, no-store');
    res.redirect(302, url);
  }

  @Post('home-projects/:id/assets/:assetId/cover')
  @Access(MEMBER_WRITE)
  @RateLimit(L_WRITE)
  @HttpCode(200)
  cover(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('assetId', uuid) assetId: string,
  ): Promise<ProjectCoverResult> {
    return this.assets.setCover(actor, id, assetId);
  }

  @Get('home-projects/:id/cover/image')
  @Access(MEMBER_READ)
  @RateLimit(L_IMAGE)
  async coverImage(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Query(new ZodPipe(ProjectImageQuery)) q: ProjectImageQuery,
    @Res() res: Response,
  ): Promise<void> {
    const url = await this.assets.coverImage(actor, id, q.variant);
    res.setHeader('Cache-Control', 'private, no-store');
    res.redirect(302, url);
  }

  /** W0.03: the professional jobs linked to this project, for every member. */
  @Get('home-projects/:id/jobs')
  @Access(MEMBER_READ)
  @RateLimit(L_LIST)
  projectJobs(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
  ): Promise<HomeProjectJobList> {
    return this.jobs.list(actor, id);
  }

  @Get('home-projects/:id/members')
  @Access(MEMBER_READ)
  @RateLimit(L_LIST)
  people(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
  ): Promise<ProjectMemberList> {
    return this.members.list(actor, id);
  }

  @Post('home-projects/:id/members')
  @Access(MEMBER_WRITE)
  @RateLimit(L_INVITE)
  @HttpCode(201)
  invite(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(ProjectMemberInvite)) body: ProjectMemberInvite,
  ): Promise<ProjectMember> {
    return this.members.invite(actor, id, body);
  }

  @Patch('home-projects/:id/members/:memberId')
  @Access(MEMBER_WRITE)
  @RateLimit(L_MEMBERS)
  updateMember(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('memberId', uuid) memberId: string,
    @Body(new ZodPipe(ProjectMemberPatch)) body: ProjectMemberPatch,
  ): Promise<ProjectMember> {
    return this.members.update(actor, id, memberId, body);
  }

  @Delete('home-projects/:id/members/:memberId')
  @Access(MEMBER_WRITE)
  @RateLimit(L_MEMBERS)
  @HttpCode(204)
  async removeMember(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('memberId', uuid) memberId: string,
  ): Promise<void> {
    await this.members.remove(actor, id, memberId);
  }

  @Post('me/project-invites/:id/accept')
  @Access(MEMBER_WRITE)
  @RateLimit(L_MEMBERS)
  @HttpCode(200)
  accept(@CurrentUser() actor: UserActor, @Param('id', uuid) id: string): Promise<ProjectMember> {
    return this.members.respond(actor, id, true);
  }

  @Post('me/project-invites/:id/decline')
  @Access(MEMBER_WRITE)
  @RateLimit(L_MEMBERS)
  @HttpCode(200)
  decline(@CurrentUser() actor: UserActor, @Param('id', uuid) id: string): Promise<ProjectMember> {
    return this.members.respond(actor, id, false);
  }
}
