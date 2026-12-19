import { tokens } from '@tatva/tokens';
import type { Metadata, Viewport } from 'next';
import Link from 'next/link';
import { PlanId } from '@tatva/contracts';
import { parsePlacementConfig } from '@tatva/design';
import { z } from 'zod';
import { planFixtureFromQuery } from '@/components/plan-studio/fixture';
import { PlanStudio } from '@/components/plan-studio/PlanStudioClient';
import { planVastuEngine } from '@/components/plan-studio/vastu-engine';
import { NotAvailable } from '@/components/states/NotAvailable';
import { readAppFeatures } from '@/lib/site-features';
import {
  editor3dOn,
  NOT_AVAILABLE_COPY,
  pictureFromViewOn,
  webFlagOn,
  memberSignInOn,
} from '@/lib/web-features';

/**
 * Plan Studio (PS-1, TATVA-DOCS/32-AI-DESIGN-STUDIO/03). Behind the `plan_generation` flag (EC-003):
 * `PLAN_STUDIO=on|off` decides, unset takes the registry default (ON in local and staging, OFF in
 * production, D-EC-01). Never indexed. Everything runs in the browser on the deterministic
 * `@tatva/design` engine; nothing is sent to a server. Switched off, the link shows "Not available"
 * (spec 7.6) instead of a 404.
 */
export const metadata: Metadata = {
  title: 'Plan Studio (preview) | Tatva',
  robots: { index: false, follow: false },
};

/**
 * BF-150 (D-BF-1500, REVIEW): the Plan Studio page's own viewport (the root layout's is unchanged,
 * so other pages do not move). `viewportFit: 'cover'` lets the studio run under a notch and a
 * home bar, and the top bar, the sheets and the undo toast pad themselves with the safe-area
 * insets. `interactiveWidget: 'resizes-content'` makes Chrome on Android shrink the page when the
 * on-screen keyboard opens, so the conversation sheet sits above it; Safari, which ignores it,
 * lifts the sheet by the visual viewport instead (`keyboard-inset.ts`).
 */
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: tokens.semantic.bg.page,
  viewportFit: 'cover',
  interactiveWidget: 'resizes-content',
};

export const dynamic = 'force-dynamic';

export default async function PlanStudioPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!webFlagOn('plan_generation', process.env)) {
    return (
      <NotAvailable
        title={NOT_AVAILABLE_COPY.title}
        code={NOT_AVAILABLE_COPY.code}
        action={<Link href="/">{NOT_AVAILABLE_COPY.action}</Link>}
      >
        {NOT_AVAILABLE_COPY.body}
      </NotAvailable>
    );
  }
  const query = await searchParams;
  // `?fixture=grid-400` opens a test plan in local and test builds only (DS-027, D-DS-033).
  const fixture = planFixtureFromQuery(query.fixture, {
    APP_ENV: process.env.APP_ENV,
    PLAN_STUDIO: 'on',
  });
  // DS-019: the web has no member sign-in to read the API setting `features.plan_generator_v2`,
  // so the server switch mirrors it here, with the registry default when unset (EC-003): v2 in
  // local and staging, v1 in production (D-EC-01). This supersedes BF-046's own default (int-6).
  // BF-011: PLAN_STUDIO_SIMPLE=on offers the Simple editing mode (off unless set). It is read
  // here on the server, so the browser cannot turn Simple mode on by itself.
  const simple = process.env.PLAN_STUDIO_SIMPLE === 'on';
  // BF-012: `?open=<plan id>` opens a plan saved in this browser (the examples page's "Start from
  // this example"). Only an id is in the address, never the person's words; Simple only.
  const open = PlanId.safeParse(query.open);
  // BF-090 (D-BF-0902): generic furniture only with PLAN_STUDIO_FURNITURE=on (off on staging while
  // SD-28 is open). Read here on the server; the browser cannot switch it on by itself.
  const furniture = process.env.PLAN_STUDIO_FURNITURE === 'on';
  // IE-M1c/d/e: the placement rules (`clearance,free_standing,bathroom_set`), each off unless
  // named. Read here on the server; the browser cannot switch a rule on by itself.
  const placement = parsePlacementConfig(process.env.PLAN_STUDIO_PLACEMENT);
  // BF-081 (DS-008, SD-01 option B): account saving only with WEB_MEMBER_SIGNIN=on (off unless
  // set; the API's `features.web_member_signin` must be on too). `?plan=<id>` opens an account plan.
  const account = memberSignInOn(process.env);
  const accountPlan = z.uuid().safeParse(query.plan);
  // BF-110 (D-BF-1105): PLAN_STUDIO_MODEL_PATH=on lets the screens ask the API to read words when
  // the person is signed in and the capability is on. Off unless set; never set on staging by
  // BF-110 (MVP-D-003). Read here on the server; the browser cannot switch it on by itself.
  const modelPath = process.env.PLAN_STUDIO_MODEL_PATH === 'on';
  // SI-002/004/005/006: which read-only Spatial Intelligence panels the editor shows. Each is a
  // built feature: on in local and staging, off in production until the founder turns it on
  // (web-features flagDefault; EC-003). Read on the server so the browser cannot switch them on.
  const spatial = {
    index: webFlagOn('spatial_index', process.env),
    findings: webFlagOn('spatial_findings', process.env),
    recommendations: webFlagOn('spatial_recommendations', process.env),
    report: webFlagOn('spatial_report', process.env),
    simulation: webFlagOn('spatial_simulation', process.env),
    capture: webFlagOn('spatial_capture', process.env),
    // PS-02: the API's own switch, so the scale row says what the server derives.
    scaleGate: (await readAppFeatures())?.flags.mvx_plan_scale_gate?.state === 'on',
    input: webFlagOn('plan_input', process.env),
    // PS-06: the API's own switch (stored settings row), like the scale gate above.
    uploadInProject: (await readAppFeatures())?.flags.mvx_plan_upload_in_project?.state === 'on',
    runningDims: webFlagOn('plan_tape_measure', process.env),
    ceilings: webFlagOn('plan_ceilings', process.env),
    modules: webFlagOn('plan_modules', process.env),
    panels: webFlagOn('plan_panels', process.env),
    cameras: webFlagOn('plan_saved_cameras', process.env),
    exportIfc: webFlagOn('plan_export_ifc', process.env),
    exportXlsx: webFlagOn('plan_export_boq_xlsx', process.env),
  };
  return (
    <PlanStudio
      fixture={fixture}
      generatorV2={webFlagOn('plan_generator_v2', process.env)}
      vastuEngine={planVastuEngine({ PLAN_VASTU_ENGINE: process.env.PLAN_VASTU_ENGINE })}
      spatial={spatial}
      simple={simple}
      openPlanId={simple && open.success ? open.data : null}
      furniture={furniture}
      placement={placement}
      modelPath={modelPath}
      // AHS-P03.3: the modelled piece's read-only Checks section (registry default when unset).
      partModel={webFlagOn('part_model', process.env)}
      // AHS-P05.1, P05.2: the web 3D editor workspace. The stored `editor_3d` switch from the API
      // decides; EDITOR_3D=on or off on this server overrides it (precedence in `editor3dOn`).
      editor3d={editor3dOn((await readAppFeatures())?.flags.editor_3d?.state ?? null, process.env)}
      // AHS-P07.1: "Picture from this view"; the stored switch decides (precedence in
      // `pictureFromViewOn`).
      pictureFromView={pictureFromViewOn(
        (await readAppFeatures())?.flags.plan_picture_from_view?.state ?? null,
        process.env,
      )}
      // AHS-P05.10: `?view=3d` (the Tatva AI dashboard's "Open in 3D"); nothing without the switch.
      start3d={query.view === '3d'}
      // BF-100 (D-BF-1004): the read-only 3D test hook, only in the Playwright test server.
      testHook={process.env.APP_ENV === 'test'}
      account={account}
      openAccountPlanId={account && accountPlan.success ? accountPlan.data : null}
    />
  );
}
