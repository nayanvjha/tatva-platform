import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Ai3AcceptanceCaseResult, Ai3AcceptanceManifest } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import {
  ai3Main,
  loadAcceptanceManifest,
  mismatches,
  runAcceptance,
  runAcceptanceCase,
} from '../../scripts/room-eval';

/**
 * AI3-12: the frozen acceptance set (42/08 section 3, T1 to T7) on the fake adapter, with no database
 * and no key. Each runnable case goes through the real Tatva code path and every expected key is
 * compared; T5 stays blocked (no ceiling or lighting engine); reviewer criteria stay pending.
 */
const FILE = join(__dirname, 'eval/ai3-acceptance.json');
const TEXT = readFileSync(FILE, 'utf8');

describe('AI3-12 acceptance set', () => {
  it('the manifest holds T1 to T7 once each, synthetic inputs only, frozen on 2 Dec 2026', () => {
    const m = loadAcceptanceManifest(TEXT);
    expect(m.cases.map((c) => c.id)).toEqual(['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7']);
    expect(m.frozen_on).toBe('2026-12-02');
    expect(m.cases.find((c) => c.id === 'T5')!.engine).toBe('blocked');
    // No phone number, e-mail or person's name in any input.
    expect(TEXT).not.toMatch(/\+91\d{10}|@[a-z]+\.[a-z]/i);
    expect(TEXT).not.toMatch(/—/);
  });

  it('refuses a manifest without all seven or with a stray blocked reason', () => {
    const m = JSON.parse(TEXT) as Ai3AcceptanceManifest;
    expect(Ai3AcceptanceManifest.safeParse({ ...m, cases: m.cases.slice(1) }).success).toBe(false);
    const bad = { ...m, cases: m.cases.map((c) => ({ ...c, blocked_reason: 'x' })) };
    expect(Ai3AcceptanceManifest.safeParse(bad).success).toBe(false);
  });

  it('runs on the fake adapter: six pass, T5 blocked, five need the human panel', async () => {
    const s = await runAcceptance(TEXT);
    for (const r of s.results) Ai3AcceptanceCaseResult.parse(r);
    expect(s.results.map((r) => [r.id, r.verdict, r.mismatches])).toEqual([
      ['T1', 'pass', []],
      ['T2', 'pass', []],
      ['T3', 'pass', []],
      ['T4', 'pass', []],
      ['T5', 'blocked', []],
      ['T6', 'pass', []],
      ['T7', 'pass', []],
    ]);
    expect({ pass: s.pass, fail: s.fail, blocked: s.blocked, pending: s.pending_review }).toEqual({
      pass: 6,
      fail: 0,
      blocked: 1,
      pending: 5,
    });
    expect(s.manifest_sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('a wrong expectation fails the case and names the key (the runner is not a rubber stamp)', async () => {
    const m = loadAcceptanceManifest(TEXT);
    const t6 = m.cases.find((c) => c.id === 'T6')!;
    const r = await runAcceptanceCase({ ...t6, expected: { ...t6.expected, range: 'within' } });
    expect(r.verdict).toBe('fail');
    expect(r.mismatches).toEqual(['range']);
    const t7 = m.cases.find((c) => c.id === 'T7')!;
    const safe = await runAcceptanceCase({
      ...t7,
      input: { ...t7.input, claim_text: 'A floating shelf of books.' },
    });
    expect(safe.mismatches).toEqual(['safe_claim_blocked']);
    expect(mismatches({ a: 1, b: [1, 2] }, { a: 1, b: [2, 1] })).toEqual(['b']);
  });

  it('the CLI runs fake by default and refuses a real provider here', async () => {
    const lines: string[] = [];
    const io = { out: (s: string) => lines.push(s), cwd: join(__dirname, '../..') };
    expect(await ai3Main(['--set', 'ai3-acceptance'], io)).toBe(0);
    expect(lines.at(-1)).toMatch(/pass 6, fail 0, blocked 1, human review pending 5/);
    expect(await ai3Main(['--set', 'ai3-acceptance', '--provider', 'anthropic'], io)).toBe(1);
    expect(lines.at(-1)).toMatch(/refused/);
  });
});
