import { fireEvent, screen } from '@testing-library/react-native';
import { size } from '@/theme';
import { FilterChips } from './FilterChips';
import { hitArea, styleOf, TARGET, wrap } from './test-utils';

const chips = [
  { id: 'all', label: 'All', count: 9 },
  { id: 'ideas', label: 'Ideas', count: 2 },
  { id: 'notes', label: 'Notes', count: 0 },
];

describe('FilterChips', () => {
  it.each([
    ['room', 'Rooms'],
    ['style', 'Styles'],
    ['search', 'Search filters'],
    ['board_type', 'Item types'],
  ] as const)('the %s variant names its group "%s" for screen readers', (variant, group) => {
    wrap(<FilterChips chips={chips} selected={[]} onToggle={jest.fn()} variant={variant} />);
    expect(screen.getByLabelText(group)).toBeTruthy();
  });

  it('puts the count in the label, toggles by id and reports selection in state', () => {
    const onToggle = jest.fn();
    wrap(
      <FilterChips chips={chips} selected={['ideas']} onToggle={onToggle} variant="board_type" />,
    );
    const ideas = screen.getByRole('button', { name: 'Ideas 2' });
    expect(ideas.props.accessibilityState).toMatchObject({ selected: true });
    expect(screen.getByRole('button', { name: 'All 9' }).props.accessibilityState).toMatchObject({
      selected: false,
    });
    fireEvent.press(screen.getByRole('button', { name: 'All 9' }));
    expect(onToggle).toHaveBeenCalledWith('all');
  });

  it('fills only the selected chip (selection is not colour alone: it is in the state too)', () => {
    wrap(<FilterChips chips={chips} selected={['ideas']} onToggle={jest.fn()} variant="room" />);
    const on = styleOf(screen.getByRole('button', { name: 'Ideas 2' }));
    const off = styleOf(screen.getByRole('button', { name: 'All 9' }));
    expect(on.backgroundColor).not.toBe(off.backgroundColor);
  });

  it('hides a chip with no items when asked (board item types)', () => {
    wrap(
      <FilterChips
        chips={chips}
        selected={[]}
        onToggle={jest.fn()}
        variant="board_type"
        hideZero
      />,
    );
    expect(screen.queryByRole('button', { name: 'Notes 0' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Ideas 2' })).toBeTruthy();
  });

  it('keeps a chip with no count and shows it without a number', () => {
    wrap(
      <FilterChips
        chips={[{ id: 'warm', label: 'Warm modern' }]}
        selected={[]}
        onToggle={jest.fn()}
        variant="style"
      />,
    );
    expect(screen.getByRole('button', { name: 'Warm modern' })).toBeTruthy();
  });

  it('disables the chips left over once the cap is reached (styles at most 2)', () => {
    const onToggle = jest.fn();
    const styles = ['a', 'b', 'c'].map((id) => ({ id, label: id.toUpperCase() }));
    wrap(
      <FilterChips
        chips={styles}
        selected={['a', 'b']}
        onToggle={onToggle}
        variant="style"
        maxSelected={2}
      />,
    );
    const c = screen.getByRole('button', { name: 'C' });
    expect(c.props.accessibilityState).toMatchObject({ disabled: true });
    fireEvent.press(c);
    expect(onToggle).not.toHaveBeenCalled();
    // A selected chip can still be switched off at the cap.
    fireEvent.press(screen.getByRole('button', { name: 'A' }));
    expect(onToggle).toHaveBeenCalledWith('a');
  });

  it('has a 44 point target on every chip', () => {
    wrap(<FilterChips chips={chips} selected={[]} onToggle={jest.fn()} variant="room" />);
    for (const chip of screen.getAllByRole('button')) {
      const { w, h } = hitArea(chip);
      expect(w).toBeGreaterThanOrEqual(TARGET);
      expect(h).toBeGreaterThanOrEqual(size.chip);
    }
  });
});
