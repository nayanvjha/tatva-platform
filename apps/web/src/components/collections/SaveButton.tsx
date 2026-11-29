'use client';

import { IconButton } from '@tatva/ui-web';
import { useState } from 'react';
import { memberFetch } from '@/lib/member-api';
import { webEvent } from '@/lib/web-events';
import { SaveToBoardResult } from '@tatva/contracts';

/**
 * G-07: save a design to a board. Signed out, it opens sign-in and returns here; nothing is stored
 * before sign-in (prompt section 8). AI concepts cannot be saved to boards yet, so they have no
 * button (no placeholder control).
 */
export function SaveButton({
  itemId,
  title,
  source,
}: {
  itemId: string;
  title: string;
  source: string;
}) {
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');
  if (source === 'ai_concept') return null;
  const save = async () => {
    setState('saving');
    const r = await memberFetch(`/collections/items/${itemId}/save`, SaveToBoardResult, {
      method: 'POST',
      body: {},
      headers: { 'Idempotency-Key': crypto.randomUUID() },
    });
    if (r.ok) {
      setState('saved');
      webEvent('design_saved', { new_board: false });
    } else if (r.status === 401) {
      window.location.assign(
        `/sign-in?next=${encodeURIComponent(window.location.pathname + window.location.search)}`,
      );
    } else setState('failed');
  };
  return (
    <IconButton
      icon={state === 'saved' ? 'saved' : 'save'}
      label={
        state === 'saved'
          ? `Saved ${title}`
          : state === 'failed'
            ? `Save failed. Try again: ${title}`
            : `Save ${title}`
      }
      onClick={() => void save()}
      disabled={state === 'saving'}
    />
  );
}
