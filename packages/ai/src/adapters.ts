import { AiProviderError, FAKE_AI_ENVS, type AiProvider, type FlagEnv } from '@tatva/contracts';
import { AnthropicAdapter, ANTHROPIC_ADAPTER } from './anthropic';
import { FakeAdapter } from './fake';
import { GeminiAdapter, GEMINI_ADAPTER } from './gemini';
import { AiRegistry } from './registry';

/**
 * D-EC-02 (EC-003): the fake adapter answers with fixed results, so it exists only where automated
 * tests run (`local`, `test`). On staging and production no fake adapter is registered, and a
 * route that names it answers "not set up" instead of a made-up result. Real adapters read their
 * keys from the environment and register only when the key is set (EC-009a: Claude).
 */
export const FAKE_ADAPTER = 'fake';

/** Real adapters built so far (EC-009a: Claude; Wall Studio: Gemini images). Each runs only where its key is set. */
export const REAL_ADAPTERS: readonly string[] = [ANTHROPIC_ADAPTER, GEMINI_ADAPTER];

/** Provider keys from the environment (Railway variables). Only presence is ever reported. */
export interface AiKeys {
  ANTHROPIC_API_KEY?: string | undefined;
  /** Wall Studio: Gemini image edits (room_redesign, plan_render). */
  GEMINI_API_KEY?: string | undefined;
}

function realAdapterNames(keys: AiKeys): string[] {
  return [
    ...(keys.ANTHROPIC_API_KEY ? [ANTHROPIC_ADAPTER] : []),
    ...(keys.GEMINI_API_KEY ? [GEMINI_ADAPTER] : []),
  ];
}

/** Throws unless the fake adapter may run in `appEnv` (the guard behind every registry). */
export function assertFakeAllowed(appEnv: FlagEnv): void {
  if (!FAKE_AI_ENVS.has(appEnv)) {
    throw new AiProviderError('refused', `fake AI output is refused on ${appEnv} (D-EC-02)`);
  }
}

/** The adapters this environment may run. */
export function aiAdapters(appEnv: FlagEnv, keys: AiKeys = {}): AiProvider[] {
  const real: AiProvider[] = [
    ...(keys.ANTHROPIC_API_KEY ? [new AnthropicAdapter(keys.ANTHROPIC_API_KEY)] : []),
    ...(keys.GEMINI_API_KEY ? [new GeminiAdapter(keys.GEMINI_API_KEY)] : []),
  ];
  return FAKE_AI_ENVS.has(appEnv) ? [new FakeAdapter(), ...real] : real;
}

/** Names of the adapters `aiAdapters(appEnv)` returns, without building them. */
export function aiAdapterNames(appEnv: FlagEnv, keys: AiKeys = {}): string[] {
  const real = realAdapterNames(keys);
  return FAKE_AI_ENVS.has(appEnv) ? [FAKE_ADAPTER, ...real] : real;
}

/** The registry the API and the worker build: refuses a fake adapter outside local and test. */
export function createAiRegistry(
  appEnv: FlagEnv,
  keys: AiKeys = {},
  adapters = aiAdapters(appEnv, keys),
): AiRegistry {
  if (adapters.some((a) => a.name === FAKE_ADAPTER)) assertFakeAllowed(appEnv);
  return new AiRegistry(adapters);
}
