import { AiRun, RoomPhotoSet, RoomReadingFindings, type PatchRoomFindings } from '@tatva/contracts';
import { IdempotencyKeys } from '@tatva/core';
import { api } from './api';

/**
 * EC-008 room photos (home design ecosystem Prompt 008). A room is up to 5 photos with one main
 * view, saved by the server without AI (D-EC-0801), so the photos are kept while room reading is
 * "not set up". Every route answers 404 while `room_upload` is off; the screens then fall back to
 * the one-photo flow (TB-2), which is unchanged.
 */

const enc = encodeURIComponent;
const keys = new IdempotencyKeys();

export const roomsApi = {
  createSet: (fileIds: string[]) =>
    api.request('/rooms/photo-sets', {
      method: 'POST',
      body: { file_ids: fileIds },
      schema: RoomPhotoSet,
      idempotencyKey: keys.keyFor(`room-set:${fileIds.join(',')}`),
      screenId: 'AI-02',
    }),
  addPhoto: (setId: string, fileId: string) =>
    api.request(`/rooms/photo-sets/${enc(setId)}/photos`, {
      method: 'POST',
      body: { file_id: fileId },
      schema: RoomPhotoSet,
      idempotencyKey: keys.keyFor(`room-add:${setId}:${fileId}`),
      screenId: 'AI-02',
    }),
  removePhoto: (setId: string, fileId: string) =>
    api.request(`/rooms/photo-sets/${enc(setId)}/photos/${enc(fileId)}`, {
      method: 'DELETE',
      schema: RoomPhotoSet,
      screenId: 'AI-02',
    }),
  startReading: async (setId: string, acceptWarnings: boolean) => {
    const action = `room-reading:${setId}:${acceptWarnings}`;
    const run = await api.request(`/rooms/photo-sets/${enc(setId)}/reading`, {
      method: 'POST',
      body: acceptWarnings ? { accept_warnings: true } : {},
      schema: AiRun,
      idempotencyKey: keys.keyFor(action),
      screenId: 'AI-02',
    });
    keys.release(action);
    return run;
  },
  findings: (runId: string) =>
    api.request(`/rooms/readings/${enc(runId)}`, {
      schema: RoomReadingFindings,
      screenId: 'AI-03',
    }),
  correct: (runId: string, body: PatchRoomFindings) =>
    api.request(`/rooms/readings/${enc(runId)}`, {
      method: 'PATCH',
      body,
      schema: RoomReadingFindings,
      screenId: 'AI-03',
    }),
};
