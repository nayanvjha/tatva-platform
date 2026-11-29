import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { benchmarkAnswers } from '../benchmark-home';
import expected from './benchmark-home.expected.json';

/**
 * Scenario 2 W1.02 (AC-01): the benchmark home's known answers. Every rule finding (rule id,
 * severity and the elements it names) and every room's net floor area must equal
 * `benchmark-home.expected.json` exactly. A change to the plan rules that moves an answer fails
 * here and must be reviewed, then the file rewritten on purpose with
 * `UPDATE_BENCHMARK=1 pnpm --filter @tatva/design test -- benchmark-home-expected`.
 */
describe('benchmark home expected outcomes (W1.02, AC-01)', () => {
  it('rule findings and room areas equal the expected-outcomes file exactly', () => {
    const got = benchmarkAnswers();
    if (process.env.UPDATE_BENCHMARK === '1')
      writeFileSync(
        join(__dirname, 'benchmark-home.expected.json'),
        `${JSON.stringify(got, null, 2)}\n`,
      );
    else expect(got).toEqual(expected);
  });

  it('gives the same answers on a second run (AC-07: code scores are repeatable)', () => {
    expect(benchmarkAnswers()).toEqual(benchmarkAnswers());
  });
});
