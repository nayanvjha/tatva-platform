import { createHash } from 'node:crypto';
import type { AiImageInput, ImageEditRequest, ImageGenerateRequest } from '@tatva/contracts';
import type { FetchLike } from '../http';
import type { GuideImage } from './guide-image';

/**
 * IE-M5 step 2: the geometry-guided image request, behind an off switch.
 *
 * The switch is an environment flag, `TATVA_IE_GUIDED_IMAGE=on`, read only by the IE-M5 arm runner.
 * It is off unless set, works only when `APP_ENV` is `local`, `test` or `staging` (an allow-list:
 * unset or unknown keeps it off), and is refused outright when `APP_ENV` is `production`. Nothing in
 * the API, the worker, the web or the phone app calls this module: it is not member-facing, and
 * adding it to a member route needs its own prompt, the founder's step 4 decision and a stored
 * switch.
 *
 * How the guide reaches the model. Both image adapters drop an input with the role `guide` (neither
 * vendor documents one), and the OpenAI generations call drops every reference. The one path that
 * carries a picture on both adapters is an image edit with the drawing as the `base` image, under
 * the `plan_render` capability (seed 034's p1 already says "keep every wall, door, window and the
 * camera position"). So the guided request is `editImage` with the drawing as `base`; the runner
 * treats a `guide_dropped` or `reference_dropped` note as "guide not delivered", never as a score.
 */
export const IE_GUIDED_IMAGE_FLAG = 'TATVA_IE_GUIDED_IMAGE';

export type GuidedSwitch =
  | { on: true }
  | { on: false; reason: 'switch_off' | 'production_refused' | 'environment_not_allowed' };

/** The only environments the switch can be on in (staging, plus local and test for the fake). */
export const GUIDED_IMAGE_ENVIRONMENTS: readonly string[] = ['local', 'test', 'staging'];

/** The switch state for an environment (pass `process.env`). Off unless the flag is exactly `on`. */
export function guidedImageSwitch(env: Readonly<Record<string, string | undefined>>): GuidedSwitch {
  const appEnv = (env.APP_ENV ?? '').toLowerCase();
  if (appEnv === 'production') return { on: false, reason: 'production_refused' };
  if (env[IE_GUIDED_IMAGE_FLAG] !== 'on') return { on: false, reason: 'switch_off' };
  if (!GUIDED_IMAGE_ENVIRONMENTS.includes(appEnv))
    return { on: false, reason: 'environment_not_allowed' };
  return { on: true };
}

/** The words added to an arm's instruction when the guide image goes with it. */
export const GUIDE_INSTRUCTION =
  'The input image is a line drawing of this room made from the plan, seen from the camera. ' +
  'Turn it into a realistic photograph of the furnished room. Keep every wall, wall corner, ' +
  'door and window exactly where the drawing puts them, and keep the camera position, height ' +
  'and direction. Do not add, remove or move any wall, door or window. Do not draw the lines ' +
  'themselves, and add no text or labels.';

/** Fixed file id for guide inputs (not a stored file: the bytes are served from memory). */
export const GUIDE_FILE_ID = '00000000-0000-4000-8000-0000000000e5';
/** The https origin the runner serves guide bytes from (never resolved on the network). */
export const GUIDE_INPUT_ORIGIN = 'https://ie-m5-guide.invalid';

export function guideInput(guide: GuideImage): AiImageInput {
  return {
    file_id: GUIDE_FILE_ID,
    url: `${GUIDE_INPUT_ORIGIN}/${guide.sha256}.png`,
    mime: 'image/png',
    width: guide.width,
    height: guide.height,
    sha256: guide.sha256,
    role: 'base',
  };
}

export const GUIDED_PROMPT_VERSION = 'ie-m5.guided.v1';
export const UNGUIDED_PROMPT_VERSION = 'ie-m5.unguided.v1';

export type ArmCall =
  { op: 'generateImage'; req: ImageGenerateRequest } | { op: 'editImage'; req: ImageEditRequest };

/** The unguided request of arms A, B and C: text to image at the guide's aspect. */
export function unguidedRequest(input: {
  model_id: string;
  instruction: string;
  aspect: GuideImage['aspect'];
  long_edge: number;
}): ArmCall {
  return {
    op: 'generateImage',
    req: {
      capability: 'image_generate',
      model_id: input.model_id,
      prompt_version: UNGUIDED_PROMPT_VERSION,
      instruction: input.instruction,
      concepts: 1,
      output: { aspect: input.aspect, long_edge: input.long_edge, format: 'png' },
    },
  };
}

/**
 * The guided request of arms E and F: the drawing as the base of an image edit, with the arm's words
 * and `GUIDE_INSTRUCTION`. Throws `guided_image_off` unless the switch is on.
 */
export function guidedRequest(
  sw: GuidedSwitch,
  input: { model_id: string; instruction: string; guide: GuideImage; long_edge: number },
): ArmCall {
  if (!sw.on) throw new Error(`guided_image_off:${sw.reason}`);
  return {
    op: 'editImage',
    req: {
      capability: 'plan_render',
      model_id: input.model_id,
      prompt_version: GUIDED_PROMPT_VERSION,
      instruction: `${input.instruction}\n${GUIDE_INSTRUCTION}`.slice(0, 4000),
      images: [guideInput(input.guide)],
      concepts: 1,
      output: { aspect: input.guide.aspect, long_edge: input.long_edge, format: 'png' },
    },
  };
}

/**
 * A fetch for an adapter that serves guide bytes from memory at `GUIDE_INPUT_ORIGIN` and sends
 * everything else to `inner` (the real `fetch`). The adapter's own input rules (https only, size
 * cap, no redirects) still apply to the guide.
 */
export function guideFetch(guides: ReadonlyMap<string, Uint8Array>, inner: FetchLike): FetchLike {
  return (url, init) => {
    if (url.startsWith(`${GUIDE_INPUT_ORIGIN}/`)) {
      const sha = url.slice(GUIDE_INPUT_ORIGIN.length + 1).replace(/\.png$/, '');
      const bytes = guides.get(sha);
      if (!bytes) return Promise.resolve(new Response(null, { status: 404 }));
      // The served bytes must be what the request names.
      if (createHash('sha256').update(bytes).digest('hex') !== sha)
        return Promise.resolve(new Response(null, { status: 409 }));
      return Promise.resolve(
        new Response(Buffer.from(bytes), { status: 200, headers: { 'content-type': 'image/png' } }),
      );
    }
    return inner(url, init);
  };
}
