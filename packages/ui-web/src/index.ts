// @tatva/ui-web (G-01): the one web primitive kit. Tokens only; icons are ReactNode slots until
// G-02's registry Icon. The moved console kit is also reachable per file
// (`@tatva/ui-web/ui/Button`), which the old `apps/web/src/components/ui/*` paths re-export.
export * from './types';
export { ActionToast, ACTION_TOAST_MS } from './kit/ActionToast';
export { DialogFrame } from './kit/DialogFrame';
export { IconButton } from './kit/IconButton';
export { focalPosition, ImageFrame } from './kit/ImageFrame';
export { ContextMenu, Menu, MenuSurface, type MenuItemDef } from './kit/Menu';
export { Popover } from './kit/Popover';
export { SegmentedControl } from './kit/SegmentedControl';
export { Sheet } from './kit/Sheet';
export { Text } from './kit/Text';
export { Tooltip, TOOLTIP_DELAY_MS } from './kit/Tooltip';
export { Button, ButtonLink } from './ui/Button';
export { buttonClass } from './ui/button-class';
export { Dialog } from './ui/Dialog';
export { ToastProvider, ToastView, useToast } from './ui/Toast';
