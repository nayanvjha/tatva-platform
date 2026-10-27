// Tests for scripts/ideas-related-score.mjs (MB-5-T14). Pure arithmetic on fixtures; no network.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { cohensKappa, ndcgAt, parseCsv, precisionAt, score } from './ideas-related-score.mjs';

describe('related rating scores', () => {
  it('precision counts relevant results in the top k over k', () => {
    assert.equal(precisionAt([true, false, true, true, false], 5), 0.6);
    assert.equal(precisionAt([true, true], 5), 0.4);
  });
  it('nDCG is 1 for an ideal order and lower otherwise', () => {
    assert.equal(ndcgAt([2, 1, 0], 3), 1);
    assert.ok(ndcgAt([0, 1, 2], 3) < 1);
    assert.equal(ndcgAt([0, 0, 0], 3), 0);
  });
  it('kappa is 1 for full agreement and 0 for chance-level agreement', () => {
    assert.equal(cohensKappa([0, 1, 2, 2], [0, 1, 2, 2]), 1);
    assert.equal(Math.round(cohensKappa([0, 0, 1, 1], [0, 1, 0, 1]) * 1000) / 1000, 0);
  });
  it('scores a small round end to end', () => {
    const pairs = parseCsv('seed_id,related_id,tier,rank\ns1,a,0,1\ns1,b,1,2\ns2,c,0,1\ns2,d,3,2');
    const A = parseCsv('seed_id,related_id,score\ns1,a,2\ns1,b,1\ns2,c,0\ns2,d,2');
    const B = parseCsv('seed_id,related_id,score\ns1,a,2\ns1,b,0\ns2,c,0\ns2,d,2');
    const r = score(pairs, A, B);
    assert.equal(r.seeds, 2);
    assert.equal(r.pairs, 4);
    assert.equal(r.agreement_exact, 0.75);
    assert.equal(r.agreement_within_one, 1);
    assert.deepEqual(r.per_tier_precision, { 0: 0.5, 1: 0, 3: 1 });
  });
  it('refuses a missing score', () => {
    const pairs = parseCsv('seed_id,related_id,tier,rank\ns1,a,0,1');
    assert.throws(() => score(pairs, [], []), /missing or invalid/);
  });
});
