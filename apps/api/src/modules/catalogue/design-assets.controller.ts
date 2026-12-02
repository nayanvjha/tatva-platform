import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  AdminDesignAssetsQuery,
  CreateDesignAsset,
  CreateDesignAssetFile,
  DesignAssetsQuery,
  UpdateDesignAsset,
  VariantModelsQuery,
  type AdminDesignAsset,
  type AdminDesignAssetList,
  type CreateFileResult,
  type DesignAssetLink,
  type DesignAssetList,
  type VariantModelList,
} from '@tatva/contracts';
import { Access } from '../../common/access/access.decorator';
import { CurrentStaff, type StaffActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { ActionReason } from '../../common/http/action-reason';
import { RateLimit, type RateLimitPolicy } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { DesignAssetsService } from './design-assets.service';

/** Every staff role reads; Operations and Super admins write (as the catalogue and the library). */
const ALL = ['ops', 'support', 'super_admin'] as const;
const OPS = ['ops', 'super_admin'] as const;
const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });

/** An estimate to tune: member design asset reads per minute. */
const L_DESIGN_ASSETS: RateLimitPolicy = {
  id: 'design_assets',
  limit: 120,
  windowS: 60,
  key: 'ip',
};

/**
 * Scenario 2 W0.06: staff register and review design assets (`/admin/design-assets`). Every write
 * takes `X-Action-Reason` and writes audit rows (upload, licence attach, review, publish, retire).
 */
@Controller('admin/design-assets')
export class DesignAssetsAdminController {
  constructor(private readonly assets: DesignAssetsService) {}

  @Get()
  @Access({ realm: 'admin', auth: 'staff', staffRoles: ALL })
  list(
    @Query(new ZodPipe(AdminDesignAssetsQuery)) query: AdminDesignAssetsQuery,
  ): Promise<AdminDesignAssetList> {
    return this.assets.adminList(query);
  }

  @Get(':id')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: ALL })
  get(@Param('id', uuid) id: string): Promise<AdminDesignAsset> {
    return this.assets.adminGet(id);
  }

  /** Step 1: a presigned upload for the file (GLB for a model, a picture otherwise). */
  @Post('files')
  @HttpCode(201)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  createFile(
    @ActionReason('R') _reason: string,
    @Body(new ZodPipe(CreateDesignAssetFile)) body: CreateDesignAssetFile,
  ): Promise<CreateFileResult> {
    return this.assets.createFile(body);
  }

  /** Step 2: register the uploaded file with its source and licence or permission. */
  @Post()
  @HttpCode(201)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  create(
    @CurrentStaff() staff: StaffActor,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(CreateDesignAsset)) body: CreateDesignAsset,
  ): Promise<AdminDesignAsset> {
    return this.assets.register(staff, body, reason);
  }

  @Patch(':id')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  update(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(UpdateDesignAsset)) body: UpdateDesignAsset,
  ): Promise<AdminDesignAsset> {
    return this.assets.update(staff, id, body, reason);
  }
}

/**
 * Scenario 2 W0.06: members list published design assets whose rights allow display and are in
 * force, and open one through a short signed link. 404 while `features.plan_catalogue` is off.
 */
@Controller('design-assets')
export class DesignAssetsController {
  constructor(private readonly assets: DesignAssetsService) {}

  @Get()
  @Access({ realm: 'app', auth: 'optional' })
  @RateLimit(L_DESIGN_ASSETS)
  list(@Query(new ZodPipe(DesignAssetsQuery)) query: DesignAssetsQuery): Promise<DesignAssetList> {
    return this.assets.memberList(query);
  }

  @Get(':id/link')
  @Access({ realm: 'app', auth: 'optional' })
  @RateLimit(L_DESIGN_ASSETS)
  link(@Param('id', uuid) id: string): Promise<DesignAssetLink> {
    return this.assets.memberLink(id);
  }
}

/** W2.09: one plan's catalogue pieces ask once per 3D view open; an estimate to tune. */
const L_VARIANT_MODELS: RateLimitPolicy = {
  id: 'variant_models',
  limit: 60,
  windowS: 60,
  key: 'user',
};

/**
 * Scenario 2 W2.09: the usable 3D models of catalogue variants, for the plan's 3D view. Signed in
 * only (401); 404 while `features.plan_catalogue` is off. Links last five minutes.
 */
@Controller('catalogue/variants')
export class VariantModelsController {
  constructor(private readonly assets: DesignAssetsService) {}

  @Get('models')
  @Access({ realm: 'app', auth: 'session', states: ['active', 'suspended'], role: 'any' })
  @RateLimit(L_VARIANT_MODELS)
  models(
    @Query(new ZodPipe(VariantModelsQuery)) query: VariantModelsQuery,
  ): Promise<VariantModelList> {
    return this.assets.memberVariantModels(query.ids);
  }
}
