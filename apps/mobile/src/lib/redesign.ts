import {
  RedesignExport,
  RedesignProducts,
  RedesignShortlist,
  RedesignVersion,
  RedesignVersionList,
  RoomRedesign,
  RoomRedesignList,
  type CreateRoomRedesign,
  type RedesignExportKind,
  type ReviseRoomRedesign,
} from '@tatva/contracts';
import { IdempotencyKeys } from '@tatva/core';
import { z } from 'zod';
import { api } from './api';

/**
 * EC-009 AI room redesign (home design ecosystem Prompt 009). Every route answers 404 while
 * `ai_redesign` is off and 503 `AI_DISABLED` `not_set_up` without a provider key (D-EC-02).
 */

const enc = encodeURIComponent;
const NoContent = z.undefined();
const keys = new IdempotencyKeys();

/** EC-010 shortlist filters, as the app sends them (query strings). */
export interface ShortlistParams {
  set_id: string;
  room?: string;
  style_id?: string;
  budget?: string;
  keep_furniture?: boolean;
}

export const redesignApi = {
  /** EC-010 (EC-R-05b): real products for the room before generating; 404 while matching is off. */
  shortlist: (p: ShortlistParams) => {
    const q = Object.entries(p)
      .filter(([, v]) => v !== undefined && v !== null && v !== '')
      .map(([k, v]) => `${k}=${enc(String(v))}`)
      .join('&');
    return api.request(`/rooms/redesigns/shortlist?${q}`, {
      schema: RedesignShortlist,
      screenId: 'EC-R-05',
    });
  },
  /** EC-010 (EC-R-09): every item of a design with its label; no price or total. */
  products: (runId: string) =>
    api.request(`/rooms/redesigns/${enc(runId)}/products`, {
      schema: RedesignProducts,
      screenId: 'EC-R-05',
    }),
  create: async (body: CreateRoomRedesign) => {
    const action = `redesign:${JSON.stringify(body)}`;
    const r = await api.request('/rooms/redesigns', {
      method: 'POST',
      body,
      schema: RoomRedesign,
      idempotencyKey: keys.keyFor(action),
      screenId: 'EC-R-05',
    });
    keys.release(action);
    return r;
  },
  get: (runId: string) =>
    api.request(`/rooms/redesigns/${enc(runId)}`, { schema: RoomRedesign, screenId: 'EC-R-05' }),
  list: (projectId?: string) =>
    api.request(`/rooms/redesigns${projectId ? `?project_id=${enc(projectId)}` : ''}`, {
      schema: RoomRedesignList,
      screenId: 'EC-R-05',
    }),
  revise: async (runId: string, body: ReviseRoomRedesign) => {
    const action = `revise:${runId}:${JSON.stringify(body)}`;
    const r = await api.request(`/rooms/redesigns/${enc(runId)}/revise`, {
      method: 'POST',
      body,
      schema: RoomRedesign,
      idempotencyKey: keys.keyFor(action),
      screenId: 'EC-R-05',
    });
    keys.release(action);
    return r;
  },
  save: (runId: string, fileId: string) =>
    api.request(`/rooms/redesigns/${enc(runId)}/save`, {
      method: 'POST',
      body: { file_id: fileId },
      schema: RoomRedesign,
      idempotencyKey: keys.keyFor(`redesign-save:${runId}:${fileId}`),
      screenId: 'EC-R-05',
    }),
};

/** EC-011 versions of a redesign (spec EC-R-10). No provider call: works without a key. */
export const versionsApi = {
  list: (projectId: string) =>
    api.request(`/rooms/projects/${enc(projectId)}/versions`, {
      schema: RedesignVersionList,
      screenId: 'EC-R-05',
    }),
  restore: async (versionId: string, expectedCurrent: string | null) => {
    const action = `restore:${versionId}:${expectedCurrent ?? ''}`;
    const r = await api.request(`/rooms/versions/${enc(versionId)}/restore`, {
      method: 'POST',
      body: { expected_current_version_id: expectedCurrent },
      schema: RedesignVersionList,
      idempotencyKey: keys.keyFor(action),
      screenId: 'EC-R-05',
    });
    keys.release(action);
    return r;
  },
  note: (versionId: string, note: string) =>
    api.request(`/rooms/versions/${enc(versionId)}`, {
      method: 'PATCH',
      body: { note },
      schema: RedesignVersion,
      screenId: 'EC-R-05',
    }),
  duplicate: async (versionId: string) => {
    const action = `duplicate:${versionId}`;
    const r = await api.request(`/rooms/versions/${enc(versionId)}/duplicate`, {
      method: 'POST',
      body: {},
      schema: RedesignVersionList,
      idempotencyKey: keys.keyFor(action),
      screenId: 'EC-R-05',
    });
    keys.release(action);
    return r;
  },
};

/**
 * EC-011a (spec EC-R-11): a version made with AI as a PNG with the "Made with AI" mark, drawn on the
 * server (J-41), then handed to the share sheet and deleted.
 */
export const redesignExportApi = {
  create: (versionId: string, kind: RedesignExportKind) =>
    api.request(`/rooms/versions/${enc(versionId)}/exports`, {
      method: 'POST',
      body: { kind },
      schema: RedesignExport,
      screenId: 'EC-R-11',
    }),
  get: (exportId: string) =>
    api.request(`/rooms/exports/${enc(exportId)}`, { schema: RedesignExport, screenId: 'EC-R-11' }),
  remove: (exportId: string) =>
    api.request(`/rooms/exports/${enc(exportId)}`, {
      method: 'DELETE',
      schema: NoContent,
      screenId: 'EC-R-11',
    }),
};
