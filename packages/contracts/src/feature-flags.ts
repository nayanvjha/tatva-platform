import { z } from 'zod';

/**
 * EC-003 central feature flag registry (TATVA-DOCS/36-HOME-DESIGN-ECOSYSTEM, Part 4, D-EC-01,
 * D-EC-02). One typed list of every user-facing feature, the existing switch each one owns (a
 * `features.*` value or an `ai.capabilities` key), and one resolver every surface uses:
 *
 * 1. A feature that is not built is off everywhere and has no entry point (spec section 7.7).
 * 2. A feature that follows another has that one's state (no second switch for the same code).
 * 3. A staff override in `features.flags` wins (changed with a reason and an audit row).
 * 4. A feature with its own switch is ON in `local` and `staging` (D-EC-01) unless the registry
 *    marks it a legal or consent gate; in `production` and `test` the stored switch decides
 *    (seeded off), so production stays off until the founder signs off.
 * 5. A sub-switch with no stored switch of its own is on; its area's switch carries the default.
 * 6. A feature whose `requires` are off is off.
 *
 * ON never bypasses consent, limits, payments or security. A feature that is ON but needs
 * something outside the code (an AI provider key, a rate source) answers `not_set_up` and the
 * screen says so; it never shows a made-up result (D-EC-02).
 */

export const FeatureFlagId = z.enum([
  // The 22 flags of Part 4, in its order.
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
  // Added by 001 (prerequisite 003a, D-EC-07).
  'web_sign_in',
  // Switches that existed before 003 and are not one of the 22: each feature has a named flag.
  'ai',
  'design_brief',
  'moodboard',
  'design_assistant',
  'plan_ai',
  'plan_generator_v2',
  'canvas_prefs',
  'licensed_content',
  'studio',
  'studio_foryou',
  'studio_web',
  'studio_facets',
  'community',
  'portfolio_pairing',
  // BF-151 (0.104.0, D-BF-1512): the phone app's read-only plan viewer and conversation sheet.
  'plan_app_viewer',
  // SI-002 (0.119.0): the read-only, uncalibrated Spatial Intelligence index.
  'spatial_index',
  // SI-003 (0.120.0): uploaded-plan confirm-geometry gate (engine + confirm checklist done).
  'spatial_capture',
  // SI-004 (0.121.0): findings drawn on the plan (selector engine done; list UI done, overlay not built).
  'spatial_findings',
  // SI-005 (0.122.0): recommendations and the Canvas rescore loop (engine + list UI done; loop not built).
  'spatial_recommendations',
  // SI-006 (0.123.0): the Snapshot report (data assembly + on-screen view done; PDF render not built).
  'spatial_report',
  // SI-007 (0.124.0): sun-path / heatmap / ventilation overlays on the plan (engine + overlays done).
  'spatial_simulation',
  // SI-008 (0.125.0; wired 0.132.0): AI explanations through the gateway (spatial_explain).
  'spatial_ai',
  // ARD 03C (canonical names): the AI Redesign workspace and its five sub-flags.
  'ai_workspace',
  'ai_workspace_references',
  'ai_workspace_edits',
  'ai_workspace_chat',
  'ai_workspace_segmentation',
  'ai_workspace_scene',
  // AI3-06: the project-aware chat (engine tools, cited figures, "What Tatva remembers").
  'ai_project_chat',
  // AI3-08: the dimensioned design specification ("Spec" tab and its PDF).
  'design_spec',
  // AI3-09: furniture specs with a "missing before it can be made" list.
  'furniture_spec',
  // AI3-10: engineering validation records ("Checks" in the Spec tab) and scoped approvals.
  'validation_records',
  // AI3-11: the dimensions-first spatial flow (typed sizes, room, clearances, layout words, concept).
  'spatial_plan',
  // AI3-12: dataset signals (revision reasons from professionals, preference pairs with consent).
  'dataset_signals',
  // AI3-14: the Studio layout (project and versions left, Tatva AI and inspector right, phone sheet tabs).
  'studio_ux',
  // G-01 (0.136.0): web dark theme tokens, built and shipped off (D-G-09).
  'dark_theme',
  // G-03 (0.137.0): the signed-in web member shell (rail, /home, /projects, /library, /account).
  'web_member_shell',
  // G-04 (0.138.0): the editorial website (home, product, Studio, AI, pricing, search, welcome).
  'site_editorial',
  // G-05 (0.139.0): collections read routes (not `collections`, which means Boards, TD-06).
  'design_collections',
  // G-06 (0.140.0): the console Collections group and its admin routes.
  'design_collections_admin',
  // G-08 (0.142.0): Collections on the phone (Ideas tab segment and screens).
  'design_collections_app',
  // G-10 (0.143.0): the project spine (members, assets, library).
  'project_spine',
  // G-11 (0.144.0): the image engine routes, each also behind its ai.capabilities switch.
  'image_edit',
  'image_generate',
  'image_outpaint',
  'image_enhance',
  'image_upscale',
  // G-12 (0.145.0): the Studio workspace tools (mask layer, version tools).
  'studio_workspace_v2',
  // G-13 (0.146.0): the Creative Canvas on the web (not `design_canvas`, the phone room designer).
  'canvas_web',
  // G-14 (0.147.0): the canvas interior tools (import panel sources, product cards, palettes, presets, Present).
  'canvas_interior_tools',
  // G-15 (0.148.0): canvas export, comments, and sharing (links and named versions).
  'canvas_export',
  'canvas_comments',
  'canvas_sharing',
  // G-16 (0.149.0): live canvas editing through the realtime service (D-G-06: local only).
  'canvas_realtime',
  // G-17 (0.150.0): the canvas editor in the app (off keeps the A4 board editor).
  'canvas_phone',
  // G-21 (0.153.0): plan input from PDF lines, images, sketches and DXF, with confidence bands.
  'plan_input',
  // G-22 (0.154.0): Plan Studio tools: running dimensions, 3D ceilings with door leaves and sun, saved views.
  'plan_tape_measure',
  'plan_ceilings',
  // Scenario 2 W3.01: exact product specification lines (maker, code, finish, sheen, source).
  'plan_specification',
  // Scenario 2 W3.03: modular kitchen cabinets on plan walls.
  'plan_modules',
  // Scenario 2 W3.05: wall panel designs.
  'plan_panels',
  // Scenario 2 W3.06: fill a project estimate from the plan BOQ.
  'estimate_fill_from_plan',
  'plan_saved_cameras',
  // G-23 (0.155.0): professional exports from Plan Studio.
  'plan_export_ifc',
  'plan_export_boq_xlsx',
  // G-24 (0.156.0): credit balances, charging and staff grants (no payments: MVP-D-002).
  'credits',
  // G-26 (0.158.0): console retry and discard of failed background jobs.
  'admin_job_failures',
  // Scenario 2 W2.02: a Creative Canvas board turned into a design brief.
  'board_brief',
  // AHS-P02.2: typed furniture part specs on Plan Studio pieces (not built; off everywhere).
  'part_model',
  // P2.5 design parity (083 to 087): share parts of a home project with an enquiry.
  'enquiry_project_share',
]);
export type FeatureFlagId = z.infer<typeof FeatureFlagId>;

/** Things outside the code a feature can be waiting for (spec section 7.5). */
export const FeatureNeed = z.enum(['ai_key', 'rate_source', 'vastu_source']);
export type FeatureNeed = z.infer<typeof FeatureNeed>;

export const FlagEnv = z.enum(['local', 'test', 'staging', 'production']);
export type FlagEnv = z.infer<typeof FlagEnv>;

export const FeatureState = z.enum(['on', 'off', 'not_set_up']);
export type FeatureState = z.infer<typeof FeatureState>;

/** Why a flag has its state, shown on the console's Feature status page (EC-A-01). */
export const FeatureSource = z.enum([
  'not_built',
  'follows',
  'override',
  'environment',
  'switch',
  'sub_switch',
  'requires',
]);
export type FeatureSource = z.infer<typeof FeatureSource>;

export type FeatureArea =
  | 'Room photo and Tatva AI'
  | 'Products'
  | 'Ideas and boards'
  | 'Room design'
  | 'House plans'
  | 'People and projects'
  | 'Web'
  | 'Tatva AI helpers'
  | 'Design Studio';

/** A stored switch a flag owns: the boolean `field` of the settings row `key`. */
export interface FlagBacking {
  key: string;
  field: string;
}

export interface FeatureFlagDef {
  id: FeatureFlagId;
  /** Plain words for staff (EC-A-01). */
  title: string;
  area: FeatureArea;
  /** One of the 22 flags of Part 4. */
  brief: boolean;
  built: boolean;
  backing: readonly FlagBacking[];
  follows?: FeatureFlagId;
  requires?: readonly FeatureFlagId[];
  needs?: readonly FeatureNeed[];
  /**
   * False for a legal or consent gate that ON must not bypass (Part 4), or a scope gate the founder
   * has not opened yet (AHS-P05.1 `editor_3d`): local and staging keep the stored switch.
   */
  testingDefault?: false;
  /** What staff read on EC-A-01: where it lives, what is missing, which prompt finishes it. */
  note: string;
}

const feature = (name: string): FlagBacking => ({ key: `features.${name}`, field: 'enabled' });
const capability = (name: string): FlagBacking => ({ key: 'ai.capabilities', field: name });

export const FEATURE_FLAGS: readonly FeatureFlagDef[] = [
  {
    id: 'room_upload',
    title: 'Room photo upload',
    area: 'Room photo and Tatva AI',
    brief: true,
    built: true,
    backing: [],
    requires: ['ai'],
    note: 'Sub-switch for Tatva AI photo uploads (POST /files purpose ai_input). Needs Tatva AI area on.',
  },
  {
    id: 'photo_analysis',
    title: 'Room photo reading',
    area: 'Room photo and Tatva AI',
    brief: true,
    built: true,
    backing: [capability('room_analysis')],
    requires: ['ai', 'room_upload'],
    needs: ['ai_key'],
    note: 'Reads a room photo (ai.capabilities.room_analysis). Needs a real AI provider key.',
  },
  {
    id: 'ai_redesign',
    title: 'Tatva AI room redesign',
    area: 'Room photo and Tatva AI',
    brief: true,
    built: true,
    backing: [capability('room_redesign')],
    requires: ['ai', 'room_upload'],
    needs: ['ai_key'],
    note: 'Redesigns a saved room photo (ai.capabilities.room_redesign), tied to a design project. Needs a real AI provider key.',
  },
  {
    id: 'redesign_variations',
    title: 'Several redesign versions',
    area: 'Room photo and Tatva AI',
    brief: true,
    built: true,
    backing: [],
    requires: ['ai_redesign'],
    needs: ['ai_key'],
    note: 'Up to 4 variations per redesign, compared side by side (Prompt 009). Version history is Prompt 011.',
  },
  {
    id: 'catalogue',
    title: 'Product catalogue',
    area: 'Products',
    brief: true,
    built: true,
    backing: [{ key: 'features.plan_catalogue', field: 'enabled' }],
    note: 'BF-092 catalogue extended by Prompt 004: brands, staff-onboarded suppliers, sources with written permission (D-EC-05), review, merge and history. Members see approved products only. The console catalogue is always on for staff.',
  },
  {
    id: 'product_search',
    title: 'Product search',
    area: 'Products',
    brief: true,
    built: true,
    backing: [],
    requires: ['catalogue'],
    note: 'Text search, filters, sort, product pages and the similar and related rails (Prompt 006, web /products). Sub-switch of the catalogue. Search by photo is not set up (needs D-VD-01 vector store and D-VD-02 image model). No prices to homeowners yet (D-EC-0601).',
  },
  {
    id: 'product_matching',
    title: 'Products matched to a design',
    area: 'Products',
    brief: true,
    built: true,
    backing: [],
    requires: ['catalogue', 'ai_redesign'],
    note: 'Real catalogue products picked for a room redesign before it is made (shortlist with keep, swap and remove), their photos sent as references when the permission allows changes, and the four labels on every item after (Prompt 010). Works without a key up to "Make designs"; the design itself needs an image AI key (ai_redesign). No prices (D-EC-0601).',
  },
  {
    id: 'inspiration_feed',
    title: 'Ideas feed',
    area: 'Ideas and boards',
    brief: true,
    built: true,
    backing: [feature('canvas')],
    note: 'The Ideas feed in the Canvas tab (features.canvas).',
  },
  {
    id: 'collections',
    title: 'Boards',
    area: 'Ideas and boards',
    brief: true,
    built: true,
    backing: [feature('boards')],
    note: 'Boards and the board canvas (features.boards).',
  },
  {
    id: 'design_canvas',
    title: 'Room designer',
    area: 'Room design',
    brief: true,
    built: true,
    backing: [feature('design_studio')],
    note: 'Room projects and the scene editor on the phone (features.design_studio).',
  },
  {
    id: 'editor_2d',
    title: '2D room editor',
    area: 'Room design',
    brief: true,
    built: true,
    backing: [feature('editor_2d')],
    requires: ['design_canvas'],
    note: 'Editing a room on the phone (features.editor_2d, seed 048, EC-012 stage 3). Off: the room opens to look at, with no editing tools. Needs the room designer (design_canvas).',
  },
  {
    id: 'editor_3d',
    title: 'Web 3D editor',
    area: 'House plans',
    brief: true,
    built: true,
    backing: [feature('editor_3d')],
    requires: ['plan_generation'],
    // Kept by its stored switch in local and staging too, so seed 140's false keeps it off
    // everywhere until the founder's gates pass (the same rule as a legal gate, used here for scope).
    testingDefault: false,
    note: "AHS-P05.1 (conflict C9, option A, 12 Dec 2026): the web 3D editor workspace around Plan Studio's 3D view (toolbar, scene, inspector, dock and Tatva AI column; Simple and Professional modes). Web `EDITOR_3D`. Off everywhere (seed 140, features.editor_3d false) until selection, transforms, the inspector and measurements (AHS-P05.2 to P05.5) land; whole-house 3D viewing in Plan Studio does not use this switch. Phone 3D gets its own switch in AHS-P08.2.",
  },
  {
    id: 'furniture_placement',
    title: 'Placing furniture',
    area: 'Room design',
    brief: true,
    built: true,
    backing: [],
    follows: 'design_canvas',
    note: 'A tool of the room designer; follows its switch. Furniture on house plans: Prompt 012.',
  },
  {
    id: 'material_editing',
    title: 'Changing materials',
    area: 'Room design',
    brief: true,
    built: true,
    backing: [],
    follows: 'design_canvas',
    note: 'A tool of the room designer; follows its switch.',
  },
  {
    id: 'vastu',
    title: 'Vastu checks',
    area: 'House plans',
    brief: true,
    built: true,
    backing: [],
    follows: 'plan_generation',
    needs: ['vastu_source'],
    note: 'Plan Studio checks rooms against the SD-13 option A rules (popular practice from dated guides); staff can read them on the Vastu rules page. Prompt 015.',
  },
  {
    id: 'cost_estimation',
    title: 'Cost estimate',
    area: 'House plans',
    brief: true,
    built: true,
    backing: [],
    follows: 'plan_generation',
    needs: ['rate_source'],
    note: 'Quantities from the plan for every line; rupee ranges only from a published rate card with its source, city and date, once members may see them (SD-12 B); other lines say "No rate yet". Quotations are shown apart. Prompt 016.',
  },
  {
    id: 'plan_generation',
    title: 'House plans',
    area: 'House plans',
    brief: true,
    built: true,
    backing: [feature('plan_studio')],
    note: 'Plans API (features.plan_studio) and web Plan Studio (PLAN_STUDIO, same default).',
  },
  {
    id: 'design_exports',
    title: 'Exports',
    area: 'Room design',
    brief: true,
    built: true,
    backing: [feature('board_export'), feature('plan_sheets')],
    note: 'Board PDF (features.board_export) and plan drawing sheets (features.plan_sheets).',
  },
  {
    id: 'sharing',
    title: 'Sharing',
    area: 'Ideas and boards',
    brief: true,
    built: true,
    backing: [],
    note: 'Sub-switch for sharing boards into a conversation and room design links. Prompt 018 first stage: a room redesign version as a view-only link that always ends (7 or 30 days) or sent to a professional in a conversation, with the same "private or has expired" words for every failed open; named approval of a version by its owner (never Tatva AI). Room redesign sharing also needs ai_redesign.',
  },
  {
    id: 'supplier_onboarding',
    title: 'Supplier accounts',
    area: 'Products',
    brief: true,
    built: true,
    backing: [],
    requires: ['catalogue', 'web_sign_in'],
    note: 'Prompt 017 first stage (D-EC-06 decided): staff add members to a supplier organisation by phone number; members sign in on the web at /supplier, upload sheets into review (005 pipeline), propose profile changes staff publish, and answer "Ask the supplier" enquiries. Public supplier page at /suppliers. No reviews (D-EC-10), no prices (D-EC-0601), no supplier screens in the phone app (D-EC-14). Sub-switch of the catalogue and web sign-in.',
  },
  {
    id: 'professional_workflows',
    title: 'Professional Tatva AI drafts',
    area: 'People and projects',
    brief: true,
    built: true,
    backing: [capability('pro_brief'), capability('boq_draft'), capability('client_update')],
    requires: ['ai'],
    needs: ['ai_key'],
    note: 'Brief, quantities and client update drafts for professionals. Needs a real AI key.',
  },
  {
    id: 'project_management',
    title: 'Project record',
    area: 'People and projects',
    brief: true,
    built: true,
    backing: [feature('project_record')],
    note: 'Projects and estimates in a conversation (features.project_record).',
  },
  {
    id: 'web_sign_in',
    title: 'Web sign-in',
    area: 'Web',
    brief: false,
    built: true,
    backing: [{ key: 'features.web_member_signin', field: 'enabled' }],
    testingDefault: false,
    note: 'Built by the BF series (DS-008): phone-code sign-in on the web, checked by 003a (D-EC-07). The stored switch decides in every environment; on in staging since 20 Nov 2026.',
  },
  {
    id: 'ai',
    title: 'Tatva AI area',
    area: 'Tatva AI helpers',
    brief: false,
    built: true,
    backing: [feature('ai')],
    note: 'Consent, Tatva AI history and every Tatva AI route (features.ai).',
  },
  {
    id: 'design_brief',
    title: 'Brief from words',
    area: 'Tatva AI helpers',
    brief: false,
    built: true,
    backing: [capability('design_brief')],
    requires: ['ai'],
    needs: ['ai_key'],
    note: 'ai.capabilities.design_brief.',
  },
  {
    id: 'moodboard',
    title: 'Tatva AI moodboard',
    area: 'Tatva AI helpers',
    brief: false,
    built: true,
    backing: [capability('moodboard')],
    requires: ['ai'],
    needs: ['ai_key'],
    note: 'ai.capabilities.moodboard.',
  },
  {
    id: 'design_assistant',
    title: 'Design assistant',
    area: 'Tatva AI helpers',
    brief: false,
    built: true,
    backing: [capability('design_assistant')],
    requires: ['ai', 'design_canvas'],
    needs: ['ai_key'],
    note: 'Conversation in the room designer (ai.capabilities.design_assistant).',
  },
  {
    id: 'plan_ai',
    title: 'Plan Tatva AI helpers',
    area: 'Tatva AI helpers',
    brief: false,
    built: true,
    backing: [
      capability('plan_brief'),
      capability('plan_edit'),
      capability('plan_explain'),
      capability('plan_render'),
    ],
    requires: ['ai', 'plan_generation'],
    needs: ['ai_key'],
    note: 'Brief, edit, explain and render for plans (ai.capabilities.plan_*).',
  },
  {
    id: 'plan_generator_v2',
    title: 'Plan generator version 2',
    area: 'House plans',
    brief: false,
    built: true,
    backing: [feature('plan_generator_v2')],
    requires: ['plan_generation'],
    note: 'Default layout engine v2 (features.plan_generator_v2, web PLAN_GENERATOR_V2).',
  },
  {
    id: 'canvas_prefs',
    title: 'Ideas preferences',
    area: 'Ideas and boards',
    brief: false,
    built: true,
    backing: [feature('canvas_prefs')],
    note: 'Preference picker and soft filter on Ideas (features.canvas_prefs).',
  },
  {
    id: 'licensed_content',
    title: 'Licensed outside content',
    area: 'Ideas and boards',
    brief: false,
    built: true,
    backing: [feature('licensed_content')],
    testingDefault: false,
    note: 'A legal gate (OD-01), not a test switch: stays as stored on staging too.',
  },
  {
    id: 'studio',
    title: 'Design Studio browse',
    area: 'Design Studio',
    brief: false,
    built: true,
    backing: [feature('studio')],
    note: 'Design Studio feed and detail (features.studio).',
  },
  {
    id: 'studio_foryou',
    title: 'For you feed',
    area: 'Design Studio',
    brief: false,
    built: true,
    backing: [feature('studio_foryou')],
    requires: ['studio'],
    note: 'features.studio_foryou.',
  },
  {
    id: 'studio_web',
    title: 'Design Studio on the web',
    area: 'Design Studio',
    brief: false,
    built: true,
    backing: [feature('studio_web')],
    requires: ['studio'],
    note: 'features.studio_web.',
  },
  {
    id: 'studio_facets',
    title: 'Design Studio filters',
    area: 'Design Studio',
    brief: false,
    built: true,
    backing: [feature('studio_facets')],
    requires: ['studio'],
    note: 'features.studio_facets.',
  },
  {
    id: 'community',
    title: 'Community member controls',
    area: 'Design Studio',
    brief: false,
    built: true,
    backing: [feature('community')],
    note: 'features.community. Member posts are not built (MVP-T2-4): this switch carries only Interests and "Not for me". Off hides both, and the Interests screen sends a direct link back to Account.',
  },
  {
    id: 'portfolio_pairing',
    title: 'Before and after pairs in portfolios',
    area: 'People and projects',
    brief: false,
    built: true,
    backing: [{ key: 'features.portfolio', field: 'pairing' }],
    note: 'features.portfolio.pairing.',
  },
  {
    // BF-151 (D-BF-1512, REVIEW): SD-27 addendum of 16 Nov 2026, "behind a switch that is off".
    // Off in staging too (not the D-EC-01 default) until the founder asks for the phone walk.
    id: 'plan_app_viewer',
    title: 'Home plans in the phone app',
    area: 'House plans',
    brief: false,
    built: true,
    backing: [feature('plan_app_viewer')],
    requires: ['plan_generation'],
    testingDefault: false,
    note: 'Read-only plan viewer and the "Ask about this plan" sheet in the phone app (features.plan_app_viewer, seed 051). Editing stays on the web. Stays off in staging until the founder asks for the phone walk.',
  },
  {
    id: 'spatial_index',
    title: 'Spatial Intelligence index',
    area: 'House plans',
    brief: false,
    built: true,
    backing: [feature('spatial_index')],
    note: 'SI-002: the read-only, uncalibrated 0 to 10 Spatial Intelligence index with per-pillar reasons, confidence and method (TATVA-DOCS/39-SPATIAL-INTELLIGENCE). On in local and staging, off in production (seed 056) until the founder signs. Never shown as a professional assessment until architect calibration (SI-008).',
  },
  {
    id: 'spatial_capture',
    title: 'Plan upload and confirm',
    area: 'House plans',
    brief: false,
    built: true,
    backing: [feature('spatial_capture')],
    note: 'SI-003: an uploaded plan (read by the wall finder) is confirmed before scoring: scale, boundaries, room types and the entrance (captureRequirements / isConfirmedForScoring in @tatva/design, the checklist in SpatialCaptureConfirm). On in local and staging, off in production (seed 060). The server upload pipeline is a separate step.',
  },
  {
    id: 'spatial_findings',
    title: 'Findings on the plan',
    area: 'House plans',
    brief: false,
    built: true,
    backing: [feature('spatial_findings')],
    note: 'SI-004: the read-only findings list from the index, each with colour, icon, a severity word and reasoning (selectFindings in @tatva/design, rendered by SpatialFindingsPanel). On in local and staging, off in production (seed 058) until the founder turns it on. The drawn on-plan overlay (highlighting the room on the drawing) is a later step.',
  },
  {
    id: 'spatial_recommendations',
    title: 'Recommendations and rescore',
    area: 'House plans',
    brief: false,
    built: true,
    backing: [feature('spatial_recommendations')],
    note: 'SI-005: the read-only recommendations list, non-structural first, with estimated gains (recommendationsForIndex in @tatva/design, rendered by SpatialRecommendationsPanel). On in local and staging, off in production (seed 058). The Canvas deep-link and the before/after rescore on save are a later step.',
  },
  {
    id: 'spatial_report',
    title: 'Spatial Snapshot report',
    area: 'House plans',
    brief: false,
    built: true,
    backing: [feature('spatial_report')],
    note: 'SI-006: the on-screen one-page Snapshot of the index, findings and one correction with the honest limitations note (assembleSnapshotReport in @tatva/design, rendered by SpatialReportView). On in local and staging, off in production (seed 058). The downloadable PDF reuses the export pipeline and is a later step.',
  },
  {
    id: 'spatial_simulation',
    title: 'Sun-path and heatmaps',
    area: 'House plans',
    brief: false,
    built: true,
    backing: [feature('spatial_simulation')],
    note: 'SI-007: the 24-hour sun-path shading, the circulation heatmap and the cross-ventilation overlay on the plan (sunPathSeries, roomSunByHour, circulationHeatmap, ventilationEstimate in @tatva/design, drawn by the Plan Studio canvas). On in local and staging, off in production (seed 059) until the founder turns it on.',
  },
  {
    id: 'spatial_ai',
    title: 'Spatial Tatva AI explanations',
    area: 'House plans',
    brief: false,
    built: true,
    backing: [capability('spatial_explain')],
    requires: ['ai', 'spatial_findings'],
    needs: ['ai_key'],
    note: 'SI-008: a model rewords the engine explanation of a Spatial finding in plain words (ai.capabilities.spatial_explain, POST /plans/:id/spatial-explain). The model never sets a number, score, severity or verdict; without the capability, consent or a key the engine template answers. Calibration and the "professional assessment" wording stay a separate founder sign-off (/admin/spatial/calibration).',
  },
  // ARD 03C: the AI Redesign workspace (D-ARD-01). Projects, settings and versions work without a
  // key; Generate reads the room_redesign state (ai_redesign) and answers "not set up" without one.
  {
    id: 'ai_workspace',
    title: 'Tatva AI Redesign workspace',
    area: 'Room photo and Tatva AI',
    brief: false,
    built: true,
    backing: [],
    requires: ['ai', 'room_upload'],
    note: 'Workspace projects, settings draft, generate, keep and versions (ARD 03C API; web screens 04A, phone 04B). Generate uses ai.capabilities.room_redesign and needs an image AI key.',
  },
  {
    id: 'ai_workspace_references',
    title: 'Workspace reference pictures',
    area: 'Room photo and Tatva AI',
    brief: false,
    built: true,
    backing: [],
    requires: ['ai_workspace'],
    note: 'Up to 3 own inspiration pictures with a role each (style, colour, material, furniture, lighting, layout), read by ai.capabilities.reference_analysis (ARD 08). Generation uses the readings as words and sends the pictures only to an image service that takes references and never trains on inputs.',
  },
  {
    id: 'ai_workspace_edits',
    title: 'Workspace change one part',
    area: 'Room photo and Tatva AI',
    brief: false,
    built: true,
    backing: [],
    requires: ['ai_workspace'],
    note: 'Change a part: brush, eraser, box and lasso (lasso on the web) over a version, then an edit type and words. Everything outside the marked area is composited back from the previous version (ARD 09). Needs ai.capabilities.room_edit and an image AI key; answers not set up without one.',
  },
  {
    id: 'ai_workspace_chat',
    title: 'Workspace chat',
    area: 'Room photo and Tatva AI',
    brief: false,
    built: true,
    backing: [],
    requires: ['ai_workspace'],
    note: 'Ask for a change in your own words (ARD 10). Claude plans one structured intent inline (ai.capabilities.design_turn); code checks it and runs at most one image step through the same generation or edit flow as the buttons, and the reply lists what will change before anything changes. Image steps need an image AI key.',
  },
  {
    id: 'ai_workspace_segmentation',
    title: 'Workspace tap to select',
    area: 'Room photo and Tatva AI',
    brief: false,
    built: true,
    backing: [],
    requires: ['ai_workspace_edits'],
    needs: ['ai_key'],
    note: 'Tap an object to select it (room_segment, ARD 09). Needs a segmentation service that never trains on inputs: fal (FAL_KEY) allows training, so the registry refuses it for member photos and tap-to-select answers not set up; drawing still works.',
  },
  {
    id: 'ai_workspace_scene',
    title: 'Workspace approximate room',
    area: 'Room photo and Tatva AI',
    brief: false,
    built: true,
    backing: [],
    requires: ['ai_workspace', 'design_canvas'],
    note: 'Make an approximate room in the room designer from the photo reading and sizes the member types (ARD 11). No Tatva AI call; labelled "Approximate layout from a photo" until the sizes are confirmed on site.',
  },
  {
    id: 'ai_project_chat',
    title: 'Project-aware chat',
    area: 'Room photo and Tatva AI',
    brief: false,
    built: true,
    backing: [feature('ai_project_chat')],
    requires: ['ai_workspace_chat'],
    note: 'AI3-06: the workspace chat may name engine tools (size_pieces, check_clearances, compute_quantities, lookup_knowledge, get_project_memory) from a closed list; code runs them, at most four a turn, and every figure in the reply cites a tool result or is removed. "What Tatva remembers" lists the lines the member asked Tatva AI to keep. The tool loop also needs the design_turn t3 prompt row active (seed 104 stores it inactive), so switching this on alone leaves the planner as it is.',
  },
  {
    id: 'design_spec',
    title: 'Design specification',
    area: 'Room photo and Tatva AI',
    brief: false,
    built: true,
    backing: [feature('design_spec')],
    requires: ['ai_workspace'],
    note: 'AI3-08: the "Spec" tab and its PDF. Pieces with a size and where it comes from (measured, catalogue size or template estimate), materials by surface, switch boards, the concept\'s lighting ideas, open items for every missing or estimated size, and the design status. Built from the concept, the room made from it, catalogue matches and knowledge notes; no Tatva AI call, no price.',
  },
  {
    id: 'furniture_spec',
    title: 'Furniture spec',
    area: 'Room photo and Tatva AI',
    brief: false,
    built: true,
    backing: [feature('furniture_spec')],
    requires: ['ai_workspace'],
    note: 'AI3-09: "Design a dining chair" in the Spec tab. One Tatva AI call (furniture_spec, ai.capabilities switch and the active p1 prompt row) proposes values; code keeps the member\'s own values, keeps a proposal only inside a Tatva range rule (FUR-*, warnings only), lists every other required parameter as missing, and takes materials only from knowledge items and manufacturer-confirmed catalogue finishes. Structure always "needs test data"; status stays Early design. The concept picture uses the AI3-07 route (features.image_generate).',
  },
  {
    id: 'validation_records',
    title: 'Engineering checks',
    area: 'Room photo and Tatva AI',
    brief: false,
    built: true,
    backing: [feature('validation_records')],
    requires: ['design_spec'],
    note: 'AI3-10: "Checks" in the Spec tab. Code runs the room rules, the furniture parameter check and three closed-form indicators (shelf and seat sag beam.ss.udl@1, storage tipping storage.tip.ratio@1, chair base overhang chair.base.overhang@1) and writes one append-only validation record per check with every input and its source. Methods are draft until an engineer approves them, so results read "indicator" and never lift the design status. Also lets a verified professional name the scope of a design approval (aesthetic, dimensional; structural and construction stay closed while validation.production_approvers is nobody).',
  },

  {
    id: 'spatial_plan',
    title: 'Plan a room from its sizes',
    area: 'Room photo and Tatva AI',
    brief: false,
    built: true,
    backing: [feature('spatial_plan')],
    requires: ['ai_workspace_scene'],
    note: "AI3-11: POST /workspace/spatial-plans (no screen yet). The member types the room sizes and names the furniture; code makes a room designer room from the sizes (the ARD 11 typed-room path, no photo needed), places the named pieces from demo templates, measures up to three clearance lines, and writes the layout in words from the scene positions. The explanation is the engine's template, reworded by Tatva AI only when spatial_explain is switched on (it may not add a number). A concept picture whose words carry the layout starts only when features.image_generate, its capability switch, a route and the spatial_plan.p1 prompt row exist. Every size is an estimate; the status stays Early design.",
  },

  // AI3-12: kept only with consent, so ON in testing must not bypass the stored switch.
  {
    id: 'dataset_signals',
    title: 'Revision reasons and preference pairs',
    area: 'Room photo and Tatva AI',
    brief: false,
    built: true,
    backing: [feature('dataset_signals')],
    testingDefault: false,
    note: 'AI3-12: after a professional saves a new version of a room designer design (phone) or a canvas (web), a one-tap picker asks why it changed (client asked, space or clearance, budget, look and style, fixing a mistake, a Tatva check). The tap is the consent for that one answer; only the code is kept (design_revisions), never free text. When a member keeps a Tatva AI concept, the kept output and the others of that run are kept as preference pairs (ai_preference_pairs) only while the member has an ai_evaluation consent; no screen asks for it yet (notice text waits for counsel), so no pair is written. A withdrawal of that consent marks every row of the person withdrawn.',
  },
  {
    id: 'studio_ux',
    title: 'Studio layout',
    area: 'Room photo and Tatva AI',
    brief: false,
    built: true,
    backing: [feature('studio_ux')],
    requires: ['ai_workspace'],
    note: "AI3-14: the Studio layout over the same workspace data, no new route. Web: project steps and versions on the left, the picture and its actions in the centre, Tatva AI, Inspector, Spec and Checks tabs on the right. Phone: the sheet tabs Design, Tatva AI, Spec and Checks with the project steps on top. Studio home lists only the starts that exist (photo, idea, floor plan, your designs, moodboards on the phone). Every action shows only when its own switch and route are on. Off: today's layout.",
  },

  // G-01: the dark token set (D-G-09). Built and shipped off: the stored switch decides in every
  // environment (testingDefault false) so staging never renders dark before the founder says so.
  {
    id: 'dark_theme',
    title: 'Dark theme on the web',
    area: 'Web',
    brief: false,
    built: true,
    backing: [feature('dark_theme')],
    testingDefault: false,
    note: 'G-01: the dark colour tokens (@tatva/tokens css/tatva-dark.css) apply on the web only when this switch is on and the founder records D-G-09 as on. Off means the web sets data-theme="light" on every page, so nothing renders dark. Photos are never inverted or dimmed. Off in every environment (seed 065). The phone has no dark theme yet.',
  },
  // G-03: the web member shell. Built and shipped off in every environment (seed 066): it also
  // needs WEB_MEMBER_SIGNIN=on on the web host, so the stored switch decides even on staging.
  {
    id: 'web_member_shell',
    title: 'Member area on the web',
    area: 'Web',
    brief: false,
    built: true,
    backing: [feature('web_member_shell')],
    testingDefault: false,
    note: 'G-03: the signed-in web shell (left rail, /home, /projects, /library, /notifications, /account). Shown only when this switch is on and the web host has WEB_MEMBER_SIGNIN=on. Off in every environment (seed 066) until the founder turns it on. Full-screen tools keep their own layouts.',
  },
  // G-04: the editorial public website. Seeded off (seed 067); like every new feature it reads on in
  // local and staging (no testingDefault false), so staging shows the new site and production keeps
  // the G-03 interim home until the founder turns it on.
  {
    id: 'site_editorial',
    title: 'Editorial website',
    area: 'Web',
    brief: false,
    built: true,
    backing: [feature('site_editorial')],
    note: 'G-04: the editorial homepage and the /product, /studio, /ai, /pricing, /search and /welcome pages on the public web host. Off: the G-03 interim home stays and those pages answer 404. Sections without real data (stored captures, consented Tatva AI demonstrations) are absent, never mocked. Off in production (seed 067), on in local and staging.',
  }, // G-05: the public collections read routes. Seeded off (seed 068); on in local and staging.
  {
    id: 'design_collections',
    title: 'Design collections',
    area: 'Web',
    brief: false,
    built: true,
    backing: [feature('design_collections')],
    note: 'G-05: GET /taxonomy/nodes, /collections, /collections/{slug}, /collections/{slug}/items and /collections/items/{id}. Off answers 404 FEATURE_OFF. Not the `collections` flag, which means Boards (TD-06). Pages come in G-07 (web) and G-08 (phone). Off in production (seed 068).',
  }, // G-06: the staff Collections workspace. Seeded off (seed 069); on in local and staging.
  {
    id: 'design_collections_admin',
    title: 'Collections console',
    area: 'Web',
    brief: false,
    built: true,
    backing: [feature('design_collections_admin')],
    note: 'G-06: the console Collections group (Taxonomy, Collections, Ingestion, Tagging, Expiry) and the /admin/collections and /admin/taxonomy/nodes routes. Off answers 404 FEATURE_OFF. Public reads stay behind design_collections. Off in production (seed 069).',
  }, // G-08: Collections on the phone. Seeded off (seed 071); on in local and staging. Also needs
  // design_collections for the data.
  {
    id: 'design_collections_app',
    title: 'Collections in the app',
    area: 'Web',
    brief: false,
    built: true,
    backing: [feature('design_collections_app')],
    requires: ['design_collections'],
    note: 'G-08: the Collections segment in the Ideas tab and the phone collections and design screens. Shown only with design_collections on too. Off in production (seed 071).',
  },
  // G-10: the project spine. Seeded off (seed 072); on in local and staging.
  {
    id: 'project_spine',
    title: 'Projects and library',
    area: 'Web',
    brief: false,
    built: true,
    backing: [feature('project_spine')],
    note: 'G-10: project members and assets (/home-projects/{id}/assets and /members, /me/project-invites, /me/projects, /me/library, save to project from collections), the web /projects and /library pages and the phone Projects and Library rows. While on, the worker links existing designs and boards into each owner\'s "My designs" project (J-55). Off answers 404 FEATURE_OFF. Off in production (seed 072).',
  },
  // G-11: seeded off (seed 073); the stored switch decides (no testingDefault would turn on spend).
  // The route also checks ai.capabilities.<capability> through the gateway (a backing would OR them).
  {
    id: 'image_edit',
    title: 'Change one part of a picture',
    area: 'Room photo and Tatva AI',
    brief: false,
    built: true,
    backing: [feature('image_edit')],
    requires: ['ai'],
    needs: ['ai_key'],
    testingDefault: false,
    note: 'G-11: masked edits (POST /workspace/projects/{id}/masked-edits): only the painted part changes; the composite keeps every pixel outside the mask (outside_changed_px 0) and makes a new ai_edit version. Also needs ai.capabilities.room_edit and the image key; without the key it answers not set up yet.',
  },
  // G-11: seeded off (seed 073); the stored switch decides (no testingDefault would turn on spend).
  // The route also checks ai.capabilities.<capability> through the gateway (a backing would OR them).
  {
    id: 'image_generate',
    title: 'New picture from words',
    area: 'Room photo and Tatva AI',
    brief: false,
    built: true,
    backing: [feature('image_generate')],
    requires: ['ai'],
    needs: ['ai_key'],
    testingDefault: false,
    note: 'G-11 and AI3-07: text to image (POST /ai/images/generate) and Start from an idea (POST /ai/images/concepts: furniture, ceiling, wall and exterior concepts). No route is seeded: seed 102 records why (Gemini text to image not yet confirmed from vendor docs); staff add the route (gemini, fallback openai-image) after a staging check. It also needs ai.capabilities.image_generate and an image key, and stays off by seed until the founder switches it on.',
  },
  // G-11: seeded off (seed 073); the stored switch decides (no testingDefault would turn on spend).
  // The route also checks ai.capabilities.<capability> through the gateway (a backing would OR them).
  {
    id: 'image_outpaint',
    title: 'Extend a picture',
    area: 'Room photo and Tatva AI',
    brief: false,
    built: true,
    backing: [feature('image_outpaint')],
    requires: ['ai'],
    needs: ['ai_key'],
    testingDefault: false,
    note: 'G-11: widen a picture (POST /ai/images/{outputId}/outpaint): pad, a generated mask for the new area, the edit call and the composite. Needs ai.capabilities.image_outpaint and the image key.',
  },
  // G-11: seeded off (seed 073); the stored switch decides (no testingDefault would turn on spend).
  // The route also checks ai.capabilities.<capability> through the gateway (a backing would OR them).
  {
    id: 'image_enhance',
    title: 'Improve a picture',
    area: 'Room photo and Tatva AI',
    brief: false,
    built: true,
    backing: [feature('image_enhance')],
    requires: ['ai'],
    needs: ['ai_key'],
    testingDefault: false,
    note: 'G-11: enhance (POST /ai/images/{outputId}/enhance). The basic tier is a fixed adjustment with no Tatva AI (labelled Adjusted, no Tatva AI); the ai tier is an edit call. Needs ai.capabilities.image_enhance; the ai tier also needs the image key.',
  },
  // G-11: seeded off (seed 073); the stored switch decides (no testingDefault would turn on spend).
  // The route also checks ai.capabilities.<capability> through the gateway (a backing would OR them).
  {
    id: 'image_upscale',
    title: 'Enlarge a picture',
    area: 'Room photo and Tatva AI',
    brief: false,
    built: true,
    backing: [feature('image_upscale')],
    requires: ['ai'],
    needs: ['ai_key'],
    testingDefault: false,
    note: 'G-11: upscale (POST /ai/images/{outputId}/upscale). Only the fixed Lanczos tier runs (labelled Enlarged, no detail added) until an upscale adapter is chosen by a written bake-off. Needs ai.capabilities.image_upscale.',
  },
  // G-12: the Studio tools in the AI workspace. Seeded off (seed 074); on in local and staging.
  {
    id: 'studio_workspace_v2',
    title: 'Studio workspace tools',
    area: 'Room photo and Tatva AI',
    brief: false,
    built: true,
    backing: [feature('studio_workspace_v2')],
    requires: ['ai_workspace'],
    note: 'G-12: the mask layer (brush, eraser, lasso, box, undo, keyboard), masked Edit and Remove, and the version tools (variations, extend frame, enhance, upscale) under the stage. Each tool also needs its G-11 flag and capability; without the image key the route answers not set up yet. Off in production (seed 074).',
  },
  // G-13: the Creative Canvas on the web. Seeded off (seed 075); on in local and staging.
  {
    id: 'canvas_web',
    title: 'Creative Canvas',
    area: 'Web',
    brief: false,
    built: true,
    backing: [feature('canvas_web')],
    note: 'G-13: /canvas and /canvas/{id} on the web (Konva), the /canvas/documents routes (documents, op batches with field merge, imports), and A4 boards as documents with one frame (J-56, only while on). Not design_canvas (the phone room designer). Off answers 404 FEATURE_OFF. Off in production (seed 075).',
  },
  // G-14: the canvas interior tools. Seeded off (seed 076); on in local and staging.
  {
    id: 'canvas_interior_tools',
    title: 'Canvas interior tools',
    area: 'Web',
    brief: false,
    built: true,
    backing: [feature('canvas_interior_tools')],
    requires: ['canvas_web'],
    note: 'G-14: the canvas import panel sources beyond uploads and project assets (collections, Studio versions, catalogue products and finishes, plans, boards), product cards with match labels and no price, palettes from a picture, arrangement presets and Present mode, and Send to Canvas from Studio. Off answers 404 FEATURE_OFF on the new sources. Off in production (seed 076).',
  },
  // G-15: canvas export, comments and sharing. Seeded off (seed 077); on in local and staging.
  {
    id: 'canvas_export',
    title: 'Canvas export',
    area: 'Web',
    brief: false,
    built: true,
    backing: [feature('canvas_export')],
    requires: ['canvas_web'],
    note: 'G-15: PNG, JPG and PDF of a selection, frames or the whole canvas on the canvas-export queue, keeping Made with Tatva AI marks, match labels and credits; optional project asset. Off answers 404 FEATURE_OFF. Off in production (seed 077).',
  },
  {
    id: 'canvas_comments',
    title: 'Canvas comments',
    area: 'Web',
    brief: false,
    built: true,
    backing: [feature('canvas_comments')],
    requires: ['canvas_web'],
    note: 'G-15: comment threads pinned to an element or a point, replies, mentions of project people, resolve and reopen, read markers. Off answers 404 FEATURE_OFF. Off in production (seed 077).',
  },
  {
    id: 'canvas_sharing',
    title: 'Canvas sharing and versions',
    area: 'Web',
    brief: false,
    built: true,
    backing: [feature('canvas_sharing')],
    requires: ['canvas_web'],
    note: 'G-15: view-only and comment-only links (hashed tokens, expiry, revoke), the shared viewer page, and named versions with restore as a new version. Off answers 404 FEATURE_OFF. Off in production (seed 077).',
  },
  // G-16: live canvas editing. Seeded off (seed 078); on in local; no service is deployed (D-G-06).
  {
    id: 'canvas_realtime',
    title: 'Canvas live editing',
    area: 'Web',
    brief: false,
    built: true,
    backing: [feature('canvas_realtime')],
    requires: ['canvas_web'],
    note: 'G-16: live edits, cursors and selections through the realtime service (Yjs over Hocuspocus), persisted through the canvas write path. D-G-06: built and tested locally; no Railway service exists, so staging answers 503 on the ticket route and the canvas stays on the save path. Off in production (seed 078).',
  },
  // G-17: the canvas on the phone. Seeded off (seed 081); on in local and staging.
  {
    id: 'canvas_phone',
    title: 'Canvas on the phone',
    area: 'Ideas and boards',
    brief: false,
    built: true,
    backing: [feature('canvas_phone')],
    requires: ['canvas_web'],
    note: 'G-17: the app opens canvases (and A4 boards that J-56 moved into canvases) in the canvas editor: pan, zoom, select, move, resize, rotate, layers, align, comments, versions, present, offline saving. Off keeps the A4 board editor exactly as before. Off in production (seed 081).',
  },
  // G-21: a web flag (PLAN_INPUT); on in local and staging by the registry default, off in production.
  {
    id: 'plan_input',
    title: 'Plans from drawings',
    area: 'House plans',
    brief: false,
    built: true,
    backing: [feature('plan_input')],
    requires: ['spatial_capture'],
    note: 'G-21: Plan Studio reads a DXF (walls from line pairs, doors and windows from cuts and blocks, room names from words), the drawn lines of a PDF page (page picker), and photos of hand sketches (sketch mode); every element shows a band (Read clearly, Check this, Not sure) and a review list. DWG answers not available yet (D-AE-07). The drawing stays in the browser. Off in production.',
  },
  // G-22: web flags (PLAN_TAPE_MEASURE, PLAN_CEILINGS, PLAN_SAVED_CAMERAS); on in local and staging by
  // the registry default, off in production.
  {
    id: 'plan_tape_measure',
    title: 'Plan wall lengths',
    area: 'House plans',
    brief: false,
    built: true,
    backing: [feature('plan_tape_measure')],
    requires: ['plan_generation'],
    note: 'G-22: the "Wall lengths" switch draws a running dimension along every wall and the overall width and depth of the floor (runningDimensions in @tatva/design), on top of the DS-029 tape measure and room sizes, which already existed. Off in production.',
  },
  {
    id: 'plan_ceilings',
    title: 'Plan ceilings and sun in 3D',
    area: 'House plans',
    brief: false,
    built: true,
    backing: [feature('plan_ceilings')],
    requires: ['plan_generation'],
    note: 'G-22: 3D ceilings per room (optional ceiling_height_mm on PlanRoom; hidden in orbit, shown in walk; a switch changes it), hinged doors standing open at 60 degrees, and the sun at an hour of today for the plan (central India when no city is known, said in words). Off in production.',
  },
  {
    id: 'plan_specification',
    title: 'Plan exact product specification',
    area: 'House plans',
    brief: false,
    built: true,
    backing: [feature('plan_specification')],
    requires: ['plan_generation'],
    note: 'Scenario 2 W3.01: a Specification panel per room surface and element names the exact product (maker, the maker code or SKU, finish, sheen, coats and the code source) instead of a colour name, with a schedule download. A RAL or NCS code is never stored or shown without a source. Off in production.',
  },
  {
    id: 'plan_modules',
    title: 'Plan modular kitchen cabinets',
    area: 'House plans',
    brief: false,
    built: true,
    backing: [feature('plan_modules')],
    requires: ['plan_generation'],
    note: 'Scenario 2 W3.03: cabinet runs on kitchen walls filled with library modules and fillers, checked against windows, doors, furniture and the work aisle, with a cabinet schedule (PDF), parts, hardware and cut list (CSV). No machine code. Off in production.',
  },
  {
    id: 'plan_panels',
    title: 'Plan wall panels',
    area: 'House plans',
    brief: false,
    built: true,
    backing: [feature('plan_panels')],
    requires: ['plan_generation'],
    note: 'Scenario 2 W3.05: feature and TV wall panels (fluted, slatted, shaker, wainscot, stone-look, PU or WPC, acoustic, metal or glass) on a wall face, cut round openings, with a panel schedule, BOQ lines that reduce the wall paint area, and a DXF profile (geometry only). Off in production.',
  },
  {
    id: 'estimate_fill_from_plan',
    title: 'Estimate fill from plan',
    area: 'House plans',
    brief: false,
    built: true,
    backing: [feature('estimate_fill_from_plan')],
    requires: ['plan_generation'],
    note: 'Scenario 2 W3.06: the professional fills a project estimate draft from the linked plan\'s BOQ quantities (room, quantity, unit, a "From plan vN" source per line, the specification code where one exists, and a rate card band when chosen). Needs the project record. Off in production.',
  },
  {
    id: 'plan_saved_cameras',
    title: 'Plan saved 3D views',
    area: 'House plans',
    brief: false,
    built: true,
    backing: [feature('plan_saved_cameras')],
    requires: ['plan_generation'],
    note: 'G-22: "Save this view" in 3D keeps named views with the plan (optional cameras on PlanScene, still plan-2), to go back to or remove; an undoable plan change. Off in production.',
  },
  // G-23: web flags (PLAN_EXPORT_IFC, PLAN_EXPORT_BOQ_XLSX); on in local and staging, off in production.
  {
    id: 'plan_export_ifc',
    title: 'Plan IFC4 export',
    area: 'House plans',
    brief: false,
    built: true,
    backing: [feature('plan_export_ifc')],
    requires: ['plan_generation'],
    note: 'G-23 (D-G-08 decided under 8.1): IFC4 written in the browser from the plan (planIfc in @tatva/design, no runtime dependency): storeys, walls with openings and hosted doors and windows (W1.06: walls are the joined outlines the drawings use, with path connections at corners), stairs as IfcStair, spaces with net floor area, floor slabs, furniture boxes, Pset_TatvaProvenance, the precision sentence in the header. Read back with web-ifc 0.0.79 in the worker tests. Off in production.',
  },
  {
    id: 'plan_export_boq_xlsx',
    title: 'Plan BOQ spreadsheet',
    area: 'House plans',
    brief: false,
    built: true,
    backing: [feature('plan_export_boq_xlsx')],
    requires: ['plan_generation'],
    note: 'G-23: the BOQ as an XLSX workbook (a summary and one sheet per floor; quantities as numbers; no prices), written in the browser by a dependency-free writer; the precision sentence in row 1. Off in production.',
  },
  // G-24: seeded off (seed 088); the stored switch decides everywhere (testingDefault false), so staging
  // testers are not blocked from AI runs until staff give them credits.
  {
    id: 'credits',
    title: 'Credits for Tatva AI runs',
    area: 'Room photo and Tatva AI',
    brief: false,
    built: true,
    backing: [feature('credits')],
    requires: ['ai'],
    testingDefault: false,
    note: 'G-24 (D-G-10 default): a credit balance per member; Tatva AI runs with a price are refused when the available balance is short (409 INSUFFICIENT_CREDITS) and charged once when they finish with something stored; failed or empty runs are not charged; staff grant and revoke with a reason (super admin, audited). Prices per capability are provisional until live runs. No payments (MVP-D-002): the plans page says payments are not set up yet.',
  },
  // G-26: seeded off (seed 089); on in local and staging by the registry default.
  {
    id: 'admin_job_failures',
    title: 'Failed background jobs in the console',
    area: 'Web',
    brief: false,
    built: true,
    backing: [feature('admin_job_failures')],
    note: 'G-26 (TD-13, TD-14): every worker queue writes its final failures to job_failures (ids only) and Sentry; the console Queues page lists them, and Ops retry or discard with a reason (audited job_failure.retry and job_failure.discard). The list reads with the switch off; retry and discard need it on.',
  },
  // Scenario 2 W2.02: Make a brief from a board. Seeded off (seed 101).
  {
    id: 'board_brief',
    title: 'Board to brief',
    area: 'Web',
    brief: false,
    built: true,
    backing: [feature('board_brief')],
    requires: ['canvas_web'],
    note: 'Scenario 2 W2.02: POST /canvas/documents/{id}/interpret and the brief panel. Runs on the design_brief capability with prompt board-1 (D-S2-2201); every field cites visible board items, sizes are removed, colours and styles are set by code. Off answers AI_DISABLED capability_off. Off in production (seed 100).',
  },
  // AHS-P02.2 contract; AHS-P02.5 part B serves the read and a person's own part edit.
  {
    id: 'part_model',
    title: 'Furniture part model',
    area: 'House plans',
    brief: false,
    built: true,
    backing: [feature('part_model')],
    requires: ['plan_generation'],
    note: "AHS-P02.2 and AHS-P02.5: an optional typed part spec (named parts, frames, cuts, bevels) on a Plan Studio furniture piece, made only by a family generator from params. GET /plans/{id}/parts and POST /plans/{id}/parts/apply (set_part_spec, edit_part_params, set_part_finish, clear_part_spec); 404 while off. AHS-P02.7: POST /plans/{id}/parts/proposals asks Tatva AI for a proposal (also needs ai.capabilities.part_model, seed 120, off everywhere); code builds the parts and nothing is applied. AHS-P03.3: GET /plans/{id}/parts carries each piece's checks, and the web Plan Studio inspector shows a read-only Checks section for a modelled piece (web PART_MODEL). Off in production (seed 117).",
  },
  // P2.5 design parity: new data-sharing words ("Meera will see", "No contact details are shared")
  // that counsel has not read, so the stored switch decides in every environment (seed 141, off).
  {
    id: 'enquiry_project_share',
    title: 'Share a project with an enquiry',
    area: 'People and projects',
    brief: false,
    built: true,
    backing: [feature('enquiry_project_share')],
    requires: ['project_spine'],
    testingDefault: false,
    note: 'P2.5 design parity (screens 083 to 087): on the phone enquiry screen a homeowner picks one of their home projects and ticks its brief, boards and plans; the professional sees exactly those (a project_share card and the Shared project screen). Grants reuse the board and plan conversation shares; the brief is a snapshot. POST /conversations with project_share and GET /conversations/{id}/project-shares/{shareId} answer 404 while off. A legal gate: the sharing words wait for counsel, so local and staging keep the stored switch too. Off everywhere (seed 141).',
  },
];

export const FEATURE_FLAG_BY_ID: ReadonlyMap<FeatureFlagId, FeatureFlagDef> = new Map(
  FEATURE_FLAGS.map((f) => [f.id, f]),
);

/** `settings.features.flags` (seed 039): per-environment staff overrides, empty by default. */
export const FEATURE_FLAGS_KEY = 'features.flags';
export const FeatureFlagsSetting = z
  .object({ overrides: z.partialRecord(FeatureFlagId, z.boolean()) })
  .strict();
export type FeatureFlagsSetting = z.infer<typeof FeatureFlagsSetting>;

/** The settings keys flags own, for the settings overlay and the audit history. */
export const FLAG_BACKING_KEYS: readonly string[] = [
  ...new Set(FEATURE_FLAGS.flatMap((f) => f.backing.map((b) => b.key))),
];

/** `key#field`, the lookup name of a stored switch. */
export const backingPath = (b: FlagBacking) => `${b.key}#${b.field}`;

/** Environments where an owned switch defaults to ON (D-EC-01). */
export const TESTING_ENVS: ReadonlySet<FlagEnv> = new Set(['local', 'staging']);

export interface FlagBaseInput {
  appEnv: FlagEnv;
  override: boolean | undefined;
  /** The stored switch: true when any switch the flag owns is on. */
  stored: boolean;
}

/**
 * Rules 1, 3, 4 and 5 for one flag, before `follows` and `requires`. The settings overlay uses this
 * on the switch a flag owns, so every existing check in the API answers the registry's state.
 */
export function flagBase(
  def: FeatureFlagDef,
  input: FlagBaseInput,
): { on: boolean; source: FeatureSource } {
  if (!def.built) return { on: false, source: 'not_built' };
  if (input.override !== undefined) return { on: input.override, source: 'override' };
  if (def.backing.length === 0) return { on: true, source: 'sub_switch' };
  if (TESTING_ENVS.has(input.appEnv) && def.testingDefault !== false) {
    return { on: true, source: 'environment' };
  }
  return { on: input.stored, source: 'switch' };
}

/** The default for an environment with no override and every stored switch off (EC-A-01 columns). */
export function flagDefault(def: FeatureFlagDef, appEnv: FlagEnv): boolean {
  if (!def.built || def.follows) return false;
  if (def.backing.length === 0) return true;
  return TESTING_ENVS.has(appEnv) && def.testingDefault !== false;
}

export interface ResolvedFlag {
  on: boolean;
  state: FeatureState;
  source: FeatureSource;
  /** Present needs that are not met, in registry order. Empty when on and set up, or off. */
  missing: FeatureNeed[];
}

export interface ResolveInput {
  appEnv: FlagEnv;
  overrides: FeatureFlagsSetting['overrides'];
  /** Stored switches by `key#field`; absent counts as off. */
  stored: ReadonlyMap<string, boolean>;
  /** Whether each outside need is met in this environment, or per flag (AI keys differ by route). */
  setUp:
    Readonly<Record<FeatureNeed, boolean>> | ((need: FeatureNeed, id: FeatureFlagId) => boolean);
}

/** Every flag's state (rules 1 to 6). Pure, so the API, the tests and the console agree. */
export function resolveFeatureFlags(input: ResolveInput): Record<FeatureFlagId, ResolvedFlag> {
  const out = new Map<FeatureFlagId, ResolvedFlag>();
  const visit = (id: FeatureFlagId, seen: Set<FeatureFlagId>): ResolvedFlag => {
    const done = out.get(id);
    if (done) return done;
    if (seen.has(id)) throw new Error(`feature flag cycle at ${id}`);
    seen.add(id);
    const def = FEATURE_FLAG_BY_ID.get(id)!;
    let on: boolean;
    let source: FeatureSource;
    if (!def.built) {
      on = false;
      source = 'not_built';
    } else if (def.follows) {
      on = visit(def.follows, seen).on;
      source = 'follows';
    } else {
      const stored = def.backing.some((b) => input.stored.get(backingPath(b)) === true);
      ({ on, source } = flagBase(def, {
        appEnv: input.appEnv,
        override: input.overrides[id],
        stored,
      }));
    }
    if (on && (def.requires ?? []).some((r) => !visit(r, seen).on)) {
      on = false;
      source = 'requires';
    }
    const met = (n: FeatureNeed) =>
      typeof input.setUp === 'function' ? input.setUp(n, id) : input.setUp[n];
    const missing = on ? (def.needs ?? []).filter((n) => !met(n)) : [];
    const resolved: ResolvedFlag = {
      on,
      state: !on ? 'off' : missing.length > 0 ? 'not_set_up' : 'on',
      source,
      missing,
    };
    out.set(id, resolved);
    return resolved;
  };
  for (const f of FEATURE_FLAGS) visit(f.id, new Set());
  return Object.fromEntries(out) as Record<FeatureFlagId, ResolvedFlag>;
}

/** Adapters that may produce AI output in an environment (D-EC-02): the fake only in tests. */
export const FAKE_AI_ENVS: ReadonlySet<FlagEnv> = new Set(['local', 'test']);

// ---------------------------------------------------------------------------------------------
// GET /app/features: the one route the app reads every feature from (EC-003).

export const AppFeature = z.object({ state: FeatureState, missing: z.array(FeatureNeed) });
export type AppFeature = z.infer<typeof AppFeature>;

/**
 * Not strict on purpose: a later build may add flags, and an installed build must keep parsing the
 * answer. A flag missing from the answer counts as off in the app.
 */
export const AppFeatures = z.object({
  flags: z.partialRecord(FeatureFlagId, AppFeature),
});
export type AppFeatures = z.infer<typeof AppFeatures>;

// ---------------------------------------------------------------------------------------------
// GET /admin/features: the console's Feature status page (EC-A-01) and AI providers (EC-A-10).

export const AdminFeatureChange = z
  .object({
    at: z.string(),
    action: z.string(),
    key: z.string().nullable(),
    actor: z.string().nullable(),
    reason: z.string().nullable(),
  })
  .strict();
export type AdminFeatureChange = z.infer<typeof AdminFeatureChange>;

export const AdminFeatureFlag = z
  .object({
    id: FeatureFlagId,
    title: z.string(),
    area: z.string(),
    brief: z.boolean(),
    built: z.boolean(),
    note: z.string(),
    backing: z.array(z.string()),
    follows: FeatureFlagId.nullable(),
    requires: z.array(FeatureFlagId),
    defaults: z
      .object({ local: z.boolean(), staging: z.boolean(), production: z.boolean() })
      .strict(),
    override: z.boolean().nullable(),
    here: z
      .object({
        state: FeatureState,
        source: FeatureSource,
        missing: z.array(FeatureNeed),
      })
      .strict(),
    last_change: AdminFeatureChange.nullable(),
  })
  .strict();
export type AdminFeatureFlag = z.infer<typeof AdminFeatureFlag>;

export const AdminAiProvider = z
  .object({
    name: z.string(),
    /** Yes or no only: the key's value never leaves the server (spec 12.12). Null: needs no key. */
    key_configured: z.boolean().nullable(),
    adapter_built: z.boolean(),
    allowed_here: z.boolean(),
    enabled_in_settings: z.boolean(),
    used_by: z.array(z.string()),
  })
  .strict();
export type AdminAiProvider = z.infer<typeof AdminAiProvider>;

export const AdminFeatureStatus = z
  .object({
    environment: FlagEnv,
    flags: z.array(AdminFeatureFlag),
    needs: z.record(FeatureNeed, z.boolean()),
    providers: z.array(AdminAiProvider),
  })
  .strict();
export type AdminFeatureStatus = z.infer<typeof AdminFeatureStatus>;
