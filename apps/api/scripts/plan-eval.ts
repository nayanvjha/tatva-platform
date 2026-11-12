import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * DS-043 on-demand Studio AI evaluation runner (sub-task 11, D-DS-227). `pnpm --filter @tatva/api
 * eval:plan -- --provider <name>`.
 *
 * It never calls a real provider unless both hold:
 * 1. decision files for OD-02 and OD-03 in `IMPLEMENTATION-PROMPTS/decisions/` say DECIDED (the
 *    first line after their status heading);
 * 2. a spend approval file `decisions/SPEND-<yyyy-mm-dd>-plan-eval.md` holds the founder's words,
 *    the provider, the case count and the cap (format in `docs/ai/plan-eval.md`).
 * Without them it names what is missing and exits 1. With them it still calls nothing today: no
 * real adapter exists in `packages/ai` (P2.5 and P2.6 not built), so it says so and exits 3. It
 * prints the case count and never asks for or spends money itself. The fake run is the CI test
 * `test/ai/plan-eval.test.ts`. Plain Node (type stripping): no workspace imports.
 */

export const SET_FILES = ['plan-brief-v2.json', 'plan-edit-v1.json', 'plan-injection-v1.json'];

export const SPEND_FILE = /^SPEND-(\d{4}-\d{2}-\d{2})-plan-eval\.md$/;

/** Providers with a real adapter in `packages/ai` (none on 8 Nov 2026). */
export const REAL_ADAPTERS: readonly string[] = [];

export interface Approval {
  file: string;
  date: string;
  founder_words: string;
  provider: string;
  cases: number;
  cap: string;
}

export type GateResult =
  | { ok: true; provider: string; approval: Approval; cases: number }
  | { ok: false; provider: string; missing: string[]; message: string; cases: number };

/** The text of the first non-empty line after a `Status:` heading (bold or plain). */
export function statusOf(markdown: string): string | null {
  const lines = markdown.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = /^\s*(?:\*\*)?Status:?(?:\*\*)?:?\s*(.*)$/i.exec(lines[i]!);
    if (!m) continue;
    const rest = m[1]!.replace(/\*\*/g, '').trim();
    if (rest) return rest;
    for (let j = i + 1; j < lines.length; j++) {
      const t = lines[j]!.replace(/\*\*/g, '').trim();
      if (t) return t;
    }
  }
  return null;
}

/** Whether a decision file for `id` (e.g. "OD-02") in `dir` is marked DECIDED. */
export function decided(dir: string, id: string): { file: string | null; decided: boolean } {
  if (!existsSync(dir)) return { file: null, decided: false };
  const file = readdirSync(dir).find((f) => f.startsWith(`${id}-`) && f.endsWith('.md'));
  if (!file) return { file: null, decided: false };
  const status = statusOf(readFileSync(join(dir, file), 'utf8'));
  return { file, decided: status !== null && /^DECIDED\b/.test(status) };
}

const field = (md: string, name: string) =>
  new RegExp(`^\\s*(?:[-*]\\s*)?(?:\\*\\*)?${name}:?(?:\\*\\*)?:?\\s*(.+)$`, 'im')
    .exec(md)?.[1]
    ?.trim() ?? '';

/** The latest spend approval for this provider, or why there is none. */
export function approval(dir: string, provider: string): Approval | string {
  if (!existsSync(dir)) return `no decisions folder at ${dir}`;
  const files = readdirSync(dir)
    .filter((f) => SPEND_FILE.test(f))
    .sort()
    .reverse();
  if (!files.length) return 'no decisions/SPEND-<yyyy-mm-dd>-plan-eval.md approval file';
  for (const file of files) {
    const md = readFileSync(join(dir, file), 'utf8');
    const a = {
      file,
      date: SPEND_FILE.exec(file)![1]!,
      founder_words: field(md, "Founder's words"),
      provider: field(md, 'Provider'),
      cases: Number(field(md, 'Cases')),
      cap: field(md, 'Cap'),
    };
    if (a.provider.toLowerCase() !== provider.toLowerCase()) continue;
    if (!a.founder_words || !Number.isInteger(a.cases) || a.cases <= 0 || !a.cap)
      return `${file} lacks the founder's words, the case count or the cap`;
    return a;
  }
  return `no approval file names the provider ${provider}`;
}

export function caseCount(setsDir: string): number {
  return SET_FILES.reduce((n, f) => {
    const p = join(setsDir, f);
    if (!existsSync(p)) return n;
    const s = JSON.parse(readFileSync(p, 'utf8')) as { cases: unknown[] };
    return n + s.cases.length;
  }, 0);
}

export function checkRealRunGate(opts: {
  provider: string;
  decisionsDir: string;
  setsDir: string;
}): GateResult {
  const cases = caseCount(opts.setsDir);
  const missing: string[] = [];
  for (const id of ['OD-02', 'OD-03']) {
    const d = decided(opts.decisionsDir, id);
    if (!d.file) missing.push(`${id}: no decisions/${id}-*.md file`);
    else if (!d.decided) missing.push(`${id}: decisions/${d.file} is not marked DECIDED`);
  }
  const a = approval(opts.decisionsDir, opts.provider);
  if (typeof a === 'string') missing.push(`spend approval: ${a}`);
  if (missing.length || typeof a === 'string') {
    return {
      ok: false,
      provider: opts.provider,
      cases,
      missing,
      message: `Refused: a real run of ${cases} cases on "${opts.provider}" needs\n- ${missing.join('\n- ')}`,
    };
  }
  return { ok: true, provider: opts.provider, approval: a, cases };
}

function arg(argv: readonly string[], name: string): string | undefined {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
}

/** Runs the runner; returns the exit code. Writes only to the given output functions. */
export function main(
  argv: readonly string[],
  out: (s: string) => void = (s) => process.stdout.write(`${s}\n`),
  cwd = process.cwd(),
): number {
  const provider = arg(argv, 'provider') ?? 'fake';
  const setsDir = resolve(cwd, arg(argv, 'sets') ?? 'test/ai/eval');
  const decisionsDir = resolve(
    cwd,
    arg(argv, 'decisions') ??
      process.env.PLAN_EVAL_DECISIONS ??
      '../../../TATVA-DOCS/32-AI-DESIGN-STUDIO/IMPLEMENTATION-PROMPTS/decisions',
  );
  const cases = caseCount(setsDir);
  out(`Studio AI eval sets: ${cases} cases in ${setsDir}`);
  if (provider === 'fake') {
    out(
      'The fake run is the CI test: pnpm --filter @tatva/api exec vitest run test/ai/plan-eval.test.ts test/ai/plan-eval',
    );
    return 0;
  }
  const gate = checkRealRunGate({ provider, decisionsDir, setsDir });
  if (!gate.ok) {
    out(gate.message);
    return 1;
  }
  out(
    `Gate passed: ${gate.approval.file} approves ${gate.approval.cases} cases on ${provider}, cap ${gate.approval.cap}.`,
  );
  if (!REAL_ADAPTERS.includes(provider)) {
    out(
      `No adapter for "${provider}" exists in packages/ai (P2.5 and P2.6 not built). Nothing was called.`,
    );
    return 3;
  }
  out('A real adapter run is not wired in DS-043. Nothing was called.');
  return 3;
}

if (process.argv[1]?.endsWith('plan-eval.ts')) process.exitCode = main(process.argv.slice(2));
