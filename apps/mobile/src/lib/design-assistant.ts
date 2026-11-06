import {
  AssistantLayoutsResult,
  AssistantSession,
  AssistantTurnResult,
  BriefConflict,
  type AssistantTurnRequest,
} from '@tatva/contracts';
import { uuidV4 } from '@tatva/core';
import { useEffect, useState } from 'react';
import { z } from 'zod';
import { api, ApiError } from './api';

/**
 * TB-9 design assistant (D-TB-82): the four routes under `/design/projects/:id/assistant`. Every
 * answer is parsed against the contract's strict shape. Every route answers 404 while
 * `features.design_studio` or the `design_assistant` switch is off, or for anyone but the owner,
 * so the editor offers the assistant only after `GET` answers 200. The client sends
 * `x-tatva-scene-versions: 1,2` on every call (the API client does it), so layouts are v2 scenes.
 */

const NoContent = z.undefined();
const enc = encodeURIComponent;
const base = (id: string) => `/design/projects/${enc(id)}/assistant`;

/** The assistant's screen id (DS-06; the ScreenId pattern takes it, no contract change). */
export const ASSISTANT_SCREEN = 'DS-06';

export const assistantApi = {
  /** The stored session, or an empty one in `intake` (version 0) when none is stored. */
  get: (id: string) =>
    api.request(base(id), { schema: AssistantSession, screenId: ASSISTANT_SCREEN }),
  turn: (id: string, body: AssistantTurnRequest) =>
    api.request(`${base(id)}/turns`, {
      method: 'POST',
      body,
      schema: AssistantTurnResult,
      screenId: ASSISTANT_SCREEN,
    }),
  /** Engine only: no consent, run or usage. 409 DESIGN_BRIEF_CONFLICT while clashes are open. */
  layouts: (id: string, anyway = false) =>
    api.request(`${base(id)}/layouts`, {
      method: 'POST',
      body: anyway ? { anyway: true } : {},
      schema: AssistantLayoutsResult,
      screenId: ASSISTANT_SCREEN,
    }),
  /** Start over: the brief and the turns go; runs and usage stay. */
  startOver: (id: string) =>
    api.request(base(id), { method: 'DELETE', schema: NoContent, screenId: ASSISTANT_SCREEN }),
};

/** A message waiting to be sent, with the id it keeps for every retry. */
export interface PendingTurn {
  text: string;
  clientTurnId: string;
}

/** A new pending message, or the same one again when the text did not change (a retry). */
export function pendingFor(text: string, last: PendingTurn | null): PendingTurn {
  const t = text.trim();
  return last && last.text === t ? last : { text: t, clientTurnId: uuidV4() };
}

/**
 * Sends one message. On 409 DESIGN_ASSISTANT_STALE (the session moved on another device) it
 * reads the session again and resends once with the same `client_turn_id`, so the server never
 * counts the message twice. `onReloaded` gets the fresh session before the resend.
 */
export async function sendTurn(
  projectId: string,
  pending: PendingTurn,
  onReloaded?: (s: AssistantSession) => void,
): Promise<AssistantTurnResult> {
  const body = { text: pending.text, client_turn_id: pending.clientTurnId };
  try {
    return await assistantApi.turn(projectId, body);
  } catch (err) {
    if (!(err instanceof ApiError) || err.code !== 'DESIGN_ASSISTANT_STALE') throw err;
    const fresh = await assistantApi.get(projectId);
    onReloaded?.(fresh);
    return assistantApi.turn(projectId, body);
  }
}

/** The clashes a 409 DESIGN_BRIEF_CONFLICT carries in `details.conflicts`, strictly parsed. */
export function conflictsFrom(err: unknown): BriefConflict[] | null {
  if (!(err instanceof ApiError) || err.code !== 'DESIGN_BRIEF_CONFLICT') return null;
  const parsed = z.array(BriefConflict).safeParse(err.details.conflicts);
  return parsed.success ? parsed.data : [];
}

/** When a 429 AI_LIMIT_REACHED says the count resets, if it says. */
export function resetAtFrom(err: unknown): string | null {
  if (!(err instanceof ApiError) || err.code !== 'AI_LIMIT_REACHED') return null;
  const at = err.details.reset_at;
  return typeof at === 'string' && !Number.isNaN(Date.parse(at)) ? at : null;
}

/**
 * Whether the assistant answers for this project: true on 200, false on 404 or any failure, null
 * while asking. The editor's "Talk it through" chip waits for true.
 */
export function useAssistantAvailable(projectId: string): boolean | null {
  const [state, setState] = useState<{ id: string; ok: boolean } | null>(null);
  useEffect(() => {
    let live = true;
    // Through a resolved promise, so a client that throws at once still reads as "not available".
    Promise.resolve()
      .then(() => assistantApi.get(projectId))
      .then(
        (s) => live && setState({ id: projectId, ok: Boolean(s) }),
        () => live && setState({ id: projectId, ok: false }),
      );
    return () => {
      live = false;
    };
  }, [projectId]);
  return state && state.id === projectId ? state.ok : null;
}
