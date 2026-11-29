import type { AiRegistry } from '@tatva/ai';
import { AiProviderError, type AiCapability, type AiProvider } from '@tatva/contracts';
import { AI_REGISTRY } from '../src/modules/ai/registry.token';
import type { Harness } from './harness';

/**
 * W0.05 AC-06: a route whose primary fails and whose fallback answers, on the fake adapter only.
 * Both legs name `fake` (the only adapter in test); the primary leg carries the model
 * `FAKE_DOWN_MODEL`, which the patched fake refuses as `unavailable`, and the fallback leg
 * `FAKE_FALLBACK_MODEL`, which it answers normally. No real provider is called.
 */
export const FAKE_DOWN_MODEL = 'fake-primary-down';
export const FAKE_FALLBACK_MODEL = 'fake-fallback-1';

const ops = ['generateText', 'analyseImage'] as const;

export async function useFallbackRoute(
  h: Harness,
  capability: AiCapability,
): Promise<() => Promise<void>> {
  const [row] = await h.db.sql<{ value: Record<string, unknown> }[]>`
    SELECT value FROM settings WHERE key = 'ai.routes'`;
  const before = typeof row!.value === 'string' ? JSON.parse(row!.value) : row!.value;
  const routes = {
    ...before,
    [capability]: {
      primary: 'fake',
      model_id: FAKE_DOWN_MODEL,
      fallback: 'fake',
      fallback_model_id: FAKE_FALLBACK_MODEL,
      region: 'local',
    },
  };
  await h.db
    .sql`UPDATE settings SET value = ${JSON.stringify(routes)}::jsonb WHERE key = 'ai.routes'`;

  const registry = h.app.get<AiRegistry>(AI_REGISTRY);
  const fake = (registry as unknown as { adapters: Map<string, AiProvider> }).adapters.get('fake')!;
  const saved = ops.map((op) => fake[op].bind(fake));
  ops.forEach((op, i) => {
    (fake as unknown as Record<string, unknown>)[op] = (req: { model_id: string }) =>
      req.model_id === FAKE_DOWN_MODEL
        ? Promise.reject(new AiProviderError('unavailable', 'fake_primary_down'))
        : saved[i]!(req as never);
  });

  return async () => {
    ops.forEach((op, i) => {
      (fake as unknown as Record<string, unknown>)[op] = saved[i];
    });
    await h.db
      .sql`UPDATE settings SET value = ${JSON.stringify(before)}::jsonb WHERE key = 'ai.routes'`;
  };
}

/** The ai_runs rows of a capability for a member, newest first. */
export async function runsOf(h: Harness, userId: string, capability: AiCapability) {
  return h.db.sql<
    {
      id: string;
      status: string;
      provider: string;
      model_id: string;
      answered_model: string | null;
    }[]
  >`SELECT id, status::text AS status, provider, model_id, answered_model FROM ai_runs
     WHERE user_id = ${userId} AND capability = ${capability}::ai_capability ORDER BY created_at DESC`;
}
