'use client';

import { Link2 } from 'lucide-react';
import { useState, useSyncExternalStore } from 'react';
import { buttonClass } from '../ui/button-class';
import { ACTION } from './copy';

/**
 * "Copy link" (tertiary): drawn only once script runs, so the script-off page never shows a
 * control that does nothing. Says "Link copied" in a polite live region.
 */
const noSubscribe = () => () => undefined;

export function CopyLink({ url }: { url: string }) {
  // False on the server and before hydration; true once script runs with a clipboard.
  const ready = useSyncExternalStore(
    noSubscribe,
    () => !!navigator.clipboard,
    () => false,
  );
  const [copied, setCopied] = useState(false);
  if (!ready) return null;
  return (
    <>
      <button
        type="button"
        className={buttonClass('tertiary')}
        onClick={() => {
          void navigator.clipboard.writeText(url).then(() => setCopied(true));
        }}
      >
        <Link2 size={20} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
        {ACTION.copyLink}
      </button>
      <span role="status" className="visually-hidden">
        {copied ? ACTION.copied : ''}
      </span>
    </>
  );
}
