import { describe, expect, it } from 'vitest';
import {
  AddBoardItem,
  BoardCardPayload,
  BoardsLimitsSetting,
  CreateBoard,
  CreateShare,
  Swatch,
  UpdateBoardItem,
} from './boards';
import { Message } from './conversations';
import { ERROR_STATUS } from './errors';

const uuid = () => crypto.randomUUID();
const now = '2026-10-26T10:00:00.000Z';

describe('boards contracts (MB-3)', () => {
  it('parses the seeded limits.boards and refuses a note length over the DDL cap', () => {
    const seeded = {
      boards_per_user: 50,
      items_per_board: 300,
      notes_per_board: 100,
      note_length: 500,
      palette_colours: 8,
      palette_merge_distance: 12,
      placements_per_canvas: 60,
      canvas_large_at: 30,
      undo_steps: 50,
    };
    expect(BoardsLimitsSetting.safeParse(seeded).success).toBe(true);
    expect(BoardsLimitsSetting.safeParse({ ...seeded, note_length: 501 }).success).toBe(false);
  });

  it('checks board names, swatches and item bodies', () => {
    expect(CreateBoard.safeParse({ name: '' }).success).toBe(false);
    expect(CreateBoard.safeParse({ name: 'x'.repeat(61) }).success).toBe(false);
    expect(CreateBoard.safeParse({ name: 'Living room', room_type: 'living' }).success).toBe(true);
    expect(Swatch.safeParse({ hex: '#6F7358', name: 'Olive' }).success).toBe(false);
    expect(Swatch.safeParse({ hex: '#6f7358', name: 'Olive' }).success).toBe(true);
    expect(AddBoardItem.safeParse({ kind: 'idea', portfolio_image_id: uuid() }).success).toBe(true);
    expect(AddBoardItem.safeParse({ kind: 'note', note_text: 'x'.repeat(501) }).success).toBe(
      false,
    );
    // Known but unbuilt kinds parse, so the API answers 422 rather than 400.
    expect(AddBoardItem.safeParse({ kind: 'own_photo', file_id: uuid() }).success).toBe(true);
    expect(AddBoardItem.safeParse({ kind: 'poster' }).success).toBe(false);
    expect(UpdateBoardItem.safeParse({}).success).toBe(false);
  });

  it('accepts a link share request only to refuse it in the API', () => {
    expect(CreateShare.safeParse({ kind: 'link' }).success).toBe(true);
    expect(
      CreateShare.safeParse({ kind: 'conversation', conversation_id: uuid(), message: '' }).success,
    ).toBe(false);
  });

  it('keeps `card` off non-board messages, so strict older parsers keep reading them', () => {
    const base = {
      id: uuid(),
      kind: 'text' as const,
      sender: 'me' as const,
      body: 'Hello',
      call_link: null,
      system_event: null,
      attachments: [],
      hidden: false,
      hidden_state: null,
      reported_by_me: false,
      client_msg_id: uuid(),
      created_at: now,
    };
    expect(Message.safeParse(base).success).toBe(true);
    const card = BoardCardPayload.parse({
      board_id: uuid(),
      title: 'Living room',
      item_count: 3,
      room_type: 'living',
      cover: null,
      share_id: uuid(),
      state: 'active',
    });
    expect(Message.safeParse({ ...base, kind: 'board', body: null, card }).success).toBe(true);
  });

  it('adds the board error codes with fixed statuses', () => {
    expect(ERROR_STATUS.BOARD_ITEM_EXISTS).toBe(409);
    expect(ERROR_STATUS.BOARD_SHARE_NOT_FOUND).toBe(404);
    expect(ERROR_STATUS.BOARD_SHARE_TARGET_INVALID).toBe(422);
  });
});
