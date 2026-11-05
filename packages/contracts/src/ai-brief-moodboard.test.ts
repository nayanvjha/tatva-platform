import { describe, expect, it } from 'vitest';
import {
  BRIEF_TIMELINE_LABEL,
  BriefCardPayload,
  BriefTimeline,
  CreateDesignBrief,
  CreateMoodboard,
  DESIGN_BRIEF_JSON_SCHEMA,
  DesignBrief,
  DesignBriefVersion,
  MOODBOARD_JSON_SCHEMA,
  Moodboard,
  PatchDesignBrief,
  SaveMoodboardAsBoard,
  SwapMoodboardItem,
} from './ai';
import { Message, MessageKind } from './conversations';
import { ERROR_STATUS } from './errors';
import { HEADER } from './headers';

const RUN = '0b5d2f4e-6a1c-4d3b-9e8f-1a2b3c4d5e6f';
const sections = {
  summary: 'A warmer, calmer living room that keeps the sofa and the floor.',
  room_today: 'Off-white walls, beige tiles and dark wood furniture.',
  direction: 'Warm modern: oak, linen and plaster with soft, warm light.',
  must_keep: 'The three-seat sofa and the flooring.',
  needs: 'More storage and a work-from-home corner.',
  timeline: 'In 1 to 3 months',
  questions_for_professional: ['Can the television wall take panelling?'],
};

describe('DesignBrief (TB-3, D-TB-24)', () => {
  it('parses the MB-9 brief without a budget band', () => {
    expect(
      DesignBrief.parse({ sections, flags: { injection_suspected: false } }).sections.timeline,
    ).toBe('In 1 to 3 months');
  });

  it('refuses a budget_band section and a budget_band request field', () => {
    expect(
      DesignBrief.safeParse({
        sections: { ...sections, budget_band: 'Any' },
        flags: { injection_suspected: false },
      }).success,
    ).toBe(false);
    const body = { room_type: 'living', style_ids: [], needs: 'storage', must_keep: '' };
    expect(CreateDesignBrief.safeParse(body).success).toBe(true);
    expect(CreateDesignBrief.safeParse({ ...body, budget_band: 'b2' }).success).toBe(false);
  });

  it('bounds the answers and the edits', () => {
    const body = { room_type: 'living', style_ids: [], needs: 'x'.repeat(601), must_keep: '' };
    expect(CreateDesignBrief.safeParse(body).success).toBe(false);
    expect(PatchDesignBrief.safeParse({ sections: {} }).success).toBe(false);
    expect(PatchDesignBrief.safeParse({ sections: { summary: 'Shorter.' } }).success).toBe(true);
    // The timeline is copied from the answer, never edited by hand.
    expect(PatchDesignBrief.safeParse({ sections: { timeline: 'Soon' } }).success).toBe(false);
  });

  it('labels every timeline answer', () => {
    for (const t of BriefTimeline.options) expect(BRIEF_TIMELINE_LABEL[t]).toBeTruthy();
  });

  it('keeps a version with its send state', () => {
    const v = DesignBriefVersion.parse({
      version: 2,
      sections,
      edited_at: '2026-11-05T10:00:00.000Z',
      after_send: true,
      sent_at: null,
      conversation_id: null,
    });
    expect(v.after_send).toBe(true);
  });

  it('exports a JSON schema with no budget field', () => {
    expect(JSON.stringify(DESIGN_BRIEF_JSON_SCHEMA)).not.toMatch(/budget/);
  });
});

describe('Moodboard (TB-3, D-TB-26)', () => {
  const board = {
    colours: [
      { hex: '#f2ede4', name: 'Lime wash' },
      { hex: '#c8a27a', name: 'Oak' },
      { hex: '#5b4a3f', name: 'Walnut' },
      { hex: '#2f3a33', name: 'Deep green' },
    ],
    materials: ['oak', 'cane'],
    furniture_direction: ['low-sofa', 'armchair'],
    one_line: 'Warm wood, soft linen and one deep green.',
    flags: { injection_suspected: false },
  };

  it('parses 4 to 6 colours and has no image field', () => {
    expect(Moodboard.parse(board).colours).toHaveLength(4);
    expect(Moodboard.safeParse({ ...board, colours: board.colours.slice(0, 3) }).success).toBe(
      false,
    );
    expect(Moodboard.safeParse({ ...board, image_url: 'x' }).success).toBe(false);
    expect(JSON.stringify(MOODBOARD_JSON_SCHEMA)).not.toMatch(/image/);
  });

  it('starts from exactly one source', () => {
    expect(CreateMoodboard.safeParse({ from: { brief_run_id: RUN } }).success).toBe(true);
    expect(CreateMoodboard.safeParse({ from: { analysis_run_id: RUN } }).success).toBe(true);
    expect(
      CreateMoodboard.safeParse({ from: { brief_run_id: RUN, analysis_run_id: RUN } }).success,
    ).toBe(false);
    expect(CreateMoodboard.safeParse({ from: { redesign_run_id: RUN } }).success).toBe(false);
    // TB-6 (D-TB-39): one of the person's own boards, notes only when ticked.
    expect(
      CreateMoodboard.safeParse({ from: { board_id: RUN, include_notes: true } }).success,
    ).toBe(true);
    expect(CreateMoodboard.safeParse({ from: { board_id: RUN, brief_run_id: RUN } }).success).toBe(
      false,
    );
  });

  it('bounds a swap and a board name', () => {
    expect(SwapMoodboardItem.safeParse({ facet: 'colour', index: 6 }).success).toBe(false);
    expect(SaveMoodboardAsBoard.safeParse({ name: 'x'.repeat(61) }).success).toBe(false);
    expect(SaveMoodboardAsBoard.parse({}).name).toBeUndefined();
  });
});

describe('brief messages (TB-3, D-TB-29 to D-TB-31)', () => {
  const card = {
    type: 'brief',
    run_id: RUN,
    version: 1,
    title: 'Living room brief',
    room_type: 'living',
    sections,
    sent_at: '2026-11-05T10:00:00.000Z',
    run_deleted: false,
  };
  const message = {
    id: RUN,
    kind: 'brief',
    sender: 'me',
    body: null,
    call_link: null,
    system_event: null,
    attachments: [],
    hidden: false,
    hidden_state: null,
    reported_by_me: false,
    client_msg_id: RUN,
    created_at: '2026-11-05T10:00:00.000Z',
    brief: card,
  };

  it('adds brief and ai_image as message kinds', () => {
    expect(MessageKind.options).toEqual(
      expect.arrayContaining(['text', 'system', 'call_link', 'board', 'brief', 'ai_image']),
    );
  });

  it('carries a brief card in its own optional key', () => {
    expect(BriefCardPayload.parse(card).type).toBe('brief');
    const parsed = Message.safeParse(message);
    if (!parsed.success) throw new Error(JSON.stringify(parsed.error.issues));
    expect(parsed.data.brief).toMatchObject({ type: 'brief' });
    expect(parsed.data.card).toBeUndefined();
  });

  it('names the header and the lock error', () => {
    expect(HEADER.messageKinds).toBe('x-tatva-message-kinds');
    expect(ERROR_STATUS.AI_BRIEF_LOCKED).toBe(409);
  });
});
