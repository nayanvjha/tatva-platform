import { fireEvent, screen } from '@testing-library/react-native';
import { Image } from 'react-native';
import { BoardCard, boardTag } from './BoardCard';
import { hitArea, pressedStyle, styleOf, TARGET, wrap } from './test-utils';

const mockReduce = { value: false };
jest.mock('@/lib/use-reduced-motion', () => ({ useReducedMotion: () => mockReduce.value }));

const base = { name: 'Living room, Sector 56', itemCount: 9, roomLabel: 'Living room' };
afterEach(() => {
  mockReduce.value = false;
});

describe('boardTag (at most one tag; "Shared" wins)', () => {
  it('gives Shared first, then Made with Tatva AI, else none', () => {
    expect(boardTag(true, true)).toBe('Shared');
    expect(boardTag(true, false)).toBe('Shared');
    expect(boardTag(false, true)).toBe('Made with Tatva AI');
    expect(boardTag(false, false)).toBeNull();
  });
});

describe('BoardCard card variant', () => {
  it('is named "{name}, {n} items, {privacy}" so privacy is always stated', () => {
    const onPress = jest.fn();
    wrap(<BoardCard {...base} onPress={onPress} />);
    fireEvent.press(
      screen.getByRole('button', { name: 'Living room, Sector 56, 9 items, Private' }),
    );
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('says Shared in the name and as the one tag when shared', () => {
    wrap(<BoardCard {...base} shared onPress={jest.fn()} />);
    expect(
      screen.getByRole('button', { name: 'Living room, Sector 56, 9 items, Shared' }),
    ).toBeTruthy();
    expect(screen.getByText('Shared')).toBeTruthy();
  });

  it('writes the meta line room first, as prompt 61 does, and singular for one item', () => {
    const { rerender } = wrap(<BoardCard {...base} onPress={jest.fn()} />);
    expect(screen.getByText('Living room · 9 items')).toBeTruthy();
    rerender(<BoardCard name="Balcony" roomLabel="Balcony" itemCount={1} onPress={jest.fn()} />);
    expect(screen.getByText('Balcony · 1 item')).toBeTruthy();
  });

  it('shared and Tatva AI-made: the privacy line says Shared and Tatva AI tag stays', () => {
    wrap(<BoardCard {...base} shared madeWithAi onPress={jest.fn()} />);
    expect(screen.getAllByText('Shared')).toHaveLength(1);
    expect(
      screen.getAllByText('Made with Tatva AI', { exact: true, includeHiddenElements: true })
        .length,
    ).toBeGreaterThanOrEqual(1);
  });

  it('prints the privacy line on every card, not only in the accessible name', () => {
    const { rerender } = wrap(<BoardCard {...base} onPress={jest.fn()} />);
    expect(screen.getByText('Private')).toBeTruthy();
    rerender(<BoardCard {...base} shared onPress={jest.fn()} />);
    expect(screen.getByText('Shared')).toBeTruthy();
    rerender(<BoardCard {...base} unavailableOffline />);
    expect(screen.queryByText('Private')).toBeNull();
  });

  it('tags a Tatva AI moodboard "Made with Tatva AI" on the cover and as the tag', () => {
    wrap(<BoardCard {...base} madeWithAi onPress={jest.fn()} />);
    expect(screen.getAllByLabelText('Made with Tatva AI').length).toBeGreaterThanOrEqual(1);
    // The Tag under the name and the AITag chip on the cover corner.
    expect(screen.getAllByText('Made with Tatva AI')).toHaveLength(2);
  });

  it('keeps the cover 4:5', () => {
    wrap(
      <BoardCard {...base} cover={{ uri: 'https://example.test/c.webp' }} onPress={jest.fn()} />,
    );
    expect(styleOf(screen.getByTestId('board-cover')).aspectRatio).toBeCloseTo(0.8);
  });

  it('falls back from the cover to a 2 by 2 mosaic of up to four thumbnails', () => {
    wrap(
      <BoardCard
        {...base}
        thumbs={['a', 'b', 'c', 'd', 'e'].map((x) => `https://example.test/${x}.webp`)}
        onPress={jest.fn()}
      />,
    );
    expect(screen.getByTestId('board-mosaic')).toBeTruthy();
    expect(screen.UNSAFE_getAllByType(Image)).toHaveLength(4);
  });

  it('falls back to the board name in Spectral on subtle ground when it has items but no images', () => {
    wrap(<BoardCard {...base} onPress={jest.fn()} />);
    expect(screen.getByTestId('board-typographic-cover')).toBeTruthy();
    expect(screen.getAllByText('Living room, Sector 56').length).toBeGreaterThanOrEqual(2);
  });

  it('draws an empty board as sunken ground with "No items yet"', () => {
    wrap(<BoardCard name="Kitchen" roomLabel="Kitchen" itemCount={0} onPress={jest.fn()} />);
    expect(screen.getByTestId('board-empty-cover')).toBeTruthy();
    expect(screen.getByText('No items yet')).toBeTruthy();
  });

  it('is not openable when the board was never cached offline', () => {
    const onPress = jest.fn();
    wrap(<BoardCard {...base} unavailableOffline onPress={onPress} />);
    expect(screen.getByText('Not available offline')).toBeTruthy();
    const card = screen.getByRole('button', { name: 'Living room, Sector 56, 9 items, Private' });
    expect(card.props.accessibilityState).toMatchObject({ disabled: true });
    fireEvent.press(card);
    expect(onPress).not.toHaveBeenCalled();
  });

  it('scales on press, and not under reduced motion', () => {
    const { rerender } = wrap(<BoardCard {...base} onPress={jest.fn()} />);
    const card = () =>
      screen.getByRole('button', { name: 'Living room, Sector 56, 9 items, Private' });
    expect(pressedStyle(card()).transform).toEqual([{ scale: 0.98 }]);
    mockReduce.value = true;
    rerender(<BoardCard {...base} onPress={jest.fn()} />);
    expect(pressedStyle(card()).transform).toBeUndefined();
  });
});

describe('BoardCard row variant (C-04)', () => {
  it('is named "Save to {board}, {n} items" and is at least 44 high', () => {
    const onPress = jest.fn();
    wrap(<BoardCard {...base} variant="row" onPress={onPress} />);
    const row = screen.getByRole('button', { name: 'Save to Living room, Sector 56, 9 items' });
    expect(hitArea(row).h).toBeGreaterThanOrEqual(TARGET);
    fireEvent.press(row);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('marks the chosen or already-saved board in state', () => {
    const { rerender } = wrap(<BoardCard {...base} variant="row" onPress={jest.fn()} />);
    const row = () =>
      screen.getByRole('button', { name: 'Save to Living room, Sector 56, 9 items' });
    expect(row().props.accessibilityState).toMatchObject({ selected: false });
    rerender(<BoardCard {...base} variant="row" selected onPress={jest.fn()} />);
    expect(row().props.accessibilityState).toMatchObject({ selected: true });
    rerender(<BoardCard {...base} variant="row" saved onPress={jest.fn()} />);
    expect(row().props.accessibilityState).toMatchObject({ selected: true });
  });

  it('shows "Full ({n} items)" and cannot be chosen at its item limit', () => {
    const onPress = jest.fn();
    wrap(<BoardCard {...base} variant="row" full={200} onPress={onPress} />);
    expect(screen.getByText('Full (200 items)')).toBeTruthy();
    fireEvent.press(
      screen.getByRole('button', { name: 'Save to Living room, Sector 56, 9 items' }),
    );
    expect(onPress).not.toHaveBeenCalled();
  });
});

describe('BoardCard checklist row (C-04)', () => {
  const row = { ...base, variant: 'row' as const, meta: 'Living room, 9 items' };
  it('is a checkbox named with its meta and whether the item is saved there', () => {
    const onPress = jest.fn();
    wrap(<BoardCard {...row} checked={false} reason="Same room as this idea" onPress={onPress} />);
    const box = screen.getByRole('checkbox', {
      name: 'Living room, Sector 56, Living room, 9 items, not saved here',
    });
    expect(box.props.accessibilityState).toMatchObject({ checked: false });
    expect(screen.getByText('Same room as this idea')).toBeTruthy();
    fireEvent.press(box);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('checked fills the circle; pending swaps it for a spinner and blocks presses', () => {
    const onPress = jest.fn();
    const { rerender } = wrap(<BoardCard {...row} checked onPress={onPress} />);
    expect(screen.getByTestId('board-check')).toBeTruthy();
    rerender(<BoardCard {...row} checked pending onPress={onPress} />);
    expect(screen.queryByTestId('board-check')).toBeNull();
    fireEvent.press(screen.getByRole('checkbox'));
    expect(onPress).not.toHaveBeenCalled();
  });

  it('disabled (offline) cannot be pressed', () => {
    const onPress = jest.fn();
    wrap(<BoardCard {...row} checked={false} disabled onPress={onPress} />);
    fireEvent.press(screen.getByRole('checkbox'));
    expect(onPress).not.toHaveBeenCalled();
  });
});
