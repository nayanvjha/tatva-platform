import { fireEvent, render, screen } from '@testing-library/react-native';
import { Compass } from 'lucide-react-native';
import { Button } from './Button';
import { EmptyState } from './EmptyState';

describe('components', () => {
  it('EmptyState exposes its title as a header', () => {
    render(<EmptyState icon={Compass} title="Nothing here" body="Come back later." />);
    expect(screen.getByRole('header', { name: 'Nothing here' })).toBeTruthy();
    expect(screen.getByText('Come back later.')).toBeTruthy();
  });

  it('Button reports busy and ignores presses while loading', () => {
    const onPress = jest.fn();
    render(<Button label="Try again" onPress={onPress} loading />);
    const button = screen.getByRole('button', { name: 'Try again' });
    expect(button.props.accessibilityState).toMatchObject({ busy: true, disabled: true });
    fireEvent.press(button);
    expect(onPress).not.toHaveBeenCalled();
  });
});
