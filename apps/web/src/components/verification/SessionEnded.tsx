'use client';

import { useEffect, useId, useRef } from 'react';
import { buttonClass } from '../ui/button-class';
import ui from '@tatva/ui-web/ui/ui.module.css';

/**
 * "Sign in again to continue" (ADM-03 and ADM-24 "Session ended", PROPOSED): a modal with one
 * action, opened when a console read or write finds the staff session over. "Sign in" goes to
 * ADM-01 with the reason and the address to come back to (the URL carries the tab and filters;
 * ADM-24 has saved its draft first). It cannot be dismissed: nothing works until sign-in.
 */
export function SessionEndedDialog({ href, body }: { href: string | null; body: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const bodyId = useId();
  useEffect(() => {
    const d = ref.current;
    if (d && href && !d.open) d.showModal();
  }, [href]);
  if (!href) return null;
  return (
    <dialog
      ref={ref}
      className={ui.dialog}
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      onCancel={(e) => e.preventDefault()}
    >
      <div className={ui.dialogBody}>
        <h2 id={titleId} className="t-title-2">
          Sign in again to continue
        </h2>
        <p id={bodyId} className={ui.dialogText}>
          {body}
        </p>
        <div className={ui.dialogActions}>
          <a href={href} className={buttonClass('primary', 'md')}>
            Sign in
          </a>
        </div>
      </div>
    </dialog>
  );
}
