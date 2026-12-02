/**
 * AI3-10 method `beam.ss.udl@1` (TATVA-DOCS/27 doc 07 section 4.1; 42/05 section 3): the midspan
 * deflection of a simply supported span under a uniform load, delta = 5 w L^4 / (384 E I).
 * w in N/mm, L in mm, E in MPa (N/mm2), I in mm4; the answer is in mm. Moved out of the bench
 * sizing (`seatSpan`), which now calls it, so both give the same figures.
 */
export interface BeamSsUdlInput {
  w_n_per_mm: number;
  span_mm: number;
  e_mpa: number;
  i_mm4: number;
}

export function beamSsUdlDeflection(b: BeamSsUdlInput): number {
  return (5 * b.w_n_per_mm * b.span_mm ** 4) / (384 * b.e_mpa * b.i_mm4);
}
