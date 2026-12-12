'use client';

/*
 * The AI Redesign workspace pages (D-ARD-01): `/studio/ai/workspace` (home, a new design, a sample,
 * or the guest preview) and `/studio/ai/workspace/[projectId]` (one project). Every state of
 * 03-FLOWS-AND-STATES.md that applies to the web is driven by a real API answer: the project
 * payload, its runs and stages, the flags, the AI status and the refusals of the generate route.
 * Nothing is shown as a result that the server did not send ("not set up" when there is no key).
 */

import {
  workspaceReadingState,
  type AiCapabilityStatus,
  type AppFeatures,
  type EditKind,
  type EditRegionRequest,
  type RedesignVersion,
  type SpineProject,
  type WorkspaceProject,
  type WorkspaceSettings,
  type WorkspaceUses,
} from '@tatva/contracts';
import { useRouter } from 'next/navigation';
import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { AiContext } from '@/components/ai-helpers/AiFrame';
import { featureState, needsConsent } from '@/components/ai-helpers/ai-model';
import { signInHref } from '@/components/sharing/return-path';
import { Button } from '@/components/ui/Button';
import { Banner } from '@/components/ui/Status';
import { toastAfterNavigation, useToast } from '@/components/ui/Toast';
import { useOnline } from '@/components/ui/useOnline';
import { Skeleton } from '@/components/ui/Skeleton';
import { CompareSlider } from '@/components/wall-studio/CompareSlider';
import { SAMPLES } from '@/components/wall-studio/copy';
import { fileSrc, wallSampleSrc } from '@/components/wall-studio/paths';
import { ChatPanel } from './ChatPanel';
import { useProjectMemory } from './MemoryPanel';
import { SpecPanel, useDesignSpec } from './SpecPanel';
import { ChecksPanel } from './ChecksPanel';
import { FurniturePanel } from './FurniturePanel';
import { ApproximateRoomPanel } from './ApproximateRoomSheet';
import { ContextPanel, type ContextTab, type SelectionDetails } from './ContextPanel';
import { ProjectSteps, SpineSection } from './ProjectSpine';
import { SimilarProducts } from './SimilarProducts';
import { StudioStart } from './StudioStart';
import {
  UX_COPY,
  briefReadingId,
  spineFacts,
  spineSteps,
  studioUxOn,
  switchOn,
  type SpineStepId,
} from './studio-ux';
import { VersionList, type VersionActions } from './VersionList';
import Link from 'next/link';
import { newBriefFromReading } from '@/components/ai-helpers/paths';
import { useDesignStatuses } from './DesignStatusChip';
import { ConceptStrip } from './ConceptStrip';
import { StudioTools } from './StudioTools';
import { DesignCanvas, type CanvasImage } from './DesignCanvas';
import { EditBar, editBarState } from './EditBar';
import { MaskEditor } from './MaskEditor';
import {
  editActive,
  editFailureLines,
  editRefusalOf,
  emptyHistory,
  historyReducer,
  editStageLine,
  newNonce,
  opsPaint,
  opsToSelection,
  type EditRefusal,
} from './mask-model';
import { ExportDialog } from './ExportDialog';
import { useCreditLine } from '../credits/credits-client';
import { GenerateBar } from './GenerateBar';
import { IntakeStatus, PhotoInput, PhotoIntake, SampleRooms, useIntake } from './PhotoIntake';
import { ReadingPanel } from './ReadingPanel';
import { SettingsPanel, type ImproveControl } from './SettingsPanel';
import { ShareDialog } from './ShareDialog';
import { StageIndicator } from './StageIndicator';
import { useReadingControls } from './useReadingControls';
import { useWorkspaceProject, type Selection } from './useWorkspaceProject';
import {
  clearStoredDraft,
  readStoredDraft,
  useWorkspaceData,
  writeStoredDraft,
} from './useWorkspaceData';
import { WORKSPACE_PATH, workspacePath, workspaceSamplePath } from './paths';
import { WorkspaceFrame, type WorkspaceCtx } from './WorkspaceFrame';
import { IdeaEntry } from './IdeaStudio';
import { GuestHome, WorkspaceHome } from './WorkspaceHome';
import { NARROW_QUERY, WorkspaceShell, useMedia } from './WorkspaceShell';
import { HomeProjectPicker, newProjectBody, pickableProjects } from './HomeProjectPicker';
import {
  createProject,
  listHomeProjects,
  newKey,
  promptAssist,
  readDesignStatus,
  updateProject,
} from './workspace-client';
import { t } from './workspace-copy';
import {
  activeRunOf,
  conceptCap,
  conceptName,
  conceptWhy,
  descriptionDropped,
  generateRequest,
  generateState,
  isActiveRun,
  madeConcepts,
  newestRunOf,
  referencesAsWords,
  refusalOf,
  reviewOf,
  runErrorLine,
  runView,
  shortDate,
  stableJson,
  versionKind,
  conceptOfVersion,
  versionKept,
  versionName,
  type ConceptWhy,
  type Refusal,
} from './workspace-model';
import styles from './workspace.module.css';

/** ARD 10: how long Undo stays after a restore. */
const UNDO_MS = 10_000;

const sampleOf = (file: string | null | undefined) =>
  file ? (SAMPLES.find((s) => s.file === file) ?? null) : null;

/** `GET /ai/status` uses for room redesign, in the payload's shape (omitted fields stay omitted). */
function usesFromStatus(s: AiCapabilityStatus | null | undefined): WorkspaceUses | null {
  if (!s || s.remaining === undefined || s.remaining === null) return null;
  return { remaining: s.remaining, ...(s.reset_at ? { reset_at: s.reset_at } : {}) };
}

function notSetUpFlag(features: AppFeatures) {
  return (
    featureState(features, 'ai_workspace') === 'not_set_up' ||
    featureState(features, 'ai_redesign') === 'not_set_up'
  );
}

/** The calm "not set up" panel and the other page notes, above the canvas. */
function Notes({ items }: { items: (ReactNode | null | false)[] }) {
  const shown = items.filter(Boolean);
  return shown.length ? <>{shown}</> : null;
}

const notSetUpPanel = (
  <Banner
    key="not-set-up"
    tone="neutral"
    title={t('ws.state.not_set_up')}
    message={t('ws.state.not_set_up_body')}
  />
);

// ---- entry pages -------------------------------------------------------------------------------

export function WorkspaceHomePage({
  sample,
  fresh,
  plan = false,
  editor3d = false,
}: {
  sample: string | null;
  fresh: boolean;
  /** AI3-14: Plan Studio's server switch, for the "From a floor plan" start. */
  plan?: boolean;
  /** AHS-P05.10: `editor_3d` as the page resolved it on the server (the dashboard rows). */
  editor3d?: boolean;
}) {
  const valid = sampleOf(sample)?.file ?? null;
  const here = valid
    ? workspaceSamplePath(valid)
    : fresh
      ? `${WORKSPACE_PATH}?new=1`
      : WORKSPACE_PATH;
  return (
    <WorkspaceFrame title={t('ws.home.title')} here={here} allowGuest>
      {(ctx) => {
        if (ctx.guest)
          return valid || fresh ? (
            <GuestWorkspace features={ctx.features} sample={valid} />
          ) : (
            <GuestHome />
          );
        if (valid || fresh) return <StartWorkspace ctx={ctx} sample={valid} />;
        // AI3-07: "Start from an idea" sits above the member's designs while its flag is not off.
        // AI3-14: with the Studio layout, "Start a design" lists the starts that exist.
        return (
          <WorkspaceHome
            idea={<IdeaEntry features={ctx.features} />}
            start={studioUxOn(ctx.features) ? <StudioStart plan={plan} /> : null}
            dashboard={editor3d}
          />
        );
      }}
    </WorkspaceFrame>
  );
}

export function WorkspaceProjectPage({ id }: { id: string }) {
  return (
    <WorkspaceFrame title={t('ws.home.title')} here={workspacePath(id)} allowGuest={false}>
      {(ctx) =>
        ctx.guest ? null : <ProjectWorkspace key={id} ai={ctx.ai} features={ctx.features} id={id} />
      }
    </WorkspaceFrame>
  );
}

// ---- guest preview (D-ARD-14) ------------------------------------------------------------------

export function GuestWorkspace({
  features,
  sample,
}: {
  features: AppFeatures;
  sample: string | null;
}) {
  const router = useRouter();
  const { roomTypes, styleLoad, retryStyles } = useWorkspaceData();
  const [chosen, setChosen] = useState<string | null>(sample);
  const [draft, setDraft] = useState<WorkspaceSettings>(() => {
    const stored = readStoredDraft();
    return stored && (stored.sample === sample || !sample) ? stored.settings : {};
  });
  const cap = conceptCap(null, features);
  const pick = (file: string) => {
    setChosen(file);
    router.replace(workspaceSamplePath(file));
  };
  const here = chosen ? workspaceSamplePath(chosen) : `${WORKSPACE_PATH}?new=1`;
  const gen = generateState({
    guest: true,
    hasPhoto: chosen !== null,
    online: true,
    running: false,
    sending: false,
    notSetUp: false,
    paused: false,
    runElsewhere: false,
    limit: null,
    consentNeeded: false,
    lastFailed: false,
    uses: null,
  });
  const s = sampleOf(chosen);
  return (
    <WorkspaceShell
      title={<span className={styles.titleStatic}>{t('ws.home.title')}</span>}
      settings={
        <SettingsPanel
          draft={draft}
          onChange={setDraft}
          roomTypes={roomTypes}
          styleLoad={styleLoad}
          onRetryStyles={retryStyles}
          cap={cap}
          promptMax={1000}
          seedShown={false}
          disabled={false}
          photo={
            <>
              <p className={styles.help}>{t('ws.state.guest_body')}</p>
              <SampleRooms onPick={pick} heading compact />
            </>
          }
        />
      }
      generate={
        <GenerateBar
          state={gen}
          onPress={() => {
            // Nothing is sent: the settings and the sample wait in this tab while they sign in.
            writeStoredDraft({ settings: draft, sample: chosen });
            router.push(signInHref(here));
          }}
        />
      }
      banner={<Notes items={[notSetUpFlag(features) && notSetUpPanel]} />}
      canvas={
        <DesignCanvas
          image={s ? { src: wallSampleSrc(s.file), alt: s.label, ai: null } : null}
          before={null}
          compare={false}
          empty={
            <div className={styles.empty}>
              <h2 className="t-title-2">{t('ws.state.guest')}</h2>
              <p className={styles.lede}>{t('ws.state.guest_body')}</p>
              <SampleRooms onPick={pick} heading />
            </div>
          }
        />
      }
      context={null}
    />
  );
}

// ---- a new design, or a sample, before the project exists ---------------------------------------

export function StartWorkspace({
  ctx,
  sample,
}: {
  ctx: Extract<WorkspaceCtx, { guest: false }>;
  sample: string | null;
}) {
  const { ai, features } = ctx;
  const router = useRouter();
  const online = useOnline();
  const { roomTypes, styleLoad, retryStyles } = useWorkspaceData();
  const stored = useMemo(() => readStoredDraft(), []);
  const [draft, setDraft] = useState<WorkspaceSettings>(stored?.settings ?? {});
  const [chosen, setChosen] = useState<string | null>(sample ?? stored?.sample ?? null);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const draftRef = useRef(draft);
  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);
  // G-12 gap: "Add to a home project" (Studio only). Read through a ref: the project is made from
  // the intake callback, after the photo is in, with whatever is chosen then.
  const studio = featureState(features, 'studio_workspace_v2') === 'on';
  const [homeProjects, setHomeProjects] = useState<SpineProject[] | null>(null);
  const [homeProject, setHomeProject] = useState<string | null>(null);
  const homeRef = useRef<string | null>(null);
  useEffect(() => {
    homeRef.current = homeProjects ? homeProject : null;
  }, [homeProject, homeProjects]);
  useEffect(() => {
    if (!studio) return;
    const ctl = new AbortController();
    void listHomeProjects({ signal: ctl.signal }).then((r) => {
      if (ctl.signal.aborted || !r.ok) return;
      const list = pickableProjects(r.data.data);
      setHomeProjects(list);
      // Gaps pass decision: "None" is chosen until the member picks a project, because a pick shares
      // the room photo with everyone on that project. The most recently active project is listed first.
      setHomeProject(null);
    });
    return () => ctl.abort();
  }, [studio]);

  const intake = useIntake(async (setId) => {
    const created = await createProject(newProjectBody(setId, studio, homeRef.current));
    if (!created.ok) return setError(refusalOf(created).text);
    const settings = draftRef.current;
    if (Object.keys(settings).length > 0) await updateProject(created.data.id, { settings });
    clearStoredDraft();
    router.replace(workspacePath(created.data.id));
  });

  async function uploadSample(file: string) {
    setError(null);
    try {
      const res = await fetch(wallSampleSrc(file));
      if (!res.ok) throw new Error('sample');
      const blob = await res.blob();
      const type = blob.type && blob.type !== 'application/octet-stream' ? blob.type : 'image/jpeg';
      await intake.start(new File([await blob.arrayBuffer()], file, { type }));
    } catch {
      setError(t('ws.err.network'));
    }
  }

  const cap = conceptCap(null, features);
  const busy = !['idle', 'refused', 'error'].includes(intake.state.k);
  const notSetUp = notSetUpFlag(features);
  const paused = !!ai.status && (ai.status.paused || !ai.status.enabled);
  const ready = generateState({
    guest: false,
    hasPhoto: chosen !== null,
    online,
    running: false,
    sending: false,
    notSetUp,
    paused,
    runElsewhere: false,
    limit: null,
    consentNeeded: needsConsent(ai.status),
    lastFailed: false,
    uses: usesFromStatus(ai.status?.capabilities.room_redesign),
  });
  // While the photo goes in, the button waits with the photo's own step as its reason.
  const gen = busy
    ? {
        ...ready,
        label: t('ws.gen.button'),
        disabled: true,
        action: 'none' as const,
        line:
          intake.state.k === 'uploading' ? t('ws.photo.uploading_plain') : t('ws.photo.checking'),
      }
    : ready;
  const s = sampleOf(chosen);
  return (
    <WorkspaceShell
      title={<span className={styles.titleStatic}>{t('ws.home.untitled')}</span>}
      settings={
        <SettingsPanel
          draft={draft}
          onChange={setDraft}
          roomTypes={roomTypes}
          styleLoad={styleLoad}
          onRetryStyles={retryStyles}
          cap={cap}
          promptMax={1000}
          seedShown={false}
          disabled={!online}
          photo={
            <>
              <button
                type="button"
                className={styles.iconButton}
                disabled={!online || busy}
                onClick={() => ai.withConsent(() => inputRef.current?.click())}
              >
                {t('ws.photo.browse')}
              </button>
              <p className={styles.help}>
                {t('ws.photo.hint')} {t('ws.photo.types')}
              </p>
              <SampleRooms
                compact
                disabled={!online || busy}
                onPick={(file) => {
                  setChosen(file);
                  ai.withConsent(() => void uploadSample(file));
                }}
              />
              {studio ? (
                <HomeProjectPicker
                  projects={homeProjects}
                  value={homeProject}
                  onChange={setHomeProject}
                  disabled={!online || busy}
                />
              ) : null}
            </>
          }
        />
      }
      generate={
        <GenerateBar
          state={gen}
          onPress={() => {
            // A sample goes in as the member's own photo; the design itself waits for the next press.
            if (chosen) ai.withConsent(() => void uploadSample(chosen));
          }}
        />
      }
      banner={
        <Notes
          items={[
            !online && <Banner key="offline" tone="neutral" title={t('ws.state.offline')} />,
            notSetUp && notSetUpPanel,
            error && <Banner key="error" tone="danger" urgent title={error} />,
          ]}
        />
      }
      canvas={
        <>
          <PhotoInput
            inputRef={inputRef}
            onFile={(file) => {
              setChosen(null);
              void intake.start(file);
            }}
          />
          <DesignCanvas
            image={s && !busy ? { src: wallSampleSrc(s.file), alt: s.label, ai: null } : null}
            before={null}
            compare={false}
            empty={
              busy ? (
                <IntakeStatus intake={intake} onReplace={() => inputRef.current?.click()} />
              ) : (
                <PhotoIntake
                  intake={intake}
                  disabled={!online}
                  inputRef={inputRef}
                  onSample={(file) => {
                    setChosen(file);
                    ai.withConsent(() => void uploadSample(file));
                  }}
                />
              )
            }
          />
        </>
      }
      context={null}
    />
  );
}

// ---- one project -------------------------------------------------------------------------------

export function ProjectWorkspace({
  ai,
  features,
  id,
}: {
  ai: AiContext;
  features: AppFeatures;
  id: string;
}) {
  // G-24: the price line from the API (none while credits are off).
  const creditLine = useCreditLine('room_redesign');
  const router = useRouter();
  const online = useOnline();
  const toast = useToast();
  const ws = useWorkspaceProject(id);
  // AI3-06: "What Tatva remembers", read again after each new turn (a "remember this" reply).
  const memory = useProjectMemory(id, ws.project?.turns.at(-1)?.id ?? '');
  // AI3-08: the Spec tab (hidden while the switch is off), read again when a design is made or kept.
  const spec = useDesignSpec(
    id,
    `${(ws.project?.runs ?? []).map((r) => `${r.run_id}:${r.status}`).join(',')}:${ws.project?.current_version_id ?? ''}`,
  );
  const reading = useReadingControls(ws, features, online);
  const { roomTypes, styleLoad, retryStyles } = useWorkspaceData();
  // AI3-02: the honest status of each made concept, loaded again when the made concepts change.
  const loadStatuses = useCallback((signal: AbortSignal) => readDesignStatus(id, { signal }), [id]);
  const statuses = useDesignStatuses(
    online ? loadStatuses : null,
    (ws.project?.runs ?? [])
      .flatMap((r) => r.concepts.filter((c) => c.file_id !== null).map((c) => c.output_id))
      .join(','),
  );
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [sending, setSending] = useState(false);
  const [compare, setCompare] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [compareTwo, setCompareTwo] = useState(false);
  const [versionBusy, setVersionBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [sharing, setSharing] = useState<RedesignVersion | null>(null);
  const [exporting, setExporting] = useState<RedesignVersion | null>(null);
  const [title, setTitle] = useState<string | null>(null);
  const [titleSaved, setTitleSaved] = useState(false);
  const [watched, setWatched] = useState<string[]>([]);
  const [openedRunning, setOpenedRunning] = useState<string | null | undefined>(undefined);
  // AI3-14: the Studio layout's right panel tab, and a counter that opens the panel when a project
  // step or a result action asks for a tab (on narrow screens the panel is a drawer).
  const [ctxTab, setCtxTab] = useState<ContextTab | undefined>(undefined);
  const [ctxRequest, setCtxRequest] = useState(0);
  // ARD 09: change one part. The marks, words and type are kept while the mode is closed, so a
  // failed edit can be tried again on the same base without drawing again.
  const narrowScreen = useMedia(NARROW_QUERY);
  const [editing, setEditing] = useState<{ baseId: string } | null>(null);
  const [maskBase, setMaskBase] = useState<string | null>(null);
  const [mask, maskDispatch] = useReducer(historyReducer, undefined, emptyHistory);
  const [editKind, setEditKind] = useState<EditKind>('material');
  const [editWords, setEditWords] = useState('');
  const [editRef, setEditRef] = useState<string | null>(null);
  const [editSending, setEditSending] = useState(false);
  const [editRefusal, setEditRefusal] = useState<EditRefusal | null>(null);
  const [segmentsFailed, setSegmentsFailed] = useState(false);
  const [watchEdit, setWatchEdit] = useState<string | null>(null);
  const [shownEdit, setShownEdit] = useState<string | null>(null);
  const editNonce = useRef<{ key: string; body: string } | null>(null);
  const watchedEdit = ws.project?.edits?.find((e) => e.id === watchEdit) ?? null;
  // A finished edit of this visit becomes the shown version, unless the current version moved.
  if (
    watchedEdit?.status === 'done' &&
    watchedEdit.result_version_id &&
    !watchedEdit.current_moved &&
    shownEdit !== watchedEdit.id
  ) {
    setShownEdit(watchedEdit.id);
    ws.select({ kind: 'version', versionId: watchedEdit.result_version_id });
  }

  const p = ws.project;
  const active = p ? activeRunOf(p) : null;
  const newest = p ? newestRunOf(p) : null;
  // Runs seen working on this visit (their end is announced) and the run working at open.
  if (active && !watched.includes(active.run_id)) setWatched([...watched, active.run_id]);
  if (p && openedRunning === undefined) setOpenedRunning(active?.run_id ?? null);
  if (p && title === null) setTitle(p.title);

  if (ws.status === 'loading')
    return (
      <WorkspaceShell
        title={<span className={styles.titleStatic}>{t('ws.home.untitled')}</span>}
        settings={<Skeleton lines={6} />}
        generate={null}
        canvas={<div className={styles.stage} aria-busy="true" />}
        context={null}
      />
    );
  if (ws.status === 'not_found' || (ws.status === 'failed' && !p))
    return (
      <div className={styles.home} data-tatva-theme="workspace">
        <section className={styles.panel} aria-labelledby="ws-missing">
          <h1 id="ws-missing" className="t-title-2">
            {ws.status === 'not_found' ? t('ws.shell.not_found_title') : t('ws.err.network')}
          </h1>
          {ws.status === 'not_found' ? (
            <p className={styles.lede}>{t('ws.shell.not_found_body')}</p>
          ) : (
            <div>
              <Button variant="secondary" onClick={ws.reload}>
                {t('ws.state.refresh_resume')}
              </Button>
            </div>
          )}
          <p>
            <a href={WORKSPACE_PATH}>{t('ws.shell.back')}</a>
          </p>
        </section>
      </div>
    );
  if (!p) return null;

  const cap = conceptCap(p, features);
  const notSetUp = notSetUpFlag(features) || refusal?.kind === 'not_set_up';
  const paused = !!ai.status && (ai.status.paused || !ai.status.enabled);
  const limitRefusal = refusal?.kind === 'limit' ? { resetAt: refusal.resetAt } : null;
  const lastFailed = !!newest && !isActiveRun(newest) && runView(newest) === 'failure';
  const gen = generateState({
    guest: false,
    hasPhoto: p.source_file_id !== null,
    online,
    running: active !== null,
    sending,
    notSetUp,
    paused: paused || refusal?.kind === 'paused',
    runElsewhere: refusal?.kind === 'run_in_progress',
    limit: limitRefusal,
    consentNeeded: needsConsent(ai.status) || refusal?.kind === 'consent',
    lastFailed,
    uses: p.uses,
  });

  async function doGenerate(regenerate: boolean) {
    if (!p || sending) return;
    setSending(true);
    setRefusal(null);
    // One key per press, held until the answer; the button stays busy until then.
    const key = newKey();
    const body = generateRequest(ws.draft, { cap, seedSupported: p.seed_supported, regenerate });
    const r = await ws.generate(body, key);
    setSending(false);
    if (r.ok) {
      setCompare(false);
      setCompareTwo(false);
      return;
    }
    const why = refusalOf(r);
    setRefusal(why);
    if (why.kind === 'consent') ai.reloadStatus();
  }

  const press = () => {
    if (gen.action === 'consent') {
      setRefusal(null);
      return ai.withConsent(() => void doGenerate(false));
    }
    if (gen.action === 'retry') return void doGenerate(true);
    if (gen.action === 'generate') return ai.withConsent(() => void doGenerate(false));
  };

  // ---- what the canvas shows ----
  const sel = resolveSelection(p, ws.selected);
  const pickedVersions = picked
    .map((pid) => p.versions.find((v) => v.id === pid))
    .filter((v): v is RedesignVersion => !!v);
  const before = p.source_file_id ? fileSrc(p.source_file_id) : null;
  const sharingOn = featureState(features, 'sharing') === 'on';
  const exportsOn = featureState(features, 'design_exports') === 'on';
  // AI3-14: the Studio layout and the tabs and actions it may show (each behind its own switch).
  const studioUx = studioUxOn(features);
  const checksOn = studioUx && switchOn(features, 'validation_records');
  const furnitureOn = studioUx && spec.on && switchOn(features, 'furniture_spec');
  const briefFrom = studioUx ? briefReadingId(p, features) : null;
  const openTab = (next: ContextTab) => {
    setCtxTab(next);
    setCtxRequest((n) => n + 1);
  };

  const failedPanel =
    newest && !isActiveRun(newest) && runView(newest) === 'failure' && ws.selected === null ? (
      <div className={styles.stagePanel} role="status" data-stage="failure">
        <p>{t('ws.state.failure_concepts')}</p>
        {newest.use_returned ? (
          <p className={styles.meta}>{t('ws.state.failure_returned')}</p>
        ) : null}
        <p className={styles.meta}>{runErrorLine(newest)}</p>
      </div>
    ) : null;
  const finishedHere =
    newest &&
    !isActiveRun(newest) &&
    watched.includes(newest.run_id) &&
    runView(newest) !== 'failure';
  const overlay = active ? (
    <StageIndicator
      run={active}
      note={openedRunning === active.run_id ? t('ws.state.reopened_running') : null}
    />
  ) : failedPanel ? (
    failedPanel
  ) : finishedHere && newest ? (
    <StageIndicator run={newest} />
  ) : null;

  const refreshBanner =
    ws.refresh === 'stopped' || ws.refresh === 'stalled' ? (
      <Banner
        key="refresh"
        tone="neutral"
        title={t('ws.state.refresh_stopped')}
        action={
          <div>
            <Button variant="secondary" size="sm" onClick={ws.reload}>
              {t('ws.state.refresh_resume')}
            </Button>
          </div>
        }
      />
    ) : null;
  const limitAt =
    limitRefusal?.resetAt ?? (p.uses.remaining === 0 ? (p.uses.reset_at ?? null) : undefined);

  const conceptSelected = sel.kind === 'concept' ? sel : null;

  // ARD 06: Improve only when the server says prompt-assist can run here, and only online.
  const projectId = p.id;
  const improve: ImproveControl | null =
    p.prompt_assist && online
      ? {
          run: async (text) => {
            const r = await promptAssist(projectId, { prompt: text });
            if (r.ok) return { ok: true, prompt: r.data.prompt };
            if (r.code === 'AI_CONSENT_REQUIRED') {
              ai.reloadStatus();
              return { ok: false, consent: true };
            }
            return { ok: false, consent: false };
          },
          onConsent: (retry) => ai.withConsent(retry),
        }
      : null;
  const shownVersion = sel.kind === 'version' ? sel.version : null;

  // ---- ARD 09: change one part ----
  const editsOn = p.edits_state !== 'off';
  const activeEdit = (p.edits ?? []).find(editActive) ?? null;
  const baseVersion: RedesignVersion | null =
    shownVersion ??
    (conceptSelected?.versionId
      ? (p.versions.find((v) => v.id === conceptSelected.versionId) ?? null)
      : null) ??
    (sel.kind === 'original' ? (p.versions.find((v) => v.kind === 'original') ?? null) : null);
  const editBase = editing ? (p.versions.find((v) => v.id === editing.baseId) ?? null) : null;
  const segRunId =
    p.segments?.state === 'ready' && p.segments.version_id === editing?.baseId
      ? p.segments.run_id
      : null;
  const editSelection = opsToSelection(mask.present, segRunId);
  const hasSelection = editSelection !== null && opsPaint(mask.present);
  const editLimitAt = editRefusal?.kind === 'limit' ? editRefusal.resetAt : undefined;
  const editState = editBarState({
    editsState: p.edits_state === 'not_set_up' ? 'not_set_up' : 'on',
    online,
    submitting: editSending,
    busy: activeEdit !== null,
    kind: editKind,
    hasSelection,
    instruction: editWords,
    uses: p.edit_uses ?? null,
    ...(editLimitAt !== undefined ? { limitAt: editLimitAt } : {}),
  });
  const readyRefs = p.references.filter((r) => r.status === 'ready');

  // ---- ARD 10: chat ----
  // The drawn area stays after edit mode closes; the chat may send it for the version it was
  // drawn on, when that version is the one on screen.
  const chatOn = p.chat_state === 'on' || p.chat_state === 'not_set_up';
  const maskSegRun =
    p.segments?.state === 'ready' && p.segments.version_id === maskBase ? p.segments.run_id : null;
  const chatSelection =
    maskBase && maskBase === baseVersion?.id && opsPaint(mask.present)
      ? opsToSelection(mask.present, maskSegRun)
      : null;

  const openEdit = (baseId: string) => {
    if (maskBase !== baseId) {
      maskDispatch({ type: 'reset' });
      setMaskBase(baseId);
      setSegmentsFailed(false);
    }
    setEditRefusal(null);
    setCompare(false);
    setCompareTwo(false);
    setEditing({ baseId });
  };

  async function sendEdit() {
    if (!editing || editSending) return;
    const selection = opsToSelection(mask.present, segRunId);
    const draftBody = {
      base_version_id: editing.baseId,
      kind: editKind,
      instruction: editWords.trim(),
      ...(selection && hasSelection ? { selection } : {}),
      ...(editRef && readyRefs.some((r) => r.id === editRef) ? { reference_ids: [editRef] } : {}),
    };
    // One nonce per press; the same nonce again only when this same edit is resent after a
    // network error (the server then answers with the edit it already started).
    const sig = stableJson(draftBody);
    if (!editNonce.current || editNonce.current.body !== sig)
      editNonce.current = { key: newNonce(), body: sig };
    const body: EditRegionRequest = { ...draftBody, nonce: editNonce.current.key };
    setEditSending(true);
    setEditRefusal(null);
    const r = await ws.startEdit(body);
    setEditSending(false);
    if (r.ok) {
      editNonce.current = null;
      setWatchEdit(r.data.edit_id);
      setEditing(null);
      return;
    }
    if (r.status !== 0) editNonce.current = null;
    const why = editRefusalOf(r);
    setEditRefusal(why);
    if (why.kind === 'consent') ai.reloadStatus();
  }
  const pressEdit = () => ai.withConsent(() => void sendEdit());

  const findObjects = async () => {
    if (!editing) return;
    setSegmentsFailed(false);
    const r = await ws.startSegments({ version_id: editing.baseId });
    if (!r.ok) setSegmentsFailed(true);
  };

  const editBar = editing ? (
    <EditBar
      state={editState}
      kind={editKind}
      onKind={(k) => {
        setEditKind(k);
        if (editRefusal?.kind === 'selection') setEditRefusal(null);
      }}
      instruction={editWords}
      onInstruction={setEditWords}
      max={p.limits.prompt_max_chars}
      references={readyRefs}
      referenceId={editRef}
      onReference={setEditRef}
      error={editRefusal && editRefusal.kind !== 'limit' ? editRefusal.text : null}
      onApply={pressEdit}
      onCancel={() => {
        setEditing(null);
        setEditRefusal(null);
      }}
    />
  ) : null;

  const editStagePanel = activeEdit ? (
    <div
      className={styles.stagePanel}
      role="status"
      aria-live="polite"
      data-edit-stage={activeEdit.stage}
    >
      <p>{editStageLine(activeEdit.stage)}</p>
      <p className={styles.meta}>
        {activeEdit.scope === 'whole' ? t('ws.edit.whole_scope') : t('ws.edit.rest_kept')}
      </p>
    </div>
  ) : null;

  const resultOf = (id: string | null) =>
    id ? (p.versions.find((v) => v.id === id) ?? null) : null;
  const editOutcome = (() => {
    const e = watchedEdit;
    if (!e || editActive(e) || editing) return null;
    if (e.status === 'done') {
      const result = resultOf(e.result_version_id);
      if (!result) return null;
      if (e.current_moved && shownEdit !== e.id)
        return (
          <Banner
            key="edit-ready"
            tone="neutral"
            title={t('ws.edit.ready_not_current')}
            action={
              <div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setShownEdit(e.id);
                    setCompare(false);
                    setCompareTwo(false);
                    ws.select({ kind: 'version', versionId: result.id });
                  }}
                >
                  {t('ws.edit.show_it')}
                </Button>
              </div>
            }
          />
        );
      const base = resultOf(result.source_version_id ?? e.base_version_id);
      return (
        <Banner
          key="edit-done"
          tone="neutral"
          title={t('ws.edit.done')}
          action={
            base ? (
              <div>
                <Button
                  variant="secondary"
                  size="sm"
                  data-edit-action="compare-edit"
                  onClick={() => {
                    setPicked([base.id, result.id]);
                    setCompareTwo(true);
                  }}
                >
                  {t('ws.edit.compare_previous')}
                </Button>
              </div>
            ) : undefined
          }
        />
      );
    }
    if (e.status === 'cancelled') return null;
    const [first, ...rest] = editFailureLines(e);
    return (
      <Banner
        key="edit-failed"
        tone="danger"
        title={first}
        message={rest.length ? rest.join(' ') : undefined}
        action={
          <div>
            <Button
              variant="secondary"
              size="sm"
              disabled={!online}
              onClick={() => {
                setWatchEdit(null);
                openEdit(e.base_version_id);
              }}
            >
              {t('ws.edit.retry')}
            </Button>
          </div>
        }
      />
    );
  })();

  const editAction =
    editsOn && baseVersion && !editing ? (
      <button
        type="button"
        className={styles.iconButton}
        data-edit-action="edit-region"
        disabled={!online}
        onClick={() => openEdit(baseVersion.id)}
      >
        {t('ws.canvas.edit_region')}
      </button>
    ) : null;

  async function keep() {
    if (!conceptSelected) return;
    const r = await ws.keep(conceptSelected.outputId);
    setNote(r.ok ? null : refusalOf(r).text);
  }

  // ARD 13 (D-ARD-20): an image still being checked can be seen but not shared or downloaded.
  const review = reviewOf(p, {
    outputId: conceptSelected?.outputId ?? null,
    versionId: shownVersion?.id ?? null,
  });
  const resultBar = (
    <div className={styles.resultBar}>
      {review === 'checking' ? (
        <p className={styles.help} role="status" data-testid="ws-review-checking">
          {t('ws.review.checking')}
        </p>
      ) : null}
      {conceptSelected ? (
        conceptSelected.kept ? (
          <span className={styles.badge}>{t('ws.canvas.kept')}</span>
        ) : (
          <Button size="sm" disabled={!online} onClick={() => void keep()}>
            {t('ws.canvas.keep')}
          </Button>
        )
      ) : null}
      {sel.image?.ai && before ? (
        <button
          type="button"
          className={styles.iconButton}
          aria-pressed={compare}
          onClick={() => setCompare((c) => !c)}
        >
          {t('ws.canvas.compare')}
        </button>
      ) : null}
      {shownVersion && sharingOn && shownVersion.kind !== 'original' ? (
        <button
          type="button"
          className={styles.iconButton}
          disabled={!online || review !== undefined}
          onClick={() => setSharing(shownVersion)}
        >
          {t('ws.canvas.share')}
        </button>
      ) : null}
      {shownVersion && exportsOn && shownVersion.made_with_ai ? (
        <button
          type="button"
          className={styles.iconButton}
          disabled={!online || review !== undefined}
          onClick={() => setExporting(shownVersion)}
        >
          {t('ws.canvas.export')}
        </button>
      ) : null}
      {furnitureOn && sel.image ? (
        <button
          type="button"
          className={styles.iconButton}
          data-studio-action="furniture"
          onClick={() => openTab('spec')}
        >
          {UX_COPY.furnitureSpec}
        </button>
      ) : null}
      {checksOn && sel.image ? (
        <button
          type="button"
          className={styles.iconButton}
          data-studio-action="checks"
          onClick={() => openTab('checks')}
        >
          {UX_COPY.openChecks}
        </button>
      ) : null}
      {briefFrom && online ? (
        <Link
          className={styles.iconButton}
          data-studio-action="brief"
          href={newBriefFromReading(briefFrom)}
        >
          {UX_COPY.writeBrief}
        </Link>
      ) : null}
    </div>
  );

  const details: SelectionDetails | null = shownVersion
    ? {
        name: versionName(shownVersion),
        kind: versionKind(shownVersion),
        ai: shownVersion.made_with_ai,
        edit: shownVersion.kind === 'ai_edit',
      }
    : conceptSelected
      ? { name: conceptSelected.label, kind: t('ws.versions.kind_ai_redesign'), ai: true }
      : null;

  const savedLine = titleSaved
    ? t('ws.shell.title_saved')
    : ws.save === 'pending' || ws.save === 'saving'
      ? t('ws.shell.saving')
      : ws.save === 'saved'
        ? t('ws.shell.saved')
        : ws.save === 'failed'
          ? t('ws.shell.save_failed')
          : null;

  const saveTitle = async () => {
    const next = (title ?? '').trim();
    if (!next || next === p.title || next.length > 80 || /[<>]/.test(next)) {
      setTitle(p.title);
      return;
    }
    const r = await ws.setTitle(next);
    if (r.ok) setTitleSaved(true);
    else setTitle(p.title);
  };

  const settingsPanel = (
    <SettingsPanel
      draft={ws.draft}
      onChange={(next) => {
        setTitleSaved(false);
        if (refusal?.kind === 'message') setRefusal(null);
        ws.saveDraft(next);
      }}
      roomTypes={roomTypes}
      styleLoad={styleLoad}
      onRetryStyles={retryStyles}
      readingDone={['done', 'partly_read'].includes(workspaceReadingState(p.reading))}
      memory={{
        preferences: p.settings.preferences ?? null,
        onEdit: async (next) => (await ws.editPreferences(next)).ok,
      }}
      vastu={p.vastu}
      references={
        p.references_state === 'off'
          ? null
          : {
              items: p.references,
              state: p.references_state,
              max: p.limits.max_references,
              add: ws.addReference,
              patch: ws.patchReference,
              remove: ws.removeReference,
            }
      }
      cap={cap}
      promptMax={p.limits.prompt_max_chars}
      seedShown={p.seed_supported}
      disabled={!online}
      improve={improve}
      promptNote={descriptionDropped(p) ? t('ws.describe.not_used') : null}
      photo={
        p.source_file_id ? (
          <div className={styles.row}>
            {/* A private image through the API; never next/image. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              className={styles.versionThumb}
              src={fileSrc(p.source_file_id, 'thumb')}
              alt={t('ws.photo.alt')}
            />
            <span className={styles.meta}>{t('ws.photo.ready')}</span>
          </div>
        ) : (
          <p className={styles.help}>{t('ws.gen.need_photo')}</p>
        )
      }
    />
  );
  const specNode = spec.on ? (
    <>
      <SpecPanel projectId={p.id} spec={spec} online={online} />
      {/* AI3-09: furniture specs (hidden while their switch is off). */}
      <FurniturePanel projectId={p.id} online={online} />
      {/* AI3-10: Tatva checks (hidden while their switch is off). */}
      <ChecksPanel projectId={p.id} online={online} />
    </>
  ) : null;
  // AI3-14: the Studio layout keeps the spec and furniture in Spec and moves the checks to Checks.
  const studioSpecNode = spec.on ? (
    <>
      <SpecPanel projectId={p.id} spec={spec} online={online} />
      <FurniturePanel projectId={p.id} online={online} />
    </>
  ) : null;
  const checksNode = <ChecksPanel projectId={p.id} online={online} />;
  const chatNode = chatOn ? (
    <ChatPanel
      project={p}
      versionId={baseVersion?.id ?? null}
      selection={chatSelection}
      online={online}
      send={ws.sendTurn}
      earlier={ws.earlierTurns}
      memory={memory}
      withConsent={(go) => ai.withConsent(go)}
      onConsentNeeded={ai.reloadStatus}
      onSeeVersion={(versionId) => {
        setCompare(false);
        setCompareTwo(false);
        ws.select({ kind: 'version', versionId });
      }}
      onSeeDesigns={() => {
        setCompare(false);
        setCompareTwo(false);
        ws.select(null);
      }}
    />
  ) : null;
  const sceneNode = (
    <ApproximateRoomPanel
      project={p}
      online={online}
      photoSrc={p.source_file_id ? fileSrc(p.source_file_id, 'thumb') : null}
      onCreated={ws.reload}
    />
  );
  const readingNode = (
    <ReadingPanel
      reading={p.reading}
      hasPhoto={!!p.source_photo_set_id || !!p.source_file_id}
      notSetUp={reading.notSetUp}
      offline={!online}
      busy={reading.busy}
      onRetry={reading.retry}
      onCancel={reading.cancel}
      onEdit={reading.edit}
      onChooseAnother={() => router.push(`${WORKSPACE_PATH}?new=1`)}
    />
  );
  const versionActions: VersionActions = {
    onView: (v) => {
      setCompare(false);
      setCompareTwo(false);
      ws.select(
        v.kind === 'original' ? { kind: 'original' } : { kind: 'version', versionId: v.id },
      );
    },
    onRestore: (v) =>
      void (async () => {
        setVersionBusy(true);
        const previous = p.current_version_id;
        const r = await ws.restore(v.id);
        setVersionBusy(false);
        if (r.ok) {
          const prior = previous ? p.versions.find((x) => x.id === previous) : null;
          // Undo for 10 seconds: restore the version that was current, from this one.
          toast(
            t('ws.versions.restored'),
            prior
              ? {
                  label: t('ws.versions.undo_restore'),
                  onClick: () =>
                    void ws.restore(prior.id, v.id).then((u) => {
                      if (!u.ok && u.code === 'DESIGN_VERSION_CONFLICT')
                        setNote(t('ws.versions.conflict'));
                    }),
                }
              : undefined,
            { ms: UNDO_MS },
          );
        } else
          setNote(
            r.code === 'DESIGN_VERSION_CONFLICT' ? t('ws.versions.conflict') : refusalOf(r).text,
          );
      })(),
    onBranch: (v) =>
      void (async () => {
        setVersionBusy(true);
        const r = await ws.duplicate(v.id, true);
        setVersionBusy(false);
        if (!r.ok) return setNote(refusalOf(r).text);
        if (r.data.project_id !== p.id) {
          // An older server made a new project instead: open it, as Duplicate did.
          toastAfterNavigation(t('ws.versions.duplicated'));
          return router.push(workspacePath(r.data.project_id));
        }
        setCompare(false);
        setCompareTwo(false);
        if (r.data.current_version_id)
          ws.select({ kind: 'version', versionId: r.data.current_version_id });
        toast(t('ws.versions.branched'));
      })(),
    onRename: async (v, name) => {
      const r = await ws.rename(v.id, name);
      if (!r.ok) setNote(refusalOf(r).text);
      return r.ok;
    },
    onKeep: online
      ? (v) => {
          const c = conceptOfVersion(p, v);
          if (c) void ws.keep(c.output_id).then((r) => setNote(r.ok ? null : refusalOf(r).text));
        }
      : null,
    onPick: (v) => {
      setPicked((list) => {
        const next = list.includes(v.id)
          ? list.filter((x) => x !== v.id)
          : [...list, v.id].slice(-2);
        setCompareTwo(next.length === 2);
        return next;
      });
    },
    onShare: sharingOn ? setSharing : null,
    onExport: exportsOn ? setExporting : null,
  };

  // AI3-14: the project steps (left panel) and what each step shows.
  const steps = spineSteps(spineFacts(p, { spec: spec.on, checks: checksOn }));
  const onStep = (id: SpineStepId) => {
    setCompare(false);
    setCompareTwo(false);
    if (id === 'room') {
      if (p.source_file_id) ws.select({ kind: 'original' });
    } else if (id === 'designs') ws.select(null);
    else if (id === 'saved') {
      const saved = p.versions.filter((v) => v.kind !== 'original');
      const current = saved.find((v) => v.id === p.current_version_id) ?? saved.at(-1);
      if (current) ws.select({ kind: 'version', versionId: current.id });
    } else openTab(id);
  };

  const canvasBody =
    compareTwo && pickedVersions.length === 2 ? (
      <div className={styles.dialogFields} data-view="compare-two">
        <p className={styles.label}>
          {t('ws.versions.compare_with', {
            a: versionName(pickedVersions[0]!),
            b: versionName(pickedVersions[1]!),
          })}
        </p>
        <div className={styles.stage}>
          <CompareTwo a={pickedVersions[0]!} b={pickedVersions[1]!} />
        </div>
        <div>
          <button
            type="button"
            className={styles.iconButton}
            onClick={() => {
              setCompareTwo(false);
              setPicked([]);
            }}
          >
            {t('ws.versions.compare_close')}
          </button>
        </div>
      </div>
    ) : (
      <DesignCanvas
        image={sel.image}
        before={before}
        compare={compare}
        overlay={editStagePanel ?? overlay}
        editor={
          editing && editBase ? (
            <MaskEditor
              key={editBase.id}
              src={fileSrc(editBase.file_id)}
              alt={versionName(editBase)}
              history={mask}
              dispatch={maskDispatch}
              segments={
                p.segments && segmentsFailed && p.segments.state !== 'loading'
                  ? { ...p.segments, state: 'not_set_up', items: [] }
                  : (p.segments ?? null)
              }
              baseVersionId={editBase.id}
              onFindObjects={online ? () => void findObjects() : null}
              onWhole={() => {
                setEditKind('lighting');
                maskDispatch({ type: 'clear' });
              }}
              featherPx={p.limits.edit_feather_px}
              aiChip={
                editBase.kind === 'ai_edit' ? 'ai_edit' : editBase.made_with_ai ? 'ai_image' : null
              }
              disabled={editSending}
              note={narrowScreen ? editBar : null}
            />
          ) : null
        }
        empty={<p className={styles.help}>{t('ws.canvas.empty_body')}</p>}
        below={
          <>
            {resultBar}
            {shownVersion && sel.image ? (
              <StudioTools
                key={shownVersion.id}
                features={features}
                projectId={p.id}
                version={shownVersion}
                image={{ src: sel.image.src, alt: sel.image.alt }}
                onChanged={ws.reload}
              />
            ) : null}
            <ConceptStrip
              project={p}
              selectedOutputId={conceptSelected?.outputId ?? null}
              onSelect={(item) => {
                setCompare(false);
                if (item.outputId)
                  ws.select({ kind: 'concept', runId: item.run.run_id, outputId: item.outputId });
              }}
            />
          </>
        }
      />
    );

  return (
    <>
      <WorkspaceShell
        title={
          <>
            <label htmlFor="ws-title" className="visually-hidden">
              {t('ws.shell.title_label')}
            </label>
            <input
              id="ws-title"
              className={styles.titleInput}
              value={title ?? p.title}
              maxLength={80}
              readOnly={!online}
              onChange={(e) => {
                setTitleSaved(false);
                setTitle(e.target.value);
              }}
              onBlur={() => void saveTitle()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                if (e.key === 'Escape') setTitle(p.title);
              }}
            />
          </>
        }
        saved={savedLine}
        modeKey={editing ? 'edit' : 'design'}
        settingsLabel={studioUx ? UX_COPY.project : undefined}
        contextRequest={ctxRequest}
        settings={
          editing ? (
            narrowScreen ? (
              <p className={styles.help}>{t('ws.edit.help')}</p>
            ) : (
              editBar
            )
          ) : studioUx ? (
            <>
              <ProjectSteps steps={steps} onStep={onStep} />
              {/* The room reading carries its own "Your room" heading. */}
              {readingNode}
              {sceneNode}
              <SpineSection title={UX_COPY.versions}>
                <VersionList
                  versions={p.versions}
                  currentId={p.current_version_id}
                  picked={picked}
                  busy={versionBusy}
                  readOnly={!online}
                  actions={versionActions}
                  keptOf={(v) => versionKept(p, v)}
                  history={featureState(features, 'studio_workspace_v2') === 'on'}
                />
              </SpineSection>
              <SpineSection title={UX_COPY.designSettings}>{settingsPanel}</SpineSection>
            </>
          ) : (
            settingsPanel
          )
        }
        generate={
          editing ? null : (
            <GenerateBar
              state={gen}
              onPress={press}
              wordsOnly={referencesAsWords(p)}
              credits={creditLine}
            />
          )
        }
        banner={
          <Notes
            items={[
              !online && <Banner key="offline" tone="neutral" title={t('ws.state.offline')} />,
              refreshBanner,
              notSetUp && !active && notSetUpPanel,
              (paused || refusal?.kind === 'paused') && !active && (
                <Banner
                  key="paused"
                  tone="neutral"
                  title={t('ws.state.paused')}
                  message={t('ws.state.paused_body')}
                />
              ),
              limitAt !== undefined && !active && (
                <Banner
                  key="limit"
                  tone="neutral"
                  title={
                    limitAt
                      ? t('ws.state.limit', { date: shortDate(limitAt) })
                      : t('ws.err.ai_limit_reached_no_date')
                  }
                  message={t('ws.state.limit_body')}
                />
              ),
              refusal?.kind === 'run_in_progress' && (
                <Banner
                  key="running"
                  tone="neutral"
                  title={t('ws.state.run_in_progress')}
                  message={t('ws.state.run_in_progress_body')}
                />
              ),
              refusal?.kind === 'message' && (
                <Banner key="refusal" tone="danger" title={refusal.text} />
              ),
              note && <Banner key="note" tone="neutral" title={note} />,
              editOutcome,
              editing && editRefusal?.kind === 'limit' && (
                <Banner key="edit-limit" tone="neutral" title={editRefusal.text} />
              ),
            ]}
          />
        }
        canvas={canvasBody}
        context={
          <ContextPanel
            versions={p.versions}
            currentId={p.current_version_id}
            picked={picked}
            busy={versionBusy}
            readOnly={!online}
            details={details}
            why={conceptSelected?.why ?? null}
            designStatus={conceptSelected ? (statuses.get(conceptSelected.outputId) ?? null) : null}
            keptOf={(v) => versionKept(p, v)}
            history={featureState(features, 'studio_workspace_v2') === 'on'}
            editAction={editAction}
            spec={studioUx ? studioSpecNode : specNode}
            checks={studioUx && checksOn ? checksNode : null}
            chat={chatNode}
            scene={studioUx ? null : sceneNode}
            reading={studioUx ? null : readingNode}
            actions={versionActions}
            layout={studioUx ? 'studio' : 'classic'}
            tab={studioUx ? ctxTab : undefined}
            onTab={studioUx ? setCtxTab : undefined}
            inspector={
              studioUx && conceptSelected && switchOn(features, 'product_matching') ? (
                <SimilarProducts projectId={p.id} outputId={conceptSelected.outputId} />
              ) : null
            }
          />
        }
      />
      {sharingOn ? (
        <ShareDialog
          key={sharing?.id ?? 'closed'}
          projectId={p.id}
          version={sharing}
          onClose={() => setSharing(null)}
        />
      ) : null}
      {exportsOn ? (
        <ExportDialog
          key={exporting?.id ?? 'closed'}
          version={exporting}
          onClose={() => setExporting(null)}
        />
      ) : null}
    </>
  );
}

function CompareTwo({ a, b }: { a: RedesignVersion; b: RedesignVersion }) {
  return (
    <CompareSliderTwo
      before={fileSrc(a.file_id)}
      after={fileSrc(b.file_id)}
      left={t('ws.compare.left', { name: versionName(a) })}
      right={t('ws.compare.right', { name: versionName(b) })}
    />
  );
}

function CompareSliderTwo({
  before,
  after,
  left,
  right,
}: {
  before: string;
  after: string;
  left: string;
  right: string;
}) {
  return (
    <CompareSlider
      before={before}
      after={after}
      afterAlt={right}
      labels={{ before: left, after: right, slider: t('ws.compare.slider') }}
      help={null}
    />
  );
}

// ---- selection -----------------------------------------------------------------------------------

type Resolved =
  | {
      kind: 'concept';
      image: CanvasImage;
      outputId: string;
      /** The concept's stored (unkept) version: the base of "Change one part". */
      versionId: string | null;
      kept: boolean;
      label: string;
      why: ConceptWhy | null;
    }
  | { kind: 'version'; image: CanvasImage; version: RedesignVersion }
  | { kind: 'original'; image: CanvasImage | null };

/** What the canvas shows: the explicit choice if it still exists, else the newest result, else the photo. */
export function resolveSelection(p: WorkspaceProject, s: Selection | null): Resolved {
  const original: Resolved = {
    kind: 'original',
    image: p.source_file_id
      ? { src: fileSrc(p.source_file_id), alt: t('ws.canvas.original'), ai: null }
      : null,
  };
  const concept = (runId: string | null, outputId: string | null): Resolved | null => {
    for (const run of p.runs) {
      if (runId && run.run_id !== runId) continue;
      const made = madeConcepts(run);
      const c = outputId ? made.find((x) => x.output_id === outputId) : made[0];
      if (c?.file_id) {
        const n = run.concepts.indexOf(c) + 1;
        const label = conceptName(c.concept_label, n);
        return {
          kind: 'concept',
          image: {
            src: fileSrc(c.file_id),
            alt: `${label}. ${t('ws.canvas.ai_mark')}`,
            ai: 'ai_image',
          },
          outputId: c.output_id,
          versionId: c.version_id,
          kept: c.kept,
          label,
          why: conceptWhy(run, c),
        };
      }
      if (runId) return null;
    }
    return null;
  };
  const version = (v: RedesignVersion | undefined): Resolved | null =>
    v
      ? {
          kind: 'version',
          version: v,
          image: {
            src: fileSrc(v.file_id),
            alt: v.made_with_ai ? `${versionName(v)}. ${t('ws.canvas.ai_mark')}` : versionName(v),
            ai: v.kind === 'ai_edit' ? 'ai_edit' : v.made_with_ai ? 'ai_image' : null,
          },
        }
      : null;
  if (s?.kind === 'concept') {
    const r = concept(s.runId, s.outputId);
    if (r) return r;
  }
  if (s?.kind === 'version') {
    const r = version(p.versions.find((v) => v.id === s.versionId));
    if (r) return r;
  }
  if (s?.kind === 'original') return original;
  const newest = newestRunOf(p);
  if (newest && madeConcepts(newest).length > 0) {
    const r = concept(newest.run_id, null);
    if (r) return r;
  }
  const current = p.versions.find((v) => v.id === p.current_version_id);
  if (current && current.kind !== 'original') return version(current)!;
  return original;
}
