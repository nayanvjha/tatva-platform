import { Injectable, Logger } from '@nestjs/common';
import { HOME_CONTINUE_LIMITS, type HomeContinue } from '@tatva/contracts';
import { hasContinuable } from '@tatva/core';
import { AiRunsService } from '../ai/runs.service';
import { BoardsService } from '../boards/boards.service';
import { PublicService } from '../discovery/public.service';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';

type Source<T> = { status: 'ok'; items: T[] } | { status: 'failed' };

/**
 * `GET /home/continue` (A1, D-A1-01): what a homeowner can pick up on H-11. Each source is read on
 * its own, so one that throws answers `failed` and the rest still answer (prompt 70 error branches).
 * A source behind a `features.*` switch that is off answers `off` and is never read, so with every
 * switch off Home is exactly the core MVP (D-A1-04).
 */
@Injectable()
export class HomeContinueService {
  private readonly logger = new Logger(HomeContinueService.name);

  constructor(
    private readonly publicReads: PublicService,
    private readonly boards: BoardsService,
    private readonly runs: AiRunsService,
    private readonly settings: SettingsService,
  ) {}

  async continue(userId: string): Promise<HomeContinue> {
    const [boardsOn, aiOn] = await Promise.all([
      this.settings.get(SETTING.boardsFeatures.key, SETTING.boardsFeatures.schema),
      this.settings.get(SETTING.aiFeatures.key, SETTING.aiFeatures.schema),
    ]);
    const [conversations, boards, ai_designs] = await Promise.all([
      this.read('conversations', () =>
        this.publicReads.recentConversations(userId, HOME_CONTINUE_LIMITS.conversations),
      ),
      boardsOn.enabled
        ? this.read('boards', () =>
            this.boards.recentWithItems(userId, HOME_CONTINUE_LIMITS.boards),
          )
        : ({ status: 'off' } as const),
      aiOn.enabled
        ? this.read('ai_designs', () =>
            this.runs.recentForHome(userId, HOME_CONTINUE_LIMITS.ai_designs),
          )
        : ({ status: 'off' } as const),
    ]);
    return {
      conversations,
      boards,
      ai_designs,
      has_continuable: hasContinuable([conversations, boards, ai_designs]),
    };
  }

  /** One source; a failure is logged by source name only (no ids, no personal data). */
  private async read<T>(source: string, load: () => Promise<T[]>): Promise<Source<T>> {
    try {
      return { status: 'ok', items: await load() };
    } catch (err) {
      this.logger.warn(
        { source, error: err instanceof Error ? err.name : 'unknown' },
        'home continue source failed',
      );
      return { status: 'failed' };
    }
  }
}
