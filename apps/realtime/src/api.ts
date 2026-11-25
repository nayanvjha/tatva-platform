import { signToken } from './token.js';

/** An element row as the API sends it (the G-13 `CanvasElement`). */
export type ApiElement = Record<string, unknown> & { id: string };

/** What the service needs from the API: load a canvas, save its changes. Nothing else. */
export interface ApiPort {
  load(
    documentId: string,
  ): Promise<{ version: number; ydoc_state: string | null; elements: ApiElement[] }>;
  store(
    documentId: string,
    body: { user_id: string; base_version: number; ops: unknown[]; ydoc_state: string },
  ): Promise<{ version: number; merged: boolean }>;
}

export class ApiError extends Error {
  constructor(readonly status: number) {
    super(`api ${status}`);
    this.name = 'ApiError';
  }
}

/** The internal routes over HTTP, with a 60-second service token per call. */
export function httpApi(baseUrl: string, secret: string, fetcher: typeof fetch = fetch): ApiPort {
  const auth = () =>
    `Realtime ${signToken(secret, { v: 1, s: 'realtime', exp: Math.floor(Date.now() / 1000) + 60 })}`;
  const call = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
    const res = await fetcher(`${baseUrl.replace(/\/+$/, '')}/api/v1${path}`, {
      ...init,
      headers: {
        authorization: auth(),
        'content-type': 'application/json',
        ...(init.headers ?? {}),
      },
    });
    if (!res.ok) throw new ApiError(res.status);
    return (await res.json()) as T;
  };
  return {
    load: (id) => call(`/internal/realtime/canvas/${encodeURIComponent(id)}`),
    store: (id, body) =>
      call(`/internal/realtime/canvas/${encodeURIComponent(id)}`, {
        method: 'POST',
        body: JSON.stringify(body),
      }),
  };
}
