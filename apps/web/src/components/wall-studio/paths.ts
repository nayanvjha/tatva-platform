/** Wall Studio: addresses on the public host. Private member pages, never indexed. */
export const WALL_PATH = '/studio/wall';
export const WALL_START_PATH = '/studio/wall/start';
export const wallDesignPath = (setId: string) => `/studio/wall/design/${encodeURIComponent(setId)}`;
export const wallResultPath = (runId: string) => `/studio/wall/result/${encodeURIComponent(runId)}`;
/** A Tatva-owned sample wall photo, served from `public/wall-samples`. */
export const wallSampleSrc = (file: string) => `/wall-samples/${file}`;
/**
 * A member's image through the API (`GET /files/{id}`), which answers with a redirect to a
 * short-lived signed link on the storage host (`IMAGE_ORIGINS` in the CSP).
 */
export const fileSrc = (fileId: string, variant: 'display' | 'thumb' = 'display') =>
  `/api/v1/files/${encodeURIComponent(fileId)}?variant=${variant}`;
