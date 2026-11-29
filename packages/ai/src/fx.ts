/**
 * G-24 (TD-22): the rupees per US dollar every adapter's `estimate()` uses, from the setting
 * `ai.fx.inr_per_usd` (seed 088, with its source and read date). The API and the worker set it from
 * settings before pricing a run (`setInrPerUsd`); until then the fixture below is used. The fixture
 * is the Year-1 Technology Budget v2.0 rate, an estimate, kept for tests and a cold start only.
 */
export const INR_PER_USD_FIXTURE = 95.71;

let current = INR_PER_USD_FIXTURE;

export function inrPerUsd(): number {
  return current;
}

/** Ignores anything that is not a sane rate (a missing or broken setting keeps the last good one). */
export function setInrPerUsd(rate: number | null | undefined): void {
  if (typeof rate === 'number' && Number.isFinite(rate) && rate >= 1 && rate <= 1000)
    current = rate;
}

/** The rate as the cost basis line says it. */
export function fxBasis(): string {
  return `${current} INR/USD`;
}
