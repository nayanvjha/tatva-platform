// TC14.1 signed-in load members (D-TC-104). LOCAL ONLY. Signs the seed-tc14.sql members in through the
// same OTP path the api e2e harness uses (apps/api/test/member.ts: POST /auth/otp/request, then
// /auth/otp/verify with the code the dev SMS sender issued). The harness reads that code from the
// sender in its own process; here a second API process on the same throwaway database is started as a
// child with its log piped into this process, the code is read from the pipe and the child is stopped
// before any load runs. Codes and session tokens stay in this process's memory: nothing is printed,
// logged or written to a file. Sessions live in the database and Valkey, so the tokens work against
// the API under load.
//
// Run the runner with the API's environment (the same DATABASE_URL, VALKEY_URL and keys), e.g.
//   node --env-file=<the API env file> infra/load/canvas-feed-run.mjs <base> <seconds> <clients> --members 200
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';

const CODE = /DEV ONLY one-time code: (\d{4,8})/;

/** The value after `--members`, or 0 when absent. */
export function membersArg(argv = process.argv) {
  const i = argv.indexOf('--members');
  if (i < 0) return 0;
  const n = Number(argv[i + 1]);
  if (!Number.isInteger(n) || n < 1) throw new Error('--members needs a positive count');
  return n;
}

/** The positional arguments, without `--members <n>`. */
export function positional(argv = process.argv) {
  const out = [];
  for (let i = 2; i < argv.length; i += 1) {
    if (argv[i] === '--members') i += 1;
    else out.push(argv[i]);
  }
  return out;
}

/**
 * Signs in the first `count` load members (+91 71000 00001 upward). Returns `[{ token }]` in memory.
 * `port` is the sign-in API's port (never the API under load).
 */
export async function signInMembers(count, { port = 4011 } = {}) {
  if (!process.env.DATABASE_URL?.includes('tatva_tc14load')) {
    throw new Error('members.mjs signs in only against the throwaway database tatva_tc14load');
  }
  const child = spawn(process.execPath, [resolve('apps/api/dist/main.js')], {
    cwd: resolve('apps/api'),
    env: { ...process.env, PORT: String(port), LOG_LEVEL: 'warn' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const codes = [];
  let waiter = null;
  const take = (chunk) => {
    for (const line of chunk.toString().split('\n')) {
      const m = CODE.exec(line);
      if (m) {
        codes.push(m[1]);
        if (waiter) waiter();
      }
    }
  };
  child.stdout.on('data', take);
  child.stderr.on('data', take);
  const base = `http://127.0.0.1:${port}/api/v1`;
  try {
    let ready = false;
    for (let i = 0; i < 300 && !ready; i += 1) {
      try {
        ready = (await fetch(`${base}/studio/status`)).ok;
      } catch {
        // not listening yet
      }
      if (!ready) await new Promise((r) => setTimeout(r, 200));
    }
    if (!ready) throw new Error('the sign-in API did not start within 60 s');
    const nextCode = () =>
      new Promise((res, rej) => {
        if (codes.length > 0) return res(codes.shift());
        const timer = setTimeout(
          () => rej(new Error('no one-time code in the sign-in log')),
          10_000,
        );
        waiter = () => {
          clearTimeout(timer);
          waiter = null;
          res(codes.shift());
        };
      });
    const members = [];
    for (let n = 1; n <= count; n += 1) {
      const phone = `+9171000${String(n).padStart(5, '0')}`;
      const req = await fetch(`${base}/auth/otp/request`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ phone }),
      });
      if (req.status !== 202) throw new Error(`otp request for member ${n}: ${req.status}`);
      const code = await nextCode();
      const ver = await fetch(`${base}/auth/otp/verify`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ phone, code }),
      });
      if (ver.status !== 200) throw new Error(`otp verify for member ${n}: ${ver.status}`);
      const body = await ver.json();
      if (body.user?.active_role !== 'homeowner') throw new Error(`member ${n} is not a homeowner`);
      members.push({ token: body.session.token });
    }
    return members;
  } finally {
    // Wait for the sign-in API to exit, so the next run can bind the same port.
    const exited = new Promise((r) => child.once('exit', r));
    child.kill('SIGTERM');
    await exited;
  }
}

/** Authorization header for a member, or none for a guest. */
export const auth = (member) => (member ? { Authorization: `Bearer ${member.token}` } : {});

/**
 * Picks the viewer for one request: a random signed-in member with probability `share`, else a
 * guest (null). With no members every request is a guest's.
 */
export function viewerPicker(members, share = 0.5) {
  return () =>
    members.length > 0 && Math.random() < share
      ? members[Math.floor(Math.random() * members.length)]
      : null;
}

/** Times per kind, errors and error statuses; `summary()` gives p50, p95, p99 and the request rate. */
export function recorder(seconds) {
  const times = {};
  const errors = {};
  const statuses = {};
  const q = (a, p) => {
    if (a.length === 0) return null;
    const s = [...a].sort((x, y) => x - y);
    return Math.round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]);
  };
  return {
    ok(kind, ms) {
      (times[kind] ??= []).push(ms);
      errors[kind] ??= 0;
    },
    fail(kind, status) {
      times[kind] ??= [];
      errors[kind] = (errors[kind] ?? 0) + 1;
      statuses[`${kind}:${status}`] = (statuses[`${kind}:${status}`] ?? 0) + 1;
    },
    async fetch(kind, url, init = {}) {
      const t0 = performance.now();
      try {
        const res = await fetch(url, init);
        await res.arrayBuffer();
        if (res.ok) this.ok(kind, performance.now() - t0);
        else this.fail(kind, res.status);
        return res;
      } catch {
        this.fail(kind, 'network');
        return null;
      }
    },
    summary() {
      const out = {};
      let total = 0;
      for (const k of Object.keys(times).sort()) {
        total += times[k].length + errors[k];
        out[k] = {
          n: times[k].length,
          p50: q(times[k], 50),
          p95: q(times[k], 95),
          p99: q(times[k], 99),
          errors: errors[k],
        };
      }
      return {
        requests_per_second: Math.round(total / seconds),
        kinds: out,
        error_statuses: statuses,
      };
    },
  };
}

/**
 * "Not for me" and its undo (TC-6a), once for `share` of member requests: POST then DELETE on
 * `/{path}/hide` (path `ideas/{id}` or `studio/designs/{id}`), timed as hide_post and hide_delete.
 * The undo leaves the member's seeded hide list as it was.
 */
export async function maybeHidePair(rec, base, member, path, share = 0.05) {
  if (!member || Math.random() >= share) return;
  const init = (method) => ({
    method,
    headers: { ...auth(member), 'Idempotency-Key': crypto.randomUUID() },
  });
  await rec.fetch('hide_post', `${base}/${path}/hide`, init('POST'));
  await rec.fetch('hide_delete', `${base}/${path}/hide`, init('DELETE'));
}
