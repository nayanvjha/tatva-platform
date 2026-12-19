import type { MoodboardList } from '@tatva/contracts';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { MOODBOARD } from '@/components/moodboards/copy';
import { MoodboardCard } from '@/components/moodboards/MoodboardCard';
import { editedAgo, moodboardCards } from './moodboards';
import { createChoices } from './nav-v3';

/**
 * MB-01: one Moodboard list. Documents and old boards become one card type, newest first; the
 * filters keep the project's or other people's moodboards; the words never say "canvas"; the Create
 * sheet offers "Create a moodboard" only with the switch on.
 */
const NOW = Date.parse('2026-12-19T10:00:00Z');
const doc = (id: string, updated: string, o: Partial<MoodboardList['data'][number]> = {}) => ({
  id,
  project_id: null,
  title: `Doc ${id}`,
  kind: 'infinite' as const,
  source_board_id: null,
  version: 1,
  role: 'owner' as const,
  element_count: 3,
  updated_at: updated,
  ...o,
});
const P = '00000000-0000-4000-8000-0000000000a1';
const list: MoodboardList = {
  data: [
    doc('00000000-0000-4000-8000-000000000001', '2026-12-18T10:00:00.000Z', { project_id: P }),
    doc('00000000-0000-4000-8000-000000000002', '2026-12-16T10:00:00.000Z', { role: 'editor' }),
  ],
  board_stubs: [
    {
      kind: 'board_stub',
      board_id: '00000000-0000-4000-8000-0000000000b1',
      title: 'Old living room board',
      room_type: 'living',
      item_count: 6,
      updated_at: '2026-12-17T10:00:00.000Z',
    },
  ],
  previews: [
    {
      document_id: '00000000-0000-4000-8000-000000000002',
      file_ids: [],
      swatches: ['#eae4d8', '#7d5d2e'],
    },
  ],
};

describe('moodboardCards', () => {
  it('merges documents and old boards, newest first', () => {
    const cards = moodboardCards(list);
    expect(cards.map((c) => c.kind)).toEqual(['document', 'board', 'document']);
    expect(cards[1]).toMatchObject({ title: 'Old living room board', count: 6, room: 'living' });
    expect(cards[2]).toMatchObject({ shared: true, preview: { swatches: ['#eae4d8', '#7d5d2e'] } });
  });

  it('filters by this project and by shared with me; boards show under All only', () => {
    expect(moodboardCards(list, 'project', P).map((c) => c.key)).toEqual([
      'd:00000000-0000-4000-8000-000000000001',
    ]);
    expect(moodboardCards(list, 'shared').map((c) => c.key)).toEqual([
      'd:00000000-0000-4000-8000-000000000002',
    ]);
    expect(moodboardCards(list, 'project', null)).toEqual([]);
  });

  it('an old server without stubs still lists documents', () => {
    expect(moodboardCards({ data: list.data })).toHaveLength(2);
  });
});

describe('editedAgo', () => {
  it('says when, in plain words', () => {
    expect(editedAgo('2026-12-19T09:59:30.000Z', NOW)).toBe('Edited just now');
    expect(editedAgo('2026-12-19T09:55:00.000Z', NOW)).toBe('Edited 5 minutes ago');
    expect(editedAgo('2026-12-19T09:00:00.000Z', NOW)).toBe('Edited 1 hour ago');
    expect(editedAgo('2026-12-17T10:00:00.000Z', NOW)).toBe('Edited 2 days ago');
    expect(editedAgo('2026-12-03T10:00:00.000Z', NOW)).toMatch(/^Edited on 3 Dec/);
  });
});

describe('words', () => {
  it('never say canvas (AC-4)', () => {
    const strings = Object.values(MOODBOARD).flatMap((v) =>
      typeof v === 'function' ? [String((v as (...a: unknown[]) => string)('x', 'y', 'z'))] : [v],
    );
    for (const s of strings) expect(s.toLowerCase()).not.toContain('canvas');
    const choice = createChoices(
      {
        mvx_moodboard_entry: { state: 'on', missing: [] },
        canvas_phone: { state: 'on', missing: [] },
      } as never,
      false,
      'homeowner',
    ).find((c) => c.id === 'moodboard')!;
    expect(`${choice.title} ${choice.body}`.toLowerCase()).not.toContain('canvas');
  });
});

describe('Create sheet', () => {
  const on = { state: 'on' as const, missing: [] };
  it('offers Create a moodboard only with the switch and the phone editor on', () => {
    const ids = (f: object) => createChoices(f as never, true, 'homeowner').map((c) => c.id);
    expect(ids({})).not.toContain('moodboard');
    expect(ids({ mvx_moodboard_entry: on })).not.toContain('moodboard');
    expect(ids({ mvx_moodboard_entry: on, canvas_phone: on })).toEqual(
      expect.arrayContaining(['board', 'moodboard']),
    );
    expect(
      createChoices({ mvx_moodboard_entry: on, canvas_phone: on }, false, 'homeowner')[0],
    ).toMatchObject({ id: 'moodboard', route: '/moodboards?start=1' });
  });
});

describe('MoodboardCard', () => {
  it('is one TalkBack stop that names the moodboard, its room and when it was edited', () => {
    const onPress = jest.fn();
    const [, board] = moodboardCards(list);
    render(<MoodboardCard card={board!} onPress={onPress} now={NOW} />);
    const card = screen.getByRole('button');
    expect(card.props.accessibilityLabel).toBe(
      'Moodboard Old living room board, Living room, edited 2 days ago',
    );
    expect(screen.getByText(MOODBOARD.oldBoard)).toBeTruthy();
    fireEvent.press(card);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('draws the swatch band for a moodboard with colours and no picture', () => {
    const [, , shared] = moodboardCards(list);
    render(<MoodboardCard card={shared!} onPress={() => undefined} now={NOW} />);
    expect(screen.getByText(MOODBOARD.sharedTag)).toBeTruthy();
    expect(screen.queryByText(MOODBOARD.items(3))).toBeNull();
  });
});
