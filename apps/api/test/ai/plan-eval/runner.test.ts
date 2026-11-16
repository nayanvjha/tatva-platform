import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  checkInterpretRunGate,
  checkRealRunGate,
  main,
  REAL_ADAPTERS,
  sd25AllowsModel,
  statusOf,
} from '../../../scripts/plan-eval';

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

describe('plan-eval runner gate for the interpret set (BF-111)', () => {
  let bf: string;
  beforeEach(() => {
    bf = mkdtempSync(join(tmpdir(), 'bf111-decisions-'));
  });
  afterEach(() => {
    rmSync(bf, { recursive: true, force: true });
  });
  const sd25 = (status: string) =>
    writeFileSync(join(bf, 'SD-25.md'), `# SD-25\n\n**Status: ${status}**\n\nBody.\n`);
  const approve = (run: string, provider = 'testprov') =>
    writeFileSync(
      join(bf, 'SPEND-2026-12-01-plan-eval-interpret.md'),
      [
        '# Approval for one real run of the interpret set',
        '- Founder\'s words: "Run the interpret set once."',
        `- Provider: ${provider}`,
        `- Run: ${run}`,
        '- Cases: 163',
        '- Cap: an amount the founder writes',
        '',
      ].join('\n'),
    );
  const gate = (run?: string) =>
    checkInterpretRunGate({
      provider: 'testprov',
      run,
      decisionsDir: dir,
      bfDecisionsDir: bf,
      setsDir: SETS,
    });

  it('refuses with nothing recorded and names SD-25, OD-02, OD-03, OD-08 and the approval', () => {
    const g = gate('r1');
    expect(g.ok).toBe(false);
    expect(!g.ok && g.missing).toEqual([
      'SD-25: no decisions/SD-25.md file',
      'OD-02: no decisions/OD-02-*.md file',
      'OD-03: no decisions/OD-03-*.md file',
      'OD-08: no decisions/OD-08-*.md file',
      'approval: no decisions/SPEND-<yyyy-mm-dd>-plan-eval-interpret.md approval file',
    ]);
    expect(g.cases).toBeGreaterThanOrEqual(150);
  });

  it('refuses while SD-25 is DECIDED as option C, even with everything else in place', () => {
    sd25('DECIDED (delegated, 16 Nov 2026): option C.');
    for (const id of ['OD-02', 'OD-03', 'OD-08']) decision(id, 'DECIDED');
    approve('r1');
    const g = gate('r1');
    expect(!g.ok && g.missing).toEqual([
      'SD-25: SD-25.md is DECIDED but not as option A or B (no real model in the MVP)',
    ]);
    expect(sd25AllowsModel(bf).ok).toBe(false);
  });

  it('refuses without a run id, or with an approval for another run', () => {
    sd25('DECIDED (founder, test): option A.');
    for (const id of ['OD-02', 'OD-03', 'OD-08']) decision(id, 'DECIDED');
    approve('r1');
    expect(!gate().ok && (gate() as { missing: string[] }).missing[0]).toContain('no --run');
    const other = gate('r2');
    expect(!other.ok && other.missing[0]).toContain('no approval file names the run r2');
    expect(gate('r1').ok).toBe(true);
  });

  it('main refuses a real interpret run with exit 1 and calls nothing even when the gate passes', () => {
    lines.length = 0;
    const cwd = resolve(__dirname, '../../..');
    const args = [
      '--set',
      'interpret',
      '--provider',
      'testprov',
      '--decisions',
      dir,
      '--bf-decisions',
      bf,
    ];
    expect(main([...args, '--run', 'r1'], out, cwd)).toBe(1);
    expect(lines.join('\n')).toContain('Refused');
    sd25('DECIDED (founder, test): option B.');
    for (const id of ['OD-02', 'OD-03', 'OD-08']) decision(id, 'DECIDED');
    approve('r1');
    lines.length = 0;
    expect(main([...args, '--run', 'r1'], out, cwd)).toBe(3);
    expect(lines.join('\n')).toContain('Nothing was called');
    lines.length = 0;
    expect(main(['--set', 'interpret', '--provider', 'fake'], out, cwd)).toBe(0);
    expect(lines.join('\n')).toContain('test/ai/plan-interpret-eval.test.ts');
  });

  it('refuses today against the real decisions folders (SD-25 is option C)', () => {
    const root = resolve(__dirname, '../../../../../../TATVA-DOCS/32-AI-DESIGN-STUDIO');
    const g = checkInterpretRunGate({
      provider: 'anthropic',
      run: 'bf-112-first',
      decisionsDir: join(root, 'IMPLEMENTATION-PROMPTS/decisions'),
      bfDecisionsDir: join(root, 'BEGINNER-FIRST-TRANSFORMATION/decisions'),
      setsDir: SETS,
    });
    expect(g.ok).toBe(false);
  });
});
