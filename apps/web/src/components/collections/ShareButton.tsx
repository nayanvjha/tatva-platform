'use client';

import { Button } from '@/components/ui/Button';
import { useState } from 'react';
import { webEvent } from '@/lib/web-events';

/** G-07 task 7: share the public address; the native share sheet where there is one, else copy. */
export function ShareButton({
  url,
  title,
  target,
}: {
  url: string;
  title: string;
  target: 'design' | 'collection';
}) {
  const [copied, setCopied] = useState(false);
  const share = async () => {
    const nav = navigator as Navigator & { share?: (d: ShareData) => Promise<void> };
    if (nav.share) {
      try {
        await nav.share({ title, url });
        webEvent('share_link_copied', { target, method: 'native' });
        return;
      } catch {
        // Cancelled or refused: fall back to copying.
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      webEvent('share_link_copied', { target, method: 'copy' });
    } catch {
      setCopied(false);
    }
  };
  return (
    <Button size="md" variant="secondary" onClick={() => void share()} data-testid="share">
      {copied ? 'Link copied' : 'Share'}
    </Button>
  );
}
