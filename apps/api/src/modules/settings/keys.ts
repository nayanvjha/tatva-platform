import {
  JobFailuresSetting,
  NoticeChannelsSetting,
  ProjectJobBackfillSetting,
  AiFxSetting,
  CreditsSetting,
  PlanInputSetting,
  CatalogueImportLimitsSetting,
  PlanCommentLimitsSetting,
  PlanReviewLimitsSetting,
  PlanSiteVisitLimitsSetting,
  ReviewEligibilitySetting,
  ProductionApproversSetting,
  SiteVisitEligibilitySetting,
  PlanShareLimitsSetting,
  PlanQuoteLimitsSetting,
  PlanLimitsSetting,
  PlanSheetsSetting,
  BoardExportSetting,
  AiConcurrencySetting,
  AiEnvelopeSetting,
  AiIntakeSetting,
  AiKillSwitchSetting,
  AiLimitsSetting,
  AiPausedCapabilitiesSetting,
  AiProvidersSetting,
  AiRetentionSetting,
  AiRoutesSetting,
  AiRunHistorySetting,
  AiTaggingSetting,
  AiCapabilitiesSetting,
  AiChecksSetting,
  AiMaxActiveRunsSetting,
  AiReaperSetting,
  AiWorkflowsContextSetting,
  AiWorkspaceSettings,
  AiTimeoutsSetting,
  AppVersionsSetting,
  BoardsLimitsSetting,
  CallLinkHostsSetting,
  DesignLimitsSetting,
  DiscoveryLaunchSetting,
  DiscoverySearchSetting,
  DiscoveryTimeoutsSetting,
  FeatureSwitchSetting,
  GeometryEvalSetting,
  GeometryExecutorEnabledSetting,
  CollectionsSettings,
  ExpiryWarningDaysSetting,
  TrendingSetting,
  HomeMinimumsSetting,
  HomeProjectLimitsSetting,
  ProjectMembersSetting,
  AiEditSetting,
  CanvasLimitsSetting,
  CanvasCollabSetting,
  RealtimeSetting,
  CanvasExportFeatureSetting,
  InterestsLimitsSetting,
  LibraryImportSetting,
  LibraryMinLongEdgeSetting,
  ModerationSlaHoursSetting,
  IdeasFeedSetting,
  StudioFacetsSetting,
  StudioFeedSetting,
  StudioRightsLineSetting,
  StudioSearchPopularSetting,
  StudioSearchSetting,
  IdeasRelatedSetting,
  IdeasSearchSetting,
  LegacyVerificationRequirementsSetting,
  MaintenanceSetting,
  MediaFeaturesSetting,
  MessagingLimitsSetting,
  PortfolioFeaturesSetting,
  PortfolioLimitsSetting,
  PhashHammingSetting,
  PublicDeliverySetting,
  RightsClockSetting,
  SafetyLimitsSetting,
  VerificationRequirementsSetting,
  VerificationSlaHoursSetting,
  FEATURE_FLAGS_KEY,
  FeatureFlagsSetting,
  IdeasTrendingSetting,
  RoomPhotoSetsSetting,
  SpatialWeightsSetting,
  SpatialCalibrationSetting,
} from '@tatva/contracts';
import { z } from 'zod';

/** Schemas for the settings keys the API reads. One entry per key, named as in 07 §8.5. */
export const SETTING = {
  maintenance: { key: 'maintenance', schema: MaintenanceSetting },
  appVersions: { key: 'app.versions', schema: AppVersionsSetting },
  essentialPurposes: { key: 'consent.essential_purposes', schema: z.array(z.string()) },
  /**
   * The verification standard (D-P7-05, D-P7-08): version `fd1-default-1` onward, or the old
   * `placeholder-1` shape. Read through `requirementsStandard()` in the verification module,
   * which turns either into slots.
   */
  verificationRequirements: {
    key: 'verification.requirements',
    schema: z.union([VerificationRequirementsSetting, LegacyVerificationRequirementsSetting]),
  },
  /** The J-08 clock in calendar hours (FND-VER-5, D-P7-38). */
  verificationSlaHours: { key: 'verification.sla_hours', schema: VerificationSlaHoursSetting },
  /** Reports older than this are past SLA on ADM-02 and ADM-21 (12 §8.4, seed 015, D-P14-11). */
  moderationSlaHours: { key: 'moderation.sla_hours', schema: ModerationSlaHoursSetting },
  professionalLimits: {
    key: 'limits.professional',
    schema: z
      .object({
        min_onboarding_images: z.number().int().min(0),
        /** "Usually replies in" shows only from this many first replies (DISCOVERY-007, J-19). */
        first_reply_min_sample: z.number().int().min(1),
      })
      .passthrough(),
  },
  /** Images per project (L-17, 409 LIMIT_REACHED), upload size and description length (P6). */
  portfolioLimits: { key: 'limits.portfolio', schema: PortfolioLimitsSetting },
  /** Portfolio switches; `pairing` false refuses pair input (D-P6-03, D-P6-13). */
  portfolioFeatures: { key: 'features.portfolio', schema: PortfolioFeaturesSetting },
  /** pg_trgm thresholds for `POST /professionals/search` (DISCOVERY-002, seed 001). */
  discoverySearch: { key: 'discovery.search', schema: DiscoverySearchSetting },
  /** Categories listed from this many public professionals (MVP-D-085, D-P8-07, seed 006). */
  discoveryLaunch: { key: 'discovery.launch', schema: DiscoveryLaunchSetting },
  /** Statement timeout for discovery reads (DISCOVERY-017, D-P8-13, seed 006). */
  discoveryTimeouts: { key: 'discovery.timeouts', schema: DiscoveryTimeoutsSetting },
  /** Enquiry, message and re-enquiry limits (ENQUIRY-002, 004, 007; L-18, L-20; seed 001). */
  messagingLimits: { key: 'limits.messaging', schema: MessagingLimitsSetting },
  /** Block and report limits and the auto-hide threshold (L-23, L-24, SAFETY-006; seed 001, P10). */
  safetyLimits: { key: 'limits.safety', schema: SafetyLimitsSetting },
  /** Hosts a call link may use (CONSULT-006, P12, D-P12-04; seed 001). */
  callLinkHosts: { key: 'consult.call_link_hosts', schema: CallLinkHostsSetting },
  /** Amendment A switches (MB-2, AM-013, seed 008): exposed by GET /app/flags (D-MB2-03). */
  canvasFeatures: { key: 'features.canvas', schema: FeatureSwitchSetting },
  boardsFeatures: { key: 'features.boards', schema: FeatureSwitchSetting },
  /** Boards, items, notes, note length and palette (MB-3, seed 009; OD-12 PROPOSED values). */
  boardsLimits: { key: 'limits.boards', schema: BoardsLimitsSetting },
  /** A4 board PDF export switch, signed URL life and sweep age (seed 017, D-A4-13, D-A4-14). */
  boardExport: { key: 'features.board_export', schema: BoardExportSetting },
  /** MB-4 Ideas feed (prompt 05 section 8.2, seed 010). */
  ideasFeed: { key: 'ideas.feed', schema: IdeasFeedSetting },
  /** MB-5 Ideas search and related (prompt 06 section 8.2, seed 011). */
  ideasSearch: { key: 'ideas.search', schema: IdeasSearchSetting },
  ideasRelated: { key: 'ideas.related', schema: IdeasRelatedSetting },
  /** The J-12 feature steps and the J-33 pace (MB-2, seed 008); read by the worker too. */
  mediaFeatures: { key: 'media.features', schema: MediaFeaturesSetting },
  /** OD-04 option A (MB-2, D-MB2-08, seed 008): stream or redirect public derivatives. */
  publicDelivery: { key: 'media.public_delivery', schema: PublicDeliverySetting },
  /** Near-duplicate threshold in bits (MB-2, D-MB2-06, seed 008); MB-6 reuses it. */
  phashHammingMax: { key: 'media.phash_hamming_max', schema: PhashHammingSetting },
  /** MB-6 removal clocks for rights-holder notices (PROPOSED 24 and 72, counsel to confirm). */
  rightsAckHours: { key: 'moderation.rights_ack_hours', schema: RightsClockSetting },
  rightsResolveHours: { key: 'moderation.rights_resolve_hours', schema: RightsClockSetting },
  /** MB-6 OD-01 option B switch; off, nothing external is loaded and J-34 exits at once. */
  licensedContent: { key: 'features.licensed_content', schema: FeatureSwitchSetting },
  /** MB-7 preferences picker and soft filter (seed 013); off until the TestFlight walk passes. */
  canvasPrefsFeatures: { key: 'features.canvas_prefs', schema: FeatureSwitchSetting },
  /** Design Studio Phase 1 (28-DESIGN-STUDIO, seed 018): off until the founder turns it on (DS-05). */
  studioFeatures: { key: 'features.studio', schema: FeatureSwitchSetting },
  studioFeed: { key: 'studio.feed', schema: StudioFeedSetting },
  // Design Studio community (community Phase 1, seed 022, D-TC-30). Read by GET /community/status.
  communityFeatures: { key: 'features.community', schema: FeatureSwitchSetting },
  studioForYouFeatures: { key: 'features.studio_foryou', schema: FeatureSwitchSetting },
  studioWebFeatures: { key: 'features.studio_web', schema: FeatureSwitchSetting },
  // Content library (Track C Part 3, seed 023; D-TC-45, D-TC-51, D-TC-54). Values PROPOSED.
  libraryMinLongEdge: { key: 'library.min_long_edge', schema: LibraryMinLongEdgeSetting },
  libraryImport: { key: 'library.import', schema: LibraryImportSetting },
  libraryTwoPerson: { key: 'library.two_person', schema: FeatureSwitchSetting },
  // Search and discovery (Track C Part 4, TC-4b, seed 024; D-TC-65 to D-TC-69, D-TC-73). Values PROPOSED.
  studioFacetsFeature: { key: 'features.studio_facets', schema: FeatureSwitchSetting },
  studioSearch: { key: 'studio.search', schema: StudioSearchSetting },
  studioSearchPopular: { key: 'studio.search.popular', schema: StudioSearchPopularSetting },
  studioFacets: { key: 'studio.facets', schema: StudioFacetsSetting },
  // The detail page (Track C Part 5, TC-5b, seed 025; D-TC-80). Strings PROPOSED; off until counsel.
  studioRightsLine: { key: 'studio.rights_line', schema: StudioRightsLineSetting },
  /** TC-6a (seed 026, D-TC-96): ST-05 limits for materials and colour families. PROPOSED. */
  interestsLimits: { key: 'limits.interests', schema: InterestsLimitsSetting },
  // MB-8 AI platform (prompt 09 section 8.3). `ai.limits` and `ai.envelope_paise_month` may be
  // absent (a staff clear); read them with `getOptional`. EC-020 seeds the envelope (seed 052).
  aiFeatures: { key: 'features.ai', schema: FeatureSwitchSetting },
  /** AI design slice (26-AI-DESIGN-PLATFORM, seed 019): room projects and the scene editor. */
  designFeatures: { key: 'features.design_studio', schema: FeatureSwitchSetting },
  /** EC-012 stage 3 (seed 048): editing a room on the phone; off opens it to look at only. */
  editor2dFeatures: { key: 'features.editor_2d', schema: FeatureSwitchSetting },
  designLimits: { key: 'limits.design', schema: DesignLimitsSetting },
  planFeatures: { key: 'features.plan_studio', schema: FeatureSwitchSetting },
  planLimits: { key: 'limits.plans', schema: PlanLimitsSetting },
  /** DS-008 (seed 042, SD-01 option B): Plan Studio web sign-in; off until the founder asks. */
  webMemberSignin: { key: 'features.web_member_signin', schema: FeatureSwitchSetting },
  /** DS-009 (seed 043, PROPOSED): projects per member and plans per project. */
  homeProjectLimits: { key: 'limits.home_projects', schema: HomeProjectLimitsSetting },
  /** DS-032 (seed 044, BF-092): the catalogue reads; off until the founder asks. */
  planCatalogue: { key: 'features.plan_catalogue', schema: FeatureSwitchSetting },
  /** DS-032 (seed 044, PROPOSED): staff import rows, bytes and the accepted city slugs. */
  catalogueImport: { key: 'limits.catalogue_import', schema: CatalogueImportLimitsSetting },
  /** BF-140 / DS-059 (seed 045, PROPOSED): people and links per plan, invitations a day. */
  planShareLimits: { key: 'limits.plan_shares', schema: PlanShareLimitsSetting },
  /** BF-140 / DS-060 (seed 046, PROPOSED): threads per plan, comments per thread and per hour. */
  planCommentLimits: { key: 'limits.plan_comments', schema: PlanCommentLimitsSetting },
  /** DS-058 (seed 047, BF-131): estimate reads, member rupee display, vendor quotes; all off. */
  planEstimates: { key: 'features.plan_estimates', schema: FeatureSwitchSetting },
  planEstimatesDisplay: { key: 'features.plan_estimates_display', schema: FeatureSwitchSetting },
  planQuotes: { key: 'features.plan_quotes', schema: FeatureSwitchSetting },
  /** BF-151 / DS-041 (seed 051): the phone app's read-only plan viewer (flag `plan_app_viewer`). */
  planAppViewer: { key: 'features.plan_app_viewer', schema: FeatureSwitchSetting },
  /** DS-058 (seed 047, PROPOSED): quotes in one compare, live links per plan. */
  planQuoteLimits: { key: 'limits.plan_quotes', schema: PlanQuoteLimitsSetting },
  /** BF-141 / DS-054 (seed 049): professional review; off until counsel reads the wording. */
  planReview: { key: 'features.plan_review', schema: FeatureSwitchSetting },
  /** BF-141 / DS-054 (seed 049, SD-09 option C): who may review. */
  planReviewEligibility: { key: 'plan_review.eligibility', schema: ReviewEligibilitySetting },
  /** BF-141 / DS-054 (seed 049, PROPOSED): requests, comments and expiry. */
  planReviewLimits: { key: 'limits.plan_review', schema: PlanReviewLimitsSetting },
  /** BF-141 / DS-055 (seed 050): site visits; off until counsel reads the wording. */
  planSiteVisit: { key: 'features.plan_site_visit', schema: FeatureSwitchSetting },
  /** BF-141 / DS-055 (seed 050, SD-11 option B): execution approval; off until counsel reads it. */
  planExecutionApproval: { key: 'features.plan_execution_approval', schema: FeatureSwitchSetting },
  /** BF-141 / DS-055 (seed 050, SD-10 option A): who may record a site visit. */
  planSiteVisitEligibility: {
    key: 'plan_site_visit.eligibility',
    schema: SiteVisitEligibilitySetting,
  },
  /** BF-141 / DS-055 (seed 050, PROPOSED): tolerance, photos per wall, expiry. */
  planSiteVisitLimits: { key: 'limits.plan_site_visit', schema: PlanSiteVisitLimitsSetting },
  /** DS-019 (seed 033): generator v2 by default when no engine is asked for; off (v1). */
  planGeneratorV2: { key: 'features.plan_generator_v2', schema: FeatureSwitchSetting },
  /** DS-063 drawing sheets switch, signed URL life and sweep age (seed 036, D-DS-253). */
  planSheets: { key: 'features.plan_sheets', schema: PlanSheetsSetting },
  aiRoutes: { key: 'ai.routes', schema: AiRoutesSetting },
  aiLimits: { key: 'ai.limits', schema: AiLimitsSetting },
  /**
   * Scenario 2 W2.02 (gate D-RW-01): member photos may go to a Tatva AI provider outside India only
   * when this is true. False (or missing) until the founder records D-RW-01; member pictures then go
   * as words only.
   */
  aiPhotosAbroad: { key: 'ai.photos_abroad_allowed', schema: FeatureSwitchSetting },
  aiEnvelope: { key: 'ai.envelope_paise_month', schema: AiEnvelopeSetting },
  aiKillSwitch: { key: 'ai.kill_switch', schema: AiKillSwitchSetting },
  aiPaused: { key: 'ai.paused_capabilities', schema: AiPausedCapabilitiesSetting },
  aiProviders: { key: 'ai.providers', schema: AiProvidersSetting },
  aiRetention: { key: 'ai.retention_days', schema: AiRetentionSetting },
  aiRunHistory: { key: 'ai.run_history_days', schema: AiRunHistorySetting },
  aiTimeouts: { key: 'ai.timeouts_ms', schema: AiTimeoutsSetting },
  aiConcurrency: { key: 'ai.concurrency', schema: AiConcurrencySetting },
  aiIntake: { key: 'ai.intake', schema: AiIntakeSetting },
  aiTagging: { key: 'ai.tagging', schema: AiTaggingSetting },
  /** TB-2 (D-TB-10, seed 020): per-capability switches, all false. */
  aiCapabilities: { key: 'ai.capabilities', schema: AiCapabilitiesSetting },
  /** ARD 03A (seed 053, D-ARD-06): active runs a member may hold across capabilities. */
  aiMaxActiveRuns: { key: 'ai.max_active_runs_per_user', schema: AiMaxActiveRunsSetting },
  /** ARD 03A (seed 053, D-ARD-05): J-42 stale-run window (read by the worker). */
  aiReaper: { key: 'ai.reaper', schema: AiReaperSetting },
  /** ARD 03A (seed 053): AI Redesign workspace limits (read by P03C and later). */
  aiWorkspace: { key: 'ai.workspace', schema: AiWorkspaceSettings },
  /** ARD 03A (seed 053, R-11): J-43 output quality checks, off until P12. */
  aiChecks: { key: 'ai.checks', schema: AiChecksSetting },
  /** AI3-05 (seed 095): rules and knowledge in the listed Claude capabilities; off. */
  aiWorkflowsContext: { key: 'ai.workflows.context', schema: AiWorkflowsContextSetting },
  /** MB-7: a filtered first page below this widens to the whole feed (seed 013, D-MB7-04). */
  ideasPrefsMinFirstPage: {
    key: 'ideas.prefs_min_first_page',
    schema: z.number().int().min(0).max(50),
  },
  /**
   * TC14.3 J-23 (D-TC-106, seed 027): page the Ideas and Canvas feeds from `ideas_feed_order` (0035);
   * eligibility, blocks and hides stay live. Off until the founder decides (TC14-Q6).
   */
  ideasFeedOrder: {
    key: 'ideas.feed_order',
    schema: z
      .object({
        enabled: z.boolean(),
        refresh_seconds: z.number().int().min(30).max(3600),
      })
      .strict(),
  },
  /** P15 retention (ANALYTICS-013, seed 016): read by the worker's retention job. */
  analyticsRetention: {
    key: 'analytics.retention',
    schema: z
      .object({
        months: z.number().int().min(1).max(120),
        guest_days: z.number().int().min(1).max(365),
      })
      .strict(),
  },
  /** Days between a deletion request and J-10 (REQ-DEL-001); read by DeletionService. */
  deletionGraceDays: { key: 'deletion.grace_days', schema: z.number().int().positive() },
  rateLimits: {
    key: 'limits.rate',
    schema: z
      .object({
        public_default_per_ip_min: z.number().int().positive(),
        authenticated_default_per_min: z.number().int().positive(),
        /** L-19 message reads per minute (08 §1.13). */
        messages_read_per_min: z.number().int().positive(),
      })
      .passthrough(),
  },
  /** Project record PR-1 (D-PR1-21, seed 032): projects and estimates in a conversation; off. */
  projectRecordFeatures: { key: 'features.project_record', schema: FeatureSwitchSetting },
  /**
   * EC-003 (seed 039, D-EC-01): staff overrides of the central flag registry. The switches above
   * that a flag owns are read through `SettingsService`, which answers the registry's state.
   */
  featureFlags: { key: FEATURE_FLAGS_KEY, schema: FeatureFlagsSetting },
  /** EC-007 (seed 040): Trending window, people floor and size. PROPOSED. */
  ideasTrending: { key: 'ideas.trending', schema: IdeasTrendingSetting },
  /** EC-008 (seed 041): most photos per room and the low-resolution long edge. PROPOSED. */
  roomPhotoSets: { key: 'rooms.photo_sets', schema: RoomPhotoSetsSetting },
  /** SI-002 (seed 056): the read-only Spatial Intelligence index switch; off until the founder asks. */
  spatialIndexFeatures: { key: 'features.spatial_index', schema: FeatureSwitchSetting },
  /** SI-004/005/006 (seed 058): the read-only findings, recommendations and Snapshot report switches. */
  spatialFindingsFeatures: { key: 'features.spatial_findings', schema: FeatureSwitchSetting },
  spatialRecommendationsFeatures: {
    key: 'features.spatial_recommendations',
    schema: FeatureSwitchSetting,
  },
  spatialReportFeatures: { key: 'features.spatial_report', schema: FeatureSwitchSetting },
  /** SI-007 (seed 059): the sun-path / heatmap / ventilation overlays on the plan. */
  spatialSimulationFeatures: { key: 'features.spatial_simulation', schema: FeatureSwitchSetting },
  /** SI-003 (seed 060): the confirm-geometry gate for an uploaded plan. */
  spatialCaptureFeatures: { key: 'features.spatial_capture', schema: FeatureSwitchSetting },
  /** G-01 (seed 065): the web dark theme (D-G-09); built, shipped off in every environment. */
  darkThemeFeatures: { key: 'features.dark_theme', schema: FeatureSwitchSetting },
  /** G-03 (seed 066): the signed-in web member shell; built, shipped off in every environment. */
  webMemberShellFeatures: { key: 'features.web_member_shell', schema: FeatureSwitchSetting },
  /** G-04 (seed 067): the editorial public website; off in production, on in local and staging. */
  siteEditorialFeatures: { key: 'features.site_editorial', schema: FeatureSwitchSetting },
  /** G-05 (seed 068): the collections read routes; off in production, on in local and staging. */
  designCollectionsFeatures: { key: 'features.design_collections', schema: FeatureSwitchSetting },
  /** G-05 (seed 068): live items a node or collection needs before it is linked; a target. */
  collectionsMinLiveItems: { key: 'collections.min_live_items', schema: CollectionsSettings },
  /** G-05 (seed 068): items per page on the collections reads; a target. */
  collectionsPageSize: { key: 'collections.page_size', schema: CollectionsSettings },
  /** G-06 (seed 069): the console Collections group and admin routes. */
  designCollectionsAdminFeatures: {
    key: 'features.design_collections_admin',
    schema: FeatureSwitchSetting,
  },
  /** G-06 (seed 069): days ahead the Expiry view warns; a target. */
  collectionsExpiryWarningDays: {
    key: 'collections.expiry_warning_days',
    schema: ExpiryWarningDaysSetting,
  },
  /** G-07 (seed 070): Trending window, activity threshold and fewest items; targets. */
  collectionsTrending: { key: 'collections.trending', schema: TrendingSetting },
  /** G-07 (seed 070): fewest items per collections home section (07 section 4 targets). */
  collectionsHomeMinimums: { key: 'collections.home_minimums', schema: HomeMinimumsSetting },
  /** G-08 (seed 071): Collections on the phone. */
  designCollectionsAppFeatures: {
    key: 'features.design_collections_app',
    schema: FeatureSwitchSetting,
  },
  /** G-10 (seed 072): the project spine; off in production, on in local and staging. */
  projectSpineFeatures: { key: 'features.project_spine', schema: FeatureSwitchSetting },
  /** G-10 (seed 072): people on one project besides the owner; a target. */
  projectsMaxMembers: { key: 'projects.max_members', schema: ProjectMembersSetting },
  /** G-11 (seed 073): the image engine switches (each also behind its ai.capabilities switch). */
  imageEditFeatures: { key: 'features.image_edit', schema: FeatureSwitchSetting },
  imageGenerateFeatures: { key: 'features.image_generate', schema: FeatureSwitchSetting },
  imageOutpaintFeatures: { key: 'features.image_outpaint', schema: FeatureSwitchSetting },
  imageEnhanceFeatures: { key: 'features.image_enhance', schema: FeatureSwitchSetting },
  imageUpscaleFeatures: { key: 'features.image_upscale', schema: FeatureSwitchSetting },
  /** G-11 (seed 073): composite feather and aspect tolerance; estimates. */
  aiEdit: { key: 'ai.edit', schema: AiEditSetting },
  /** G-13 (seed 075): the Creative Canvas on the web, and its limits (targets). */
  // G-12 (seed 074): the Studio workspace tools.
  studioWorkspaceV2Features: { key: 'features.studio_workspace_v2', schema: FeatureSwitchSetting },
  canvasWebFeatures: { key: 'features.canvas_web', schema: FeatureSwitchSetting },
  canvasInteriorFeatures: { key: 'features.canvas_interior_tools', schema: FeatureSwitchSetting },
  canvasLimits: { key: 'canvas.limits', schema: CanvasLimitsSetting },
  // G-15 (seed 077): export (with link life and sweep age), comments, sharing; the collab numbers.
  canvasExportFeatures: { key: 'features.canvas_export', schema: CanvasExportFeatureSetting },
  canvasCommentsFeatures: { key: 'features.canvas_comments', schema: FeatureSwitchSetting },
  canvasSharingFeatures: { key: 'features.canvas_sharing', schema: FeatureSwitchSetting },
  canvasCollab: { key: 'canvas.collab', schema: CanvasCollabSetting },
  // G-16 (seed 078): live canvas editing.
  canvasRealtimeFeatures: { key: 'features.canvas_realtime', schema: FeatureSwitchSetting },
  // G-17: the phone canvas editor (read by the app through /app/features).
  canvasPhoneFeatures: { key: 'features.canvas_phone', schema: FeatureSwitchSetting },
  // G-21 (seed 083): plan input from drawings; band cut-offs and reading caps.
  planInputFeatures: { key: 'features.plan_input', schema: FeatureSwitchSetting },
  plansInput: { key: 'plans.input', schema: PlanInputSetting },
  // G-22 (seed 085): Plan Studio tools (the web reads its own variables; these are the console record).
  planTapeMeasureFeatures: { key: 'features.plan_tape_measure', schema: FeatureSwitchSetting },
  planCeilingsFeatures: { key: 'features.plan_ceilings', schema: FeatureSwitchSetting },
  // Scenario 2 W3.01: exact product specification lines.
  planSpecificationFeatures: { key: 'features.plan_specification', schema: FeatureSwitchSetting },
  // Scenario 2 W3.03: modular kitchen cabinets.
  planModulesFeatures: { key: 'features.plan_modules', schema: FeatureSwitchSetting },
  // AHS-P02.5 (seed 117): the furniture part model routes.
  partModelFeatures: { key: 'features.part_model', schema: FeatureSwitchSetting },
  // AHS-P05.1 (seed 140): the web 3D editor (C9 option A); the web reads its own `EDITOR_3D`.
  editor3dFeatures: { key: 'features.editor_3d', schema: FeatureSwitchSetting },
  // P2.5 design parity (seed 141): share parts of a home project with an enquiry; off until
  // counsel reads the sharing words (a legal gate, as `planSiteVisit`).
  enquiryProjectShareFeatures: {
    key: 'features.enquiry_project_share',
    schema: FeatureSwitchSetting,
  },
  // AHS-P02.4 (seed 119): geometry previews running at once across the workers.
  geometryEval: { key: 'geometry.eval', schema: GeometryEvalSetting },
  // AHS-P02.9 (seed 129): Manifold builds previews only while true; off builds them with ts-box.
  geometryExecutorEnabled: {
    key: 'geometry.executor_enabled',
    schema: GeometryExecutorEnabledSetting,
  },
  // Scenario 2 W3.05: wall panels.
  planPanelsFeatures: { key: 'features.plan_panels', schema: FeatureSwitchSetting },
  // Scenario 2 W3.06: estimate fill from plan.
  estimateFillFromPlanFeatures: {
    key: 'features.estimate_fill_from_plan',
    schema: FeatureSwitchSetting,
  },
  planSavedCamerasFeatures: { key: 'features.plan_saved_cameras', schema: FeatureSwitchSetting },
  // G-23 (seed 087): professional exports (the web reads its own variables; these are the console record).
  planExportIfcFeatures: { key: 'features.plan_export_ifc', schema: FeatureSwitchSetting },
  planExportBoqXlsxFeatures: { key: 'features.plan_export_boq_xlsx', schema: FeatureSwitchSetting },
  // G-24 (seed 088): credits, the starter grant, and the INR per USD rate for every estimate (TD-22).
  creditsFeatures: { key: 'features.credits', schema: FeatureSwitchSetting },
  credits: { key: 'credits', schema: CreditsSetting },
  aiFx: { key: 'ai.fx.inr_per_usd', schema: AiFxSetting },
  // G-26 (seed 089): console retry and discard of failed jobs; dead-letter retention.
  adminJobFailuresFeatures: { key: 'features.admin_job_failures', schema: FeatureSwitchSetting },
  // Scenario 2 W2.02: Make a brief from a board.
  boardBriefFeatures: { key: 'features.board_brief', schema: FeatureSwitchSetting },
  // AI3-06 (seed 104): the project-aware chat (engine tools, cited figures, project memory).
  aiProjectChatFeatures: { key: 'features.ai_project_chat', schema: FeatureSwitchSetting },
  // AI3-08 (seed 105): the dimensioned design specification (Spec tab and its PDF).
  designSpecFeatures: { key: 'features.design_spec', schema: FeatureSwitchSetting },
  // AI3-09 (seed 106): furniture specs.
  furnitureSpecFeatures: { key: 'features.furniture_spec', schema: FeatureSwitchSetting },
  // AI3-10 (seed 107): engineering checks and scoped approvals; who may approve for production.
  validationRecordsFeatures: { key: 'features.validation_records', schema: FeatureSwitchSetting },
  // AI3-11: the dimensions-first spatial flow (POST /workspace/spatial-plans).
  spatialPlanFeatures: { key: 'features.spatial_plan', schema: FeatureSwitchSetting },
  // AI3-12 (seed 109): revision reason picker and preference pairs, kept only with consent.
  datasetSignalsFeatures: { key: 'features.dataset_signals', schema: FeatureSwitchSetting },
  // AI3-14: the Studio layout (web three panels, phone sheet tabs); no route of its own.
  studioUxFeatures: { key: 'features.studio_ux', schema: FeatureSwitchSetting },
  productionApprovers: {
    key: 'validation.production_approvers',
    schema: ProductionApproversSetting,
  },
  jobFailures: { key: 'ops.job_failures', schema: JobFailuresSetting },
  /** W4.05 (seed 115): email notice codes (only narrows EMAIL_CODES), send delay, code life. */
  noticeChannels: { key: 'notifications.channels', schema: NoticeChannelsSetting },
  // W0.03 (seed 096): new jobs must name the homeowner's home project (on after the job backfill).
  jobHomeProject: { key: 'projects.job_home_project', schema: FeatureSwitchSetting },
  projectJobBackfill: { key: 'ops.project_job_backfill', schema: ProjectJobBackfillSetting },
  // W0.04 (seed 097): the approvals backfill's mode (the same off, dry_run, live shape).
  approvalsBackfill: { key: 'ops.approvals_backfill', schema: ProjectJobBackfillSetting },
  realtime: { key: 'realtime', schema: RealtimeSetting },
  /** SI-002 (seed 056, Report 4; PROPOSED): the configurable index pillar weights (D-SI-04). */
  spatialWeights: { key: 'spatial.weights', schema: SpatialWeightsSetting },
  /** SI-008 (seed 057): architect calibration state and founder sign-off for the index. */
  spatialAiFeatures: { key: 'features.spatial_ai', schema: FeatureSwitchSetting },
  spatialCalibration: { key: 'spatial.calibration', schema: SpatialCalibrationSetting },
} as const;
