import { fireEvent, screen } from '@testing-library/react-native';
import { Image } from 'react-native';
import { BoardMessageCard } from './BoardMessageCard';
import { styleOf, wrap } from './test-utils';

const base = {
  boardName: 'Living room, Sector 56',
  itemCount: 14,
  roomLabel: 'Living room',
  cover: ['a', 'b', 'c'].map((x) => `https://example.test/${x}.webp`),
  from: 'Ananya Mehra',
  time: '5:00 pm',
};

describe('BoardMessageCard', () => {
  it('is one button named with the board, view only, sender and time', () => {
    const onOpen = jest.fn();
    wrap(<BoardMessageCard {...base} state="sent" onOpen={onOpen} />);
    const card = screen.getByRole('button', {
      name: 'Board: Living room, Sector 56, 14 items, view only, from Ananya Mehra, 5:00 pm. Opens board.',
    });
    fireEvent.press(card);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('draws the type line, the name, the meta line and "View only"', () => {
    wrap(<BoardMessageCard {...base} state="sent" onOpen={jest.fn()} />);
    expect(screen.getByText('Board')).toBeTruthy();
    expect(screen.getByText('Living room, Sector 56')).toBeTruthy();
    expect(screen.getByText('Living room · 14 items')).toBeTruthy();
    expect(screen.getByText('View only')).toBeTruthy();
  });

  it('draws the first three images as one 4:3 block', () => {
    wrap(
      <BoardMessageCard
        {...base}
        cover={[...base.cover, 'https://example.test/d.webp']}
        state="sent"
      />,
    );
    expect(screen.UNSAFE_getAllByType(Image)).toHaveLength(3);
    expect(styleOf(screen.getByTestId('card-cover')).aspectRatio).toBeCloseTo(4 / 3);
  });

  it('uses the shell: raised fill, hairline border, radius 16, padding 12', () => {
    wrap(<BoardMessageCard {...base} state="sent" onOpen={jest.fn()} />);
    const card = styleOf(screen.getByRole('button'));
    expect(card.borderWidth).toBeGreaterThan(0);
    expect(card.borderRadius).toBe(16);
    expect(card.padding).toBe(12);
  });

  it('shows the AITag at the end of the type line when any item is Tatva AI-made', () => {
    const { rerender } = wrap(<BoardMessageCard {...base} state="sent" onOpen={jest.fn()} />);
    expect(screen.queryByLabelText('Made with Tatva AI')).toBeNull();
    rerender(<BoardMessageCard {...base} state="sent" madeWithAi onOpen={jest.fn()} />);
    expect(screen.getByLabelText('Made with Tatva AI')).toBeTruthy();
  });

  it('says Sending under the card while it goes, and Sent after', () => {
    const { rerender } = wrap(<BoardMessageCard {...base} state="sending" onOpen={jest.fn()} />);
    expect(screen.getByText('Sending')).toBeTruthy();
    rerender(<BoardMessageCard {...base} state="sent" onOpen={jest.fn()} />);
    expect(screen.queryByText('Sending')).toBeNull();
    expect(screen.getByText('Sent')).toBeTruthy();
  });

  it('after sharing stops: the card stays, the cover becomes a typographic placeholder, it says so and does not open', () => {
    const onOpen = jest.fn();
    wrap(<BoardMessageCard {...base} state="no_longer_shared" onOpen={onOpen} />);
    expect(screen.getByText('No longer shared')).toBeTruthy();
    expect(screen.getByTestId('card-cover-closed')).toBeTruthy();
    expect(screen.UNSAFE_queryAllByType(Image)).toHaveLength(0);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByText('View only')).toBeNull();
    expect(screen.getByLabelText('Board: Living room, Sector 56, no longer shared')).toBeTruthy();
  });

  it('copes with one image, or none', () => {
    const { rerender } = wrap(
      <BoardMessageCard {...base} cover={['https://example.test/a.webp']} state="sent" />,
    );
    expect(screen.UNSAFE_getAllByType(Image)).toHaveLength(1);
    rerender(<BoardMessageCard {...base} cover={[]} state="sent" />);
    expect(screen.UNSAFE_queryAllByType(Image)).toHaveLength(0);
  });
});
