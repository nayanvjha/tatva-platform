import { Inject, Injectable } from '@nestjs/common';
import type { HiddenItemKind, HideResult } from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import type { UserActor } from '../../common/access/current-user.decorator';
import { DB } from '../../infra/infra.module';
import { IdeasService } from '../ideas/ideas.service';
import { StudioService } from '../studio/studio.service';
import { CommunityService } from './community.service';

/**
 * "Not for me" (Track C Part 6a; D-TC-93). A member-private list in `studio_hidden` that removes the
 * named item from that member's own discovery reads (the one feed, the Studio feed, search and the
 * related rails) and never reorders anything. Nobody else's reads look at it. Hide and unhide are
 * idempotent and answer the resulting state. An item the member cannot open (unknown, ineligible,
 * blocked either way) answers the same 404 as its detail route, so the answer reveals nothing.
 */
@Injectable()
export class HideService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly community: CommunityService,
    private readonly studio: StudioService,
    private readonly ideas: IdeasService,
  ) {}

  async set(
    actor: UserActor,
    kind: Extract<HiddenItemKind, 'idea' | 'design'>,
    id: string,
    hidden: boolean,
  ): Promise<HideResult> {
    await this.community.assertOn();
    if (kind === 'design') await this.studio.assertVisible(actor, id);
    else await this.ideas.assertVisible(actor, id);
    await this.db.db.execute(
      hidden
        ? sql`INSERT INTO studio_hidden (user_id, item_kind, item_id)
              VALUES (${actor.userId}, ${kind}, ${id}) ON CONFLICT DO NOTHING`
        : sql`DELETE FROM studio_hidden
               WHERE user_id = ${actor.userId} AND item_kind = ${kind} AND item_id = ${id}`,
    );
    return { hidden };
  }
}
