import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { MarkNotificationsRead, NotificationsQuery, type NotificationList } from '@tatva/contracts';
import { Access } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { NotificationService } from './notification.service';

const READERS = ['active', 'suspended', 'deletion_pending'] as const;

/** In-app notifications (08 §2.14). The notification centre screen (A-13) is P11. */
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationService) {}

  @Get()
  @Access({ realm: 'app', auth: 'session', states: READERS, role: 'any' })
  list(
    @CurrentUser() actor: UserActor,
    @Query(new ZodPipe(NotificationsQuery)) query: NotificationsQuery,
  ): Promise<NotificationList> {
    return this.notifications.list(actor.userId, query);
  }

  @Post('read')
  @HttpCode(204)
  @Access({ realm: 'app', auth: 'session', states: READERS, role: 'any' })
  async read(
    @CurrentUser() actor: UserActor,
    @Body(new ZodPipe(MarkNotificationsRead)) body: MarkNotificationsRead,
  ): Promise<void> {
    await this.notifications.markRead(actor.userId, 'all' in body ? 'all' : body.ids);
  }
}
