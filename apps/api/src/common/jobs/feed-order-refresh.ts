import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  IDEAS_FEED_ORDER_DEBOUNCE_MS,
  IDEAS_FEED_ORDER_JOB,
  IDEAS_FEED_ORDER_PENDING_ID,
} from '@tatva/storage';
import type { Queue } from 'bullmq';
import { MAINTENANCE_JOBS } from '../../infra/infra.module';
import { SETTING } from '../../modules/settings/keys';
import { SettingsService } from '../../modules/settings/settings.service';

/**
 * J-23 producer (TC14.3, D-TC-106): after a portfolio project or a Studio design is published or
 * unpublished, ask the worker for one refresh of the Ideas order keys. Every request shares one job
 * id, so a burst while one waits adds nothing. Only while `ideas.feed_order.enabled` is on. A lost
 * enqueue is logged, never an error: the change is saved, the schedule refreshes anyway and the feed
 * re-checks every row live, so nothing removed is shown in the meantime.
 */
@Injectable()
export class FeedOrderRefresh {
  private readonly logger = new Logger(FeedOrderRefresh.name);

  constructor(
    @Inject(MAINTENANCE_JOBS) private readonly maintenance: Queue,
    private readonly settings: SettingsService,
  ) {}

  async request(): Promise<void> {
    try {
      const order = await this.settings.get(
        SETTING.ideasFeedOrder.key,
        SETTING.ideasFeedOrder.schema,
      );
      if (!order.enabled) return;
      await this.maintenance.add(
        IDEAS_FEED_ORDER_JOB,
        {},
        {
          jobId: IDEAS_FEED_ORDER_PENDING_ID,
          delay: IDEAS_FEED_ORDER_DEBOUNCE_MS,
          removeOnComplete: true,
          removeOnFail: true,
        },
      );
    } catch (err) {
      this.logger.error(
        { err: err instanceof Error ? err.message : 'unknown' },
        'j23 refresh enqueue failed',
      );
    }
  }
}
