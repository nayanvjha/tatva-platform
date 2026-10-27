// Argument tests for scripts/staging-act.mjs (P9 phase 4.9, T54). Nothing here talks to staging.
// Run: pnpm test:scripts (part of pnpm check)
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  baseUrl,
  notifyUpdateCommand,
  parseArgs,
  parseCommand,
  STAGING_HOST,
  UsageError,
} from './staging-act.mjs';

const as = (...words) => parseArgs(['--as', '9000000002', ...words]);

describe('staging-act hosts', () => {
  it('talks to the staging host only', () => {
    assert.equal(baseUrl(), `https://${STAGING_HOST}/api/v1`);
    assert.equal(baseUrl(`https://${STAGING_HOST}/anything`), `https://${STAGING_HOST}/api/v1`);
    for (const host of [
      'tatva.in',
      'api.tatva.in',
      'edge-production.up.railway.app',
      `${STAGING_HOST}.evil.com`,
      'localhost:3000',
      'edge-staging-19d3.up.railway.app',
    ]) {
      assert.throws(() => baseUrl(host), UsageError, host);
      assert.throws(() => as('--host', host, 'list'), UsageError, host);
    }
  });
});

describe('staging-act arguments', () => {
  it('needs a staging test number', () => {
    assert.throws(() => parseArgs(['list']), UsageError);
    assert.throws(() => parseArgs(['--as', '9876543210', 'list']), UsageError);
    assert.throws(() => parseArgs(['--as', '900000000', 'list']), UsageError);
    assert.equal(parseArgs(['help']).command, 'help');
  });

  it('parses each command', () => {
    assert.deepEqual(as('list'), {
      phone: '9000000002',
      base: `https://${STAGING_HOST}/api/v1`,
      command: 'list',
      filter: 'all',
    });
    assert.equal(as('list', '--new').filter, 'new');
    assert.deepEqual(parseCommand(['show', '2']), { command: 'show', conversation: '2' });
    assert.deepEqual(parseCommand(['reply', '1', 'Thursday', 'evening', 'works.']), {
      command: 'reply',
      conversation: '1',
      text: 'Thursday evening works.',
    });
    assert.deepEqual(parseCommand(['decline', '1', 'fully_booked']), {
      command: 'decline',
      conversation: '1',
      reason: 'fully_booked',
      note: null,
    });
    assert.deepEqual(parseCommand(['decline', '1', 'other', 'Moving', 'to', 'Jaipur.']), {
      command: 'decline',
      conversation: '1',
      reason: 'other',
      note: 'Moving to Jaipur.',
    });
    assert.deepEqual(parseCommand(['link', '1', 'https://meet.google.com/abc-defg-hij']), {
      command: 'link',
      conversation: '1',
      url: 'https://meet.google.com/abc-defg-hij',
    });
    assert.deepEqual(parseCommand(['enquire', 'kavya-rao', 'We', 'want', 'a', 'kitchen.']), {
      command: 'enquire',
      slug: 'kavya-rao',
      text: 'We want a kitchen.',
    });
    assert.deepEqual(parseCommand(['role', 'professional']), {
      command: 'role',
      role: 'professional',
    });
    assert.equal(as('shell').command, 'shell');
  });

  it('parses the P10 safety commands', () => {
    const u = '0b559019-9773-4e47-8f98-00490a715f00';
    assert.deepEqual(parseCommand(['block', '1']), { command: 'block', conversation: '1' });
    assert.deepEqual(parseCommand(['blocks']), { command: 'blocks' });
    assert.deepEqual(parseCommand(['unblock', u]), { command: 'unblock', userId: u });
    assert.deepEqual(parseCommand(['report', '1', 'person', 'spam']), {
      command: 'report',
      conversation: '1',
      target: 'person',
      reason: 'spam',
      note: null,
    });
    assert.deepEqual(parseCommand(['report', '2', 'last', 'other', 'Asked', 'for', 'cash.']), {
      command: 'report',
      conversation: '2',
      target: 'last',
      reason: 'other',
      note: 'Asked for cash.',
    });
    assert.deepEqual(parseCommand(['report-project', u, 'copyright']), {
      command: 'report-project',
      projectId: u,
      reason: 'copyright',
      note: null,
    });
    for (const words of [
      ['block'],
      ['unblock', 'rohit'],
      ['report', '1', 'person'],
      ['report', '1', 'photo', 'spam'],
      ['report', '1', 'person', 'rude'],
      ['report', '1', 'last', 'other'],
      ['report-project', 'kitchen', 'spam'],
    ])
      assert.throws(() => parseCommand(words), UsageError, words.join(' '));
  });

  it('refuses bad input with a usage line', () => {
    for (const words of [
      ['frobnicate'],
      ['show'],
      ['reply', '1'],
      ['decline', '1'],
      ['decline', '1', 'too_far'],
      ['decline', '1', 'other'],
      ['link', '1', 'http://meet.google.com/abc'],
      ['enquire', 'kavya-rao'],
      ['role', 'staff'],
    ])
      assert.throws(() => parseCommand(words), UsageError, words.join(' '));
  });
});

describe('staging-act P11 commands', () => {
  it('devices needs a test number; notify-update needs none and only prints', () => {
    assert.deepEqual(parseCommand(['devices']), { command: 'devices' });
    assert.throws(() => parseArgs(['devices']), UsageError);
    const a = parseArgs(['notify-update', 'all', '0.2.0']);
    assert.equal(a.command, 'notify-update');
    assert.equal(a.phone, undefined);
    assert.match(notifyUpdateCommand(a), /--platform all --below 0\.2\.0/);
    assert.doesNotMatch(notifyUpdateCommand(a), /--send --/);
  });

  it('notify-update refuses a bad platform or version', () => {
    assert.throws(() => parseCommand(['notify-update', 'web', '0.2.0']), UsageError);
    assert.throws(() => parseCommand(['notify-update', 'ios', 'v2']), UsageError);
    assert.throws(() => parseCommand(['notify-update', 'ios']), UsageError);
  });
});
