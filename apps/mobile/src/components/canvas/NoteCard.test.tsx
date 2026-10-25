import { fireEvent, screen } from '@testing-library/react-native';
import { NOTE_CLAMP_LINES, NOTE_MORE_THRESHOLD, NoteCard } from './NoteCard';
import { color, radius, size } from '@/theme';
import { hitArea, styleOf, TARGET, wrap } from './test-utils';

const SHORT = 'Keep the teak swing from my mother\'s house. It has to stay near the window.';
const LONG = `${SHORT} `.repeat(4);

describe('NoteCard', () => {
  it('shows plain text on the card ground, with a hairline border and tile radius', () => {
    wrap(<NoteCard text={SHORT} />);
    expect(screen.getByText(SHORT)).toBeTruthy();
    const card = styleOf(screen.getByTestId('note-card'));
    expect(card.backgroundColor).toBe(color.surfaceCard);
    expect(card.borderColor).toBe(color.borderSubtle);
    expect(card.borderWidth).toBe(size.hairline);
    expect(card.borderRadius).toBe(radius.tile);
  });

  it('is read aloud as "Note: ..." and has no More on a short note', () => {
    wrap(<NoteCard text={SHORT} />);
    expect(screen.getByLabelText(`Note: ${SHORT}`)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'More' })).toBeNull();
  });

  it('is read-only without handlers: no edit and no remove', () => {
    wrap(<NoteCard text={SHORT} />);
    expect(screen.queryByRole('button', { name: 'Edit note' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remove note' })).toBeNull();
  });

  it('clamps a long note to six lines with More, and expands and collapses it', () => {
    expect(LONG.length).toBeGreaterThan(NOTE_MORE_THRESHOLD);
    wrap(<NoteCard text={LONG} />);
    expect(screen.getByLabelText(`Note: ${LONG}`).props.numberOfLines).toBe(NOTE_CLAMP_LINES);
    const more = screen.getByRole('button', { name: 'More' });
    expect(hitArea(more).h).toBeGreaterThanOrEqual(TARGET);
    fireEvent.press(more);
    expect(screen.getByLabelText(`Note: ${LONG}`).props.numberOfLines).toBeUndefined();
    expect(screen.getByRole('button', { name: 'Less' }).props.accessibilityState).toMatchObject({
      expanded: true,
    });
  });

  it('edits and removes through 44 point buttons', () => {
    const onEdit = jest.fn();
    const onRemove = jest.fn();
    wrap(<NoteCard text={SHORT} onEdit={onEdit} onRemove={onRemove} />);
    const edit = screen.getByRole('button', { name: 'Edit note' });
    const remove = screen.getByRole('button', { name: 'Remove note' });
    expect(hitArea(edit).w).toBeGreaterThanOrEqual(TARGET);
    expect(hitArea(remove).w).toBeGreaterThanOrEqual(TARGET);
    fireEvent.press(edit);
    fireEvent.press(remove);
    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it('shows the edited line on a board only when given', () => {
    const { rerender } = wrap(<NoteCard text={SHORT} />);
    expect(screen.queryByText('Edited Thu 2 Oct 2026')).toBeNull();
    rerender(<NoteCard text={SHORT} editedLabel="Edited Thu 2 Oct 2026" />);
    expect(screen.getByText('Edited Thu 2 Oct 2026')).toBeTruthy();
  });

  it('edits inline with the label "Note", the placeholder and a Done button', () => {
    const onChangeDraft = jest.fn();
    const onDone = jest.fn();
    wrap(<NoteCard text="" editing draft="" onChangeDraft={onChangeDraft} onDone={onDone} />);
    expect(screen.getByTestId('note-editing')).toBeTruthy();
    expect(screen.getByText('Note')).toBeTruthy();
    const field = screen.getByPlaceholderText('Write a note');
    fireEvent.changeText(field, 'Ask Kavya about the false ceiling');
    expect(onChangeDraft).toHaveBeenCalledWith('Ask Kavya about the false ceiling');
    fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('has no counter and no cap unless the settings limit is passed (the limit is {n}, never invented)', () => {
    const { rerender } = wrap(<NoteCard text="" editing draft="abc" onChangeDraft={jest.fn()} />);
    expect(screen.getByPlaceholderText('Write a note').props.maxLength).toBeUndefined();
    expect(screen.queryByText(/ \/ /)).toBeNull();
    rerender(<NoteCard text="" editing draft="abc" limit={200} onChangeDraft={jest.fn()} />);
    expect(screen.getByPlaceholderText('Write a note').props.maxLength).toBe(200);
    expect(screen.getByText('3 / 200')).toBeTruthy();
  });

  it('is never a coloured sticky note: the same card ground with or without actions', () => {
    wrap(<NoteCard text={SHORT} onEdit={jest.fn()} onRemove={jest.fn()} />);
    expect(styleOf(screen.getByTestId('note-card')).backgroundColor).toBe(color.surfaceCard);
  });
});
