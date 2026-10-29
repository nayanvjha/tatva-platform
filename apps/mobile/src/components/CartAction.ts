import { ShoppingBag } from 'lucide-react-native';
import type { AppBarAction } from './AppBar';

/** Above this the cart badge reads "9+" (70.5, the tab-bar cap). */
export const CART_BADGE_CAP = 9;

/** "Cart, 1 item", "Cart, 2 items" (70.5): the label carries the count the badge shows. */
export function cartLabel(lines: number): string {
  return `Cart, ${lines} ${lines === 1 ? 'item' : 'items'}`;
}

/**
 * The header cart (prompt 70.5, D-70-6, D-A1-09): shopping-bag in a 44 target with a bronze badge
 * counting cart lines, not units, "9+" above 9. It exists only while the cart has a line, so it is
 * null at 0 and sits before the bell as the first of at most two trailing actions. Built in the
 * kit only: no screen renders it until A6 supplies the line count.
 */
export function cartAction(lines: number, onPress: () => void): AppBarAction | null {
  if (lines <= 0) return null;
  return {
    icon: ShoppingBag,
    label: cartLabel(lines),
    badge: lines,
    badgeCap: CART_BADGE_CAP,
    onPress,
  };
}
