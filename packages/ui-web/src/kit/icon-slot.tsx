import { Icon, isIconName, type IconSize } from '@tatva/icons/web';
import type { ReactNode } from 'react';

/**
 * An icon slot (G-02): a registry name (an `IconName` string) renders `Icon`; any other node
 * renders as given. Typed as ReactNode because a name is already a string node.
 */
export type IconSlot = ReactNode;

export function renderIconSlot(icon: IconSlot, size: IconSize): ReactNode {
  return typeof icon === 'string' && isIconName(icon) ? <Icon name={icon} size={size} /> : icon;
}
