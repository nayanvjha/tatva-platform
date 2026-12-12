import { describe, expect, it } from 'vitest';
import {
  AppFeatures,
  FEATURE_FLAG_BY_ID,
  FEATURE_FLAGS,
  FeatureFlagId,
  FeatureFlagsSetting,
  backingPath,
  flagBase,
  flagDefault,
  resolveFeatureFlags,
  type FeatureNeed,
  type FlagEnv,
  type ResolveInput,
} from './feature-flags';

const NONE_SET_UP: Record<FeatureNeed, boolean> = {
  ai_key: false,
  rate_source: false,
  vastu_source: false,
};
const ALL_SET_UP: Record<FeatureNeed, boolean> = {
  ai_key: true,
  rate_source: true,
  vastu_source: true,
};

const input = (over: Partial<ResolveInput> = {}): ResolveInput => ({
  appEnv: 'staging',
  overrides: {},
  stored: new Map(),
  setUp: ALL_SET_UP,
  ...over,
});

const PART_4 = [
  'room_upload',
  'photo_analysis',
  'ai_redesign',
  'redesign_variations',
  'catalogue',
  'product_search',
  'product_matching',
  'inspiration_feed',
  'collections',
  'design_canvas',
  'editor_2d',
  'editor_3d',
  'furniture_placement',
  'material_editing',
  'vastu',
  'cost_estimation',
  'plan_generation',
  'design_exports',
  'sharing',
  'supplier_onboarding',
  'professional_workflows',
  'project_management',
];

describe('feature flag registry (EC-003)', () => {
  it('names the 22 flags of Part 4 and web sign-in, each once, with plain titles', () => {
    expect(FEATURE_FLAGS.filter((f) => f.brief).map((f) => f.id)).toEqual(PART_4);
    expect(FEATURE_FLAGS.map((f) => f.id)).toEqual(FeatureFlagId.options);
    expect(new Set(FEATURE_FLAGS.map((f) => f.id)).size).toBe(FEATURE_FLAGS.length);
    // 003a (D-EC-07): web sign-in was built by the BF series and is recorded as built.
    expect(FEATURE_FLAGS.find((f) => f.id === 'web_sign_in')?.built).toBe(true);
    for (const f of FEATURE_FLAGS) {
      expect(f.title.length).toBeGreaterThan(2);
      expect(`${f.title} ${f.note}`).not.toMatch(/—/);
    }
  });

  it('gives every stored switch exactly one owner, so an override reaches one feature', () => {
    const owners = new Map<string, string>();
    for (const f of FEATURE_FLAGS)
      for (const b of f.backing) {
        expect(owners.get(backingPath(b)), backingPath(b)).toBeUndefined();
        owners.set(backingPath(b), f.id);
      }
    // The 17 features.* switches 001 found, EC-012 stage 3's `features.editor_2d`, BF-151's
    // `features.plan_app_viewer`, EC-004's `features.plan_catalogue`, 003a's
    // `features.web_member_signin`, SI-002's `features.spatial_index`, SI-003/004/005/006/007's
    // `features.spatial_capture`, `.spatial_findings`, `.spatial_recommendations`, `.spatial_report`
    // and `.spatial_simulation`, G-01's `features.dark_theme`, G-03's `features.web_member_shell`, G-04's `features.site_editorial`, G-05's `features.design_collections`, G-06's `features.design_collections_admin`, G-08's `features.design_collections_app`, G-10's `features.project_spine`, G-11's five `features.image_*`, G-12's `features.studio_workspace_v2`, G-13's `features.canvas_web`, G-14's `features.canvas_interior_tools`, G-15's three `features.canvas_*`, G-16's `features.canvas_realtime`, G-17's `features.canvas_phone`, G-21's `features.plan_input`, G-22's three `features.plan_*`, G-23's two `features.plan_export_*`, G-24's `features.credits`, G-26's `features.admin_job_failures`, Scenario 2 W2.02's `features.board_brief`, AI3-06's `features.ai_project_chat`, AI3-08's `features.design_spec`, AI3-09's `features.furniture_spec`, AI3-10's `features.validation_records`, AI3-11's `features.spatial_plan`, AI3-12's `features.dataset_signals`, AI3-14's `features.studio_ux`, and the 12 AI capabilities
    // all have an owner; W3.01 adds `features.plan_specification`, W3.03 `features.plan_modules`, W3.05 `features.plan_panels`, W3.06 `features.estimate_fill_from_plan`, AHS-P02.5 `features.part_model`, AHS-P05.1 `features.editor_3d`, P2.5 `features.enquiry_project_share`.
    expect([...owners.keys()].filter((k) => k.startsWith('features.')).length).toBe(70);
    // SI-008 adds `ai.capabilities.spatial_explain` (13). G-11's flags are backed by their feature
    // switch only; the gateway checks the capability switch on every request.
    expect([...owners.keys()].filter((k) => k.startsWith('ai.capabilities')).length).toBe(13);
  });

  it('a following flag has no switch of its own and follows a built flag', () => {
    for (const f of FEATURE_FLAGS.filter((x) => x.follows)) {
      expect(f.backing).toEqual([]);
      expect(FEATURE_FLAGS.find((x) => x.id === f.follows)?.built).toBe(true);
    }
  });

  it('D-EC-01: built features are ON in local and staging, OFF in production and test', () => {
    for (const env of ['local', 'staging'] as FlagEnv[]) {
      const r = resolveFeatureFlags(input({ appEnv: env }));
      for (const f of FEATURE_FLAGS) {
        // EC-017: supplier accounts need web sign-in, whose stored switch decides everywhere
        // (testingDefault false), so it is on only where web sign-in is (staging since 20 Nov 2026).
        const want = f.built && f.testingDefault !== false && f.id !== 'supplier_onboarding';
        expect({ id: f.id, env, on: r[f.id].on }).toEqual({ id: f.id, env, on: want });
      }
    }
    for (const env of ['production', 'test'] as FlagEnv[]) {
      const r = resolveFeatureFlags(input({ appEnv: env }));
      for (const f of FEATURE_FLAGS) {
        // With every stored switch off, only sub-switches stay on, and only when their area is on.
        expect({ id: f.id, on: r[f.id].on }).toEqual({
          id: f.id,
          on: f.built && f.id === 'sharing',
        });
      }
    }
  });

  it('the console default columns agree with the resolver', () => {
    for (const env of ['local', 'staging', 'production'] as FlagEnv[]) {
      const r = resolveFeatureFlags(input({ appEnv: env }));
      for (const f of FEATURE_FLAGS.filter((x) => !x.follows && !x.requires))
        expect({ id: f.id, d: flagDefault(f, env) }).toEqual({ id: f.id, d: r[f.id].on });
    }
  });

  it('production keeps what a stored switch already turned on (no live feature switched off)', () => {
    const stored = new Map([
      ['features.boards#enabled', true],
      ['features.canvas#enabled', true],
    ]);
    const r = resolveFeatureFlags(input({ appEnv: 'production', stored }));
    expect(r.collections.state).toBe('on');
    expect(r.inspiration_feed.state).toBe('on');
    expect(r.design_canvas.state).toBe('off');
  });

  it('an override wins in every environment, and switches off what requires it', () => {
    for (const env of FlagEnvs) {
      const r = resolveFeatureFlags(
        input({ appEnv: env, overrides: { ai: false, collections: true } }),
      );
      expect(r.ai).toMatchObject({ on: false, source: 'override' });
      expect(r.collections).toMatchObject({ on: true, source: 'override' });
      for (const id of ['room_upload', 'photo_analysis', 'design_brief', 'plan_ai'] as const)
        expect({ id, ...r[id] }).toMatchObject({ id, on: false });
    }
    const off = resolveFeatureFlags(input({ overrides: { design_canvas: false } }));
    for (const id of [
      'editor_2d',
      'furniture_placement',
      'material_editing',
      'design_assistant',
    ] as const)
      expect({ id, on: off[id].on }).toEqual({ id, on: false });
  });

  it('EC-012 stage 3: the 2D editor has its own switch and needs the room designer', () => {
    expect(resolveFeatureFlags(input()).editor_2d).toMatchObject({
      on: true,
      source: 'environment',
    });
    const both = new Map([
      ['features.design_studio#enabled', true],
      ['features.editor_2d#enabled', true],
    ]);
    expect(resolveFeatureFlags(input({ appEnv: 'production', stored: both })).editor_2d.on).toBe(
      true,
    );
    const editorOff = new Map([['features.design_studio#enabled', true]]);
    expect(
      resolveFeatureFlags(input({ appEnv: 'production', stored: editorOff })).editor_2d.on,
    ).toBe(false);
    const canvasOff = new Map([['features.editor_2d#enabled', true]]);
    expect(
      resolveFeatureFlags(input({ appEnv: 'production', stored: canvasOff })).editor_2d,
    ).toMatchObject({ on: false, source: 'requires' });
  });

  it('an override cannot switch on a feature that is not built', () => {
    // No registry flag is unbuilt since AHS-P05.1 built `editor_3d`, so the rule is held on a copy.
    const unbuilt = { ...FEATURE_FLAG_BY_ID.get('editor_3d')!, built: false };
    for (const appEnv of ['local', 'staging', 'production', 'test'] as FlagEnv[]) {
      expect(flagBase(unbuilt, { appEnv, override: true, stored: true })).toEqual({
        on: false,
        source: 'not_built',
      });
      expect(flagDefault(unbuilt, appEnv)).toBe(false);
    }
  });

  it('AHS-P05.1 (C9 option A): editor_3d is the web 3D editor, off everywhere until switched on', () => {
    const def = FEATURE_FLAG_BY_ID.get('editor_3d')!;
    expect(def).toMatchObject({
      built: true,
      testingDefault: false,
      requires: ['plan_generation'],
    });
    expect(def.backing.map(backingPath)).toEqual(['features.editor_3d#enabled']);
    expect(`${def.title} ${def.note}`).not.toMatch(/\bAI\b(?<!Tatva AI)/);
    const plans = new Map([['features.plan_studio#enabled', true]]);
    // Seed 140 stores false; a missing row reads the same.
    const seeded = new Map([...plans, ['features.editor_3d#enabled', false]]);
    for (const appEnv of ['local', 'staging', 'production', 'test'] as FlagEnv[]) {
      for (const stored of [seeded, plans]) {
        expect(resolveFeatureFlags(input({ appEnv, stored })).editor_3d).toMatchObject({
          on: false,
          state: 'off',
          source: 'switch',
        });
      }
      expect(flagDefault(def, appEnv)).toBe(false);
    }
    // Only the stored switch or an override turns it on, and only with Plan Studio on.
    const on = new Map([...plans, ['features.editor_3d#enabled', true]]);
    expect(
      resolveFeatureFlags(input({ appEnv: 'production', stored: on })).editor_3d,
    ).toMatchObject({ on: true, source: 'switch' });
    expect(
      resolveFeatureFlags(input({ appEnv: 'staging', overrides: { editor_3d: true } })).editor_3d,
    ).toMatchObject({ on: true, source: 'override' });
    expect(
      resolveFeatureFlags(
        input({ appEnv: 'production', stored: new Map([['features.editor_3d#enabled', true]]) }),
      ).editor_3d,
    ).toMatchObject({ on: false, source: 'requires' });
  });

  it('EC-010: product matching is built and needs both the catalogue and Tatva AI redesign', () => {
    expect(resolveFeatureFlags(input()).product_matching).toMatchObject({ on: true });
    for (const off of ['catalogue', 'ai_redesign'] as const) {
      const r = resolveFeatureFlags(input({ overrides: { [off]: false } }));
      expect(r.product_matching).toMatchObject({ on: false, source: 'requires' });
    }
  });

  it('EC-006: product search is built, follows the catalogue and is on in staging only with it', () => {
    const r = resolveFeatureFlags(input());
    expect(r.product_search).toMatchObject({ on: true, state: 'on' });
    const off = resolveFeatureFlags(input({ overrides: { catalogue: false } }));
    expect(off.product_search).toMatchObject({ on: false, source: 'requires' });
    const prod = resolveFeatureFlags(input({ appEnv: 'production' }));
    expect(prod.product_search.on).toBe(false);
  });

  it('D-EC-02: ON without a provider key is not_set_up and names what is missing', () => {
    const r = resolveFeatureFlags(input({ setUp: NONE_SET_UP }));
    expect(r.photo_analysis).toEqual({
      on: true,
      state: 'not_set_up',
      source: 'environment',
      missing: ['ai_key'],
    });
    expect(r.cost_estimation).toMatchObject({ state: 'not_set_up', missing: ['rate_source'] });
    expect(r.vastu).toMatchObject({ state: 'not_set_up', missing: ['vastu_source'] });
    // Not needing a key, upload still works while reading waits for one.
    expect(r.room_upload.state).toBe('on');
    // Off features never report what they miss.
    const off = resolveFeatureFlags(input({ setUp: NONE_SET_UP, overrides: { ai: false } }));
    expect(off.photo_analysis).toMatchObject({ state: 'off', missing: [] });
  });

  it('licensed content is a legal gate: staging keeps the stored switch', () => {
    expect(resolveFeatureFlags(input()).licensed_content.on).toBe(false);
    const stored = new Map([['features.licensed_content#enabled', true]]);
    expect(resolveFeatureFlags(input({ stored })).licensed_content.on).toBe(true);
  });

  it('parses the override row and an app answer with unknown later flags', () => {
    expect(FeatureFlagsSetting.parse({ overrides: {} })).toEqual({ overrides: {} });
    expect(() => FeatureFlagsSetting.parse({ overrides: { nope: true } })).toThrow();
    const later = AppFeatures.parse({
      flags: { collections: { state: 'on', missing: [] } },
      extra: 1,
    });
    expect(later.flags.collections?.state).toBe('on');
  });
});

const FlagEnvs: FlagEnv[] = ['local', 'test', 'staging', 'production'];

describe('EC-017 supplier accounts', () => {
  it('is built and on only where the catalogue and web sign-in are on', () => {
    const signin = new Map([['features.web_member_signin#enabled', true]]);
    expect(
      resolveFeatureFlags(input({ appEnv: 'staging', stored: signin })).supplier_onboarding,
    ).toMatchObject({ on: true });
    expect(resolveFeatureFlags(input({ appEnv: 'staging' })).supplier_onboarding).toMatchObject({
      on: false,
      source: 'requires',
    });
    expect(
      resolveFeatureFlags(input({ appEnv: 'production', stored: signin })).supplier_onboarding.on,
    ).toBe(false);
  });
});
