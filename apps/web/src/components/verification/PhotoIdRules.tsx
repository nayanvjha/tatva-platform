'use client';

import { Icon } from '@tatva/icons/web';
import { useId, useState } from 'react';
import { PHOTO_ID_RULES } from './copy';
import styles from './verification.module.css';

/** "Photo ID rules": a standing help line under the photo ID row, collapsed by default. */
export function PhotoIdRules() {
  const [open, setOpen] = useState(false);
  const id = useId();
  const icon = open ? 'chevron-down' : 'chevron-right';
  return (
    <div className={styles.fact}>
      <button
        type="button"
        className={styles.link}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
      >
        Photo ID rules
        <Icon name={icon} size={16} />
      </button>
      <span id={id} className={styles.small} hidden={!open}>
        {PHOTO_ID_RULES}
      </span>
    </div>
  );
}
