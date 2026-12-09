#!/usr/bin/env node
// MVP-T43: the intended feature switch matrix (docs/feature-switches.json) against a live API.
// Read-only: it only reads GET /api/v1/app/features and never changes a switch.
//
//   node scripts/feature-switch-matrix.mjs check staging
//   node scripts/feature-switch-matrix.mjs check production --base https://<api host>
//   node scripts/feature-switch-matrix.mjs doc --write     (regenerate docs/feature-switches.md)
//   node scripts/feature-switch-matrix.mjs doc --check     (fail when the doc is out of date)
//
// `check` prints every switch whose live state differs from the intended state for that
// environment, then the switches that are on but wait on something outside the code (a key or a
// rate source). It exits 1 when there is a difference, 0 when there is none.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { STAGING_HOST } from './staging-act.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const MATRIX_PATH = join(ROOT, 'docs', 'feature-switches.json');
export const DOC_PATH = join(ROOT, 'docs', 'feature-switches.md');
export const ENVS = ['staging', 'production'];
const STATES = new Set(['on', 'off', 'not_set_up']);

export class UsageError extends Error {}

/** `https://host` from a host or a URL; plain http only for a local API. */
export function origin(value) {
  let u;
  try {
    u = new URL(/^https?:\/\//.test(value) ? value : `https://${value}`);
  } catch {
    throw new UsageError(`not a URL: ${value}`);
  }
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  if (u.protocol !== 'https:' && !local) throw new UsageError(`use https: ${value}`);
  return u.origin;
}

export function loadMatrix(path = MATRIX_PATH) {
  return validateMatrix(JSON.parse(readFileSync(path, 'utf8')));
}

/** The matrix shape: one row per switch, each env `on` or `off`, ids unique. */
export function validateMatrix(m) {
  if (!m || !Array.isArray(m.switches)) throw new Error('matrix: switches missing');
  const seen = new Set();
  for (const s of m.switches) {
    if (typeof s.id !== 'string' || seen.has(s.id))
      throw new Error(`matrix: bad or repeated id ${s.id}`);
    seen.add(s.id);
    for (const env of ENVS) {
      if (s[env] !== 'on' && s[env] !== 'off')
        throw new Error(`matrix: ${s.id} ${env} is ${s[env]}`);
    }
  }
  return m;
}

/**
 * Compares the live `flags` map ({ id: { state, missing } }) with the intended states for `env`.
 * A live `not_set_up` counts as on (the switch is on; something outside the code is missing) and is
 * listed apart, never as a difference.
 */
export function compare(matrix, live, env) {
  if (!ENVS.includes(env)) throw new UsageError(`unknown environment ${env}`);
  const differences = [];
  const needsSetUp = [];
  const notInLive = [];
  for (const s of matrix.switches) {
    const flag = live[s.id];
    if (!flag) {
      notInLive.push(s.id);
      continue;
    }
    if (!STATES.has(flag.state)) throw new Error(`live: ${s.id} has state ${flag.state}`);
    const actual = flag.state === 'off' ? 'off' : 'on';
    if (actual !== s[env]) {
      differences.push({ id: s.id, intended: s[env], live: flag.state, reason: s.reason ?? null });
    } else if (flag.state === 'not_set_up') {
      needsSetUp.push({ id: s.id, missing: flag.missing ?? [] });
    }
  }
  const known = new Set(matrix.switches.map((s) => s.id));
  const notInMatrix = Object.keys(live).filter((id) => !known.has(id));
  return { env, differences, needsSetUp, notInLive, notInMatrix };
}

export function report(r) {
  const lines = [
    `Feature switches, ${r.env}: ${r.differences.length} differ from the intended matrix.`,
  ];
  for (const d of r.differences) {
    lines.push(
      `  ${d.id}: intended ${d.intended}, live ${d.live}${d.reason ? `. ${d.reason}` : ''}`,
    );
  }
  if (r.needsSetUp.length > 0) {
    lines.push(`On but waiting on something outside the code: ${r.needsSetUp.length}.`);
    for (const n of r.needsSetUp)
      lines.push(`  ${n.id}: needs ${n.missing.join(', ') || 'set-up'}`);
  }
  if (r.notInLive.length > 0)
    lines.push(`In the matrix, not served live: ${r.notInLive.join(', ')}`);
  if (r.notInMatrix.length > 0)
    lines.push(`Served live, not in the matrix: ${r.notInMatrix.join(', ')}`);
  return lines.join('\n');
}

const cell = (v) => String(v ?? '').replace(/\|/g, '\\|');

/** docs/feature-switches.md, written only from the matrix so the two never disagree. */
export function renderDoc(m) {
  const count = (env, state) => m.switches.filter((s) => s[env] === state).length;
  const changes = m.switches.filter((s) => s.reason);
  const out = [
    '# Feature switches: intended staging and production states (MVP-T43)',
    '',
    `Status: **${m.status}**, prepared ${m.prepared}. Nothing here changes a switch. Generated from`,
    '`docs/feature-switches.json` by `node scripts/feature-switch-matrix.mjs doc --write`; edit the',
    'JSON, never this page.',
    '',
    m.basis,
    '',
    `${m.switches.length} switches. Intended staging: ${count('staging', 'on')} on, ${count('staging', 'off')} off.`,
    `Intended production: ${count('production', 'on')} on, ${count('production', 'off')} off.`,
    '',
    'Compare a live environment with this matrix (read-only):',
    '',
    '```',
    'node scripts/feature-switch-matrix.mjs check staging',
    'node scripts/feature-switch-matrix.mjs check production --base https://<production API host>',
    '```',
    '',
    'A switch that is on but waits on something outside the code (a Tatva AI provider key, a rate',
    'source) reads "not set up" live. The check counts it as on and lists it apart.',
    '',
    '## Production changes the proposed scope asks for',
    '',
    '| Switch | Title | Intended production | Why |',
    '|---|---|---|---|',
    ...changes.map(
      (s) => `| \`${s.id}\` | ${cell(s.title)} | ${s.production} | ${cell(s.reason)} |`,
    ),
    '',
    'A switch without a stored switch of its own (`own switch` no below) can only be turned off by a',
    'staff override in the console, with a reason and an audit row (registry rule 3).',
    '',
    '## Every switch',
    '',
    '| Switch | Title | Area | Own switch | Staging | Production |',
    '|---|---|---|---|---|---|',
    ...m.switches.map(
      (s) =>
        `| \`${s.id}\` | ${cell(s.title)} | ${cell(s.area)} | ${s.own_switch ? 'yes' : 'no'} | ${s.staging} | ${s.production} |`,
    ),
    '',
  ];
  return out.join('\n');
}

export function parseArgs(argv) {
  const [command, ...rest] = argv;
  if (command === 'doc') {
    const mode = rest[0];
    if (mode !== '--write' && mode !== '--check')
      throw new UsageError('doc needs --write or --check');
    return { command, mode };
  }
  if (command === 'check') {
    const env = rest[0];
    if (!ENVS.includes(env)) throw new UsageError('check needs staging or production');
    const i = rest.indexOf('--base');
    const base = i >= 0 ? rest[i + 1] : null;
    if (i >= 0 && !base) throw new UsageError('--base needs a URL');
    if (env === 'production' && !base) throw new UsageError('check production needs --base');
    return { command, env, base: origin(base ?? STAGING_HOST) };
  }
  throw new UsageError('usage: check <staging|production> [--base URL] | doc <--write|--check>');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const matrix = loadMatrix();
  if (args.command === 'doc') {
    const text = renderDoc(matrix);
    if (args.mode === '--write') {
      writeFileSync(DOC_PATH, text);
      console.log(`wrote ${DOC_PATH}`);
      return 0;
    }
    const same = readFileSync(DOC_PATH, 'utf8') === text;
    console.log(
      same ? 'docs/feature-switches.md is up to date' : 'docs/feature-switches.md is out of date',
    );
    return same ? 0 : 1;
  }
  const res = await fetch(`${args.base}/api/v1/app/features`, {
    headers: { accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`GET /api/v1/app/features answered ${res.status}`);
  const body = await res.json();
  const r = compare(matrix, body.flags ?? {}, args.env);
  console.log(report(r));
  return r.differences.length > 0 ? 1 : 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().then(
    (code) => process.exit(code),
    (err) => {
      console.error(err instanceof UsageError ? err.message : `error: ${err.message}`);
      process.exit(2);
    },
  );
}
