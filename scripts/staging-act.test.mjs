// Argument tests for scripts/staging-act.mjs (P9 phase 4.9, T54). Nothing here talks to staging.
// Run: pnpm test:scripts (part of pnpm check)
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { baseUrl, parseArgs, parseCommand, STAGING_HOST, UsageError } from './staging-act.mjs';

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
