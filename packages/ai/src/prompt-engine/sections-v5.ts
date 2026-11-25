import type { GenerationSpec, RoomReadingV3 } from '@tatva/contracts';
import type { CompilerFragmentsV5 } from './fragments';
import { mentionsSacred, sacredFromReading } from './sacred';

const joinList = (xs: readonly string[]) =>
  xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;

/**
 * LIVE-02 (F-2): the compiler v5 `preservation` section. The mode's own rule, then the camera rule
 * (strict and flexible), then the sacred object rule: strict always keeps religious and devotional
 * objects; flexible and conceptual keep them too unless the member's own words mention one. When the
 * room reading saw a pooja unit, a wall niche or a sacred object, the rule names it.
 */
export function preservationV5(
  f: CompilerFragmentsV5,
  spec: GenerationSpec,
  reading: RoomReadingV3 | null,
): string {
  const mode = spec.preservation;
  const parts = [f[`preservation.${mode}`]];
  if (mode !== 'conceptual') parts.push(f['preservation.camera']);
  const asked = mode !== 'strict' && mentionsSacred(spec.prompt_text);
  parts.push(asked ? f['preservation.sacred.asked'] : f['preservation.sacred']);
  const named = sacredFromReading(reading);
  if (named.length)
    parts.push(f['preservation.sacred.named'].replace('{objects}', joinList(named)));
  return parts.join(' ');
}
