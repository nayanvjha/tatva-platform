'use client';

import { useEffect } from 'react';
import { memberFetch } from '@/lib/member-api';
import { webEvent } from '@/lib/web-events';

const KEY = 'tatva.collections.session.v1';

/** A random id for this visit, kept for the browser session only (never an IP or fingerprint). */
function sessionId(): string {
  try {
    const have = window.sessionStorage.getItem(KEY);
    if (have) return have;
    const made = crypto.randomUUID().replace(/-/g, '');
    window.sessionStorage.setItem(KEY, made);
    return made;
  } catch {
    return crypto.randomUUID().replace(/-/g, '');
  }
}

/** G-07 task 9: one de-duplicated view for Trending, and the `design_viewed` event. */
export function ViewBeacon({
  itemId,
  source,
}: {
  itemId: string;
  source: 'professional' | 'library' | 'ai_concept';
}) {
  useEffect(() => {
    // memberFetch sends the CSRF value when a member's cookie is present (a cookie write needs it).
    void memberFetch(`/collections/items/${itemId}/views`, null, {
      method: 'POST',
      body: { session_id: sessionId() },
    });
    webEvent('design_viewed', { source });
  }, [itemId, source]);
  return null;
}

/** `collection_viewed` once per listing view. */
export function ListingBeacon({ kind }: { kind: 'home' | 'family' | 'node' | 'collection' }) {
  useEffect(() => {
    webEvent('collection_viewed', { kind });
  }, [kind]);
  return null;
}
