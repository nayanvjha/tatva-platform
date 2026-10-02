import { Body, Controller, HttpCode, Post, Req } from '@nestjs/common';
import { EventsBatch, type EventsResult } from '@tatva/contracts';
import { Access } from '../../common/access/access.decorator';
import type { ActorRequest } from '../../common/access/access.guard';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { EventsService } from './events.service';

/** POST /events (08 §2.15): guests and signed-in callers in any state, including pending consent. */
@Controller('events')
export class EventsController {
  constructor(private readonly events: EventsService) {}

  @Post()
  @HttpCode(200)
  @Access({ realm: 'app', auth: 'optional' })
  ingest(
    @Body(new ZodPipe(EventsBatch)) body: EventsBatch,
    @Req() req: ActorRequest,
  ): Promise<EventsResult> {
    return this.events.ingest(body, req.actor, req.ip);
  }
}
