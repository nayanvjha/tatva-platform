import {
  BoardDetails,
  HideResult,
  Interests,
  type HiddenItemKind,
  type PutInterests,
  type RoomType,
} from '@tatva/contracts';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { track } from './analytics';
import { api } from './api';
import { useCommunityEnabled } from './community';

/**
 * Member controls (Track C Part 6a; D-TC-92 to D-TC-97): "Not for me" with undo, the interests page
 * (ST-05) and the board description. Everything here is off until `GET /community/status` says the
 * community is on; guests never see a hide control. Events carry ids, enums and counts only.
 */

const enc = encodeURIComponent;

export type HideKind = Extract<HiddenItemKind, 'idea' | 'design'>;
export type HideFrom = 'canvas' | 'studio' | 'search' | 'related' | 'category' | 'detail';

const hidePath = (kind: HideKind, id: string) =>
  kind === 'design' ? `/studio/designs/${enc(id)}/hide` : `/ideas/${enc(id)}/hide`;

export const hideApi = {
  hide: (kind: HideKind, id: string, screenId: string) =>
    api.request(hidePath(kind, id), { method: 'POST', schema: HideResult, screenId }),
  undo: (kind: HideKind, id: string, screenId: string) =>
    api.request(hidePath(kind, id), { method: 'DELETE', schema: HideResult, screenId }),
};

/** "Hidden. Undo" stays this long (prompt 6.3: 6 seconds), longer than an ordinary toast. */
export const HIDE_TOAST_MS = 6000;

/**
 * Hides one item: `remove` takes it out of the grid at once (optimistic) and returns a function
 * that puts it back. On failure it is put back and `onFailed` runs. The returned `undo` asks the
 * server to unhide and puts it back.
 */
export async function hideItem(opts: {
  kind: HideKind;
  id: string;
  from: HideFrom;
  screenId: string;
  remove: () => () => void;
  onFailed: () => void;
}): Promise<{ undo: () => Promise<void> } | null> {
  const restore = opts.remove();
  try {
    await hideApi.hide(opts.kind, opts.id, opts.screenId);
  } catch {
    restore();
    opts.onFailed();
    return null;
  }
  track(
    'studio_hidden_item',
    { item_kind: opts.kind, item_id: opts.id, from: opts.from },
    opts.screenId,
  );
  return {
    undo: async () => {
      restore();
      await hideApi.undo(opts.kind, opts.id, opts.screenId).catch(() => undefined);
      track('studio_hidden_undo', { item_kind: opts.kind, item_id: opts.id }, opts.screenId);
    },
  };
}

/** Whether "Not for me" may show: the community is on and someone is signed in. */
export function useCanHide(signedIn: boolean): boolean {
  return useCommunityEnabled() && signedIn;
}

// ---------------------------------------------------------------------------------------------
// ST-05 Interests

export const interestsApi = {
  get: () => api.request('/me/interests', { schema: Interests, screenId: 'ST-05' }),
  put: (body: PutInterests) =>
    api.request('/me/interests', { method: 'PUT', body, schema: Interests, screenId: 'ST-05' }),
};

export const NO_INTERESTS: PutInterests = {
  room_types: [],
  style_ids: [],
  material_ids: [],
  colour_family_ids: [],
};

export const interestCount = (i: PutInterests) =>
  i.room_types.length + i.style_ids.length + i.material_ids.length + i.colour_family_ids.length;

type State = { status: 'idle' | 'loading' | 'failed' } | { status: 'ready'; value: Interests };
let state: State = { status: 'idle' };
const listeners = new Set<() => void>();
const emit = () => {
  for (const l of listeners) l();
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
const current = () => state;

export async function loadInterests(): Promise<void> {
  if (state.status === 'loading') return;
  state = { status: 'loading' };
  emit();
  try {
    state = { status: 'ready', value: await interestsApi.get() };
  } catch {
    state = { status: 'failed' };
  }
  emit();
}

/** Saves every axis; sends `interests_saved` with counts only (never a name or an id). */
export async function saveInterests(next: PutInterests): Promise<Interests> {
  const saved = await interestsApi.put(next);
  state = { status: 'ready', value: saved };
  track(
    'interests_saved',
    {
      room_count: saved.room_types.length,
      style_count: saved.style_ids.length,
      material_count: saved.material_ids.length,
      colour_family_count: saved.colour_family_ids.length,
    },
    'ST-05',
  );
  emit();
  return saved;
}

/** Tests only. */
export function resetInterests(): void {
  state = { status: 'idle' };
  listeners.clear();
}

export interface InterestsState {
  /** False while the community is off, for guests and for professionals. */
  enabled: boolean;
  status: State['status'];
  value: Interests | null;
  /** Something is chosen on any axis, so C-01 asks for `prefs=2`. */
  active: boolean;
}

/** The homeowner's interests, loaded once while the community is on (C-01, Account, ST-05). */
export function useInterests(role: 'homeowner' | 'professional' | null): InterestsState {
  const community = useCommunityEnabled();
  const enabled = community && role === 'homeowner';
  const s = useSyncExternalStore(subscribe, current, current);
  useEffect(() => {
    if (enabled && s.status === 'idle') void loadInterests();
  }, [enabled, s.status]);
  const value = s.status === 'ready' ? s.value : null;
  return {
    enabled,
    status: s.status,
    value,
    active: enabled && !!value && interestCount(value) > 0,
  };
}

/** Labels for "Because you chose ...": every axis, rooms first, names from the server's options. */
export function interestLabels(
  value: Interests,
  roomLabel: (r: RoomType) => string,
  styleName: (id: string) => string | undefined,
): string[] {
  const name = (list: { id: string; name: string }[], id: string) =>
    list.find((o) => o.id === id)?.name;
  return [
    ...value.room_types.map(roomLabel),
    ...value.style_ids.map(styleName),
    ...value.material_ids.map((id) => name(value.options.materials, id)),
    ...value.colour_family_ids.map((id) => name(value.options.colour_families, id)),
  ].filter((n): n is string => !!n);
}

// ---------------------------------------------------------------------------------------------
// Board description (B-02, B-03, B-06)

export const boardDetailsApi = {
  own: (boardId: string, screenId: 'B-02' | 'B-03') =>
    api.request(`/boards/${enc(boardId)}/details`, { schema: BoardDetails, screenId }),
  shared: (conversationId: string, boardId: string) =>
    api.request(`/shared-boards/by-conversation/${enc(conversationId)}/${enc(boardId)}/details`, {
      schema: BoardDetails,
      screenId: 'B-06',
    }),
};

/** Most characters in a board description (D-TC-92; the server's limit). */
export const DESCRIPTION_MAX = 280;

/**
 * The board description for B-02 or B-06 (D-TC-92), read beside the board while the community is
 * on. `null` while loading, on failure (nothing is drawn, the board itself is unaffected) or when
 * the board has none. `key` changes reload it (the board id, or the conversation and board).
 */
export function useBoardDescription(
  key: string | null,
  load: () => Promise<BoardDetails>,
): string | null {
  const community = useCommunityEnabled();
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    if (!community || !key) return;
    let live = true;
    load().then(
      (d) => {
        if (live) setText(d.description);
      },
      () => {
        if (live) setText(null);
      },
    );
    return () => {
      live = false;
    };
    // `load` is rebuilt every render by its caller; the key says when it means something new.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [community, key]);
  return community ? text : null;
}
