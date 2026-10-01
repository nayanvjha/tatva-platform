import { uuidV4 } from './uuid';

/**
 * Client-side Idempotency-Key holder (08 §1.12), ported from Rapidry
 * agent-app/src/services/idempotency.ts. One key per user action: a retry of the same action
 * reuses the key (so the server replays instead of creating twice); a new action, or an
 * explicit `release` after success, gets a new one. Unlike Rapidry, retries never mint a new
 * key inside an HTTP interceptor.
 */
export class IdempotencyKeys {
  private readonly keys = new Map<string, string>();

  /** The key for an action, created on first use. */
  keyFor(actionId: string): string {
    const id = actionId.trim();
    if (!id) throw new Error('actionId is required');
    let key = this.keys.get(id);
    if (!key) {
      key = uuidV4();
      this.keys.set(id, key);
    }
    return key;
  }

  /** Forget the key once the action succeeded (or was abandoned), so the next action is new. */
  release(actionId: string): void {
    this.keys.delete(actionId.trim());
  }
}
