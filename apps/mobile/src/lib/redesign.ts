import {
  RoomRedesign,
  RoomRedesignList,
  type CreateRoomRedesign,
  type ReviseRoomRedesign,
} from '@tatva/contracts';
import { IdempotencyKeys } from '@tatva/core';
import { api } from './api';

/**
 * EC-009 AI room redesign (home design ecosystem Prompt 009). Every route answers 404 while
 * `ai_redesign` is off and 503 `AI_DISABLED` `not_set_up` without a provider key (D-EC-02).
 */

const enc = encodeURIComponent;
const keys = new IdempotencyKeys();

export const redesignApi = {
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
