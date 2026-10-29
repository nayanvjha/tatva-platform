import { AiRunSummary } from './ai';
import { BoardCard } from './boards';
import { ConversationSummary } from './conversations';
import { z } from './zod';

/**
 * A1 Home hub (prompt 70.2, A1-PLAN section 5): what the homeowner can pick up, read by
 * `GET /home/continue`. A new route rather than new keys on `HomeFeed`, because installed builds
 * parse `HomeFeed` strictly (D-FO-06, D-A1-01). Each source stands alone: one that throws is
 * `failed` and the others still answer; one whose `features.*` switch is off is `off` and never read.
 */

/** At most two conversations on H-11 (70.2); boards and AI designs can fill the other rows. */
export const HOME_CONTINUE_LIMITS = { conversations: 2, boards: 4, ai_designs: 4 } as const;

const failed = z.object({ status: z.literal('failed') }).strict();
const off = z.object({ status: z.literal('off') }).strict();
const ok = <T extends z.ZodType>(item: T, max: number) =>
  z.object({ status: z.literal('ok'), items: z.array(item).max(max) }).strict();

export const HomeContinue = z
  .object({
    conversations: z.discriminatedUnion('status', [
      ok(ConversationSummary, HOME_CONTINUE_LIMITS.conversations),
      failed,
    ]),
    /** Own boards with at least one item, most recently edited first; `off` while `features.boards` is off. */
    boards: z.discriminatedUnion('status', [
      ok(BoardCard, HOME_CONTINUE_LIMITS.boards),
      failed,
      off,
    ]),
    /**
     * Own AI designs, newest first: generating, failed, or finished with a kept concept (D-A1-04);
     * `off` while `features.ai` is off.
     */
    ai_designs: z.discriminatedUnion('status', [
      ok(AiRunSummary, HOME_CONTINUE_LIMITS.ai_designs),
      failed,
      off,
    ]),
    /** D-70-3 over the sources that answered: true shows H-11, false H-10. */
    has_continuable: z.boolean(),
  })
  .strict();
export type HomeContinue = z.infer<typeof HomeContinue>;
