import { fireEvent, screen } from '@testing-library/react-native';
import { SwatchChip } from './SwatchChip';
import { hitArea, styleOf, TARGET, wrap } from './test-utils';

describe('SwatchChip', () => {
  it('shows the colour, its name and its value in text, and names itself with both', () => {
    wrap(<SwatchChip hex="#eae4d8" name="Limewash sand" onPress={jest.fn()} />);
    expect(screen.getByText('Limewash sand')).toBeTruthy();
    expect(screen.getByText('#EAE4D8')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Limewash sand, #EAE4D8' })).toBeTruthy();
  });

  it('fills the square with the colour and always draws a hairline (a pale colour does not vanish)', () => {
    wrap(<SwatchChip hex="#F9F6EE" name="Warm ivory" onPress={jest.fn()} />);
    const square = styleOf(screen.getByRole('button', { name: 'Warm ivory, #F9F6EE' }));
    expect(square.backgroundColor).toBe('#F9F6EE');
    expect(square.borderWidth).toBeGreaterThan(0);
    expect(square.width).toBe(96);
    expect(square.height).toBe(96);
  });

  it('takes its side from the grid column', () => {
    wrap(<SwatchChip hex="#7D5D2E" name="Bronze" side={173} onPress={jest.fn()} />);
    expect(styleOf(screen.getByRole('button', { name: 'Bronze, #7D5D2E' })).width).toBe(173);
  });

  it('marks the selected swatch in state and with the bronze ring', () => {
    const { rerender } = wrap(<SwatchChip hex="#7D5D2E" name="Bronze" onPress={jest.fn()} />);
    const plain = styleOf(screen.getByRole('button', { name: 'Bronze, #7D5D2E' }));
    rerender(<SwatchChip hex="#7D5D2E" name="Bronze" onPress={jest.fn()} selected />);
    const node = screen.getByRole('button', { name: 'Bronze, #7D5D2E' });
    expect(node.props.accessibilityState).toMatchObject({ selected: true });
    expect(styleOf(node).borderColor).not.toBe(plain.borderColor);
  });

  it('presses and removes through separate 44 point targets', () => {
    const onPress = jest.fn();
    const onRemove = jest.fn();
    wrap(<SwatchChip hex="#6F7358" name="Olive grey" onPress={onPress} onRemove={onRemove} />);
    fireEvent.press(screen.getByRole('button', { name: 'Olive grey, #6F7358' }));
    expect(onPress).toHaveBeenCalledTimes(1);
    const remove = screen.getByRole('button', { name: 'Remove colour' });
    expect(hitArea(remove).w).toBeGreaterThanOrEqual(TARGET);
    fireEvent.press(remove);
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('has no remove control unless asked, and is plain text when it cannot be tapped', () => {
    wrap(<SwatchChip hex="#6F7358" name="Olive grey" />);
    expect(screen.queryByRole('button', { name: 'Remove colour' })).toBeNull();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('survives a bad hex: sunken ground, the text still shown, no crash', () => {
    wrap(<SwatchChip hex="not-a-colour" name="Mystery" onPress={jest.fn()} />);
    expect(screen.getByText('Mystery')).toBeTruthy();
    expect(styleOf(screen.getByRole('button', { name: /Mystery/ })).backgroundColor).toBeDefined();
  });
});
