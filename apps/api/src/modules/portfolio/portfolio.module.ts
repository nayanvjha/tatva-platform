import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { ProfessionalsModule } from '../professionals/professionals.module';
import { FeedOrderRefresh } from '../../common/jobs/feed-order-refresh';
import { ImagesService } from './images.service';
import { PortfolioController } from './portfolio.controller';
import { PortfolioService } from './portfolio.service';

/** A8 Portfolio (08 §2.8): the professional's own projects and photos. */
@Module({
  imports: [ProfessionalsModule, NotificationsModule],
  controllers: [PortfolioController],
  providers: [PortfolioService, ImagesService, FeedOrderRefresh],
  exports: [PortfolioService],
})
export class PortfolioModule {}
