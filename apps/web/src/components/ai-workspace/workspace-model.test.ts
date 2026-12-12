import type { WorkspaceRun, WorkspaceSettings } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { WS, t } from './workspace-copy';
import {
  POLL_CEILING_MS,
  conceptCap,
  conceptName,
  citedColours,
  clearedPreferences,
  conceptWhy,
  descriptionDropped,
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
  versionKept,
  paletteCite,
  preferenceChips,
  slugWords,
  withPreservation,
  withoutChip,
  withoutPreferences,
  type GenInput,
} from './workspace-model';

/** ARD 04A: the workspace rules. Every run below is a TEST FIXTURE, not Tatva AI output. */

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const run = (over: Partial<WorkspaceRun> = {}): WorkspaceRun => ({
  run_id: ID(1),
  status: 'running',
  stage: 'generating',
  concept: 2,
  of: 3,
  error_code: null,
  use_returned: false,
  concepts: [
    {
      output_id: ID(2),
      file_id: ID(3),
      concept_label: null,
      kept: false,
      version_id: null,
      why: [],
      style_slug: null,
      palette: [],
      preservation: null,
      checks: null,
    },
  ],
  spec_id: null,
  seed: null,
  seed_applied: null,
  brief_source: null,
  description_dropped: false,
  references_as_words: 0,
  created_at: '2026-11-23T10:00:00.000Z',
  ...over,
});
const features = (flags: Record<string, 'on' | 'off' | 'not_set_up'>) => ({
  flags: Object.fromEntries(Object.entries(flags).map(([k, state]) => [k, { state, missing: [] }])),
});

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
    expect(t('ws.photo.drop')).toBe('Drop a photo of your room here');
  });
});

describe('stage line', () => {
  it('comes from the run stage and counter only', () => {
    expect(stageLine(run({ status: 'queued', stage: 'queued', concept: null, concepts: [] }))).toBe(
      'Waiting to start',
    );
    expect(stageLine(run())).toBe('Making concept 2 of 3');
    expect(stageLine(run({ of: 1, concept: 1, concepts: [] }))).toBe('Making your design');
    expect(stageLine(run({ stage: 'saving' }))).toBe('Saving');
    expect(stageLine(run({ stage: 'preparing_brief' }))).toBe('Preparing the brief');
  });
  it('success, partial and failure from the concepts that arrived', () => {
    const three = [1, 2, 3].map((n) => ({
      output_id: ID(10 + n),
      file_id: ID(20 + n),
      concept_label: null,
      kept: false,
      version_id: null,
      why: [],
      style_slug: null,
      palette: [],
      preservation: null,
      checks: null,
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
        limits: { max_concepts: 4, prompt_max_chars: 1000, max_references: 3, edit_feather_px: 8 },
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

describe('ARD 06: concepts, why, stages and the new failure words', () => {
  const c = (over: Partial<WorkspaceRun['concepts'][number]> = {}) => ({
    output_id: ID(40),
    file_id: ID(41),
    concept_label: null,
    kept: false,
    version_id: ID(42),
    why: [{ text: 'TEST FIXTURE reason', cites: ['direction.palette[1]'] }],
    style_slug: 'japandi' as string | null,
    palette: ['#aabbcc', '#112233', '#445566'],
    preservation: 'strict' as const,
    checks: { size: true, aspect: true, blank: true, unchanged: true },
    ...over,
  });

  it('concept names: the label, cut to 32 characters, or the number alone', () => {
    expect(conceptName('Warm teak', 1)).toBe('Concept 1: Warm teak');
    expect(conceptName(null, 2)).toBe('Concept 2');
    expect(conceptName('   ', 3)).toBe('Concept 3');
    const long = conceptName('x'.repeat(64), 4).replace('Concept 4: ', '');
    expect(long).toHaveLength(32);
    expect(long.endsWith('\u2026')).toBe(true);
  });

  it('every stage word, from the run only', () => {
    expect(stageLine(run({ status: 'queued', stage: 'queued', concepts: [] }))).toBe(
      WS['ws.state.queued'],
    );
    expect(stageLine(run({ stage: 'preparing_brief', concepts: [] }))).toBe(
      WS['ws.state.preparing_brief'],
    );
    expect(stageLine(run({ stage: 'generating', concept: 1, of: 2 }))).toBe(
      'Making concept 1 of 2',
    );
    expect(stageLine(run({ stage: 'generating', concept: null, of: null }))).toBe(
      WS['ws.state.generating_one'],
    );
    expect(stageLine(run({ stage: 'checking' }))).toBe(WS['ws.state.checking']);
    expect(stageLine(run({ stage: 'saving' }))).toBe(WS['ws.state.saving']);
    expect(stageLine(run({ status: 'failed', stage: 'failed', concepts: [] }))).toBe(
      WS['ws.state.failure_concepts'],
    );
    expect(stageLine(run({ status: 'partial', stage: 'partial', of: 3 }))).toBe(
      '1 of 3 concepts are ready. The rest are on their way.',
    );
    expect(stageLine(run({ status: 'failed', stage: 'partial', of: 3 }))).toBe(
      '1 of 3 concepts were made. The others could not be made.',
    );
  });

  it('CHECK_FAILED has its own line', () => {
    expect(
      runErrorLine(run({ status: 'failed', stage: 'failed', error_code: 'CHECK_FAILED' })),
    ).toBe('The result did not pass our checks.');
  });

  it('why: none for older runs, "from your choices" and conceptual from the run', () => {
    expect(conceptWhy(run(), c({ why: [] }))).toBeNull();
    expect(conceptWhy(run({ brief_source: 'brief' }), c())).toEqual({
      lines: [{ text: 'TEST FIXTURE reason', cites: ['direction.palette[1]'] }],
      palette: ['#aabbcc', '#112233', '#445566'],
      fromChoices: false,
      conceptual: false,
    });
    const w = conceptWhy(run({ brief_source: 'controls' }), c({ preservation: 'conceptual' }))!;
    expect(w.fromChoices).toBe(true);
    expect(w.conceptual).toBe(true);
  });

  it('a version is Kept or Not kept from its concept; the original has no tag', () => {
    const p = {
      runs: [
        run({
          concepts: [c(), c({ output_id: ID(43), file_id: ID(44), version_id: null, kept: true })],
        }),
      ],
    };
    expect(versionKept(p, { id: ID(42), file_id: ID(99), kind: 'ai_redesign' })).toBe(false);
    expect(versionKept(p, { id: ID(98), file_id: ID(44), kind: 'ai_redesign' })).toBe(true);
    expect(versionKept(p, { id: ID(97), file_id: ID(96), kind: 'ai_redesign' })).toBeNull();
    expect(versionKept(p, { id: ID(42), file_id: ID(41), kind: 'original' })).toBeNull();
  });

  it('description dropped: from the newest run only', () => {
    expect(descriptionDropped({ runs: [run({ description_dropped: true })] })).toBe(true);
    expect(
      descriptionDropped({
        runs: [
          run({ description_dropped: true, created_at: '2026-11-22T10:00:00.000Z' }),
          run({ run_id: ID(50), created_at: '2026-11-24T10:00:00.000Z' }),
        ],
      }),
    ).toBe(false);
  });
});

describe('ARD 07: preferences, why cites and style words', () => {
  const prefs = {
    liked_styles: ['japandi'],
    disliked_styles: ['art-deco'],
    liked_materials: ['light-oak'],
    avoid_materials: ['high-gloss-laminate'],
    colour_mood: 'earthy' as const,
    updated_at: '2026-11-24T10:00:00.000Z',
  };
  const name = (slug: string) => ({ japandi: 'Japandi', 'art-deco': 'Art Deco' })[slug] ?? slug;

  it('a routine draft and a generation never carry preferences', () => {
    const draft: WorkspaceSettings = { room_type: 'pooja', preferences: prefs };
    expect(withoutPreferences(draft)).toEqual({ room_type: 'pooja' });
    const body = generateRequest(draft, { cap: 4, seedSupported: false, regenerate: false });
    expect('preferences' in body.settings).toBe(false);
  });

  it('chips in a fixed order with plain words; disliked and avoid are marked', () => {
    expect(preferenceChips(prefs, name).map((c) => c.label)).toEqual([
      'Japandi',
      'light oak',
      'Avoid: high gloss laminate',
      'Not for this room: Art Deco',
      'Earthy',
    ]);
    expect(preferenceChips(null, name)).toEqual([]);
  });

  it('removing one chip keeps the rest; Clear empties every list', () => {
    const chips = preferenceChips(prefs, name);
    const next = withoutChip(prefs, chips[1]!);
    expect(next.liked_materials).toEqual([]);
    expect(next.liked_styles).toEqual(['japandi']);
    expect(next.updated_at).toMatch(/^\d{4}-\d{2}-\d{2}T.*Z$/);
    expect(withoutChip(prefs, chips[4]!).colour_mood).toBeNull();
    expect(clearedPreferences()).toMatchObject({
      liked_styles: [],
      disliked_styles: [],
      liked_materials: [],
      avoid_materials: [],
      colour_mood: null,
    });
  });

  it('a palette cite points at the concept palette; other cites and missing colours show nothing', () => {
    expect(paletteCite('direction.palette[2]')).toBe(2);
    expect(paletteCite('direction.materials')).toBeNull();
    const palette = ['#aabbcc', '#112233'];
    expect(
      citedColours(
        { text: 'x', cites: ['direction.palette[1]', 'direction.palette[9]', 'room.storage'] },
        palette,
      ),
    ).toEqual(['#112233']);
    expect(slugWords('light-oak')).toBe('light oak');
  });
});
