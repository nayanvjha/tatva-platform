import type { OpenAPIRegistry, ResponseConfig } from '@asteasolutions/zod-to-openapi';
import {
  AddRoomPhoto,
  CreateRoomPhotoSet,
  CreateRoomReading,
  PatchRoomFindings,
  PatchRoomPhotoSet,
  RoomPhotoSet,
  RoomPhotoSetList,
  RoomReadingFindings,
} from '../room-photos';
import { z } from '../zod';

interface Helpers {
  error: (description: string) => ResponseConfig;
  requestIdHeader: Record<string, { schema: { type: 'string' }; description: string }>;
}

/**
 * EC-008 room photos (home design ecosystem Prompt 008). Homeowners only. A photo set is saved with
 * checks that need no AI, behind `room_upload`; a reading needs `photo_analysis` and a provider key,
 * and answers 503 `AI_DISABLED` `not_set_up` without one while the photos stay saved (spec 12.4).
 */
export function registerRooms(registry: OpenAPIRegistry, { error, requestIdHeader }: Helpers) {
  const set = registry.register('RoomPhotoSet', RoomPhotoSet);
  const list = registry.register('RoomPhotoSetList', RoomPhotoSetList);
  const findings = registry.register('RoomReadingFindings', RoomReadingFindings);
  const json = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });
  const ok = (description: string, schema: z.ZodType) => ({
    description,
    headers: requestIdHeader,
    ...json(schema),
  });
  const member: Record<string, string[]>[] = [{ session: [] }];
  const setId = z.object({ id: z.uuid() });

  registry.registerPath({
    method: 'post',
    path: '/rooms/photo-sets',
    operationId: 'createRoomPhotoSet',
    summary:
      'Save a room of up to 5 photos, one the main view, with checks that need no Tatva AI (EC-008)',
    tags: ['Rooms'],
    security: member,
    request: { body: json(CreateRoomPhotoSet) },
    responses: {
      201: ok('The saved photo set, with a low-resolution warning per photo where it applies', set),
      401: error('Signed out'),
      403: error('FORBIDDEN (not a homeowner)'),
      404: error('NOT_FOUND (a photo is not yours, or room photos are off)'),
      422: error('AI_PHOTO_REFUSED (wrong_file, too_large), AI_PHOTO_UNCLEAR (still_checking)'),
      429: error('RATE_LIMITED'),
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/rooms/photo-sets',
    operationId: 'listRoomPhotoSets',
    summary: 'My saved rooms, newest first (EC-008)',
    tags: ['Rooms'],
    security: member,
    responses: {
      200: ok('Up to 20 photo sets', list),
      401: error('Signed out'),
      404: error('NOT_FOUND (room photos off)'),
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/rooms/photo-sets/{id}',
    operationId: 'getRoomPhotoSet',
    summary: 'One saved room (EC-008)',
    tags: ['Rooms'],
    security: member,
    request: { params: setId },
    responses: {
      200: ok('The photo set', set),
      401: error('Signed out'),
      404: error('NOT_FOUND'),
    },
  });
  registry.registerPath({
    method: 'patch',
    path: '/rooms/photo-sets/{id}',
    operationId: 'patchRoomPhotoSet',
    summary: 'Choose another main view (EC-008)',
    tags: ['Rooms'],
    security: member,
    request: { params: setId, body: json(PatchRoomPhotoSet) },
    responses: {
      200: ok('The photo set', set),
      400: error('VALIDATION_FAILED (not one of the photos)'),
      401: error('Signed out'),
      404: error('NOT_FOUND'),
    },
  });
  registry.registerPath({
    method: 'delete',
    path: '/rooms/photo-sets/{id}',
    operationId: 'deleteRoomPhotoSet',
    summary: 'Delete a saved room and every stored copy of its photos (EC-008)',
    tags: ['Rooms'],
    security: member,
    request: { params: setId },
    responses: {
      204: { description: 'Deleted', headers: requestIdHeader },
      401: error('Signed out'),
      404: error('NOT_FOUND'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/rooms/photo-sets/{id}/photos',
    operationId: 'addRoomPhoto',
    summary: 'Add one more photo to a room, up to the most allowed (EC-008)',
    tags: ['Rooms'],
    security: member,
    request: { params: setId, body: json(AddRoomPhoto) },
    responses: {
      200: ok('The photo set', set),
      401: error('Signed out'),
      404: error('NOT_FOUND'),
      409: error('INVALID_STATE (reason full: the room has the most photos)'),
      422: error('AI_PHOTO_REFUSED (wrong_file, too_large), AI_PHOTO_UNCLEAR (still_checking)'),
    },
  });
  registry.registerPath({
    method: 'delete',
    path: '/rooms/photo-sets/{id}/photos/{fileId}',
    operationId: 'removeRoomPhoto',
    summary: 'Remove one photo; the next one becomes the main view if needed (EC-008)',
    tags: ['Rooms'],
    security: member,
    request: { params: z.object({ id: z.uuid(), fileId: z.uuid() }) },
    responses: {
      200: ok('The photo set', set),
      401: error('Signed out'),
      404: error('NOT_FOUND'),
      409: error('INVALID_STATE (the last photo: delete the room instead)'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/rooms/photo-sets/{id}/reading',
    operationId: 'createRoomReading',
    summary:
      'Read the room from all its photos, main view first (EC-008); answers 202 with the run',
    tags: ['Rooms'],
    security: member,
    request: { params: setId, body: json(CreateRoomReading) },
    responses: {
      202: { description: 'The queued run (AiRun)', headers: requestIdHeader },
      401: error('Signed out'),
      404: error('NOT_FOUND'),
      422: error('FILE_NOT_READY (a photo has not passed its check), AI_PHOTO_UNCLEAR'),
      503: error('AI_DISABLED (not_set_up without a provider key; the photos stay saved)'),
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/rooms/readings/{runId}',
    operationId: 'getRoomReadingFindings',
    summary: 'Walls, doors and windows, materials, confidence words and corrections (EC-008)',
    tags: ['Rooms'],
    security: member,
    request: { params: z.object({ runId: z.uuid() }) },
    responses: {
      200: ok('The findings; null details for a reading made before EC-008', findings),
      401: error('Signed out'),
      404: error('AI_RUN_NOT_FOUND'),
    },
  });
  registry.registerPath({
    method: 'patch',
    path: '/rooms/readings/{runId}',
    operationId: 'patchRoomReadingFindings',
    summary: "The person's own corrections to the findings (EC-008)",
    tags: ['Rooms'],
    security: member,
    request: { params: z.object({ runId: z.uuid() }), body: json(PatchRoomFindings) },
    responses: {
      200: ok('The findings with the corrections', findings),
      400: error('VALIDATION_FAILED (unknown material)'),
      401: error('Signed out'),
      404: error('AI_RUN_NOT_FOUND'),
      409: error('INVALID_STATE (the reading has not finished)'),
    },
  });
}
