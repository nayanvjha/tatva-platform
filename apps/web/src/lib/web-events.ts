import {
  CLIENT_EVENT_PROPS,
  CSRF_HEADER,
  EVENT_SCHEMA_VERSION,
  type ClientEventName,
} from '@tatva/contracts';
import type { z } from 'zod';
import { csrfToken } from './member-api';

/**
 * G-03: the web's few product events (`site_nav_clicked`, `share_link_opened`) to `POST /events`
 * on the same origin, as a guest or a signed-in member. Props are checked against the contracts
 * catalogue before sending, so free text, addresses and tokens cannot leave. The anonymous id lives
 * in this browser only; if storage is blocked a fresh one is used per page. Never throws, never
 * waits: analytics must not slow a click or break a page.
 */
const ANON_KEY = 'tatva.analytics.anonymous_id.v1';

function anonymousId(): string {
  try {
    const stored = window.localStorage.getItem(ANON_KEY);
    if (stored) return stored;
    const made = crypto.randomUUID();
    window.localStorage.setItem(ANON_KEY, made);
    return made;
  } catch {
    return crypto.randomUUID();
  }
}

export type WebEventName =
  | 'site_nav_clicked'
  | 'share_link_opened'
  // G-04: the editorial website.
  | 'site_section_viewed'
  | 'site_cta_clicked'
  | 'site_toggle_used'
  | 'site_compare_dragged'
  // G-07: collections.
  | 'collection_viewed'
  | 'design_viewed'
  | 'design_saved'
  | 'collection_filter_applied'
  | 'share_link_copied'
  // G-12: a masked edit sent from the Studio.
  | 'studio_mask_edit_started'
  // G-14: the canvas import panel, Present mode and Send to Canvas.
  | 'canvas_import_used'
  | 'canvas_present_started'
  | 'studio_sent_to_canvas'
  // G-15: canvas export, comments and share links.
  | 'canvas_exported'
  | 'canvas_comment_added'
  | 'canvas_shared';

export function webEvent<N extends WebEventName>(
  name: N,
  props: z.input<(typeof CLIENT_EVENT_PROPS)[N]>,
): void {
  if (typeof window === 'undefined') return;
  const parsed = CLIENT_EVENT_PROPS[name].safeParse(props);
  if (!parsed.success) return;
  const csrf = csrfToken();
  const body = JSON.stringify({
    anonymous_id: anonymousId(),
    events: [
      {
        event_id: crypto.randomUUID(),
        name,
        schema_version: EVENT_SCHEMA_VERSION[name as ClientEventName],
        occurred_at: new Date().toISOString(),
        platform: 'web',
        props: parsed.data,
      },
    ],
  });
  try {
    void fetch('/api/v1/events', {
      method: 'POST',
      // A navigation click may unload the page, so that one outlives it; a page-load event does
      // not need to (and a keepalive request never reports as finished to some test browsers).
      keepalive: name === 'site_nav_clicked' || name === 'site_cta_clicked',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', ...(csrf ? { [CSRF_HEADER]: csrf } : {}) },
      body,
    }).catch(() => undefined);
  } catch {
    // Analytics never breaks a page.
  }
}
