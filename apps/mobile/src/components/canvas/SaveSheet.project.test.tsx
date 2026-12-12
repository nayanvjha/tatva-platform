import { fireEvent, screen } from '@testing-library/react-native';
import { SaveSheet, type BoardOption, type SaveSheetProjectScope } from './SaveSheet';
import { wrap } from './test-utils';

/** Design parity P1.3 (screens 036-037): project row, "Board in this project", likes and note. */

const living: BoardOption = {
  id: 'b1',
  name: 'Living room moodboard',
  itemCount: 4,
  hasItem: true,
};
const kitchen: BoardOption = { id: 'b2', name: 'Kitchen ideas', itemCount: 12 };
const loose: BoardOption = { id: 'b3', name: 'Lighting', itemCount: 8 };
const rao = { id: 'p1', name: 'Rao residence' };

const base = {
  visible: true,
  onClose: jest.fn(),
  boards: [living, kitchen, loose],
  suggestedBoard: living,
  savedBoard: living,
  result: 'saved' as const,
  roomOptions: [],
  onSave: jest.fn(),
  onUnsave: jest.fn(),
  onCreateBoard: jest.fn(),
};
const scope = (over: Partial<SaveSheetProjectScope> = {}): SaveSheetProjectScope => ({
  projects: [rao, { id: 'p2', name: 'Weekend flat' }],
  selected: null,
  boardIds: null,
  onSelect: jest.fn(),
  ...over,
});
const likes = (over = {}) => ({
  value: [] as ('colour' | 'layout' | 'material' | 'furniture' | 'mood')[],
  onToggle: jest.fn(),
  note: '',
  onNoteChange: jest.fn(),
  ...over,
});

afterEach(() => {
  jest.clearAllMocks();
});

describe('SaveSheet without the new props (regression)', () => {
  it('draws no project row, no likes and no note', () => {
    wrap(<SaveSheet {...base} />);
    expect(screen.queryByTestId('save-sheet-project')).toBeNull();
    expect(screen.queryByTestId('save-sheet-likes')).toBeNull();
    expect(screen.queryByText('Keep it loose (no project)')).toBeNull();
    expect(screen.getByText('Recent boards')).toBeTruthy();
  });

  it('draws no project row when the member has no project they can edit', () => {
    wrap(<SaveSheet {...base} projectScope={scope({ projects: [] })} />);
    expect(screen.queryByTestId('save-sheet-project')).toBeNull();
  });
});

describe('SaveSheet project scope (037)', () => {
  it('shows "No project" with Change, and picks a project from the list', () => {
    const s = scope();
    wrap(<SaveSheet {...base} projectScope={s} />);
    expect(screen.getByText('No project')).toBeTruthy();
    // No project chosen: today's Suggested and Recent rows stay.
    expect(screen.getByText('Recent boards')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Change Project' }));
    expect(screen.getByText('Which project is this for?')).toBeTruthy();
    fireEvent.press(screen.getByTestId('save-sheet-project-p1'));
    expect(s.onSelect).toHaveBeenCalledWith('p1');
  });

  it('lists only the boards in the chosen project, offers a new board in it and keeping it loose', () => {
    const s = scope({ selected: rao, boardIds: new Set(['b1', 'b2']) });
    wrap(<SaveSheet {...base} projectScope={s} />);
    expect(screen.getByText('Rao residence')).toBeTruthy();
    expect(screen.getByText('Board in this project')).toBeTruthy();
    const group = screen.getByTestId('save-sheet-project-boards');
    expect(group).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: /^Living room moodboard, / })).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: /^Kitchen ideas, / })).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: /^Lighting, / })).toBeNull();
    expect(screen.queryByText('Recent boards')).toBeNull();
    // Boards outside the project stay reachable.
    expect(screen.getByText('All boards (3)')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'New board in Rao residence' }));
    expect(screen.getByText('Create and save')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Keep it loose (no project)' }));
    expect(s.onSelect).toHaveBeenCalledWith(null);
  });

  it('says so when the chosen project has no boards, or its boards cannot be read', () => {
    const { rerender } = wrap(
      <SaveSheet {...base} projectScope={scope({ selected: rao, boardIds: new Set() })} />,
    );
    expect(screen.getByText('No boards in this project yet.')).toBeTruthy();
    rerender(
      <SaveSheet {...base} projectScope={scope({ selected: rao, boardIds: null, failed: true })} />,
    );
    expect(screen.getByText("Couldn't load your projects.")).toBeTruthy();
  });

  it('checks a project board row to save there', () => {
    wrap(
      <SaveSheet
        {...base}
        projectScope={scope({ selected: rao, boardIds: new Set(['b1', 'b2']) })}
      />,
    );
    fireEvent.press(screen.getByRole('checkbox', { name: /^Kitchen ideas, / }));
    expect(base.onSave).toHaveBeenCalledWith('b2');
  });
});

describe('SaveSheet likes and note (036)', () => {
  it('shows the five chips once saved and toggles one', () => {
    const l = likes({ value: ['colour', 'material'] });
    wrap(<SaveSheet {...base} likes={l} />);
    expect(screen.getByText('What do you like about it?')).toBeTruthy();
    expect(screen.getByTestId('save-sheet-like-colour').props.accessibilityState).toEqual({
      selected: true,
    });
    expect(screen.getByTestId('save-sheet-like-layout').props.accessibilityState).toEqual({
      selected: false,
    });
    fireEvent.press(screen.getByTestId('save-sheet-like-mood'));
    expect(l.onToggle).toHaveBeenCalledWith('mood');
  });

  it('opens the note field from "Add a note" and passes typing up', () => {
    const l = likes();
    wrap(<SaveSheet {...base} likes={l} />);
    fireEvent.press(screen.getByRole('button', { name: 'Add a note' }));
    fireEvent.changeText(screen.getByPlaceholderText('A short note'), 'Quartz counter');
    expect(l.onNoteChange).toHaveBeenCalledWith('Quartz counter');
  });

  it('shows a saved note straight away', () => {
    wrap(<SaveSheet {...base} likes={likes({ note: 'Teak, not oak' })} />);
    expect(screen.getByDisplayValue('Teak, not oak')).toBeTruthy();
  });

  it('hides the chips while the item is saved nowhere', () => {
    wrap(
      <SaveSheet
        {...base}
        boards={[{ ...living, hasItem: false }, kitchen]}
        result="removed"
        likes={likes()}
      />,
    );
    expect(screen.queryByTestId('save-sheet-likes')).toBeNull();
  });
});
