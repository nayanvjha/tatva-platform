import { AiProviderError, FAKE_AI_ENVS, type AiProvider, type FlagEnv } from '@tatva/contracts';
import { FakeAdapter } from './fake';
import { AiRegistry } from './registry';

/**
 * D-EC-02 (EC-003): the fake adapter answers with fixed results, so it exists only where automated
 * tests run (`local`, `test`). On staging and production no fake adapter is registered, and a
 * route that names it answers "not set up" instead of a made-up result. Real adapters (Gemini,
 * OpenAI) arrive with Prompts 008 and 009 and read their keys from the environment.
 */
export const FAKE_ADAPTER = 'fake';

/** Real adapters built so far; none until Prompt 008. */
export const REAL_ADAPTERS: readonly string[] = [];

/** Throws unless the fake adapter may run in `appEnv` (the guard behind every registry). */
export function assertFakeAllowed(appEnv: FlagEnv): void {
  if (!FAKE_AI_ENVS.has(appEnv)) {
    throw new AiProviderError('refused', `fake AI output is refused on ${appEnv} (D-EC-02)`);
  }
}

/** The adapters this environment may run. */
export function aiAdapters(appEnv: FlagEnv): AiProvider[] {
  return FAKE_AI_ENVS.has(appEnv) ? [new FakeAdapter()] : [];
}

/** Names of the adapters `aiAdapters(appEnv)` returns, without building them. */
export function aiAdapterNames(appEnv: FlagEnv): string[] {
  return FAKE_AI_ENVS.has(appEnv) ? [FAKE_ADAPTER, ...REAL_ADAPTERS] : [...REAL_ADAPTERS];
}

/** The registry the API and the worker build: refuses a fake adapter outside local and test. */
export function createAiRegistry(appEnv: FlagEnv, adapters = aiAdapters(appEnv)): AiRegistry {
  if (adapters.some((a) => a.name === FAKE_ADAPTER)) assertFakeAllowed(appEnv);
  return new AiRegistry(adapters);
}
