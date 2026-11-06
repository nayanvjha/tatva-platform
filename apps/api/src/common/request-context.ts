import { AsyncLocalStorage } from 'node:async_hooks';

/** Per-request context: the correlation id travels into logs, errors and audit rows. */
export interface RequestContext {
  requestId: string;
  /**
   * TB-3 (D-TB-31): the extra message kinds this client says it can draw (`x-tatva-message-kinds`).
   * Absent means none: a `brief` message is then read as a plain text line.
   */
  messageKinds?: readonly string[];
  /**
   * TB-8 (D-TB-56): the design scene schema versions this client can read
   * (`x-tatva-scene-versions`). Absent means version 1 only: installed apps parse v1 strictly.
   */
  sceneVersions?: readonly number[];
}

const storage = new AsyncLocalStorage<RequestContext>();

export function runWithContext<T>(context: RequestContext, fn: () => T): T {
  return storage.run(context, fn);
}

export function currentRequestId(): string | undefined {
  return storage.getStore()?.requestId;
}

/** True only when this request's client listed `kind` in `x-tatva-message-kinds` (D-TB-31). */
export function clientDrawsKind(kind: string): boolean {
  return storage.getStore()?.messageKinds?.includes(kind) === true;
}

/** True only when this request's client listed 2 in `x-tatva-scene-versions` (D-TB-56). */
export function clientAcceptsSceneV2(): boolean {
  return storage.getStore()?.sceneVersions?.includes(2) === true;
}
