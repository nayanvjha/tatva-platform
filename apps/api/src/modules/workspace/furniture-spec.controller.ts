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
  CreateFurnitureSpec,
  FurnitureSpecQuery,
  UpdateFurnitureSpec,
  type FurnitureSpecList,
  type FurnitureSpecView,
} from '@tatva/contracts';
import { Access, WebSession } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { FurnitureSpecService } from './furniture-spec.service';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });
/** Homeowners only, as every workspace route. */
const HOMEOWNER = { realm: 'app', auth: 'session', states: ['active'], role: 'homeowner' } as const;
/** The `ai.read` and `ai.write` limits (L-40, L-41), as the workspace routes. */
const AI_READ = {
  id: 'L-40',
  limit: 120,
  windowS: 60,
  key: 'user',
  limitSetting: 'ai_read_per_min',
} as const;
const AI_WRITE = {
  id: 'L-41',
  limit: 20,
  windowS: 60,
  key: 'user',
  limitSetting: 'ai_write_per_min',
} as const;
/** A route that spends a Tatva AI call: L-41, strict (as the workspace's other spending routes). */
const AI_SPEND = { ...AI_WRITE, strict: true } as const;

/**
 * AI3-09: furniture specs in a workspace project ("Design a dining chair", Spec tab). Every route
 * answers 404 while `furniture_spec` (which needs `ai_workspace`) is off, and for a project or spec
 * that is not the caller's. The flag and the owner are checked before the body (404 before 400).
 */
@Controller('workspace')
export class FurnitureSpecController {
  constructor(private readonly specs: FurnitureSpecService) {}

  /** 200 the project's specs, newest first; 400 for any query key; 404; 429 (L-40). */
  @Get('projects/:id/furniture-specs')
  @Access(HOMEOWNER)
  @WebSession()
  @RateLimit(AI_READ)
  async list(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Query() query: unknown,
  ): Promise<FurnitureSpecList> {
    const out = await this.specs.list(actor, id);
    new ZodPipe(FurnitureSpecQuery).transform(query ?? {});
    return out;
  }

  /**
   * One Tatva AI call, then code keeps the member's values, keeps proposals only inside a range
   * rule and lists the rest as missing. 201 the spec; 400; 404; 409 `LIMIT_REACHED`; 422
   * `AI_POLICY_BLOCKED`; 429 (L-41, or `AI_LIMIT_REACHED`); 503 `AI_DISABLED`.
   */
  @Post('projects/:id/furniture-specs')
  @Access(HOMEOWNER)
  @WebSession()
  @RateLimit(AI_SPEND)
  @HttpCode(201)
  async create(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body() body: unknown,
  ): Promise<FurnitureSpecView> {
    await this.specs.assertProject(actor, id);
    const parsed = new ZodPipe(CreateFurnitureSpec).transform(body ?? {});
    return this.specs.create(actor, id, parsed);
  }

  /** 200 the spec; 404; 429 (L-40). */
  @Get('projects/:id/furniture-specs/:specId')
  @Access(HOMEOWNER)
  @WebSession()
  @RateLimit(AI_READ)
  get(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('specId', uuid) specId: string,
  ): Promise<FurnitureSpecView> {
    return this.specs.get(actor, id, specId);
  }

  /** The member sets or clears values (no Tatva AI call). 200; 400; 404; 409 old version; 429. */
  @Patch('projects/:id/furniture-specs/:specId')
  @Access(HOMEOWNER)
  @WebSession()
  @RateLimit(AI_WRITE)
  async update(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('specId', uuid) specId: string,
    @Body() body: unknown,
  ): Promise<FurnitureSpecView> {
    await this.specs.assertProject(actor, id);
    const parsed = new ZodPipe(UpdateFurnitureSpec).transform(body ?? {});
    return this.specs.update(actor, id, specId, parsed);
  }

  /** 204; 404; 429 (L-41). */
  @Delete('projects/:id/furniture-specs/:specId')
  @Access(HOMEOWNER)
  @WebSession()
  @RateLimit(AI_WRITE)
  @HttpCode(204)
  async remove(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('specId', uuid) specId: string,
  ): Promise<void> {
    await this.specs.remove(actor, id, specId);
  }
}
