import { RoomType } from './portfolio';
import { PublicImage } from './refs';
import { z } from './zod';

/**
 * MB-3 boards (Batch A19 MVP subset, 21/08 Part C.2; prompt 04 section 8.3; design prompt 61).
 * Boards are private: only the owner reads `GET /boards/{id}`; a conversation recipient reads a
 * shared board through `GET /shared-boards/by-conversation/{conversationId}/{boardId}`. Link
 * shares, own photos, products, AI designs, labels and the B-04 layout are not built (OD-12);
 * their enum values exist so a later phase needs no contract break. Payloads never carry an
 * owner's user id, phone or email; note text and board names never reach logs or analytics.
 */

const isoInstant = z.iso.datetime({ offset: false });
const id = z.uuid();

// ---------------------------------------------------------------------------------------------
// Settings (seed 009)

/** `limits.boards` (OD-12 PROPOSED values until the founder sets `{n}`). */
export const BoardsLimitsSetting = z
  .object({
    boards_per_user: z.number().int().min(1),
    items_per_board: z.number().int().min(1),
    notes_per_board: z.number().int().min(1),
    /** At most the DDL cap of 500 (`board_items_note_ck`). */
    note_length: z.number().int().min(1).max(500),
    palette_colours: z.number().int().min(1).max(8),
    /** CIELAB delta E below which two palette colours merge (D-MB3-05). */
    palette_merge_distance: z.number().min(0).max(100),
    /** A4 (seed 017, D-A4-06 PROPOSED): placements per canvas, the large-board Banner, undo steps. */
    placements_per_canvas: z.number().int().min(1).max(200),
    canvas_large_at: z.number().int().min(1),
    undo_steps: z.number().int().min(1).max(500),
  })
  .strict();
export type BoardsLimitsSetting = z.infer<typeof BoardsLimitsSetting>;

// ---------------------------------------------------------------------------------------------
// Enums

export const BoardItemKind = z.enum([
  'idea',
  'product',
  'ai_design',
  'own_photo',
  'note',
  'colour_swatch',
  'material_swatch',
  'label',
  /** TC-6a (0033, D-TC-91): reserved for saved member posts; refused until posts exist. */
  'post',
  /**
   * TC-15 (0038, D-EV-02): a saved library design. Never inside `BoardDetail.items` or
   * `SharedBoardDetail.items`, which installed builds parse strictly (D-FO-06): read through
   * `GET /boards/{id}/extras` (`BoardExtras.library_items`).
   */
  'library_design',
]);
export type BoardItemKind = z.infer<typeof BoardItemKind>;
/** The kinds MB-3 accepts; the others answer 422 BOARD_ITEM_KIND_UNAVAILABLE. */
export const WritableBoardItemKind = z.enum([
  'idea',
  'note',
  'colour_swatch',
  'library_design',
  /** EC-019 (D-EC-1902): a catalogue product, while `catalogue` is on. */
  'product',
]);
export type WritableBoardItemKind = z.infer<typeof WritableBoardItemKind>;
/** How the item's source resolves at read time (Canvas rule 3); MB-3 produces `ok` and `unavailable`. */
export const BoardItemState = z.enum(['ok', 'unavailable', 'not_sold', 'deleted_ai']);
export type BoardItemState = z.infer<typeof BoardItemState>;
export const BoardShareKind = z.enum(['conversation', 'link']);
export type BoardShareKind = z.infer<typeof BoardShareKind>;

// ---------------------------------------------------------------------------------------------
// Shapes

/** A colour as the board shows it; the hex is lower case. */
export const Swatch = z
  .object({ hex: z.string().regex(/^#[0-9a-f]{6}$/), name: z.string().min(1).max(40) })
  .strict();
export type Swatch = z.infer<typeof Swatch>;

/** What a tile needs when its source is gone (Canvas rule 3). */
export const BoardSnapshot = z
  .object({
    title: z.string().max(80).nullable(),
    professional_name: z.string().max(80).nullable(),
    placeholder_hash: z.string().nullable(),
    w: z.number().int().nullable(),
    h: z.number().int().nullable(),
  })
  .strict();
export type BoardSnapshot = z.infer<typeof BoardSnapshot>;

/** The professional behind an idea: public profile fields only. */
export const BoardIdeaProfessional = z
  .object({ id, slug: z.string(), display_name: z.string() })
  .strict();
export type BoardIdeaProfessional = z.infer<typeof BoardIdeaProfessional>;

export const BoardIdea = z
  .object({
    portfolio_image_id: id,
    project_id: id,
    professional: BoardIdeaProfessional,
    image: PublicImage,
  })
  .strict();
export type BoardIdea = z.infer<typeof BoardIdea>;

/** `idea` is null when the source is unavailable; the snapshot renders the tile instead. */
export const BoardItem = z
  .object({
    id,
    board_id: id,
    kind: BoardItemKind,
    state: BoardItemState,
    sort_order: z.number().int().min(0),
    idea: BoardIdea.nullable(),
    note_text: z.string().max(500).nullable(),
    swatch: Swatch.nullable(),
    snapshot: BoardSnapshot,
    created_at: isoInstant,
    /** First-open (0.33.0, D-FO-01): the idea's professional is a labelled sample; false for other kinds. */
    is_sample: z.boolean(),
  })
  .strict();
export type BoardItem = z.infer<typeof BoardItem>;

export const BoardCoverKind = z.enum(['chosen', 'first_image', 'swatches', 'empty']);
export type BoardCoverKind = z.infer<typeof BoardCoverKind>;

/**
 * One board in B-01. `cover` is the chosen item's image, else the first available idea image;
 * `swatches` carries up to four colours when the cover falls back to them; `thumbs` up to four
 * thumbnails for the mosaic fallback (resolution R3).
 */
export const BoardCard = z
  .object({
    id,
    name: z.string().min(1).max(60),
    room_type: RoomType.nullable(),
    cover: PublicImage.nullable(),
    cover_kind: BoardCoverKind,
    cover_swatches: z.array(Swatch).max(4),
    thumbs: z.array(PublicImage).max(4),
    item_count: z.number().int().min(0),
    tag: z.enum(['shared', 'made_with_ai']).nullable(),
    last_edited_at: isoInstant,
  })
  .strict();
export type BoardCard = z.infer<typeof BoardCard>;

export const BoardShareSummary = z
  .object({ conversation_count: z.number().int().min(0), link_active: z.literal(false) })
  .strict();
export type BoardShareSummary = z.infer<typeof BoardShareSummary>;

/** B-02: items in board order, the palette (never labelled AI) and the share summary. */
export const BoardDetail = BoardCard.extend({
  items: z.array(BoardItem),
  palette: z.array(Swatch).max(8),
  shares: BoardShareSummary,
}).strict();
export type BoardDetail = z.infer<typeof BoardDetail>;

/** B-06: a board shared into a conversation, read-only, owner named as "Priya M." (prompt 61). */
export const SharedBoardDetail = BoardCard.extend({
  items: z.array(BoardItem),
  palette: z.array(Swatch).max(8),
  read_only: z.literal(true),
  owner_name: z.string().nullable(),
  conversation_id: id,
}).strict();
export type SharedBoardDetail = z.infer<typeof SharedBoardDetail>;

export const BoardsQuery = z
  .object({
    cursor: z.string().max(400).optional(),
    limit: z.coerce.number().int().min(1).max(50).optional(),
    /** Universal search (dp-search): a name substring, trimmed, 1-100 characters. */
    q: z.string().trim().min(1).max(100).optional(),
  })
  .strict();
export type BoardsQuery = z.infer<typeof BoardsQuery>;

export const BoardList = z
  .object({ data: z.array(BoardCard), next_cursor: z.string().nullable() })
  .strict();
export type BoardList = z.infer<typeof BoardList>;

const BoardName = z.string().trim().min(1).max(60);

export const CreateBoard = z.object({ name: BoardName, room_type: RoomType.optional() }).strict();
export type CreateBoard = z.infer<typeof CreateBoard>;

export const UpdateBoard = z
  .object({
    name: BoardName.optional(),
    room_type: RoomType.nullable().optional(),
    cover_item_id: id.nullable().optional(),
    /**
     * TC-6a (D-TC-92): at most 280 characters; empty or null clears it. Phone numbers and links are
     * refused with 422 BLOCKED_TEXT (the text is never echoed). Read through `GET /boards/{id}/details`.
     */
    description: z.string().trim().max(280).nullable().optional(),
  })
  .strict();
export type UpdateBoard = z.infer<typeof UpdateBoard>;

export const AddBoardItem = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('idea'), portfolio_image_id: id }).strict(),
  z.object({ kind: z.literal('note'), note_text: z.string().trim().min(1).max(500) }).strict(),
  z.object({ kind: z.literal('colour_swatch'), swatch: Swatch }).strict(),
  /** TC-15 (D-EV-02): a library design by its `studio_designs.id`, while the design is eligible. */
  z.object({ kind: z.literal('library_design'), design_id: id }).strict(),
  /**
   * EC-019 (0.115.0, D-EC-1902): a listed catalogue product by its id (needs `catalogue` on).
   * Read through `GET /boards/{id}/products`, never inside `BoardDetail.items` (D-FO-06).
   */
  z.object({ kind: z.literal('product'), product_id: id }).strict(),
  // Known kinds MB-3 refuses with 422 BOARD_ITEM_KIND_UNAVAILABLE rather than 400.
  z.object({ kind: z.literal('ai_design') }).passthrough(),
  z.object({ kind: z.literal('own_photo') }).passthrough(),
  z.object({ kind: z.literal('material_swatch') }).passthrough(),
  z.object({ kind: z.literal('label') }).passthrough(),
  z.object({ kind: z.literal('post') }).passthrough(),
]);
export type AddBoardItem = z.infer<typeof AddBoardItem>;

/** `suggested` when the board came from the save suggestion; `already_present` on a duplicate. */
export const AddBoardItemResult = z
  .object({ item: BoardItem, suggested: z.boolean(), already_present: z.boolean() })
  .strict();
export type AddBoardItemResult = z.infer<typeof AddBoardItemResult>;

/**
 * Design parity P1.3 (screens 036-037): "What do you like about it?", the reasons a member saved an
 * item. Stored on the board item (0141) and read through `GET /boards/{id}/likes`.
 */
export const BOARD_LIKED_ASPECTS = ['colour', 'layout', 'material', 'furniture', 'mood'] as const;
export const BoardLikedAspect = z.enum(BOARD_LIKED_ASPECTS);
export type BoardLikedAspect = z.infer<typeof BoardLikedAspect>;

/** The likes of one board's items; items with none are not listed (as `BoardExtras.notes`). */
export const BoardLikes = z
  .object({
    board_id: id,
    likes: z.array(
      z.object({ item_id: id, aspects: z.array(BoardLikedAspect).min(1).max(5) }).strict(),
    ),
  })
  .strict();
export type BoardLikes = z.infer<typeof BoardLikes>;

export const UpdateBoardItem = z
  .object({
    note_text: z.string().trim().min(1).max(500).optional(),
    sort_order: z.number().int().min(0).optional(),
    move_to_board_id: id.optional(),
    /**
     * TC-15 (D-EV-04): "why I saved this", on any item: at most 280 characters, empty or null
     * clears it. Phone numbers and links answer 422 BLOCKED_TEXT (never echoed). Read through
     * `GET /boards/{id}/extras`; `BoardItem` is unchanged (D-FO-06).
     */
    item_note: z.string().trim().max(280).nullable().optional(),
    /**
     * Design parity P1.3: the whole set of reasons, replacing the last one; an empty array clears
     * it. Duplicates are dropped by the server. Read through `GET /boards/{id}/likes`.
     */
    liked_aspects: z.array(BoardLikedAspect).max(5).optional(),
  })
  .strict()
  .refine((b) => Object.keys(b).length > 0, { message: 'nothing to change', path: ['(root)'] });
export type UpdateBoardItem = z.infer<typeof UpdateBoardItem>;

/** Only `conversation` is built; `link` answers 422 BOARD_SHARE_KIND_UNAVAILABLE (OD-12). */
export const CreateShare = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('conversation'),
      conversation_id: id,
      message: z.string().trim().min(1).max(300).optional(),
    })
    .strict(),
  z.object({ kind: z.literal('link') }).strict(),
]);
export type CreateShare = z.infer<typeof CreateShare>;

export const Share = z
  .object({
    id,
    kind: BoardShareKind,
    conversation_id: id.nullable(),
    created_at: isoInstant,
    revoked_at: isoInstant.nullable(),
  })
  .strict();
export type Share = z.infer<typeof Share>;

export const ShareList = z.object({ data: z.array(Share) }).strict();
export type ShareList = z.infer<typeof ShareList>;

export const SaveSuggestionQuery = z.object({ room_type: RoomType.optional() }).strict();
export type SaveSuggestionQuery = z.infer<typeof SaveSuggestionQuery>;

/** C-04 one tap: same-room board, else the last used, else none (D-MB3-04). */
export const SaveSuggestion = z
  .object({ board_id: id.nullable(), reason: z.enum(['same_room', 'last_used', 'none']) })
  .strict();
export type SaveSuggestion = z.infer<typeof SaveSuggestion>;

/**
 * B-01 and C-04 limits before a refusal (A3, D-A3-01): the caller's live board count against
 * `limits.boards.boards_per_user`, and the per-board caps from the same setting. Own counts only.
 */
export const BoardLimits = z
  .object({
    boards: z.object({ used: z.number().int().min(0), limit: z.number().int().min(1) }).strict(),
    items_per_board: z.number().int().min(1),
    notes_per_board: z.number().int().min(1),
    note_length: z.number().int().min(1),
  })
  .strict();
export type BoardLimits = z.infer<typeof BoardLimits>;

/** Where one portfolio image already sits among the caller's boards (C-04 "Already on this board"). */
export const SavedInQuery = z
  .object({
    portfolio_image_id: id.optional(),
    /** TC-15 (D-EV-02): where one library design sits, by its design id. */
    library_design_id: id.optional(),
    /** EC-019 (D-EC-1902): where one catalogue product sits, by its product id. */
    product_id: id.optional(),
  })
  .strict()
  .refine(
    (q) =>
      [q.portfolio_image_id, q.library_design_id, q.product_id].filter((v) => v !== undefined)
        .length === 1,
    {
      message: 'Give exactly one of portfolio_image_id, library_design_id or product_id',
      path: ['portfolio_image_id'],
    },
  );
export type SavedInQuery = z.infer<typeof SavedInQuery>;
export const SavedIn = z.object({ board_ids: z.array(id) }).strict();
export type SavedIn = z.infer<typeof SavedIn>;

/**
 * The card a `board` message carries in M-02 (prompt 61 B-05, 69.29). `state` is computed from
 * the share at read time; a revoked card carries no board name, cover or count.
 */
export const BoardCardPayload = z
  .object({
    board_id: id,
    title: z.string().max(60),
    item_count: z.number().int().min(0),
    room_type: RoomType.nullable(),
    cover: PublicImage.nullable(),
    share_id: id,
    state: z.enum(['active', 'revoked']),
  })
  .strict();
export type BoardCardPayload = z.infer<typeof BoardCardPayload>;

// ---------------------------------------------------------------------------------------------
// Error details

export const BoardItemExistsDetails = z.object({ item: BoardItem }).strict();
export const BoardLimitDetails = z.object({ limit: z.number().int().min(1) }).strict();
export const BoardShareTargetDetails = z
  .object({
    reason: z.enum([
      'not_participant',
      'declined',
      'closed',
      'blocked',
      'counterpart_unavailable',
      'awaiting_reply',
      'account_suspended',
    ]),
  })
  .strict();

/**
 * TC-6a (D-TC-92): `GET /boards/{id}/details` (owner, B-02 and B-03) and
 * `GET /shared-boards/by-conversation/{conversationId}/{boardId}/details` (recipient, B-06, the B-06
 * access rule). A new route because `BoardDetail` and `SharedBoardDetail` are parsed strictly by
 * installed builds (D-FO-06); those shapes are unchanged.
 */
export const BoardDetails = z
  .object({ board_id: id, description: z.string().min(1).max(280).nullable() })
  .strict();
export type BoardDetails = z.infer<typeof BoardDetails>;
