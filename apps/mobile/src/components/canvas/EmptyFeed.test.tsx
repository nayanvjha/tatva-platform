import { fireEvent, screen } from '@testing-library/react-native';
import { EmptyFeed } from './EmptyFeed';
import { wrap } from './test-utils';

describe('EmptyFeed', () => {
  it('empty, no results: the filter line and two ways out', () => {
    const onAction = jest.fn();
    const onSecondaryAction = jest.fn();
    wrap(<EmptyFeed variant="empty" onAction={onAction} onSecondaryAction={onSecondaryAction} />);
    expect(screen.getByRole('header', { name: 'No ideas match these filters yet.' })).toBeTruthy();
    expect(screen.getByText('New work appears as professionals publish.')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Clear filters' }));
    fireEvent.press(screen.getByRole('button', { name: 'Browse professionals' }));
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onSecondaryAction).toHaveBeenCalledTimes(1);
  });

  it('empty, first board: the editorial block with Create a board and Browse ideas', () => {
    wrap(
      <EmptyFeed
        variant="empty"
        reason="no_boards"
        onAction={jest.fn()}
        onSecondaryAction={jest.fn()}
      />,
    );
    expect(screen.getByText('Boards')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Gather a room before you build it.' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Create a board' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Browse ideas' })).toBeTruthy();
  });

  it('empty, guest boards: sign-in only, no create button', () => {
    wrap(<EmptyFeed variant="empty" reason="guest_boards" onAction={jest.fn()} />);
    expect(screen.getByText('Sign in to make boards and keep them on any phone.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Create a board' })).toBeNull();
  });

  it('empty, new board: the board-is-empty line, Browse ideas and Add a note', () => {
    wrap(
      <EmptyFeed
        variant="empty"
        reason="empty_board"
        onAction={jest.fn()}
        onSecondaryAction={jest.fn()}
      />,
    );
    expect(screen.getByRole('header', { name: 'This board is empty.' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Browse ideas' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add a note' })).toBeTruthy();
  });

  it('end of feed, unfiltered: "That\'s everything for now" and the designed end', () => {
    wrap(<EmptyFeed variant="end" onAction={jest.fn()} />);
    expect(screen.getByText("That's everything for now")).toBeTruthy();
    expect(screen.getByRole('header', { name: "You've seen every idea so far." })).toBeTruthy();
    expect(screen.getByText('New work appears as professionals publish.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull();
  });

  it('end of feed, filtered: names the room, links to professionals for it and offers Clear filters', () => {
    const onSecondaryAction = jest.fn();
    wrap(
      <EmptyFeed
        variant="end"
        room="Bedroom"
        browseLabel="Browse professionals for bedrooms"
        filtered
        onAction={jest.fn()}
        onSecondaryAction={onSecondaryAction}
      />,
    );
    expect(
      screen.getByRole('header', { name: "You've seen every Bedroom idea so far." }),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Browse professionals for bedrooms' })).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Clear filters' }));
    expect(onSecondaryAction).toHaveBeenCalledTimes(1);
  });

  it('thin supply: honest copy, no counts, no fake content', () => {
    wrap(<EmptyFeed variant="thin_supply" onAction={jest.fn()} />);
    expect(screen.getByText('Canvas is new')).toBeTruthy();
    expect(
      screen.getByRole('header', { name: 'The first finished rooms are on their way.' }),
    ).toBeTruthy();
    expect(screen.getByText(/real work by professionals Tatva has verified/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Browse professionals' })).toBeTruthy();
  });

  it('error: an alert with Try again', () => {
    const onAction = jest.fn();
    wrap(<EmptyFeed variant="error" onAction={onAction} />);
    expect(screen.getByTestId('empty-feed-error').props.accessibilityRole).toBe('alert');
    expect(screen.getByText("We couldn't load ideas.")).toBeTruthy();
    expect(screen.getByText('Check your connection and try again.')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it('offline: says so and offers nothing it cannot do', () => {
    wrap(<EmptyFeed variant="offline" onAction={jest.fn()} />);
    expect(screen.getByText("You're offline.")).toBeTruthy();
    expect(screen.getByText('Connect to see more.')).toBeTruthy();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('draws one frame per variant', () => {
    for (const v of ['empty', 'end', 'thin_supply', 'error', 'offline'] as const) {
      const { unmount } = wrap(<EmptyFeed variant={v} />);
      expect(screen.getByTestId(`empty-feed-${v}`)).toBeTruthy();
      unmount();
    }
  });
});
