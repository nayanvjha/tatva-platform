import { type PartSpec, partBoxMm } from '@tatva/contracts';

/** AHS-P04.4 test helper: the pairs of parts whose boxes share volume (touching is fine). */
export function overlappingParts(spec: PartSpec): string[] {
  const boxes = spec.parts.map((p) => [p.id, partBoxMm(p)!] as const);
  const out: string[] = [];
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      const [ia, a] = boxes[i]!;
      const [ib, b] = boxes[j]!;
      if ([0, 1, 2].every((k) => a.min[k]! < b.max[k]! && b.min[k]! < a.max[k]!))
        out.push(`${ia} ${ib}`);
    }
  return out;
}
