// Tests for scripts/feature-switch-matrix.mjs (MVP-T43). Nothing here talks to a live API.
// Run: pnpm test:scripts (part of pnpm check)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  compare,
  DOC_PATH,
  loadMatrix,
  parseArgs,
  renderDoc,
  report,
  UsageError,
  validateMatrix,
} from './feature-switch-matrix.mjs';

const matrix = validateMatrix({
  status: 'proposed',
  prepared: '2026-12-09',
  basis: 'test',
  switches: [
    { id: 'a', title: 'A', area: 'X', own_switch: true, staging: 'on', production: 'on' },
    {
      id: 'b',
      title: 'B',
      area: 'X',
      own_switch: true,
      staging: 'on',
      production: 'off',
      reason: 'Out of scope.',
    },
    { id: 'c', title: 'C', area: 'X', own_switch: false, staging: 'off', production: 'on' },
  ],
});

describe('compare', () => {
  it('reports a switch that is on where the matrix says off, with the reason', () => {
    const r = compare(
      matrix,
      {
        a: { state: 'on', missing: [] },
        b: { state: 'on', missing: [] },
        c: { state: 'on', missing: [] },
      },
      'production',
    );
    assert.deepEqual(r.differences, [
      { id: 'b', intended: 'off', live: 'on', reason: 'Out of scope.' },
    ]);
    assert.match(report(r), /b: intended off, live on\. Out of scope\./);
  });

  it('counts not_set_up as on and lists it apart, never as a difference', () => {
    const r = compare(
      matrix,
      {
        a: { state: 'not_set_up', missing: ['ai_key'] },
        b: { state: 'off', missing: [] },
        c: { state: 'on', missing: [] },
      },
      'production',
    );
    assert.deepEqual(r.differences, []);
    assert.deepEqual(r.needsSetUp, [{ id: 'a', missing: ['ai_key'] }]);
  });

  it('reads the staging column for staging and names switches missing on either side', () => {
    const r = compare(
      matrix,
      { a: { state: 'on' }, c: { state: 'on' }, z: { state: 'on' } },
      'staging',
    );
    assert.deepEqual(
      r.differences.map((d) => d.id),
      ['c'],
    );
    assert.deepEqual(r.notInLive, ['b']);
    assert.deepEqual(r.notInMatrix, ['z']);
  });

  it('refuses an unknown environment or a live state it does not know', () => {
    assert.throws(() => compare(matrix, {}, 'local'), UsageError);
    assert.throws(() => compare(matrix, { a: { state: 'maybe' } }, 'staging'), /state maybe/);
  });
});

describe('validateMatrix', () => {
  it('refuses a repeated id or a state other than on and off', () => {
    const row = { id: 'a', staging: 'on', production: 'on' };
    assert.throws(() => validateMatrix({ switches: [row, row] }), /repeated/);
    assert.throws(
      () => validateMatrix({ switches: [{ ...row, production: 'not_set_up' }] }),
      /production/,
    );
  });
});

describe('parseArgs', () => {
  it('defaults staging to the staging host and needs --base for production', () => {
    assert.match(parseArgs(['check', 'staging']).base, /^https:\/\/edge-staging/);
    assert.throws(() => parseArgs(['check', 'production']), UsageError);
    assert.equal(
      parseArgs(['check', 'production', '--base', 'https://api.example.test']).base,
      'https://api.example.test',
    );
    assert.throws(
      () => parseArgs(['check', 'production', '--base', 'http://api.example.test']),
      UsageError,
    );
    assert.equal(
      parseArgs(['check', 'staging', '--base', 'http://localhost:3000/x']).base,
      'http://localhost:3000',
    );
    assert.throws(() => parseArgs(['check']), UsageError);
    assert.throws(() => parseArgs(['doc']), UsageError);
    assert.throws(() => parseArgs(['flip', 'community']), UsageError);
  });
});

describe('the committed matrix and doc', () => {
  it('docs/feature-switches.md is generated from docs/feature-switches.json', () => {
    assert.equal(readFileSync(DOC_PATH, 'utf8'), renderDoc(loadMatrix()));
  });
});
