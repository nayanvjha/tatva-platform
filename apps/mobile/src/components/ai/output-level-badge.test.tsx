import { fireEvent, render, screen } from '@testing-library/react-native';
import { OutputLevelBadge } from './OutputLevelBadge';

describe('OutputLevelBadge (Scenario 2 W1.01)', () => {
  it('says "Level 1: Visual idea only" with that accessible name, and explains on tap', () => {
    render(<OutputLevelBadge level={1} reason="Made with Tatva AI" />);
    const chip = screen.getByRole('button', { name: 'Level 1: Visual idea only' });
    expect(screen.getByText('Level 1: Visual idea only')).toBeTruthy();
    expect(screen.queryByText(/Sizes and safety are not checked/)).toBeNull();
    fireEvent.press(chip);
    expect(screen.getByText(/Sizes and safety are not checked/)).toBeTruthy();
    expect(screen.getByText(/Made with Tatva AI/)).toBeTruthy();
  });

  it('renders nothing while the level is unknown', () => {
    render(<OutputLevelBadge level={null} />);
    expect(screen.queryByTestId(/output-level/)).toBeNull();
  });
});
