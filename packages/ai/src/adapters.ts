import {
  AiProviderError,
  FAKE_AI_ENVS,
  type AiCapability,
  type AiProvider,
  type FlagEnv,
  type ProviderFeatures,
} from '@tatva/contracts';
import { AnthropicAdapter, ANTHROPIC_ADAPTER, ANTHROPIC_FEATURES } from './anthropic';
import { FakeAdapter, FAKE_FEATURES } from './fake';
import { FalAdapter, FAL_ADAPTER, FAL_FEATURES } from './fal';
import { GeminiAdapter, GEMINI_ADAPTER, GEMINI_FEATURES } from './gemini';
import { OpenAiImageAdapter, OPENAI_IMAGE_ADAPTER, OPENAI_IMAGE_FEATURES } from './openai-image';
import { AiRegistry, featuresAllow } from './registry';

/**
 * D-EC-02 (EC-003): the fake adapter answers with fixed results, so it exists only where automated
 * tests run (`local`, `test`). On staging and production no fake adapter is registered, and a
 * route that names it answers "not set up" instead of a made-up result. Real adapters read their
 * keys from the environment and register only when the key is set (EC-009a: Claude).
 */
export const FAKE_ADAPTER = 'fake';

/**
 * Real adapters built so far (EC-009a: Claude; Wall Studio: Gemini images; ARD 03B: OpenAI GPT Image
 * for mask edits and fal SAM 3 segmentation). Each runs only where its key is set.
 */
export const REAL_ADAPTERS: readonly string[] = [
  ANTHROPIC_ADAPTER,
  GEMINI_ADAPTER,
  OPENAI_IMAGE_ADAPTER,
  FAL_ADAPTER,
];

/** ARD 03B: every adapter's `features`, readable without building the adapter (flags, preflight). */
export const ADAPTER_FEATURES: Readonly<Record<string, ProviderFeatures>> = {
  [FAKE_ADAPTER]: FAKE_FEATURES,
  [ANTHROPIC_ADAPTER]: ANTHROPIC_FEATURES,
  [GEMINI_ADAPTER]: GEMINI_FEATURES,
  [OPENAI_IMAGE_ADAPTER]: OPENAI_IMAGE_FEATURES,
  [FAL_ADAPTER]: FAL_FEATURES,
};

/** Whether the named adapter may serve a capability under its data terms (registry rule, ARD 03B). */
export function adapterAllowedFor(name: string, capability: AiCapability): boolean {
  return featuresAllow(ADAPTER_FEATURES[name], capability);
}

/** Provider keys from the environment (Railway variables). Only presence is ever reported. */
export interface AiKeys {
  ANTHROPIC_API_KEY?: string | undefined;
  /** AI3-01: capabilities on native structured output (comma list or `all`; default none). */
  ANTHROPIC_NATIVE_SCHEMA?: string | undefined;
  /** Wall Studio: Gemini image edits (room_redesign, plan_render). */
  GEMINI_API_KEY?: string | undefined;
  /** ARD 03B: OpenAI GPT Image edits (`openai-image`: room_edit, image fallback). */
  OPENAI_API_KEY?: string | undefined;
  /** ARD 03B: fal SAM 3 segmentation (`fal`: room_segment). */
  FAL_KEY?: string | undefined;
}

function realAdapterNames(keys: AiKeys): string[] {
  return [
    ...(keys.ANTHROPIC_API_KEY ? [ANTHROPIC_ADAPTER] : []),
    ...(keys.GEMINI_API_KEY ? [GEMINI_ADAPTER] : []),
    ...(keys.OPENAI_API_KEY ? [OPENAI_IMAGE_ADAPTER] : []),
    ...(keys.FAL_KEY ? [FAL_ADAPTER] : []),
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
    ...(keys.ANTHROPIC_API_KEY
      ? [
          new AnthropicAdapter(keys.ANTHROPIC_API_KEY, fetch, {
            nativeSchema: keys.ANTHROPIC_NATIVE_SCHEMA,
          }),
        ]
      : []),
    ...(keys.GEMINI_API_KEY ? [new GeminiAdapter(keys.GEMINI_API_KEY)] : []),
    ...(keys.OPENAI_API_KEY ? [new OpenAiImageAdapter(keys.OPENAI_API_KEY)] : []),
    ...(keys.FAL_KEY ? [new FalAdapter(keys.FAL_KEY)] : []),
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
