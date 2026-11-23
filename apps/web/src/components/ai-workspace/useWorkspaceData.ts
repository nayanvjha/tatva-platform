'use client';

import type { WorkspaceRoomTypeItem, WorkspaceSettings } from '@tatva/contracts';
import { WorkspaceSettings as SettingsSchema } from '@tatva/contracts';
import { useEffect, useState } from 'react';
import type { StyleLoad } from './SettingsPanel';
import { DRAFT_KEY } from './paths';
import { readRoomTypes, readStyles } from './workspace-client';

/**
 * The two public lists every workspace screen needs (D-ARD-14: a guest reads them too): room types
 * (`GET /workspace/room-types`; the same fixed list from contracts if it fails) and styles
 * (`GET /workspace/styles`; only Auto with `ws.style.load_error` if it fails).
 */
export function useWorkspaceData(): {
  roomTypes: WorkspaceRoomTypeItem[] | null;
  styleLoad: StyleLoad;
} {
  const [roomTypes, setRoomTypes] = useState<WorkspaceRoomTypeItem[] | null>(null);
  const [styleLoad, setStyleLoad] = useState<StyleLoad>({ state: 'loading', items: [] });
  useEffect(() => {
    const ctrl = new AbortController();
    void readRoomTypes({ signal: ctrl.signal }).then((r) => {
      if (!ctrl.signal.aborted && r.ok) setRoomTypes(r.data.items);
    });
    void readStyles({ signal: ctrl.signal }).then((r) => {
      if (ctrl.signal.aborted) return;
      setStyleLoad(r.ok ? { state: 'ready', items: r.data.items } : { state: 'failed', items: [] });
    });
    return () => ctrl.abort();
  }, []);
  return { roomTypes, styleLoad };
}

/** A guest's settings and chosen sample, kept in this tab while they sign in (never sent). */
export interface StoredDraft {
  settings: WorkspaceSettings;
  sample: string | null;
}

export function readStoredDraft(): StoredDraft | null {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as { settings?: unknown; sample?: unknown };
    const settings = SettingsSchema.safeParse(v.settings ?? {});
    return {
      settings: settings.success ? settings.data : {},
      sample: typeof v.sample === 'string' ? v.sample : null,
    };
  } catch {
    return null;
  }
}

export function writeStoredDraft(d: StoredDraft): void {
  try {
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify(d));
  } catch {
    // Storage refused (private window): the settings stay on screen, they are just not carried.
  }
}

export function clearStoredDraft(): void {
  try {
    sessionStorage.removeItem(DRAFT_KEY);
  } catch {
    // Nothing to clear.
  }
}
