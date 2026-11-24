'use client';

import { DialogFrame } from '@tatva/ui-web/kit/DialogFrame';
import { Icon } from '@tatva/icons/web';
import type { ReactNode } from 'react';
import styles from './studio.module.css';

/**
 * Plan Studio's dialog. G-01: a thin wrapper over the kit `DialogFrame` (native <dialog>, focus
 * trap, Escape to close, focus returns to the opener, including the plan canvas). It keeps the
 * Studio's own classes so no screen changes; call sites are unchanged.
 */
export function Modal({
  open,
  title,
  onClose,
  wide = false,
  sheet = false,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  wide?: boolean;
  /** BF-130: under 768 px the dialog is a full-height sheet from the bottom. */
  sheet?: boolean;
  children: ReactNode;
}) {
  return (
    <DialogFrame
      open={open}
      title={title}
      onClose={onClose}
      closeIcon={<Icon name="close" size={16} />}
      classNames={{
        dialog: `${styles.dialog} ${wide ? styles.dialogWide : ''} ${sheet ? styles.dialogSheet : ''}`,
        body: styles.dialogBody,
        header: styles.between,
        title: styles.h2,
        close: styles.iconBtn,
      }}
    >
      {children}
    </DialogFrame>
  );
}
