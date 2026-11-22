import {
  RedesignProducts,
  RoomRedesign,
  type CreateRoomRedesign,
  type ReviseRoomRedesign,
} from '@tatva/contracts';
import { memberFetch } from '@/lib/member-api';

/**
 * Wall Studio: the browser side of the room redesign routes (`/rooms/redesigns`, EC-009 and EC-010)
 * with the web session cookie and the CSRF value on writes, as the web AI helpers. An
 * Idempotency-Key goes with each create, so a double click makes one run.
 */
type Fetcher = typeof fetch;

const key = () => ({ 'Idempotency-Key': crypto.randomUUID() });

export const createRedesign = (body: CreateRoomRedesign, f?: Fetcher) =>
  memberFetch('/rooms/redesigns', RoomRedesign, { method: 'POST', body, headers: key() }, f);

export const readRedesign = (runId: string, f?: Fetcher) =>
  memberFetch(`/rooms/redesigns/${encodeURIComponent(runId)}`, RoomRedesign, {}, f);

export const reviseRedesign = (runId: string, body: ReviseRoomRedesign, f?: Fetcher) =>
  memberFetch(
    `/rooms/redesigns/${encodeURIComponent(runId)}/revise`,
    RoomRedesign,
    { method: 'POST', body, headers: key() },
    f,
  );

export const saveRedesign = (runId: string, fileId: string, f?: Fetcher) =>
  memberFetch(
    `/rooms/redesigns/${encodeURIComponent(runId)}/save`,
    RoomRedesign,
    { method: 'POST', body: { file_id: fileId } },
    f,
  );

export const readRedesignProducts = (runId: string, f?: Fetcher) =>
  memberFetch(`/rooms/redesigns/${encodeURIComponent(runId)}/products`, RedesignProducts, {}, f);
