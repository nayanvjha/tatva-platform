import type { WorkspaceRun, WorkspaceSettings } from '@tatva/contracts';
import { WS, t } from './workspace-copy';
import {
  POLL_CEILING_MS,
  conceptCap,
  generateRequest,
  generateState,
  nextPollDelay,
  overrideCount,
  parseSeed,
  promptProblem,
  refusalOf,
  resetFineTune,
  runErrorLine,
  runView,
  sameDraft,
  stageLine,
  usesLine,
  withPreservation,
  type GenInput,
} from './workspace-model';

/**
 * ARD 04B: the shared case table. This file is the web's `workspace-model.test.ts` (04A) with only the
 * test runner and the feature map shape changed, so the phone and the web rules stay identical.
 *
 * ARD 04A: the workspace rules. Every run below is a TEST FIXTURE, not AI output. */

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const EXTRA = {
  version_id: null,
  why: [],
  style_slug: null,
  palette: [],
  preservation: null,
  checks: null,
};
const run = (over: Partial<WorkspaceRun> = {}): WorkspaceRun => ({
  run_id: ID(1),
  status: 'running',
  stage: 'generating',
  concept: 2,
  of: 3,
  error_code: null,
  use_returned: false,
  concepts: [{ output_id: ID(2), file_id: ID(3), concept_label: null, kept: false, ...EXTRA }],
  spec_id: null,
  seed: null,
  seed_applied: null,
  brief_source: null,
  description_dropped: false,
  references_as_words: 0,
  created_at: '2026-11-23T10:00:00.000Z',
  ...over,
});
const features = (flags: Record<string, 'on' | 'off' | 'not_set_up'>) =>
  Object.fromEntries(Object.entries(flags).map(([k, state]) => [k, { state, missing: [] }]));

const base: GenInput = {
  guest: false,
  hasPhoto: true,
  online: true,
  running: false,
  sending: false,
  notSetUp: false,
  paused: false,
  runElsewhere: false,
  limit: null,
  consentNeeded: false,
  lastFailed: false,
  uses: { remaining: 4, limit: 5, reset_at: '2026-11-30T00:00:00.000Z', period_days: 7 },
};

describe('copy', () => {
  it('holds the 04-COPY keys with no em dash, no model or provider names, no paid units', () => {
    const all = Object.values(WS).join('\n');
    expect(all).not.toMatch(new RegExp(String.fromCharCode(0x2014)));
    expect(all).not.toMatch(/gemini|claude|openai|credit/i);
    expect(t('ws.state.generating', { concept: 2, of: 3 })).toBe('Making concept 2 of 3');
    // The phone holds the app keys and not the web-only ones (04-COPY "(app)" and "(web)" marks).
    expect(t('ws.photo.camera')).toBe('Take a photo');
    expect('ws.photo.drop' in WS).toBe(false);
  });
});

describe('stage line', () => {
  it('comes from the run stage and counter only', () => {
    expect(stageLine(run({ status: 'queued', stage: 'queued', concept: null, concepts: [] }))).toBe(
      'Waiting to start',
    );
    expect(stageLine(run())).toBe('Making concept 2 of 3');
    expect(stageLine(run({ of: 1, concept: 1, concepts: [] }))).toBe('Making your design');
    expect(stageLine(run({ stage: 'saving' }))).toBe('Saving your design');
    expect(stageLine(run({ stage: 'preparing_brief' }))).toBe('Planning your design');
  });
  it('success, partial and failure from the concepts that arrived', () => {
    const three = [1, 2, 3].map((n) => ({
      output_id: ID(10 + n),
      file_id: ID(20 + n),
      concept_label: null,
      kept: false,
      ...EXTRA,
    }));
    expect(runView(run({ status: 'done', stage: 'done', concepts: three }))).toBe('success');
    expect(stageLine(run({ status: 'done', stage: 'done', concepts: three }))).toBe(
      'Your designs are ready',
    );
    expect(stageLine(run({ status: 'partial', stage: 'partial' }))).toBe(
      '1 of 3 concepts are ready. The rest are on their way.',
    );
    expect(runView(run({ status: 'failed', stage: 'partial' }))).toBe('partial_final');
    const failed = run({
      status: 'failed',
      stage: 'failed',
      concepts: [],
      error_code: 'PROVIDER_UNAVAILABLE',
    });
    expect(runView(failed)).toBe('failure');
    expect(runErrorLine(failed)).toBe(WS['ws.run.provider_unavailable']);
    expect(runErrorLine(run({ status: 'blocked_policy', error_code: null }))).toBe(
      WS['ws.run.policy_blocked'],
    );
  });
});

describe('uses and refusals', () => {
  it('uses line only from the server numbers', () => {
    expect(usesLine({})).toBeNull();
    expect(usesLine({ remaining: 4 })).toBeNull();
    expect(usesLine(base.uses)).toMatch(/^Uses 1 of 4 left until \d{1,2} Nov$/);
    expect(usesLine({ remaining: 0, reset_at: '2026-11-30T00:00:00.000Z' })).toMatch(
      /^No uses left until/,
    );
  });
  it('reads every refusal of the generate route', () => {
    expect(refusalOf({ code: 'AI_DISABLED', details: { reason: 'not_set_up' } }).kind).toBe(
      'not_set_up',
    );
    expect(refusalOf({ code: 'AI_DISABLED', details: { reason: 'no_adapter' } }).kind).toBe(
      'not_set_up',
    );
    expect(refusalOf({ code: 'AI_DISABLED', details: { reason: 'capability_paused' } }).kind).toBe(
      'paused',
    );
    // MVP-T46 follow-up: a provider outage reads as its own message, not the plain "not available".
    expect(
      refusalOf({ code: 'AI_DISABLED', details: { reason: 'provider_unavailable' } }).text,
    ).toMatch(/can't be reached/);
    expect(refusalOf({ code: 'AI_DISABLED', details: { reason: 'unavailable' } }).text).toMatch(
      /can't be reached/,
    );
    expect(refusalOf({ code: 'AI_DISABLED', details: {} }).text).toBe(WS['ws.err.ai_disabled']);
    expect(
      refusalOf({ code: 'AI_LIMIT_REACHED', details: { reset_at: '2026-11-30T00:00:00.000Z' } }),
    ).toMatchObject({ kind: 'limit', resetAt: '2026-11-30T00:00:00.000Z' });
    expect(refusalOf({ code: 'AI_CONSENT_REQUIRED', details: {} }).kind).toBe('consent');
    expect(refusalOf({ code: 'AI_RUN_IN_PROGRESS', details: {} }).kind).toBe('run_in_progress');
    expect(refusalOf({ code: 'NETWORK', details: {} }).text).toBe(WS['ws.err.network']);
    expect(refusalOf({ code: 'SOMETHING', details: {} }).text).toBe(WS['ws.err.unknown']);
  });
});

describe('Generate button', () => {
  it('each disabled reason in order, and the actions', () => {
    expect(generateState({ ...base, guest: true })).toMatchObject({
      label: 'Sign in to generate',
      action: 'sign_in',
      disabled: false,
    });
    expect(generateState({ ...base, running: true })).toMatchObject({
      label: 'Generating',
      line: 'A design is already being made',
      disabled: true,
    });
    expect(generateState({ ...base, hasPhoto: false }).line).toBe('Add a photo first');
    expect(generateState({ ...base, online: false }).line).toBe('You are offline');
    expect(generateState({ ...base, notSetUp: true }).line).toBe('Not set up yet');
    expect(generateState({ ...base, paused: true }).line).toBe('Paused for now');
    expect(generateState({ ...base, runElsewhere: true }).line).toBe(
      'A design is already being made',
    );
    expect(generateState({ ...base, limit: { resetAt: null } }).line).toBe('No uses left for now.');
    expect(
      generateState({ ...base, uses: { remaining: 0, reset_at: '2026-11-30T00:00:00.000Z' } }),
    ).toMatchObject({ disabled: true });
    expect(generateState({ ...base, consentNeeded: true })).toMatchObject({
      label: 'Allow Tatva AI to generate',
      action: 'consent',
    });
    expect(generateState({ ...base, lastFailed: true })).toMatchObject({
      label: 'Try again',
      action: 'retry',
    });
    expect(generateState(base)).toMatchObject({ label: 'Generate', action: 'generate' });
    expect(generateState({ ...base, uses: {} }).line).toBeNull();
  });
});

describe('settings', () => {
  it('counts Fine-tune rows not at default, and resets them', () => {
    const s: WorkspaceSettings = {
      room_type: 'living',
      lighting: { time_of_day: 'evening' },
      materials: { floor: 'marble', walls: null },
      camera: { mode: 'manual', direction: 'left', height: 'eye', lens: 'normal' },
      concepts: 2,
      seed: 7,
    };
    expect(overrideCount(s, 4, false)).toBe(4);
    expect(overrideCount(s, 4, true)).toBe(5);
    expect(overrideCount(s, 1, true)).toBe(4);
    expect(resetFineTune(s)).toEqual({ room_type: 'living' });
    expect(overrideCount({}, 4, true)).toBe(0);
  });
  it('Strict puts a manual camera back to Auto', () => {
    const s: WorkspaceSettings = {
      preservation: 'flexible',
      camera: { mode: 'manual', direction: 'left', height: 'eye', lens: 'normal' },
    };
    expect(withPreservation(s, 'strict')).toEqual({
      preservation: 'strict',
      camera: { mode: 'auto' },
    });
    expect(withPreservation(s, 'conceptual').camera).toEqual(s.camera);
  });
  it('drafts compare by value, prompt and seed checks', () => {
    expect(
      sameDraft({ room_type: 'living', plants: 'some' }, { plants: 'some', room_type: 'living' }),
    ).toBe(true);
    expect(sameDraft({ plants: 'some' }, { plants: 'lush' })).toBe(false);
    expect(promptProblem('a'.repeat(1001), 1000)).toBe('over');
    expect(promptProblem('<b>', 1000)).toBe('markup');
    expect(promptProblem('warm wood', 1000)).toBeNull();
    expect(parseSeed('')).toBeNull();
    expect(parseSeed('123')).toBe(123);
    expect(parseSeed('1234567890123456')).toBe('invalid');
    expect(parseSeed('12a')).toBe('invalid');
  });
  it('the request carries the settings and the capped concept count', () => {
    const cap = conceptCap(
      {
        limits: { max_concepts: 4, prompt_max_chars: 1000, max_references: 3, edit_feather_px: 6 },
      },
      features({ redesign_variations: 'on' }),
    );
    expect(cap).toBe(4);
    expect(conceptCap(null, features({ redesign_variations: 'off' }))).toBe(1);
    expect(
      generateRequest({ concepts: 9, seed: 5 }, { cap: 1, seedSupported: false, regenerate: true }),
    ).toEqual({
      settings: { concepts: 1 },
      concepts: 1,
      regenerate: true,
    });
    expect(
      generateRequest({ seed: 5 }, { cap: 4, seedSupported: true, regenerate: false }),
    ).toEqual({
      settings: { seed: 5, concepts: 3 },
      concepts: 3,
      regenerate: false,
    });
  });
  it('poll delays: 2, 4, 8, 15, 15 seconds', () => {
    const seen: number[] = [];
    let d: number | null = null;
    for (let i = 0; i < 5; i += 1) seen.push((d = nextPollDelay(d)));
    expect(seen).toEqual([2000, 4000, 8000, POLL_CEILING_MS, POLL_CEILING_MS]);
  });
});
