'use client';

import { ChevronDown, ChevronRight } from 'lucide-react';
import { useId, useState } from 'react';
import { PHOTO_ID_RULES } from './copy';
import styles from './verification.module.css';

/** "Photo ID rules": a standing help line under the photo ID row, collapsed by default. */
export function PhotoIdRules() {
  const [open, setOpen] = useState(false);
  const id = useId();
  const Icon = open ? ChevronDown : ChevronRight;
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
        <Icon size={16} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
      </button>
      <span id={id} className={styles.small} hidden={!open}>
        {PHOTO_ID_RULES}
      </span>
    </div>
  );
}
