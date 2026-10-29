import { describe, expect, it } from 'vitest';
import { HOME_CONTINUE_LIMITS, HomeContinue } from './home';

const ID = '6f1b7a52-0f7b-4d1e-9a5e-1c2d3e4f5a6b';
const AT = '2026-10-29T10:00:00.000Z';

const board = {
  id: ID,
  name: 'Living room, Sector 56',
  room_type: null,
  cover: null,
  cover_kind: 'empty',
  cover_swatches: [],
  thumbs: [],
  item_count: 3,
  tag: null,
  last_edited_at: AT,
};
const run = {
  id: ID,
  capability: 'room_redesign',
  status: 'done',
  created_at: AT,
  kept_count: 1,
  cover_output_id: null,
};

describe('GET /home/continue (A1, D-A1-01)', () => {
  it('accepts every source ok, failed or off', () => {
    expect(
      HomeContinue.safeParse({
        conversations: { status: 'ok', items: [] },
        boards: { status: 'ok', items: [board] },
        ai_designs: { status: 'ok', items: [run] },
        has_continuable: true,
      }).success,
    ).toBe(true);
    expect(
      HomeContinue.safeParse({
        conversations: { status: 'failed' },
        boards: { status: 'off' },
        ai_designs: { status: 'failed' },
        has_continuable: false,
      }).success,
    ).toBe(true);
  });

  it('never lets conversations be off (they are core, not an Amendment A area)', () => {
    expect(
      HomeContinue.safeParse({
        conversations: { status: 'off' },
        boards: { status: 'off' },
        ai_designs: { status: 'off' },
        has_continuable: false,
      }).success,
    ).toBe(false);
  });

  it('caps each source and refuses extra keys', () => {
    const many = Array.from({ length: HOME_CONTINUE_LIMITS.boards + 1 }, () => board);
    expect(
      HomeContinue.safeParse({
        conversations: { status: 'ok', items: [] },
        boards: { status: 'ok', items: many },
        ai_designs: { status: 'off' },
        has_continuable: true,
      }).success,
    ).toBe(false);
    expect(
      HomeContinue.safeParse({
        conversations: { status: 'ok', items: [] },
        boards: { status: 'off' },
        ai_designs: { status: 'off' },
        has_continuable: false,
        orders: { status: 'off' },
      }).success,
    ).toBe(false);
    expect(
      HomeContinue.safeParse({
        conversations: { status: 'failed', items: [] },
        boards: { status: 'off' },
        ai_designs: { status: 'off' },
        has_continuable: false,
      }).success,
    ).toBe(false);
  });
});
