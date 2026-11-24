import { redesignInstruction } from '@tatva/contracts';

/** ARD 06: compiler version 1 is the hard-coded redesign instruction, byte for byte (D-ARD-11). */
export type V1Input = Parameters<typeof redesignInstruction>[0];

export function compileV1(input: V1Input): string {
  return redesignInstruction(input);
}
