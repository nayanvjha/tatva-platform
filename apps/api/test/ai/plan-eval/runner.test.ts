import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkRealRunGate, main, REAL_ADAPTERS, statusOf } from '../../../scripts/plan-eval';

/**
 * DS-043 sub-task 11: the on-demand runner refuses any provider other than the fake without the
 * OD-02 and OD-03 decision files marked DECIDED and a spend approval file, names what is missing,
 * and calls nothing even when the gate passes (no real adapter exists). Uses a temporary folder.
 */

const SETS = resolve(__dirname, '..', 'eval');
let dir: string;
const decision = (id: string, status: string) =>
  writeFileSync(
    join(dir, `${id}-test.md`),
    `# ${id}\n\n**Status:**\n\n${status}\n\n**Question:** x\n`,
  );
const spend = (body: string, date = '2026-11-08') =>
  writeFileSync(join(dir, `SPEND-${date}-plan-eval.md`), body);
const APPROVAL = [
  '# Spend approval for a Studio AI eval run',
  '- Founder\'s words: "Run the plan eval once on the test provider."',
  '- Provider: testprov',
  '- Cases: 317',
  '- Cap: an amount the founder writes',
  '',
].join('\n');

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ds043-decisions-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const lines: string[] = [];
const out = (s: string) => lines.push(s);

describe('plan-eval runner gate', () => {
  it('reads a status line, bold or plain', () => {
    expect(statusOf('**Status:**\n\nRECOMMENDED (not DECIDED)')).toBe('RECOMMENDED (not DECIDED)');
    expect(statusOf('Status: DECIDED on 9 Nov')).toBe('DECIDED on 9 Nov');
    expect(statusOf('no status here')).toBeNull();
  });

  it('refuses with nothing in the folder and names every missing file', () => {
    const g = checkRealRunGate({ provider: 'testprov', decisionsDir: dir, setsDir: SETS });
    expect(g.ok).toBe(false);
    expect(!g.ok && g.missing).toEqual([
      'OD-02: no decisions/OD-02-*.md file',
      'OD-03: no decisions/OD-03-*.md file',
      'spend approval: no decisions/SPEND-<yyyy-mm-dd>-plan-eval.md approval file',
    ]);
    expect(g.cases).toBeGreaterThanOrEqual(280);
  });

  it('refuses while a decision is only recommended', () => {
    decision('OD-02', 'DECIDED (founder, test)');
    decision('OD-03', 'RECOMMENDED (not DECIDED)');
    spend(APPROVAL);
    const g = checkRealRunGate({ provider: 'testprov', decisionsDir: dir, setsDir: SETS });
    expect(!g.ok && g.missing).toEqual(['OD-03: decisions/OD-03-test.md is not marked DECIDED']);
  });

  it('refuses without an approval, with one for another provider, or one with no cap', () => {
    decision('OD-02', 'DECIDED');
    decision('OD-03', 'DECIDED');
    expect(checkRealRunGate({ provider: 'testprov', decisionsDir: dir, setsDir: SETS }).ok).toBe(
      false,
    );
    spend(APPROVAL.replace('testprov', 'otherprov'));
    const other = checkRealRunGate({ provider: 'testprov', decisionsDir: dir, setsDir: SETS });
    expect(!other.ok && other.missing[0]).toContain('no approval file names the provider testprov');
    spend(APPROVAL.replace(/- Cap:.*\n/, ''), '2026-11-09');
    const nocap = checkRealRunGate({ provider: 'testprov', decisionsDir: dir, setsDir: SETS });
    expect(!nocap.ok && nocap.missing[0]).toContain('lacks the founder');
  });

  it('main exits 1 with the refusal, and calls nothing even when the gate passes', () => {
    lines.length = 0;
    expect(
      main(['--provider', 'testprov', '--decisions', dir], out, resolve(__dirname, '../../..')),
    ).toBe(1);
    expect(lines.join('\n')).toContain('Refused');
    decision('OD-02', 'DECIDED');
    decision('OD-03', 'DECIDED');
    spend(APPROVAL);
    lines.length = 0;
    expect(
      main(['--provider', 'testprov', '--decisions', dir], out, resolve(__dirname, '../../..')),
    ).toBe(3);
    expect(lines.join('\n')).toContain('Nothing was called');
    expect(REAL_ADAPTERS).toEqual([]);
  });

  it('the fake provider points at the CI test', () => {
    lines.length = 0;
    expect(main(['--provider', 'fake'], out, resolve(__dirname, '../../..'))).toBe(0);
    expect(lines.join('\n')).toContain('test/ai/plan-eval.test.ts');
  });

  it('refuses today against the real decisions folder (OD-02 and OD-03 are not DECIDED)', () => {
    const real = resolve(
      __dirname,
      '../../../../../../TATVA-DOCS/32-AI-DESIGN-STUDIO/IMPLEMENTATION-PROMPTS/decisions',
    );
    const g = checkRealRunGate({ provider: 'anthropic', decisionsDir: real, setsDir: SETS });
    expect(g.ok).toBe(false);
  });
});
