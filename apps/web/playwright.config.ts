import { defineConfig, devices } from '@playwright/test';
import { PLAN_SPECS } from './e2e/plan-specs';
import { REAL_API, STACK_FILE, TEST_CODE, TEST_PHONES } from './e2e/real-api/stack-config';

// Plan Studio scripts (DS-027) run only when asked: PLAN_STUDIO_E2E=on turns the studio on in the
// test server and adds the plan-perf and plan-behaviour projects. The default run is unchanged.
const planStudio = process.env.PLAN_STUDIO_E2E === 'on';
// BF-011: PLAN_STUDIO_SIMPLE_E2E=on also turns the Simple mode switch on, for plan-modes,
// plan-home (BF-012), plan-conversation (BF-020), plan-requirements (BF-021) and plan-confirm
// (BF-032) only, so the other plan specs keep running with it off.
// BF-170 (D-BF-1701): PLAN_BEGINNER_E2E=on also turns PLAN_STUDIO_SIMPLE on in the test server and
// adds the projects plan-beginner-desktop, -tablet and -phone; without it the earlier plan specs
// keep running against the PS-1 screens.
const planBeginner = planStudio && process.env.PLAN_BEGINNER_E2E === 'on';
const planSimple = planStudio && (process.env.PLAN_STUDIO_SIMPLE_E2E === 'on' || planBeginner);
// BF-050: PLAN_GENERATOR_V2_E2E=on also turns generator v2 on in the test server (opt-in; the
// option cards walk on one floor needs it until BF-046 makes v2 the default).
// BF-170: the beginner suite also runs on generator v2, the engine its option cards are built on (the
// page reads the `plan_generator_v2` web flag, so v2 is not on in the test server by default).
const planV2 = planStudio && (process.env.PLAN_GENERATOR_V2_E2E === 'on' || planBeginner);
// BF-090: generic furniture (PLAN_STUDIO_FURNITURE) is on whenever the plan specs run; it only
// adds controls, so the other plan specs are unaffected. Off on staging while SD-28 is open.
const planFurniture = planStudio;
// BF-110: a second test server with PLAN_STUDIO_MODEL_PATH=on (port 3010), for plan-model-path
// only, so every other spec keeps the switch off. The API answers are stubbed per test.
const planModelPath = planStudio && process.env.PLAN_STUDIO_SIMPLE_E2E === 'on';
// BF-180 (D-BF-1800): PLAN_E2E_BASE_URL runs the beginner journeys against a deployed host (staging
// only), so no local test server is started.
const remoteBase = process.env.PLAN_E2E_BASE_URL;
// ARD 04A: AI_WORKSPACE_E2E=on turns web sign-in on in the test server (the AI pages exist only with
// it) and adds the AI Redesign workspace projects at 1440 by 900, 768 by 1024 and a Pixel 7. The
// browser's API calls are forwarded per test to the stateful workspace stub in e2e/stub-api.ts.
const aiWorkspace = process.env.AI_WORKSPACE_E2E === 'on';
// G-10: the project spine screenshot run (member shell and spine on in the stub).
const spine = process.env.SPINE_E2E === 'on';
// G-13: the canvas run (canvas_web on in the stub).
const canvas = process.env.CANVAS_E2E === 'on';
const AI_WORKSPACE_SPECS = /ai-workspace.*\.spec\.ts$/;
// W0.07 (WP-06): REAL_API_E2E=on runs only the `real-api` projects, against the real API, worker and
// a temporary database (e2e/real-api/stack.ts), with the web test server pointed at that API. The
// stub is not started, so nothing can fall back to it (AC-05). One worker: one stack, one database.
const realApi = process.env.REAL_API_E2E === 'on';
const REAL_API_SPECS = /real-api\/.*\.spec\.ts$/;
// A failed real-API flow keeps its trace beside the API and worker logs (the local-ci report).
const realApiOut = process.env.REAL_API_LOG_DIR
  ? `${process.env.REAL_API_LOG_DIR}/playwright`
  : undefined;

/**
 * Web smoke (spec §21: Playwright for admin and the public web). Runs against a production
 * build: `pnpm --filter @tatva/web build` first. Browsers resolve *.localhost to 127.0.0.1,
 * so both hosts work locally without editing /etc/hosts.
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  reporter: [['list']],
  use: { trace: 'retain-on-failure' },
  ...(realApi ? { workers: 1, ...(realApiOut ? { outputDir: realApiOut } : {}) } : {}),
  webServer: remoteBase
    ? []
    : realApi
      ? [
          {
            command: 'node --no-warnings e2e/real-api/stack.ts',
            url: `${REAL_API}/api/v1/health/ready`,
            reuseExistingServer: false,
            timeout: 180_000,
            stdout: 'pipe',
            // The stack stops the API and worker and drops its database on SIGTERM.
            gracefulShutdown: { signal: 'SIGTERM', timeout: 20_000 },
            env: {
              REAL_API,
              REAL_API_STACK_FILE: STACK_FILE,
              REAL_API_TEST_CODE: TEST_CODE,
              REAL_API_TEST_PHONES: TEST_PHONES.join(','),
            },
          },
          {
            command: 'pnpm start',
            url: 'http://localhost:3000/healthz',
            reuseExistingServer: false,
            env: {
              PUBLIC_HOST: 'localhost:3000',
              ADMIN_HOST: 'admin.localhost:3000',
              APP_ENV: 'test',
              PUBLIC_INDEXING: 'off',
              API_INTERNAL_URL: REAL_API,
              // Signed picture links point at the S3 stand-in.
              IMAGE_ORIGINS: process.env.TEST_S3_ENDPOINT ?? 'http://127.0.0.1:9002',
              WEB_MEMBER_SIGNIN: 'on',
            },
          },
        ]
      : [
          {
            // Stand-in for GET /api/v1/admin/me so the console can be exercised without the API.
            command: 'node --no-warnings e2e/stub-api.ts',
            env: {
              ...(spine ? { STUB_SPINE: 'on' } : {}),
              ...(canvas ? { STUB_CANVAS: 'on' } : {}),
            },
            url: 'http://127.0.0.1:4100/healthz',
            reuseExistingServer: false,
          },
          {
            command: 'pnpm start',
            url: 'http://localhost:3000/healthz',
            reuseExistingServer: false,
            env: {
              PUBLIC_HOST: 'localhost:3000',
              ADMIN_HOST: 'admin.localhost:3000',
              APP_ENV: 'test',
              PUBLIC_INDEXING: 'off',
              API_INTERNAL_URL: 'http://127.0.0.1:4100',
              // The stub serves the stand-in signed image links (e2e/stub-api.ts).
              IMAGE_ORIGINS: 'http://127.0.0.1:4100',
              // G-16: the realtime service the canvas run starts inside the stub.
              REALTIME_ORIGIN: 'ws://127.0.0.1:4101',
              ...(planStudio ? { PLAN_STUDIO: 'on' } : {}),
              ...(planSimple ? { PLAN_STUDIO_SIMPLE: 'on' } : {}),
              ...(planV2 ? { PLAN_GENERATOR_V2: 'on' } : {}),
              ...(planFurniture ? { PLAN_STUDIO_FURNITURE: 'on' } : {}),
              // BF-081 (DS-008): web sign-in on in the test server whenever the plan specs run. With no
              // API behind /api the studio reads it as unavailable and nothing about accounts appears;
              // plan-account-save stubs the API in the browser.
              ...(planStudio || aiWorkspace || spine || canvas ? { WEB_MEMBER_SIGNIN: 'on' } : {}),
            },
          },
          // AHS-P05.2: a third test server (port 3011) whose API answers `editor_3d` on from the
          // stored switch (the stub's `/e3d` prefix), for plan-3d-editor only; EDITOR_3D is not set,
          // so every other plan spec keeps the editor off.
          ...(planStudio
            ? [
                {
                  command: 'pnpm exec next start --port 3011',
                  url: 'http://localhost:3011/healthz',
                  reuseExistingServer: false,
                  env: {
                    PUBLIC_HOST: 'localhost:3011',
                    ADMIN_HOST: 'admin.localhost:3011',
                    APP_ENV: 'test',
                    PUBLIC_INDEXING: 'off',
                    API_INTERNAL_URL: 'http://127.0.0.1:4100/e3d',
                    IMAGE_ORIGINS: 'http://127.0.0.1:4100',
                    PLAN_STUDIO: 'on',
                    PLAN_STUDIO_FURNITURE: 'on',
                    // AHS-P05.9: account plans for the Tatva AI panel (`?plan=`; the spec answers the
                    // account API in the browser; fixture pages never read sign-in), and the
                    // `part_model` switch the panel sits behind.
                    WEB_MEMBER_SIGNIN: 'on',
                    PART_MODEL: 'on',
                  },
                },
              ]
            : []),
          ...(planModelPath
            ? [
                {
                  command: 'pnpm exec next start --port 3010',
                  url: 'http://localhost:3010/healthz',
                  reuseExistingServer: false,
                  env: {
                    PUBLIC_HOST: 'localhost:3010',
                    ADMIN_HOST: 'admin.localhost:3010',
                    APP_ENV: 'test',
                    PUBLIC_INDEXING: 'off',
                    API_INTERNAL_URL: 'http://127.0.0.1:4100',
                    IMAGE_ORIGINS: 'http://127.0.0.1:4100',
                    PLAN_STUDIO: 'on',
                    PLAN_STUDIO_SIMPLE: 'on',
                    PLAN_STUDIO_MODEL_PATH: 'on',
                  },
                },
              ]
            : []),
        ],
  projects: realApi
    ? [
        {
          name: 'real-api',
          testMatch: REAL_API_SPECS,
          use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
        },
        // Sign in and the share link also at one phone width (375 px).
        {
          name: 'real-api-phone',
          testMatch: /real-api\/(sign-in|share-link)\.spec\.ts$/,
          use: { ...devices['Pixel 7'], viewport: { width: 375, height: 812 } },
        },
      ]
    : [
        {
          name: 'desktop',
          testIgnore: [...PLAN_SPECS, AI_WORKSPACE_SPECS, REAL_API_SPECS],
          use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
        },
        {
          name: 'mobile',
          testIgnore: [...PLAN_SPECS, AI_WORKSPACE_SPECS, REAL_API_SPECS],
          use: { ...devices['Pixel 7'] },
        },
        ...(aiWorkspace
          ? [
              {
                name: 'ai-workspace-desktop',
                testMatch: AI_WORKSPACE_SPECS,
                use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
              },
              {
                name: 'ai-workspace-tablet',
                testMatch: AI_WORKSPACE_SPECS,
                use: { ...devices['Desktop Chrome'], viewport: { width: 768, height: 1024 } },
              },
              {
                name: 'ai-workspace-phone',
                testMatch: AI_WORKSPACE_SPECS,
                use: { ...devices['Pixel 7'] },
              },
            ]
          : []),
        ...(planStudio
          ? [
              {
                name: 'plan-perf',
                testMatch: /plan-perf\.spec\.ts$/,
                use: {
                  ...devices['Desktop Chrome'],
                  viewport: { width: 1440, height: 900 },
                  deviceScaleFactor: 1,
                },
              },
              // MVP-T52: Plan Studio first usable frame (the spec sets its own devices).
              {
                name: 'plan-load',
                testMatch: /plan-load\.spec\.ts$/,
              },
              {
                name: 'plan-behaviour',
                testMatch: /plan-behaviour\.spec\.ts$/,
                use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
              },
              // DS-056: the bill of quantities walk, with screenshots for the record.
              {
                name: 'plan-boq',
                testMatch: /plan-boq\.spec\.ts$/,
                use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
              },
              // DS-015: the floors and stairs walk, with screenshots for the record.
              {
                name: 'plan-floors',
                testMatch: /plan-floors\.spec\.ts$/,
                use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
              },
              // DS-018: the plot and site walk, with screenshots for the record.
              {
                name: 'plan-site',
                testMatch: /plan-site\.spec\.ts$/,
                use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
              },
              // DS-019: the generator v2 walk, with screenshots for the record.
              {
                name: 'plan-generator-v2',
                testMatch: /plan-generator-v2\.spec\.ts$/,
                use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
              },
              // DS-021: multi-floor generation walk (steps only; not run in its session).
              {
                name: 'plan-multi-floor',
                testMatch: /plan-multi-floor\.spec\.ts$/,
                use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
              },
              // DS-030: accessibility (axe-core and keyboard) and touch, tablet sized for touch.
              {
                name: 'plan-a11y',
                testMatch: /plan-a11y\.spec\.ts$/,
                use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
              },
              // BF-011: Simple and Advanced modes, on a laptop and a phone.
              {
                name: 'plan-modes',
                testMatch: /plan-modes\.spec\.ts$/,
                use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
              },
              {
                name: 'plan-modes-phone',
                testMatch: /plan-modes\.spec\.ts$/,
                use: { ...devices['Pixel 7'] },
              },
              // BF-012: the Simple home screen and the examples page, on a laptop and a phone.
              {
                name: 'plan-home',
                testMatch: /plan-home\.spec\.ts$/,
                use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
              },
              {
                name: 'plan-home-phone',
                testMatch: /plan-home\.spec\.ts$/,
                use: { ...devices['Pixel 7'] },
              },
              // BF-020: the conversation shell, as a laptop panel and a phone bottom sheet.
              {
                name: 'plan-conversation',
                testMatch: /plan-conversation\.spec\.ts$/,
                use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
              },
              {
                name: 'plan-conversation-phone',
                testMatch: /plan-conversation\.spec\.ts$/,
                use: { ...devices['Pixel 7'] },
              },
              // BF-021: the requirement conversation (scripts 1, 5 and 6), laptop and phone.
              {
                name: 'plan-requirements',
                testMatch: /plan-requirements\.spec\.ts$/,
                use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
              },
              {
                name: 'plan-requirements-phone',
                testMatch: /plan-requirements\.spec\.ts$/,
                use: { ...devices['Pixel 7'] },
              },
              // BF-081: save to my account (stubbed API), on a laptop and at 375 px.
              {
                name: 'plan-account-save',
                testMatch: /plan-account-save\.spec\.ts$/,
                use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
              },
              {
                name: 'plan-account-save-phone',
                testMatch: /plan-account-save\.spec\.ts$/,
                use: { ...devices['Pixel 7'], viewport: { width: 375, height: 812 } },
              },
              // BF-140: sharing (stubbed API), on a laptop and at 375 px.
              {
                name: 'plan-share',
                testMatch: /plan-share\.spec\.ts$/,
                use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
              },
              {
                name: 'plan-share-phone',
                testMatch: /plan-share\.spec\.ts$/,
                use: { ...devices['Pixel 7'], viewport: { width: 375, height: 812 } },
              },
              // BF-141: professional review (stubbed API), on a laptop.
              {
                name: 'plan-review',
                testMatch: /plan-review\.spec\.ts$/,
                use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
              },
              // BF-080: durable browser save, on a laptop and at a 390 px phone width.
              {
                name: 'plan-durable-save',
                testMatch: /plan-durable-save\.spec\.ts$/,
                use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
              },
              {
                name: 'plan-durable-save-phone',
                testMatch: /plan-durable-save\.spec\.ts$/,
                use: { ...devices['Pixel 7'], viewport: { width: 390, height: 844 } },
              },
              // BF-032: confirm and correct (script 3), laptop and phone.
              {
                name: 'plan-confirm',
                testMatch: /plan-confirm\.spec\.ts$/,
                use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
              },
              {
                name: 'plan-confirm-phone',
                testMatch: /plan-confirm\.spec\.ts$/,
                use: { ...devices['Pixel 7'] },
              },
              // BF-050: option cards, compare and cannot fit, at 1440 px and 375 px.
              {
                name: 'plan-simple-options',
                testMatch: /plan-simple-options\.spec\.ts$/,
                use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
              },
              {
                name: 'plan-simple-options-phone',
                testMatch: /plan-simple-options\.spec\.ts$/,
                use: { ...devices['Pixel 7'], viewport: { width: 375, height: 812 } },
              },
              // BF-060: the simple workspace at 1440, 1024 and 390 px (one walk, resized).
              {
                name: 'plan-simple-workspace',
                testMatch: /plan-simple-workspace\.spec\.ts$/,
                use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
              },
              // BF-062: the simple workspace on a phone, at 375 by 812 (touch) and on a Pixel 7.
              {
                name: 'plan-simple-phone-375',
                testMatch: /plan-simple-phone\.spec\.ts$/,
                use: {
                  ...devices['Pixel 7'],
                  viewport: { width: 375, height: 812 },
                  hasTouch: true,
                  isMobile: true,
                },
              },
              {
                name: 'plan-simple-phone-pixel',
                testMatch: /plan-simple-phone\.spec\.ts$/,
                use: { ...devices['Pixel 7'] },
              },
              // BF-072: three changes in words in the simple workspace (bigger, add, move), each
              // applied and undone, at 1440 by 900.
              {
                name: 'plan-simple-edits',
                testMatch: /plan-simple-edits\.spec\.ts$/,
              },
              // BF-073: change preview, undo toast, a held change, reload, failed save and Retry.
              {
                name: 'plan-simple-safety',
                testMatch: /plan-simple-safety\.spec\.ts$/,
                use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
              },
              // BF-061: the selected-thing card at 1440 px (room, door, explain, blocked).
              {
                name: 'plan-simple-actions',
                testMatch: /plan-simple-actions\.spec\.ts$/,
                use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
              },
              // BF-120: the plain checks list at 1440, 768 and 375 px (one walk, resized).
              {
                name: 'plan-checks-simple',
                testMatch: /plan-checks-simple\.spec\.ts$/,
                use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
              },
              // BF-130: "What it takes to build your home" at 1440 and 375 px (one walk, resized).
              {
                name: 'plan-estimate',
                testMatch: /plan-estimate\.spec\.ts$/,
                use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
              },
              // BF-131: rupee bands from a stubbed published card, at 1440 and 375 px.
              {
                name: 'plan-estimate-bands',
                testMatch: /plan-estimate-bands\.spec\.ts$/,
                use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
              },
              // BF-121: the city question and "Rules used for these checks" at 1440 and 375 px.
              {
                name: 'plan-rule-provenance',
                testMatch: /plan-rule-provenance\.spec\.ts$/,
                use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
              },
              // BF-193: Vastu in the conversation and the checks at 1280 and 375 px.
              {
                name: 'plan-vastu',
                testMatch: /plan-vastu\.spec\.ts$/,
                use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } },
              },
              {
                name: 'plan-vastu-phone',
                testMatch: /plan-vastu\.spec\.ts$/,
                use: { ...devices['Desktop Chrome'], viewport: { width: 375, height: 812 } },
              },
              // BF-194: Vastu edits by words at 1280 and 375 px.
              {
                name: 'plan-vastu-edit',
                testMatch: /plan-vastu-edit\.spec\.ts$/,
                use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } },
              },
              {
                name: 'plan-vastu-edit-phone',
                testMatch: /plan-vastu-edit\.spec\.ts$/,
                use: { ...devices['Desktop Chrome'], viewport: { width: 375, height: 812 } },
              },
              // BF-090: generic furniture at 1440, 768 and 375 px.
              {
                name: 'plan-furniture',
                testMatch: /plan-furniture\.spec\.ts$/,
                use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
              },
              {
                name: 'plan-furniture-tablet',
                testMatch: /plan-furniture\.spec\.ts$/,
                use: { ...devices['Desktop Chrome'], viewport: { width: 768, height: 1024 } },
              },
              {
                name: 'plan-furniture-phone',
                testMatch: /plan-furniture\.spec\.ts$/,
                use: { ...devices['Pixel 7'], viewport: { width: 375, height: 812 } },
              },
              // MVP-T20: furniture drag (ghost, live checks) and resize, with undo, at 1440 px.
              {
                name: 'plan-furniture-drag',
                testMatch: /plan-furniture-drag\.spec\.ts$/,
                use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
              },
              // BF-100: "See my home in 3D", the five presets, a room picked in 3D, at 1440 px; and at
              // 390 px with touch (two-finger pinch). Chromium's own WebGL (the renderer is recorded).
              {
                name: 'plan-3d',
                testMatch: /plan-3d\.spec\.ts$/,
                use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
              },
              {
                name: 'plan-3d-phone',
                testMatch: /plan-3d\.spec\.ts$/,
                use: {
                  ...devices['Pixel 7'],
                  viewport: { width: 390, height: 844 },
                  hasTouch: true,
                  isMobile: true,
                },
              },
              // BF-102: two options in 3D, side by side at 1440 px and the toggle at 390 px.
              {
                name: 'plan-compare-3d',
                testMatch: /plan-compare-3d\.spec\.ts$/,
                use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
              },
              {
                name: 'plan-compare-3d-phone',
                testMatch: /plan-compare-3d\.spec\.ts$/,
                use: {
                  ...devices['Pixel 7'],
                  viewport: { width: 390, height: 844 },
                  hasTouch: true,
                  isMobile: true,
                },
              },
              // BF-091: furniture by words in the Simple workspace at 1440 and 375 px.
              // AHS-P05.2: the 3D editor's selection, at 1440, 1024 and 768 (port 3011, switch on).
              {
                name: 'plan-3d-editor',
                testMatch: /plan-3d-editor\.spec\.ts$/,
                use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
              },
              {
                name: 'plan-3d-editor-1024',
                testMatch: /plan-3d-editor\.spec\.ts$/,
                use: { ...devices['Desktop Chrome'], viewport: { width: 1024, height: 768 } },
              },
              {
                name: 'plan-3d-editor-768',
                testMatch: /plan-3d-editor\.spec\.ts$/,
                use: { ...devices['Desktop Chrome'], viewport: { width: 768, height: 1024 } },
              },
              // BF-110: the model path on stubbed API answers (switch on, port 3010) and off (3000).
              {
                name: 'plan-model-path',
                testMatch: /plan-model-path\.spec\.ts$/,
                use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
              },
              // BF-092: a generic piece and a verified product in one room (catalogue stubbed).
              {
                name: 'plan-furniture-catalogue',
                testMatch: /plan-furniture-catalogue\.spec\.ts$/,
                use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
              },
              {
                name: 'plan-furniture-words',
                testMatch: /plan-furniture-words\.spec\.ts$/,
                use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
              },
              {
                name: 'plan-furniture-words-phone',
                testMatch: /plan-furniture-words\.spec\.ts$/,
                use: { ...devices['Pixel 7'], viewport: { width: 375, height: 812 } },
              },
              // BF-160: the pack for the architect at 1440 and 390 px (one walk, resized).
              {
                name: 'plan-pack',
                testMatch: /plan-pack\.spec\.ts$/,
                use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
              },
              // BF-150: the whole beginner journey at three phone widths with touch, and the same
              // walk at 768 and 1440 px so the tablet and laptop layouts are seen to stay as they were.
              ...(
                [
                  ['plan-phone-375', 375, 667],
                  ['plan-phone-390', 390, 844],
                  ['plan-phone-412', 412, 915],
                ] as const
              ).map(([name, width, height]) => ({
                name,
                testMatch: /plan-beginner-phone\.spec\.ts$/,
                use: {
                  ...devices['Pixel 7'],
                  viewport: { width, height },
                  hasTouch: true,
                  isMobile: true,
                },
              })),
              {
                name: 'plan-beginner-768',
                testMatch: /plan-beginner-phone\.spec\.ts$/,
                use: { ...devices['Desktop Chrome'], viewport: { width: 768, height: 1024 } },
              },
              {
                name: 'plan-beginner-1440',
                testMatch: /plan-beginner-phone\.spec\.ts$/,
                use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
              },
              // BF-170: the beginner suite at 1440 by 900, 768 by 1024 (touch) and 390 by 844 (touch).
              // BF-150's own phone walk (plan-beginner-phone.spec.ts) keeps its five projects above.
              ...(planBeginner
                ? (
                    [
                      ['plan-beginner-desktop', devices['Desktop Chrome'], 1440, 900, false],
                      ['plan-beginner-tablet', devices['Desktop Chrome'], 768, 1024, true],
                      ['plan-beginner-phone', devices['Pixel 7'], 390, 844, true],
                    ] as const
                  ).map(([name, device, width, height, touch]) => ({
                    name,
                    testMatch: /plan-beginner-.*\.spec\.ts$/,
                    testIgnore: /plan-beginner-phone\.spec\.ts$/,
                    use: {
                      ...device,
                      viewport: { width, height },
                      ...(touch ? { hasTouch: true } : {}),
                      ...(name === 'plan-beginner-phone' ? { isMobile: true } : {}),
                    },
                  }))
                : []),
              {
                name: 'plan-touch',
                testMatch: /plan-touch\.spec\.ts$/,
                use: {
                  ...devices['Desktop Chrome'],
                  viewport: { width: 1024, height: 768 },
                  hasTouch: true,
                },
              },
            ]
          : []),
      ],
});
