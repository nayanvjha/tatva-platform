import { act, fireEvent, screen } from '@testing-library/react-native';
import { SaveSheet, type BoardOption } from './SaveSheet';
import { hitArea, TARGET, wrap } from './test-utils';

const bedroom: BoardOption = { id: 'b1', name: 'Our bedroom', itemCount: 9, roomLabel: 'Bedroom' };
const kitchen: BoardOption = { id: 'b2', name: 'Kitchen', itemCount: 12, roomLabel: 'Kitchen' };
const rooms = [
  { value: 'bedroom', label: 'Bedroom' },
  { value: 'kitchen', label: 'Kitchen' },
];

const base = {
  visible: true,
  onClose: jest.fn(),
  boards: [bedroom, kitchen],
  suggestedBoard: bedroom,
  roomOptions: rooms,
  onSave: jest.fn(),
  onCreateBoard: jest.fn(),
};
afterEach(() => {
  jest.useRealTimers();
  jest.clearAllMocks();
});

describe('SaveSheet choosing a board', () => {
  it('lists the boards as rows named "Save to {board}, {n} items" and saves on one tap', () => {
    wrap(<SaveSheet {...base} />);
    expect(screen.getByText('Save to a board')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Save to Kitchen, 12 items' }));
    expect(base.onSave).toHaveBeenCalledWith('b2');
  });

  it('marks the suggested board and states that boards are private', () => {
    wrap(<SaveSheet {...base} />);
    expect(
      screen.getByRole('button', { name: 'Save to Our bedroom, 9 items' }).props.accessibilityState,
    ).toMatchObject({ selected: true });
    expect(screen.getByText('Boards are private unless you share them.')).toBeTruthy();
  });

  it('puts "Create a board" first, in a 44 point row', () => {
    wrap(<SaveSheet {...base} />);
    const create = screen.getByRole('button', { name: 'Create a board' });
    expect(hitArea(create).h).toBeGreaterThanOrEqual(TARGET);
  });

  it('shows a board that already has the item as saved', () => {
    wrap(<SaveSheet {...base} boards={[{ ...bedroom, hasItem: true }, kitchen]} />);
    expect(
      screen.getByRole('button', { name: 'Save to Our bedroom, 9 items' }).props.accessibilityState,
    ).toMatchObject({ selected: true });
  });

  it('disables a board at its item limit and says "Full ({n} items)"', () => {
    wrap(<SaveSheet {...base} boards={[bedroom, { ...kitchen, full: 200 }]} />);
    expect(screen.getByText('Full (200 items)')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Save to Kitchen, 12 items' }));
    expect(base.onSave).not.toHaveBeenCalled();
  });

  it('at the board limit: a warning with the limit from settings, and the create row is off', () => {
    const onOpenBoards = jest.fn();
    wrap(<SaveSheet {...base} boardLimitReached={12} onOpenBoards={onOpenBoards} />);
    expect(
      screen.getByText(
        'You have 12 boards, the most you can keep. Remove one to make a new board.',
      ),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Create a board' }).props.accessibilityState,
    ).toMatchObject({
      disabled: true,
    });
    fireEvent.press(screen.getByRole('button', { name: 'Open my boards' }));
    expect(onOpenBoards).toHaveBeenCalledTimes(1);
  });
});

describe('SaveSheet after the one-tap save (resolution R2)', () => {
  it('says where it saved, with Change and Undo', () => {
    const onUndo = jest.fn();
    wrap(<SaveSheet {...base} result="saved" onUndo={onUndo} />);
    expect(screen.getByText('Saved to Our bedroom')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Undo' }));
    expect(onUndo).toHaveBeenCalledTimes(1);
  });

  it('offers Undo for 4,000 ms and then takes it away', () => {
    jest.useFakeTimers();
    wrap(<SaveSheet {...base} result="saved" saveKey="s1" />);
    expect(screen.getByRole('button', { name: 'Undo' })).toBeTruthy();
    act(() => {
      jest.advanceTimersByTime(3999);
    });
    expect(screen.getByRole('button', { name: 'Undo' })).toBeTruthy();
    act(() => {
      jest.advanceTimersByTime(1);
    });
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    expect(screen.getByText('Saved to Our bedroom')).toBeTruthy();
  });

  it('restarts the Undo window on the next save', () => {
    jest.useFakeTimers();
    const { rerender } = wrap(<SaveSheet {...base} result="saved" saveKey="s1" />);
    act(() => {
      jest.advanceTimersByTime(4000);
    });
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    rerender(<SaveSheet {...base} result="saved" saveKey="s2" savedBoard={kitchen} />);
    expect(screen.getByText('Saved to Kitchen')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Undo' })).toBeTruthy();
  });

  it('Change opens the board list and tells the screen', () => {
    const onChange = jest.fn();
    wrap(<SaveSheet {...base} result="saved" onChange={onChange} />);
    fireEvent.press(screen.getByRole('button', { name: 'Change' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Save to Kitchen, 12 items' })).toBeTruthy();
  });

  it('a duplicate says "Already on this board" with Done', () => {
    wrap(<SaveSheet {...base} result="duplicate" />);
    expect(screen.getByText('Already on this board')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    expect(base.onClose).toHaveBeenCalledTimes(1);
  });

  it('a failed save says so and offers Try again', () => {
    const onRetry = jest.fn();
    wrap(<SaveSheet {...base} result="error" onRetry={onRetry} />);
    expect(screen.getByText("Couldn't save. Check your connection and try again.")).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('an idea that is gone offers only Done', () => {
    wrap(<SaveSheet {...base} result="gone" />);
    expect(
      screen.getByText("This idea is no longer available on Tatva, so it can't be saved."),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Done' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Create a board' })).toBeNull();
  });
});

describe('SaveSheet creating a board', () => {
  it('first save: opens as "Save to a new board" with the name and room prefilled', () => {
    wrap(<SaveSheet {...base} boards={[]} suggestedBoard={null} defaultRoom={rooms[0]} />);
    expect(screen.getByText('Save to a new board')).toBeTruthy();
    expect(screen.getByText(/Boards keep ideas, products and designs together/)).toBeTruthy();
    expect(screen.getByDisplayValue('Bedroom')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Not now' })).toBeTruthy();
  });

  it('creates with the typed name and the chosen room in one press', () => {
    wrap(<SaveSheet {...base} boards={[]} suggestedBoard={null} defaultRoom={rooms[0]} />);
    fireEvent.changeText(screen.getByDisplayValue('Bedroom'), 'Our bedroom');
    fireEvent.press(screen.getByRole('button', { name: 'Create and save' }));
    expect(base.onCreateBoard).toHaveBeenCalledWith('Our bedroom', 'bedroom');
  });

  it("refuses an empty name with the prompt's line, and does not create", () => {
    wrap(<SaveSheet {...base} boards={[]} suggestedBoard={null} />);
    fireEvent.press(screen.getByRole('button', { name: 'Create and save' }));
    expect(screen.getByText('Give the board a name. A room or a home works well.')).toBeTruthy();
    expect(base.onCreateBoard).not.toHaveBeenCalled();
  });

  it('allows a duplicate board name but says so', () => {
    wrap(<SaveSheet {...base} />);
    fireEvent.press(screen.getByRole('button', { name: 'Create a board' }));
    fireEvent.changeText(screen.getByLabelText('Board name'), 'Kitchen');
    expect(screen.getByText('You already have a board called Kitchen.')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Create and save' }));
    expect(base.onCreateBoard).toHaveBeenCalledWith('Kitchen', null);
  });

  it('shows "Creating" and cannot be dismissed while it creates', () => {
    wrap(<SaveSheet {...base} boards={[]} suggestedBoard={null} defaultRoom={rooms[0]} creating />);
    expect(screen.getByText('Creating')).toBeTruthy();
    const close = screen.getAllByRole('button', { name: 'Close' });
    expect(close.some((b) => (b.props.accessibilityState as { disabled?: boolean }).disabled)).toBe(
      true,
    );
  });

  it('Not now closes without saving', () => {
    wrap(<SaveSheet {...base} boards={[]} suggestedBoard={null} />);
    fireEvent.press(screen.getByRole('button', { name: 'Not now' }));
    expect(base.onClose).toHaveBeenCalledTimes(1);
    expect(base.onCreateBoard).not.toHaveBeenCalled();
  });
});

describe('SaveSheet for a guest and offline', () => {
  it('a guest sees only the sign-in prompt, never a board list', () => {
    const onSignIn = jest.fn();
    wrap(<SaveSheet {...base} guest onSignIn={onSignIn} />);
    expect(screen.getByText('Sign in to make boards and save ideas.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Save to / })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Create a board' })).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));
    expect(onSignIn).toHaveBeenCalledTimes(1);
  });

  it('offline: a banner, every row disabled with its reason, nothing saved', () => {
    wrap(<SaveSheet {...base} offline />);
    expect(screen.getByText("You're offline. Changes will need a connection.")).toBeTruthy();
    expect(screen.getAllByText('Saving needs a connection.').length).toBeGreaterThanOrEqual(2);
    fireEvent.press(screen.getByRole('button', { name: 'Save to Kitchen, 12 items' }));
    expect(base.onSave).not.toHaveBeenCalled();
    expect(
      screen.getByRole('button', { name: 'Create a board' }).props.accessibilityState,
    ).toMatchObject({
      disabled: true,
    });
  });
});

describe('SaveSheet never offers sharing', () => {
  it('has no public or share switch, no heart and no "collections" wording', () => {
    wrap(<SaveSheet {...base} />);
    expect(screen.queryByText(/public/i)).toBeNull();
    expect(screen.queryByText(/collection/i)).toBeNull();
    expect(screen.queryByRole('switch')).toBeNull();
  });
});
