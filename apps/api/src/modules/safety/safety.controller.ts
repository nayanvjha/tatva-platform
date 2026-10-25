import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  BlocksQuery,
  CreateBlock,
  type BlockCreated,
  type BlockedUserPage,
} from '@tatva/contracts';
import { Access } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { BlocksService } from './blocks.service';

/** A malformed id answers 404 like any other member the caller has not blocked. */
const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });

/**
 * Blocking is open to active and suspended members (SRS rule 7, MVP-D-080); a member whose
 * deletion is pending is refused by the guard (DELETION_PENDING).
 */
const BLOCKS = {
  realm: 'app',
  auth: 'session',
  states: ['active', 'suspended'],
  role: 'any',
} as const;

/**
 * A12 Safety (08 §2.13, P10-PLAN §5): blocks here; `POST /reports` joins in phase 5.4. L-23 is
 * counted from the blocks table in the service; the list keeps the default bucket (L-29).
 */
@Controller()
export class SafetyController {
  constructor(private readonly blocks: BlocksService) {}

  @Post('blocks')
  @HttpCode(201)
  @Access(BLOCKS)
  create(
    @CurrentUser() actor: UserActor,
    @Body(new ZodPipe(CreateBlock)) body: CreateBlock,
  ): Promise<BlockCreated> {
    return this.blocks.create(actor, body);
  }

  @Get('blocks')
  @Access(BLOCKS)
  list(
    @CurrentUser() actor: UserActor,
    @Query(new ZodPipe(BlocksQuery)) query: BlocksQuery,
  ): Promise<BlockedUserPage> {
    return this.blocks.list(actor, query);
  }

  @Delete('blocks/:userId')
  @HttpCode(204)
  @Access(BLOCKS)
  async remove(
    @CurrentUser() actor: UserActor,
    @Param('userId', uuid) userId: string,
  ): Promise<void> {
    await this.blocks.remove(actor, userId);
  }
}
