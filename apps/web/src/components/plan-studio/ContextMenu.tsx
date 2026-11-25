'use client';

import { MenuSurface } from '@tatva/ui-web/kit/Menu';

export interface MenuItem {
  id: string;
  label: string;
  /** The shortcut for it, from the registry. */
  hint?: string;
  onSelect: () => void;
}

/**
 * The canvas context menu (DS-029). G-01: a thin wrapper over the kit `MenuSurface`, opened by
 * the canvas at the pointer (right click) or at the selection (Shift+F10 or the Menu key). The
 * kit keeps the pinned keyboard behaviour: arrows wrap, Home and End, Enter or Space picks,
 * Escape or Tab closes and Escape returns focus; it adds type-ahead. Items keep `data-menu`.
 */
export function ContextMenu({
  x,
  y,
  label,
  items,
  onClose,
}: {
  x: number;
  y: number;
  label: string;
  items: MenuItem[];
  onClose: () => void;
}) {
  return <MenuSurface x={x} y={y} label={label} items={items} onClose={onClose} />;
}
