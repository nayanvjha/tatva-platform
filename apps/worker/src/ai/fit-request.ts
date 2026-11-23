import {
  AiProviderError,
  type ImageEditRequest,
  type ImageOptions,
  type ProviderFeatures,
} from '@tatva/contracts';

/**
 * ARD 03B (D-ARD-08, E2): fits an image request to what the adapter can do, before every provider
 * call. Nothing changes silently: every change adds a machine note, and J-30 writes the notes to
 * `ai_run_events.detail` and `ai_runs.output.notes`.
 *
 * | Field             | Adapter feature          | Behaviour                                  | Note                          |
 * | `mask`            | `mask = 'none'`          | drop (the instruction describes the region; the composite step, D-ARD-10, keeps the outside) | `mask_described` |
 * | `mask`            | `mask = 'guidance'`      | send                                       | `mask_guidance`               |
 * | `seed`            | `seed = false`           | drop                                       | `seed_unsupported`            |
 * | `images.length`   | above `max_refs + 1`     | refuse: `bad_request` (`PROVIDER_BAD_REQUEST`) | `too_many_images`         |
 * | `output.aspect`   | not in `aspects`         | nearest supported ratio                    | `aspect_degraded:<from>:<to>` |
 * | `output.long_edge`| above `max_long_edge`    | clamp                                      | `long_edge_clamped:<to>`      |
 * | `options.*`       | not in `options`         | drop                                       | `option_ignored:<name>`       |
 * | `concepts`        | above `n_per_call`       | unchanged; the adapter loops calls         | none                          |
 * | any member image  | `trains_on_inputs = true`| refuse: `refused provider_terms` (`NO_ADAPTER`) | `provider_terms`         |
 *
 * Adapters still defend themselves: one that receives a field it cannot honour throws
 * `AiProviderError('bad_request', '<field>_unsupported')`.
 */
export interface FittedRequest {
  req: ImageEditRequest;
  notes: string[];
}

/** Thrown before a call; `notes` carries the code J-30 records in the event detail. */
export class FitRefusal extends AiProviderError {
  constructor(
    kind: 'bad_request' | 'refused',
    readonly note: 'too_many_images' | 'provider_terms',
  ) {
    super(kind, note);
  }
}

function ratio(aspect: string): number | null {
  const m = /^(\d+):(\d+)$/.exec(aspect);
  return m ? Number(m[1]) / Number(m[2]) : null;
}

/** The supported aspect nearest to `wanted` (or to the base image when `wanted` is `auto`). */
export function nearestAspect(
  wanted: string,
  supported: string[],
  base: { width: number; height: number },
): string {
  const target = ratio(wanted) ?? base.width / base.height;
  const numeric = supported.filter((a) => ratio(a) !== null);
  if (numeric.length === 0) return 'auto';
  return numeric.reduce((best, a) =>
    Math.abs(Math.log(target / ratio(a)!)) < Math.abs(Math.log(target / ratio(best)!)) ? a : best,
  );
}

export function fitImageRequest(req: ImageEditRequest, features: ProviderFeatures): FittedRequest {
  const notes: string[] = [];
  // Member images are everything except catalogue products (photos, versions, references, guides, masks).
  const member = req.images.some((i) => i.role !== 'product') || req.mask !== undefined;
  if (features.trains_on_inputs && member) throw new FitRefusal('refused', 'provider_terms');
  if (req.images.length > features.max_refs + 1)
    throw new FitRefusal('bad_request', 'too_many_images');

  let out: ImageEditRequest = { ...req };
  if (req.mask) {
    if (features.mask === 'none') {
      const { mask: _dropped, ...rest } = out;
      out = rest;
      notes.push('mask_described');
    } else if (features.mask === 'guidance') {
      notes.push('mask_guidance');
    }
  }
  if (req.seed !== undefined && !features.seed) {
    const { seed: _dropped, ...rest } = out;
    out = rest;
    notes.push('seed_unsupported');
  }
  if (req.output) {
    const output = { ...req.output };
    if (output.aspect && !features.aspects.includes(output.aspect)) {
      const to = nearestAspect(output.aspect, features.aspects, req.images[0]!);
      notes.push(`aspect_degraded:${output.aspect}:${to}`);
      if (to === 'auto' && !features.aspects.includes('auto')) delete output.aspect;
      else output.aspect = to as typeof output.aspect;
    }
    if (
      output.long_edge &&
      features.max_long_edge > 0 &&
      output.long_edge > features.max_long_edge
    ) {
      output.long_edge = features.max_long_edge;
      notes.push(`long_edge_clamped:${features.max_long_edge}`);
    }
    out = { ...out, output };
  }
  if (req.options) {
    const used = new Set(features.options ?? []);
    const kept: ImageOptions = {};
    for (const [name, value] of Object.entries(req.options) as [keyof ImageOptions, string][]) {
      if (value === undefined) continue;
      if (used.has(name)) (kept as Record<string, string>)[name] = value;
      else notes.push(`option_ignored:${name}`);
    }
    const { options: _dropped, ...rest } = out;
    out = Object.keys(kept).length > 0 ? { ...rest, options: kept } : rest;
  }
  return { req: out, notes };
}
