import { fireEvent, render, screen } from '@testing-library/react-native';
import { AppBar } from './AppBar';
import { CART_BADGE_CAP, cartAction, cartLabel } from './CartAction';

jest.mock('expo-router', () => ({ router: { back: jest.fn(), canGoBack: () => false } }));

/** The header cart (70.5, D-70-6, D-A1-09): kit only until A6 wires the line count. */
describe('cartAction', () => {
  it('does not exist with no lines', () => {
    expect(cartAction(0, jest.fn())).toBeNull();
    expect(cartAction(-1, jest.fn())).toBeNull();
  });

  it('names the count of lines, singular and plural', () => {
    expect(cartLabel(1)).toBe('Cart, 1 item');
    expect(cartLabel(2)).toBe('Cart, 2 items');
    expect(cartAction(9, jest.fn())).toMatchObject({ badge: 9, badgeCap: CART_BADGE_CAP });
  });

  it('shows the count up to nine and "9+" above, and opens the cart', () => {
    const onPress = jest.fn();
    const { rerender } = render(<AppBar variant="root" actions={[cartAction(9, onPress)!]} />);
    expect(screen.getByText('9', { includeHiddenElements: true })).toBeTruthy();
    rerender(<AppBar variant="root" actions={[cartAction(10, onPress)!]} />);
    expect(screen.getByText('9+', { includeHiddenElements: true })).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Cart, 10 items' }));
    expect(onPress).toHaveBeenCalled();
  });
});
