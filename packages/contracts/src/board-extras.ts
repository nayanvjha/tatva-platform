import { BoardSnapshot } from './boards';
import { CatalogueCard } from './catalogue-browse';
import { LibraryDesign } from './studio';
import { z } from './zod';

/**
 * TC-15 (D-EV-02, D-EV-04): the board shapes that carry library designs and item notes. Their own
 * file because `boards.ts` sits below `studio.ts` in the import graph (a cycle breaks both).
 */

const isoInstant = z.iso.datetime({ offset: false });
const id = z.uuid();

/**
 * TC-15 (D-EV-02): a library design on a board. `design` is null while the design is not eligible
 * (removed, expired, taken down, unlicensed or hidden by staff), and the snapshot draws the tile
 * (Canvas rule 3), exactly as an idea whose photo is gone.
 */
export const BoardLibraryItem = z
  .object({
    id,
    board_id: id,
    kind: z.literal('library_design'),
    state: z.enum(['ok', 'unavailable']),
    sort_order: z.number().int().min(0),
    design: LibraryDesign.nullable(),
    snapshot: BoardSnapshot,
    created_at: isoInstant,
  })
  .strict();
export type BoardLibraryItem = z.infer<typeof BoardLibraryItem>;

/** TC-15 (D-EV-04): an item's note, 1 to 280 characters; items without a note are not listed. */
export const BoardItemNote = z.object({ item_id: id, note: z.string().min(1).max(280) }).strict();
export type BoardItemNote = z.infer<typeof BoardItemNote>;

/**
 * TC-15 (D-EV-02, D-EV-04): `GET /boards/{id}/extras` (owner, B-02) and
 * `GET /shared-boards/by-conversation/{conversationId}/{boardId}/extras` (recipient, B-06): what
 * the frozen board shapes cannot carry, the library designs in board order and every item's note.
 */
export const BoardExtras = z
  .object({
    board_id: id,
    library_items: z.array(BoardLibraryItem),
    notes: z.array(BoardItemNote),
  })
  .strict();
export type BoardExtras = z.infer<typeof BoardExtras>;

/**
 * EC-019 (0.115.0, D-EC-1902): a catalogue product saved to a board. `product` is null while the
 * product is not listed any more (permission ended, retired, back in review, or `catalogue` off),
 * and the snapshot (its name and brand) draws the row, as an idea whose photo is gone. Never a price
 * (D-EC-0601).
 */
export const BoardProductItem = z
  .object({
    id,
    board_id: id,
    kind: z.literal('product'),
    state: z.enum(['ok', 'unavailable']),
    sort_order: z.number().int().min(0),
    product_id: id,
    product: CatalogueCard.nullable(),
    snapshot: BoardSnapshot,
    created_at: isoInstant,
  })
  .strict();
export type BoardProductItem = z.infer<typeof BoardProductItem>;

/** EC-019 (D-EC-1902): `GET /boards/{id}/products` (owner): the board's products in board order. */
export const BoardProducts = z
  .object({ board_id: id, product_items: z.array(BoardProductItem).max(500) })
  .strict();
export type BoardProducts = z.infer<typeof BoardProducts>;
