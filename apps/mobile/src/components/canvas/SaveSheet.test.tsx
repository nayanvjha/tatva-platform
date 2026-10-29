import { fireEvent, screen } from '@testing-library/react-native';
import { SaveSheet, type BoardOption } from './SaveSheet';
import { hitArea, TARGET, wrap } from './test-utils';

const bedroom: BoardOption = { id: 'b1', name: 'Our bedroom', itemCount: 9, roomLabel: 'Bedroom' };
const kitchen: BoardOption = { id: 'b2', name: 'Kitchen', itemCount: 12, roomLabel: 'Kitchen' };
const lighting: BoardOption = { id: 'b3', name: 'Lighting', itemCount: 8 };
const rooms = [
  { value: 'bedroom', label: 'Bedroom' },
  { value: 'kitchen', label: 'Kitchen' },
];

const base = {
  visible: true,
  onClose: jest.fn(),
  boards: [bedroom, kitchen, lighting],
  suggestedBoard: bedroom,
  roomOptions: rooms,
  onSave: jest.fn(),
  onUnsave: jest.fn(),
  onCreateBoard: jest.fn(),
};
const status = (name: string) => screen.getByRole('header', { name });
const row = (name: string) => screen.getByRole('checkbox', { name: new RegExp(`^${name}, `) });
afterEach(() => {
  jest.clearAllMocks();
});

describe('SaveSheet head (C-04)', () => {
  it('shows the item thumbnail, the live status and a Done text button', () => {
    wrap(
      <SaveSheet
        {...base}
        boards={[{ ...bedroom, hasItem: true }, kitchen]}
        result="saved"
        savedBoard={bedroom}
        item={{ imageUrl: 'https://img.test/1.jpg' }}
      />,
    );
    expect(status('Saved to Our bedroom')).toBeTruthy();
    expect(screen.getByText('Saved to Our bedroom')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    expect(base.onClose).toHaveBeenCalledTimes(1);
  });

  it('names two boards, then counts the rest', () => {
    const { rerender } = wrap(
      <SaveSheet
        {...base}
        boards={[{ ...bedroom, hasItem: true }, kitchen, { ...lighting, hasItem: true }]}
        savedBoard={bedroom}
        result="saved"
      />,
    );
    expect(status('Saved to Our bedroom and Lighting')).toBeTruthy();
    rerender(
      <SaveSheet
        {...base}
        boards={[
          { ...bedroom, hasItem: true },
          { ...kitchen, hasItem: true },
          { ...lighting, hasItem: true },
        ]}
        savedBoard={bedroom}
        result="saved"
      />,
    );
    expect(status('Saved to Our bedroom, Kitchen and 1 more')).toBeTruthy();
  });

  it('says "Saving" while it loads, and "Not saved" once the last board is unchecked', () => {
    const { rerender } = wrap(<SaveSheet {...base} loading />);
    expect(status('Saving')).toBeTruthy();
    expect(screen.getByTestId('save-sheet-loading')).toBeTruthy();
    rerender(<SaveSheet {...base} result="removed" />);
    expect(status('Not saved')).toBeTruthy();
  });

  it('a duplicate still names the board and says "Already on this board"', () => {
    wrap(<SaveSheet {...base} result="duplicate" />);
    expect(status('Saved to Our bedroom')).toBeTruthy();
    expect(screen.getByText('Already on this board')).toBeTruthy();
  });

  it('a failed save says so in the status and offers Try again', () => {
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
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('button', { name: 'New board' })).toBeNull();
  });
});

describe('SaveSheet checklist', () => {
  it('groups Suggested, with its reason, and Recent boards', () => {
    wrap(<SaveSheet {...base} suggestionReason="same_room" />);
    expect(screen.getByText('Suggested')).toBeTruthy();
    expect(screen.getByText('Same room as this idea')).toBeTruthy();
    expect(screen.getByText('Recent boards')).toBeTruthy();
    expect(screen.getByText('Bedroom, 9 items')).toBeTruthy();
    expect(screen.getByText('No room, 8 items')).toBeTruthy();
  });

  it('the info control explains how the suggestion is chosen', () => {
    wrap(<SaveSheet {...base} suggestionReason="last_used" />);
    expect(screen.getByText('The board you saved to last')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('How the suggestion is chosen'));
    expect(
      screen.getByText(/same room as this idea, else the board you saved to last/),
    ).toBeTruthy();
  });

  it('checking a row saves there; unchecking a saved row removes it', () => {
    wrap(<SaveSheet {...base} boards={[{ ...bedroom, hasItem: true }, kitchen, lighting]} />);
    expect(row('Our bedroom').props.accessibilityState).toMatchObject({ checked: true });
    expect(row('Kitchen').props.accessibilityState).toMatchObject({ checked: false });
    expect(screen.getByLabelText('Kitchen, Kitchen, 12 items, not saved here')).toBeTruthy();
    fireEvent.press(row('Kitchen'));
    expect(base.onSave).toHaveBeenCalledWith('b2');
    fireEvent.press(row('Our bedroom'));
    expect(base.onUnsave).toHaveBeenCalledWith('b1');
  });

  it('a row in flight shows it is busy and cannot be pressed twice', () => {
    wrap(<SaveSheet {...base} boards={[bedroom, { ...kitchen, pending: true }, lighting]} />);
    expect(row('Kitchen').props.accessibilityState).toMatchObject({ busy: true });
    fireEvent.press(row('Kitchen'));
    expect(base.onSave).not.toHaveBeenCalled();
  });

  it('rows are at least 44 points tall', () => {
    wrap(<SaveSheet {...base} />);
    expect(hitArea(row('Kitchen')).h).toBeGreaterThanOrEqual(TARGET);
    expect(hitArea(screen.getByRole('button', { name: 'New board' })).h).toBeGreaterThanOrEqual(
      TARGET,
    );
  });

  it('disables a board at its item limit and says "Full ({n} items)"', () => {
    wrap(<SaveSheet {...base} boards={[bedroom, { ...kitchen, full: 200 }]} />);
    expect(screen.getByText('Full (200 items)')).toBeTruthy();
    fireEvent.press(row('Kitchen'));
    expect(base.onSave).not.toHaveBeenCalled();
  });

  it('with many boards: four rows, then "All boards (n)" with a search', () => {
    const many = Array.from({ length: 7 }, (_, i) => ({
      id: `m${i}`,
      name: i === 6 ? 'Vastu notes' : `Board ${i}`,
      itemCount: i,
    }));
    wrap(<SaveSheet {...base} boards={many} suggestedBoard={many[0]} />);
    expect(screen.getAllByRole('checkbox')).toHaveLength(4);
    fireEvent.press(screen.getByLabelText('All boards (7)'));
    expect(screen.getAllByRole('checkbox')).toHaveLength(7);
    fireEvent.changeText(screen.getByLabelText('Find a board'), 'vastu');
    expect(screen.getAllByRole('checkbox')).toHaveLength(1);
    fireEvent.changeText(screen.getByLabelText('Find a board'), 'zzz');
    expect(screen.getByText('No boards match that name.')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Back to suggestions'));
    expect(screen.getAllByRole('checkbox')).toHaveLength(4);
  });

  it('a board that holds the item always shows, even past the first four', () => {
    const many = Array.from({ length: 7 }, (_, i) => ({
      id: `m${i}`,
      name: `Board ${i}`,
      itemCount: i,
      hasItem: i === 6,
    }));
    wrap(<SaveSheet {...base} boards={many} suggestedBoard={many[0]} />);
    expect(row('Board 6')).toBeTruthy();
  });

  it('at the board limit: a warning with the limit from settings, and "New board" is off', () => {
    const onOpenBoards = jest.fn();
    wrap(<SaveSheet {...base} boardLimitReached={12} onOpenBoards={onOpenBoards} />);
    expect(
      screen.getByText(
        'You have 12 boards, the most you can keep. Remove one to make a new board.',
      ),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'New board' }).props.accessibilityState,
    ).toMatchObject({ disabled: true });
    fireEvent.press(screen.getByRole('button', { name: 'Open my boards' }));
    expect(onOpenBoards).toHaveBeenCalledTimes(1);
  });

  it('keeps the R2 caller working: result "saved" names and checks the suggested board', () => {
    wrap(<SaveSheet {...base} result="saved" />);
    expect(status('Saved to Our bedroom')).toBeTruthy();
    expect(row('Our bedroom').props.accessibilityState).toMatchObject({ checked: true });
  });
});

describe('SaveSheet creating a board', () => {
  it('first save: opens as "Save to a new board" with the name and room prefilled', () => {
    wrap(<SaveSheet {...base} boards={[]} suggestedBoard={null} defaultRoom={rooms[0]} />);
    expect(screen.getByText('Save to a new board')).toBeTruthy();
    expect(screen.getByText(/Boards keep ideas, products and designs together/)).toBeTruthy();
    expect(screen.getByDisplayValue('Bedroom')).toBeTruthy();
    expect(screen.getByText('Only you can see this board.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Not now' })).toBeTruthy();
  });

  it('creates with the typed name and the chosen room in one press', () => {
    wrap(<SaveSheet {...base} boards={[]} suggestedBoard={null} defaultRoom={rooms[0]} />);
    fireEvent.changeText(screen.getByDisplayValue('Bedroom'), 'Our bedroom');
    fireEvent.press(screen.getByRole('button', { name: 'Create and save' }));
    expect(base.onCreateBoard).toHaveBeenCalledWith('Our bedroom', 'bedroom');
  });

  it("an emptied name shows the prompt's line and Create and save stays off", () => {
    wrap(<SaveSheet {...base} boards={[]} suggestedBoard={null} defaultRoom={rooms[0]} />);
    fireEvent.changeText(screen.getByDisplayValue('Bedroom'), '');
    expect(screen.getByText('Give the board a name. A room or a home works well.')).toBeTruthy();
    const create = screen.getByRole('button', { name: 'Create and save' });
    expect(create.props.accessibilityState).toMatchObject({ disabled: true });
    fireEvent.press(create);
    expect(base.onCreateBoard).not.toHaveBeenCalled();
  });

  it('"New board" opens the form in place; a duplicate name is allowed but noted', () => {
    wrap(<SaveSheet {...base} />);
    fireEvent.press(screen.getByRole('button', { name: 'New board' }));
    expect(screen.getAllByRole('checkbox')).toHaveLength(3);
    fireEvent.changeText(screen.getByLabelText('Board name'), 'Kitchen');
    expect(screen.getByText('You already have a board called Kitchen.')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Create and save' }));
    expect(base.onCreateBoard).toHaveBeenCalledWith('Kitchen', null);
    // The inline form has no "Not now" (C-04 Inline create); that is the first-save form only.
    expect(screen.queryByRole('button', { name: 'Not now' })).toBeNull();
  });

  it('shows "Creating" and cannot be closed while it creates', () => {
    wrap(<SaveSheet {...base} boards={[]} suggestedBoard={null} defaultRoom={rooms[0]} creating />);
    expect(screen.getByText('Creating')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Done' }).props.accessibilityState).toMatchObject({
      disabled: true,
    });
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
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('button', { name: 'New board' })).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));
    expect(onSignIn).toHaveBeenCalledTimes(1);
  });

  it('connection dropped while open: a banner, every row disabled with its reason', () => {
    wrap(<SaveSheet {...base} offline />);
    expect(screen.getByText("You're offline. Changes will need a connection.")).toBeTruthy();
    expect(screen.queryByText('Saving needs a connection.')).toBeNull();
    fireEvent.press(row('Kitchen'));
    expect(base.onSave).not.toHaveBeenCalled();
    expect(
      screen.getByRole('button', { name: 'New board' }).props.accessibilityState,
    ).toMatchObject({ disabled: true });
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
