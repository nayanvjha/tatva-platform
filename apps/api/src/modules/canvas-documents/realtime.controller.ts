import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import {
  RealtimeDocumentStore,
  RealtimeTicketCreate,
  type RealtimeDocumentLoad,
  type RealtimeDocumentStored,
  type RealtimeTicket,
} from '@tatva/contracts';
import { Access, WebSession } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { MEMBER_READ } from '../../common/access/policies';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { RealtimeService } from './realtime.service';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });
/** Targets set at build: a ticket about every two minutes per open canvas; the service saves about once a second per canvas. */
const L_TICKET = { id: 'realtime.ticket.create', limit: 60, windowS: 60, key: 'user' } as const;
const L_INTERNAL = { id: 'realtime.internal', limit: 6000, windowS: 60, key: 'ip' } as const;

/**
 * G-16 (D-G-06): `POST /realtime/tickets` for members (viewers get read tickets), and the two
 * internal routes the realtime service calls with its service token (404 to anyone else).
 */
@Controller()
export class RealtimeController {
  constructor(private readonly realtime: RealtimeService) {}

  @Post('realtime/tickets')
  @WebSession()
  @Access(MEMBER_READ)
  @RateLimit(L_TICKET)
  @HttpCode(201)
  ticket(
    @CurrentUser() actor: UserActor,
    @Body(new ZodPipe(RealtimeTicketCreate)) body: RealtimeTicketCreate,
  ): Promise<RealtimeTicket> {
    return this.realtime.ticket(actor, body.document_id);
  }

  @Get('internal/realtime/canvas/:id')
  @Access({ realm: 'app', auth: 'optional' })
  @RateLimit(L_INTERNAL)
  load(
    @Headers('authorization') auth: string | undefined,
    @Param('id', uuid) id: string,
  ): Promise<RealtimeDocumentLoad> {
    this.realtime.checkService(auth);
    return this.realtime.load(id);
  }

  @Post('internal/realtime/canvas/:id')
  @Access({ realm: 'app', auth: 'optional' })
  @RateLimit(L_INTERNAL)
  @HttpCode(200)
  store(
    @Headers('authorization') auth: string | undefined,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(RealtimeDocumentStore)) body: RealtimeDocumentStore,
  ): Promise<RealtimeDocumentStored> {
    this.realtime.checkService(auth);
    return this.realtime.store(id, body);
  }
}
