#!/usr/bin/env node
// staging-act: the second phone for the founder's Part 4 walk (D-P9-29, C-11). It signs in one
// test number on STAGING ONLY and acts as that person, so the iPhone sees replies, declines and
// call links arrive. It never prints the test code or the session token, and it refuses every
// host but the staging host.
//
// Usage (from tatva-platform, with the Railway CLI logged in and linked to project tatva):
//   node scripts/staging-act.mjs --as 9000000002 list [--new]
//   node scripts/staging-act.mjs --as 9000000002 show 1
//   node scripts/staging-act.mjs --as 9000000002 reply 1 Hello, Thursday evening works.
//   node scripts/staging-act.mjs --as 9000000002 decline 1 fully_booked
//   node scripts/staging-act.mjs --as 9000000002 decline 1 other We are moving to Jaipur.
//   node scripts/staging-act.mjs --as 9000000002 link 1 https://meet.google.com/abc-defg-hij
//   node scripts/staging-act.mjs --as 9000000003 enquire kavya-rao We want the kitchen redone.
//   node scripts/staging-act.mjs --as 9000000002 role professional
//   node scripts/staging-act.mjs --as 9000000002 block 1      (blocks the other person, P10)
//   node scripts/staging-act.mjs --as 9000000002 blocks       (your own blocks)
//   node scripts/staging-act.mjs --as 9000000002 unblock <user_id from blocks>
//   node scripts/staging-act.mjs --as 9000000002 report 1 person spam
//   node scripts/staging-act.mjs --as 9000000002 report 1 last other Asked me to pay in cash.
//   node scripts/staging-act.mjs --as 9000000003 report-project <project_id> copyright
//   node scripts/staging-act.mjs --as 9000000002 devices    (P11: your installations, never a token)
//   node scripts/staging-act.mjs notify-update all 0.2.0     (P11: prints the staff dry-run command)
//   node scripts/staging-act.mjs --as 9000000002 shell      (one sign-in, many commands)
//
// A conversation is its number in the last `list` (1 is the newest), or its id. The test code is
// read with `railway variables --service api --environment staging --kv`, or from OTP_TEST_CODE
// in this shell if you set it yourself. Sign-in allows 3 codes per number in 15 minutes, so use
// `shell` for more than a few actions. Use a different test number from the one signed in on the
// iPhone, so the phone and this script are two different people.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

export const STAGING_HOST = 'edge-staging-32ac.up.railway.app';
export const REASONS = [
  'not_my_service',
  'outside_service_area',
  'fully_booked',
  'project_size_mismatch',
  'other',
];
const TEST_NUMBERS = /^9000000\d{3}$/;
const COMMANDS = [
  'list',
  'show',
  'reply',
  'decline',
  'link',
  'enquire',
  'role',
  'block',
  'blocks',
  'unblock',
  'report',
  'report-project',
  'devices',
  'notify-update',
  'shell',
  'help',
];
export const REPORT_REASONS = ['spam', 'abuse', 'fake', 'copyright', 'inappropriate', 'other'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The reason and the note of a report; "other" needs a note (SRS rule 13). */
function reasonAndNote(words, usage) {
  const [reason, ...rest] = words;
  if (!REPORT_REASONS.includes(reason))
    throw new UsageError(`Reason must be one of ${REPORT_REASONS.join(', ')}.`);
  const note = rest.join(' ').trim();
  if (reason === 'other' && !note) throw new UsageError(`"other" needs a note. Usage: ${usage}`);
  return { reason, note: note || null };
}

export class UsageError extends Error {}

/** The staging base URL, or a UsageError for any other host (production is never allowed). */
export function baseUrl(host = STAGING_HOST) {
  const h = String(host)
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
    .toLowerCase();
  if (h !== STAGING_HOST) {
    throw new UsageError(`Refusing ${h}: staging-act only talks to ${STAGING_HOST}.`);
  }
  return `https://${h}/api/v1`;
}

/** Parses `--as <number> [--host <h>] <command> ...` into one action. */
export function parseArgs(argv) {
  const args = [...argv];
  let phone = null;
  let host = STAGING_HOST;
  const rest = [];
  while (args.length > 0) {
    const a = args.shift();
    if (a === '--as') phone = args.shift() ?? null;
    else if (a === '--host') host = args.shift() ?? '';
    else rest.push(a);
  }
  const base = baseUrl(host);
  const [command = 'help', ...words] = rest;
  if (command === 'help') return { command, base, phone };
  if (!COMMANDS.includes(command)) throw new UsageError(`Unknown command "${command}".`);
  // The update notice is staff only: this prints the command, it signs nobody in.
  if (command === 'notify-update') return { base, ...parseCommand([command, ...words]) };
  if (!phone || !TEST_NUMBERS.test(phone)) {
    throw new UsageError('Give a staging test number with --as, for example --as 9000000002.');
  }
  return { phone, base, ...parseCommand([command, ...words]) };
}

/** The staff-only dry run on staging (P11 6.8); add --send and --by to send. Prints, never runs. */
export function notifyUpdateCommand({ platform, below }) {
  return [
    'Run as staff on staging (dry run: counts only):',
    `  railway ssh --service api --environment staging -- node dist/cli/notify-update.js --by <staff email> --platform ${platform} --below ${below}`,
    'Add --send to write the NTF-70 notices.',
  ].join('\n');
}

/** One command's words (also used line by line in `shell`). */
export function parseCommand(words) {
  const [command, ...rest] = words;
  const need = (n, usage) => {
    if (rest.length < n) throw new UsageError(`Usage: ${usage}`);
  };
  switch (command) {
    case 'list':
      return { command, filter: rest.includes('--new') ? 'new' : 'all' };
    case 'show':
      need(1, 'show <conversation>');
      return { command, conversation: rest[0] };
    case 'reply':
      need(2, 'reply <conversation> <text>');
      return { command, conversation: rest[0], text: rest.slice(1).join(' ') };
    case 'decline': {
      need(2, `decline <conversation> <${REASONS.join('|')}> [note]`);
      const reason = rest[1];
      if (!REASONS.includes(reason))
        throw new UsageError(`Reason must be one of ${REASONS.join(', ')}.`);
      const note = rest.slice(2).join(' ').trim();
      if (reason === 'other' && !note) throw new UsageError('"other" needs a note.');
      return { command, conversation: rest[0], reason, note: note || null };
    }
    case 'link':
      need(2, 'link <conversation> <https link>');
      if (!/^https:\/\//.test(rest[1]))
        throw new UsageError('The call link must start with https://');
      return { command, conversation: rest[0], url: rest[1] };
    case 'enquire':
      need(2, 'enquire <professional-slug> <text>');
      return { command, slug: rest[0], text: rest.slice(1).join(' ') };
    case 'block':
      need(1, 'block <conversation>');
      return { command, conversation: rest[0] };
    case 'blocks':
      return { command };
    case 'unblock':
      need(1, 'unblock <user_id>');
      if (!UUID.test(rest[0])) throw new UsageError('unblock takes a user id from `blocks`.');
      return { command, userId: rest[0] };
    case 'report': {
      const usage = 'report <conversation> <person|last> <reason> [note]';
      need(3, usage);
      if (!['person', 'last'].includes(rest[1]))
        throw new UsageError(`Report the person or their last message. Usage: ${usage}`);
      return {
        command,
        conversation: rest[0],
        target: rest[1],
        ...reasonAndNote(rest.slice(2), usage),
      };
    }
    case 'report-project': {
      const usage = 'report-project <project_id> <reason> [note]';
      need(2, usage);
      if (!UUID.test(rest[0])) throw new UsageError(`A project id. Usage: ${usage}`);
      return { command, projectId: rest[0], ...reasonAndNote(rest.slice(1), usage) };
    }
    case 'role':
      need(1, 'role <homeowner|professional>');
      if (!['homeowner', 'professional'].includes(rest[0]))
        throw new UsageError('Role is homeowner or professional.');
      return { command, role: rest[0] };
    case 'devices':
      return { command };
    case 'notify-update': {
      const usage = 'notify-update <android|ios|all> <below version>';
      need(2, usage);
      if (!['android', 'ios', 'all'].includes(rest[0]))
        throw new UsageError(`Platform is android, ios or all. Usage: ${usage}`);
      if (!/^[0-9]{1,4}(\.[0-9]{1,4}){0,3}$/.test(rest[1]))
        throw new UsageError(`A version such as 0.2.0. Usage: ${usage}`);
      return { command, platform: rest[0], below: rest[1] };
    }
    case 'shell':
    case 'help':
      return { command };
    default:
      throw new UsageError(`Unknown command "${command}".`);
  }
}

/** The test code from the shell or the Railway CLI; never printed. */
function testCode() {
  if (process.env.OTP_TEST_CODE) return process.env.OTP_TEST_CODE;
  let out;
  try {
    out = execFileSync(
      'railway',
      ['variables', '--service', 'api', '--environment', 'staging', '--kv'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    );
  } catch {
    throw new UsageError(
      'Could not read the test code. Run `railway login` and `railway link` (project tatva, environment staging) first.',
    );
  }
  const line = out.split('\n').find((l) => l.startsWith('OTP_TEST_CODE='));
  const code = line?.slice('OTP_TEST_CODE='.length).trim();
  if (!code) throw new UsageError('OTP_TEST_CODE is not set on the staging api service.');
  return code;
}

function client(base) {
  let token = null;
  async function call(method, path, body, extra = {}) {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: {
        Accept: 'application/json',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        'X-Tatva-Platform': 'web',
        ...extra,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = res.status === 204 ? null : await res.json().catch(() => null);
    if (!res.ok) {
      const e = data?.error;
      throw new Error(`${method} ${path.split('?')[0]}: ${res.status} ${e?.code ?? ''}`.trim());
    }
    return data;
  }
  return {
    call,
    async signIn(phone) {
      await call('POST', '/auth/otp/request', { phone });
      const result = await call('POST', '/auth/otp/verify', { phone, code: testCode() });
      token = result.session.token;
      return result.user;
    },
  };
}

const who = (c) =>
  c.counterpart.is_former_member
    ? 'Former member'
    : c.counterpart.kind === 'professional'
      ? c.counterpart.display_name
      : (c.counterpart.name ?? 'Former member');

async function run(api, action, state) {
  const conversation = async (ref) => {
    if (/^\d+$/.test(ref)) {
      if (!state.list)
        state.list = (await api.call('GET', '/conversations?filter=all&limit=50')).data;
      const c = state.list[Number(ref) - 1];
      if (!c) throw new UsageError(`No conversation ${ref} in the list.`);
      return c.id;
    }
    return ref;
  };
  switch (action.command) {
    case 'list': {
      const page = await api.call('GET', `/conversations?filter=${action.filter}&limit=50`);
      state.list = page.data;
      if (page.data.length === 0) console.log('No conversations.');
      page.data.forEach((c, i) =>
        console.log(
          `${i + 1}. ${who(c)} · ${c.status}${c.unread_count ? ` · ${c.unread_count} unread` : ''} · ${c.id}`,
        ),
      );
      return;
    }
    case 'show': {
      const id = await conversation(action.conversation);
      const page = await api.call('GET', `/conversations/${id}/messages?limit=10`);
      for (const m of page.data) {
        const text =
          m.kind === 'call_link'
            ? `[call link] ${m.call_link?.url ?? ''}`
            : m.kind === 'system'
              ? `[${m.system_event?.type ?? 'system'}]`
              : (m.body ?? '[removed]');
        console.log(`${m.created_at.slice(11, 16)} ${m.sender}: ${text}`);
      }
      return;
    }
    case 'reply': {
      const id = await conversation(action.conversation);
      await api.call('POST', `/conversations/${id}/messages`, {
        body: action.text,
        client_msg_id: randomUUID(),
      });
      console.log('Sent.');
      return;
    }
    case 'decline': {
      const id = await conversation(action.conversation);
      await api.call('POST', `/conversations/${id}/decline`, {
        reason_code: action.reason,
        ...(action.note ? { note: action.note } : {}),
      });
      console.log('Declined.');
      return;
    }
    case 'link': {
      const id = await conversation(action.conversation);
      await api.call('POST', `/conversations/${id}/messages`, {
        kind: 'call_link',
        url: action.url,
        client_msg_id: randomUUID(),
      });
      console.log('Call link sent.');
      return;
    }
    case 'enquire': {
      const pro = await api.call('GET', `/professionals/${encodeURIComponent(action.slug)}`);
      const res = await api.call(
        'POST',
        '/conversations',
        {
          professional_id: pro.id,
          first_message: { body: action.text, client_msg_id: randomUUID() },
        },
        { 'Idempotency-Key': randomUUID() },
      );
      console.log(`Enquiry sent: ${res.conversation.id}`);
      return;
    }
    case 'block': {
      const id = await conversation(action.conversation);
      const res = await api.call('POST', '/blocks', { conversation_id: id });
      console.log(`Blocked ${res.blocked_user.display_name}.`);
      return;
    }
    case 'blocks': {
      const page = await api.call('GET', '/blocks');
      if (page.data.length === 0) console.log('No blocks.');
      for (const b of page.data) console.log(`${b.display_name} · ${b.user_id}`);
      return;
    }
    case 'devices': {
      const page = await api.call('GET', '/me/devices');
      if (page.data.length === 0) console.log('No devices registered.');
      for (const d of page.data) {
        const token = d.has_push_token ? 'token held' : 'no token';
        console.log(
          `${d.platform} · ${d.app_version} · ${token} · ${d.os_permission} · ${d.last_seen_at}`,
        );
      }
      return;
    }
    case 'unblock':
      await api.call('DELETE', `/blocks/${action.userId}`);
      console.log('Unblocked.');
      return;
    case 'report': {
      const id = await conversation(action.conversation);
      let body;
      if (action.target === 'person') {
        body = { target_type: 'user', conversation_id: id };
      } else {
        const page = await api.call('GET', `/conversations/${id}/messages?limit=50`);
        const last = [...page.data].reverse().find((m) => m.sender === 'counterpart');
        if (!last) throw new UsageError('The other person has sent no message here.');
        body = { target_type: 'message', target_id: last.id };
      }
      await api.call(
        'POST',
        '/reports',
        { ...body, reason: action.reason, ...(action.note ? { note: action.note } : {}) },
        { 'Idempotency-Key': randomUUID() },
      );
      console.log('Reported.');
      return;
    }
    case 'report-project':
      await api.call(
        'POST',
        '/reports',
        {
          target_type: 'portfolio_project',
          target_id: action.projectId,
          reason: action.reason,
          ...(action.note ? { note: action.note } : {}),
        },
        { 'Idempotency-Key': randomUUID() },
      );
      console.log('Reported.');
      return;
    case 'role':
      await api.call('PATCH', '/me/active-role', { role: action.role });
      state.list = null;
      console.log(`Now acting as ${action.role}.`);
      return;
    default:
      return;
  }
}

async function main() {
  const action = parseArgs(process.argv.slice(2));
  if (action.command === 'help') {
    console.log('See the usage at the top of scripts/staging-act.mjs.');
    return;
  }
  if (action.command === 'notify-update') {
    console.log(notifyUpdateCommand(action));
    return;
  }
  const api = client(action.base);
  const me = await api.signIn(action.phone);
  console.log(
    `Signed in on staging as ${me.name ?? 'a new member'} (${me.active_role ?? 'no role yet'}).`,
  );
  const state = { list: null };
  if (action.command !== 'shell') {
    await run(api, action, state);
    return;
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  for (;;) {
    const line = (await rl.question('act> ')).trim();
    if (!line) continue;
    if (line === 'exit' || line === 'quit') break;
    try {
      await run(api, parseCommand(line.split(/\s+/)), state);
    } catch (err) {
      console.log(err instanceof Error ? err.message : String(err));
    }
  }
  rl.close();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
