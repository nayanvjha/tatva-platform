/** Web AI helpers: addresses on the public host. Private pages, never indexed. */
export const AI_HUB_PATH = '/studio/ai';
export const AI_ROOM_PATH = '/studio/ai/room';
export const AI_NEW_BRIEF_PATH = '/studio/ai/brief/new';
export const aiReadingPath = (runId: string) => `${AI_ROOM_PATH}/${encodeURIComponent(runId)}`;
export const aiBriefPath = (runId: string) => `/studio/ai/brief/${encodeURIComponent(runId)}`;
export const aiMoodboardPath = (runId: string) =>
  `/studio/ai/moodboard/${encodeURIComponent(runId)}`;
/** A brief that starts from a room reading: the room and what must stay come from it. */
export const newBriefFromReading = (analysisRunId: string) =>
  `${AI_NEW_BRIEF_PATH}?from=${encodeURIComponent(analysisRunId)}`;

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A route id from the address, or null when it is not a uuid (the page then 404s). */
export function routeId(raw: string | string[] | undefined): string | null {
  const v = Array.isArray(raw) ? raw[0] : raw;
  return v && UUID_RE.test(v) ? v : null;
}
