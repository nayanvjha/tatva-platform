import { describe, expect, it } from 'vitest';
import { FAKE_FEATURES, GEMINI_FEATURES } from '@tatva/ai';
import type { RoomEvalCase } from '@tatva/contracts';
import { checkRoomEvalGate, main, type GateInput } from '../../scripts/room-eval';

/** ARD 12 (prompt 12 I.2, D-ARD-20): every refusal of the real-run gate, and the fake passing. */

const sampleCase: RoomEvalCase = {
  id: 'syn-a',
  kind: 'redesign',
  input: { source: 'synthetic', ref: 'synthetic:living_box:1' },
  room_type: 'living',
  brief: 'Warm.',
  preservation: 'strict',
  expected_keep: [],
};
const privateCase: RoomEvalCase = {
  ...sampleCase,
  id: 'team-a',
  input: { source: 'private', ref: 'k-1', sha256: 'a'.repeat(64), consent_ref: 'CONSENT-T-001' },
};

const real = (over: Partial<GateInput> = {}): GateInput => ({
  provider: 'gemini',
  real: true,
  confirmSpend: true,
  appEnv: 'staging',
  env: { GEMINI_API_KEY: 'set' },
  registered: ['anthropic', 'gemini'],
  features: GEMINI_FEATURES,
  cases: [sampleCase, sampleCase],
  maxCases: 2,
  estimatePerCasePaise: 500,
  monthSpendPaise: 30_923,
  envelopePaise: 1_500_000,
  ...over,
});

const reasons = (g: GateInput) => {
  const r = checkRoomEvalGate(g);
  return r.ok ? [] : r.reasons.join('\n');
};

describe('room eval real-run gate', () => {
  it('passes a real run when every condition holds', () => {
    const r = checkRoomEvalGate(real());
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.estimate_paise).toBe(1000);
  });

  it('refuses without the key (exit 1) and never prints a value', () => {
    const r = checkRoomEvalGate(real({ env: {} }));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe(1);
      expect(r.reasons.join()).toContain('Refused: GEMINI_API_KEY is not set');
    }
    expect(
      reasons(real({ env: { GEMINI_API_KEY: 'secret-value-123' }, appEnv: 'local' })),
    ).not.toContain('secret-value-123');
  });

  it('refuses production and local for a real provider', () => {
    expect(reasons(real({ appEnv: 'production' }))).toContain('staging only');
    expect(reasons(real({ appEnv: 'local' }))).toContain('staging only');
  });

  it('refuses without --confirm-spend or --real', () => {
    expect(reasons(real({ confirmSpend: false }))).toContain('--confirm-spend');
    expect(reasons(real({ real: false }))).toContain('--real');
  });

  it('refuses without a case cap', () => {
    expect(reasons(real({ maxCases: undefined }))).toContain('--max-cases');
  });

  it('refuses when the estimate passes the remaining monthly cap, or no cap is set', () => {
    expect(reasons(real({ monthSpendPaise: 1_499_500 }))).toContain('remaining monthly AI cap');
    expect(reasons(real({ envelopePaise: undefined }))).toContain('ai.envelope_paise_month');
  });

  it('refuses private team photos for a provider that trains on inputs', () => {
    const trains = { ...GEMINI_FEATURES, trains_on_inputs: true };
    expect(reasons(real({ features: trains, cases: [privateCase] }))).toContain('train on inputs');
    expect(checkRoomEvalGate(real({ features: trains, cases: [sampleCase] })).ok).toBe(true);
  });

  it('exit 3 when the provider has no registered adapter', () => {
    const r = checkRoomEvalGate(real({ registered: ['anthropic'] }));
    expect(r.ok ? 0 : r.code).toBe(3);
  });

  it('the fake passes locally and is refused on staging (D-EC-02)', () => {
    const fake = real({
      provider: 'fake',
      features: FAKE_FEATURES,
      real: false,
      confirmSpend: false,
    });
    expect(checkRoomEvalGate({ ...fake, appEnv: 'test' }).ok).toBe(true);
    expect(reasons({ ...fake, appEnv: 'staging' })).toContain('D-EC-02');
  });

  it('main: no key exits 1, a bad manifest exits 2, and nothing is called', async () => {
    const lines: string[] = [];
    const io = {
      out: (s: string) => lines.push(s),
      env: { APP_ENV: 'staging' },
      cwd: `${__dirname}/../..`,
    };
    expect(
      await main(['--provider', 'gemini', '--real', '--confirm-spend', '--max-cases', '2'], io),
    ).toBe(1);
    expect(lines.join('\n')).toContain('GEMINI_API_KEY is not set');
    expect(await main(['--manifest', 'package.json'], io)).toBe(2);
  });
});

describe('seed 068 (ARD 12)', () => {
  it('stores the same judge text and schema the harness sends, inactive, and no threshold', async () => {
    const { readFileSync } = await import('node:fs');
    const nodePath = await import('node:path');
    const join = (...parts: string[]) => nodePath.join(...parts);
    const { ROOM_CHECK_SYSTEM_J1 } = await import('@tatva/ai');
    const { ROOM_CHECK_JSON_SCHEMA } = await import('@tatva/contracts');
    const seed = readFileSync(
      join(__dirname, '../../../../packages/db/seeds/068_ard_quality_evaluation.sql'),
      'utf8',
    );
    const q = (s: string) => s.replace(/'/g, "''");
    expect(seed).toContain(`'${q(ROOM_CHECK_SYSTEM_J1)}'`);
    expect(seed).toContain(`'${q(JSON.stringify(ROOM_CHECK_JSON_SCHEMA))}'`);
    expect(seed).toMatch(/', false\)\nON CONFLICT/);
    expect(seed).not.toMatch(/—/);
    expect(seed).not.toMatch(/"enabled"\s*:\s*true/);
  });
});
