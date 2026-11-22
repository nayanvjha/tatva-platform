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
  Res,
} from '@nestjs/common';
import {
  AddRoomPhoto,
  CreateRoomPhotoSet,
  CreateRoomReading,
  PatchRoomFindings,
  PatchRoomPhotoSet,
  type AiRun,
  type RoomPhotoSet,
  type RoomPhotoSetList,
  type RoomReadingFindings,
} from '@tatva/contracts';
import type { Response } from 'express';
import { Access, WebSession } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { RoomPhotosService } from './rooms.service';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });
const runUuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('AI_RUN_NOT_FOUND') });

/** Homeowners only, as the one-photo reading (D-TB-16). */
const HOMEOWNER = { realm: 'app', auth: 'session', states: ['active'], role: 'homeowner' } as const;
/** The `ai.read` and `ai.write` limits (L-40, L-41) also cover room photos. */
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

/**
 * EC-008 room photos (home design ecosystem Prompt 008). Saving a room needs only `room_upload`
 * (404 while off) and no AI; the reading goes through the gateway and answers 503 `AI_DISABLED`
 * `not_set_up` without a provider key, while the photos stay saved (spec 12.4 item 1). The routes
 * also accept the web member cookie (`@WebSession()`, web AI helpers), with the CSRF check on writes.
 */
@Controller('rooms')
@WebSession()
export class RoomsController {
  constructor(private readonly rooms: RoomPhotosService) {}

  @Post('photo-sets')
  @Access(HOMEOWNER)
  @RateLimit(AI_WRITE)
  @HttpCode(201)
  create(
    @CurrentUser() actor: UserActor,
    @Body(new ZodPipe(CreateRoomPhotoSet)) body: CreateRoomPhotoSet,
  ): Promise<RoomPhotoSet> {
    return this.rooms.create(actor, body);
  }

  @Get('photo-sets')
  @Access(HOMEOWNER)
  @RateLimit(AI_READ)
  list(@CurrentUser() actor: UserActor): Promise<RoomPhotoSetList> {
    return this.rooms.list(actor);
  }

  @Get('photo-sets/:id')
  @Access(HOMEOWNER)
  @RateLimit(AI_READ)
  get(@CurrentUser() actor: UserActor, @Param('id', uuid) id: string): Promise<RoomPhotoSet> {
    return this.rooms.get(actor, id);
  }

  @Patch('photo-sets/:id')
  @Access(HOMEOWNER)
  @RateLimit(AI_WRITE)
  setMain(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(PatchRoomPhotoSet)) body: PatchRoomPhotoSet,
  ): Promise<RoomPhotoSet> {
    return this.rooms.setMain(actor, id, body.main_file_id);
  }

  @Delete('photo-sets/:id')
  @Access(HOMEOWNER)
  @RateLimit(AI_WRITE)
  @HttpCode(204)
  async remove(@CurrentUser() actor: UserActor, @Param('id', uuid) id: string): Promise<void> {
    await this.rooms.delete(actor, id);
  }

  @Post('photo-sets/:id/photos')
  @Access(HOMEOWNER)
  @RateLimit(AI_WRITE)
  @HttpCode(200)
  addPhoto(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(AddRoomPhoto)) body: AddRoomPhoto,
  ): Promise<RoomPhotoSet> {
    return this.rooms.add(actor, id, body.file_id);
  }

  @Delete('photo-sets/:id/photos/:fileId')
  @Access(HOMEOWNER)
  @RateLimit(AI_WRITE)
  removePhoto(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('fileId', uuid) fileId: string,
  ): Promise<RoomPhotoSet> {
    return this.rooms.remove(actor, id, fileId);
  }

  @Post('photo-sets/:id/reading')
  @Access(HOMEOWNER)
  @RateLimit(AI_WRITE)
  @HttpCode(202)
  async startReading(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(CreateRoomReading)) body: CreateRoomReading,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AiRun> {
    const { run, replayed } = await this.rooms.startReading(
      actor,
      id,
      body.accept_warnings === true,
    );
    res.setHeader('Location', `/api/v1/ai/runs/${run.id}`);
    if (replayed) res.setHeader('Idempotent-Replayed', 'true');
    return run;
  }

  @Get('readings/:runId')
  @Access(HOMEOWNER)
  @RateLimit(AI_READ)
  findings(
    @CurrentUser() actor: UserActor,
    @Param('runId', runUuid) runId: string,
  ): Promise<RoomReadingFindings> {
    return this.rooms.findings(actor, runId);
  }

  @Patch('readings/:runId')
  @Access(HOMEOWNER)
  @RateLimit(AI_WRITE)
  correct(
    @CurrentUser() actor: UserActor,
    @Param('runId', runUuid) runId: string,
    @Body(new ZodPipe(PatchRoomFindings)) body: PatchRoomFindings,
  ): Promise<RoomReadingFindings> {
    return this.rooms.correct(actor, runId, body);
  }
}
