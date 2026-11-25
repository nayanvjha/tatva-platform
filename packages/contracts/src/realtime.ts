import { z } from './zod';

const isoInstant = z.iso.datetime({ offset: false });
const id = z.uuid();

/**
 * G-16 (0.149.0, D-G-06, API_PLAN section 5 `POST /realtime/tickets`): live canvas editing. The API
 * signs a short ticket bound to the member, the canvas and the access (edit or read); the realtime
 * service checks the signature and never reads sessions. Behind `features.canvas_realtime` (404
 * FEATURE_OFF); 503 SERVICE_UNAVAILABLE while no realtime service is configured.
 */
export const RealtimeTicketCreate = z.object({ document_id: id }).strict();
export type RealtimeTicketCreate = z.infer<typeof RealtimeTicketCreate>;
export const RealtimeAccess = z.enum(['edit', 'read']);
export type RealtimeAccess = z.infer<typeof RealtimeAccess>;
export const RealtimeTicket = z
  .object({
    ticket: z.string().min(20).max(2048),
    /** The service's WebSocket address (`wss://` when deployed). */
    url: z.string().min(1),
    access: RealtimeAccess,
    expires_at: isoInstant,
    /** Shown to others in presence: a first name, nothing else. */
    name: z.string(),
    fallback_after_seconds: z.number().int().min(1).max(120),
  })
  .strict();
export type RealtimeTicket = z.infer<typeof RealtimeTicket>;

/** `realtime` (seed 078): values set at build from a local measurement. */
export const RealtimeSetting = z
  .object({
    ticket_ttl_seconds: z.number().int().min(30).max(3600),
    idle_disconnect_seconds: z.number().int().min(30).max(86_400),
    max_message_bytes: z.number().int().min(16_384).max(8_388_608),
    max_connections_per_document: z.number().int().min(2).max(500),
    fallback_after_seconds: z.number().int().min(1).max(120),
  })
  .strict();
export type RealtimeSetting = z.infer<typeof RealtimeSetting>;

/** The ticket's signed payload (shared by the API, which signs, and the service, which checks). */
export const RealtimeTicketPayload = z
  .object({
    v: z.literal(1),
    u: id,
    d: id,
    a: RealtimeAccess,
    n: z.string().max(60),
    exp: z.number().int(),
  })
  .strict();
export type RealtimeTicketPayload = z.infer<typeof RealtimeTicketPayload>;

// Internal routes the realtime service calls (service token, never a member session).
export const RealtimeDocumentLoad = z
  .object({
    version: z.number().int().min(1),
    ydoc_state: z.string().nullable(),
    elements: z.array(z.record(z.string(), z.unknown())),
  })
  .strict();
export type RealtimeDocumentLoad = z.infer<typeof RealtimeDocumentLoad>;
export const RealtimeDocumentStore = z
  .object({
    user_id: id,
    base_version: z.number().int().min(1),
    ops: z.array(z.record(z.string(), z.unknown())).max(2000),
    ydoc_state: z.string().max(11_200_000),
  })
  .strict();
export type RealtimeDocumentStore = z.infer<typeof RealtimeDocumentStore>;
export const RealtimeDocumentStored = z
  .object({ version: z.number().int().min(1), merged: z.boolean() })
  .strict();
export type RealtimeDocumentStored = z.infer<typeof RealtimeDocumentStored>;
