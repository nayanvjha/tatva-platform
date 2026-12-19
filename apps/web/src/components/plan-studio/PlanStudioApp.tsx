'use client';

import type { PlanBrief, PlanScene } from '@tatva/contracts';
import {
  applyPlanCommand,
  applyPlanReading,
  applyPlanCommands,
  createBlankPlan,
  type PlanReading,
  UPLOAD_PRECISION_LABEL,
  parseLength,
  type VastuEngineVersion,
} from '@tatva/design';
import { Icon } from '@tatva/icons/web';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { BriefWizard, PlanThumb, stageText, type WizardLayouts } from './BriefWizard';
import type { ConfirmOutcome } from './conversation/Conversation';
import { ConversationScreen } from './conversation/ConversationScreen';
import {
  type ConversationDraft,
  hasDraft,
  moveDraftToPlan,
  newDraft,
  readDraft,
} from './conversation/draft-store';
import { noLayoutsText, startDesigns } from './conversation/generate-from-requirements';
import { Editor } from './Editor';
import { HOME_COPY, HomeAsk } from './HomeAsk';
import type { SpatialFlags } from './SpatialSection';
import { download, safeFileName } from './format';
import { Modal } from './Modal';
import { ReadingTurnStep } from './ReadingTurnStep';
import { type PlanMode, readMode, writeMode } from './prefs';
import { type OpenedProject, OpenProjectFile } from './ProjectFileActions';
import { downloadProject } from './project-file';
import { SAVE_COPY, StorageNotice } from './SaveNotice';
import {
  deletePlan,
  listPlans,
  loadPlan,
  loadRawPlan,
  newPlanId,
  onStorageProblem,
  openProjectStore,
  savePlan,
  saveUnderlayImage,
  type StorageProblem,
  type StoredPlanMeta,
  storageAvailable,
  underlayUrlFor,
} from './store';
import { siteSetupCommands } from './SitePanel';
import { interpretFrom, usePlanInterpretersContext } from './model-path';
import { SiteSetup } from './SiteSetup';
import styles from './studio.module.css';
import { useAccountFlag } from './account/account-flag';
import { ACCOUNT_PLAN_MISSING, openAccountPlan } from './account/open-account-plan';
import { UPLOAD_PROJECT_KEY } from './account/UploadToProject';
import {
  ACCEPT,
  ACCEPT_WITH_DXF,
  type LoadedPlanImage,
  loadPlanFile,
  MAX_PDF_PAGES,
  UNCALIBRATED_MM_PER_PX,
} from './upload';

type Screen =
  | { kind: 'home' }
  | {
      kind: 'editor';
      id: string;
      scene: PlanScene;
      underlayUrl: string | null;
      /** G-21: walls read from a PDF's lines, shown for review at once, and the reading note. */
      found?: LoadedPlanImage['vectorWalls'];
      note?: string;
    }
  | { kind: 'conversation'; draft: ConversationDraft; initialText: string | null };
type Start = null | 'choose' | 'generate' | 'upload' | 'blank' | 'import';

/**
 * DS-019: `generatorV2` makes generator v2 the wizard's default. BF-046 (D-BF-0460): the page
 * works it out from `PLAN_GENERATOR_V2` and `APP_ENV` (`engine-default.ts`).
 * BF-011: `simpleAvailable` (`PLAN_STUDIO_SIMPLE=on`) offers Simple and Advanced editing.
 * BF-012: with `simpleAvailable`, home is "What would you like to build?" (`HomeAsk`); the words go
 * to the brief wizard's Describe step (D-BF-0120). `openPlanId` opens a saved plan straight away
 * (the examples page's "Start from this example").
 * BF-020: with `simpleAvailable`, the home ask box starts or continues the draft conversation
 * (`ConversationScreen`); the wizard hand-off stays behind "Other ways to start". "Looks right,
 * make my designs" opens the wizard with the person's words until BF-021 (D-BF-0203); the plan
 * it makes takes the draft's id and the conversation moves to that plan (D-BF-0201).
 */
/** BF-073 (copy `options.not_saved`): a chosen design that cannot be stored in this browser. */
export const CHOOSE_NOT_SAVED =
  'This design could not be saved, so it was not opened. Try again, or choose another design.';

const SPATIAL_OFF: SpatialFlags = {
  index: false,
  findings: false,
  recommendations: false,
  report: false,
  simulation: false,
  capture: false,
};

export default function PlanStudioApp({
  generatorV2 = false,
  simpleAvailable = false,
  openPlanId = null,
  vastuEngine = 'v1',
  spatial = SPATIAL_OFF,
}: {
  generatorV2?: boolean;
  simpleAvailable?: boolean;
  openPlanId?: string | null;
  /** BF-191: which Vastu engine the editor's checks read (`PLAN_VASTU_ENGINE`, default v1). */
  vastuEngine?: VastuEngineVersion;
  /** SI-002/004/005/006: which read-only Spatial Intelligence panels the editor shows (per flag). */
  spatial?: SpatialFlags;
}) {
  // BF-110: the conversation's reader from the chosen interpreter (the rule reader while off).
  const conversationInterpret = interpretFrom(usePlanInterpretersContext().brief);
  // BF-080: designs are read from the browser database, so the first screen waits for it to open
  // ("Opening your design"; "Moving your designs to safer storage" when the one-time move takes
  // over a second).
  const [boot, setBoot] = useState<'opening' | 'moving' | 'ready'>('opening');
  const [screen, setScreen] = useState<Screen>({ kind: 'home' });
  const accountFlag = useAccountFlag();
  // BF-081 (DS-010 item 14): an account plan id that is not the member's (or no longer exists).
  const [accountMissing, setAccountMissing] = useState(false);
  // BF-073: a chosen design that could not be saved (it is not opened; the person is told).
  const [chooseError, setChooseError] = useState<string | null>(null);
  // BF-012 (D-BF-0120): the words from the home ask box, read once by the wizard's Describe step.
  const [askText, setAskText] = useState<string | null>(null);
  // BF-011 (D-BF-0115): the one place the mode lives. It is read before the first render, so the
  // editor never flashes the other mode, and it is passed down as a prop. With the switch off it
  // is always Advanced (the PS-1 editor) and no mode control renders. It is never stored in a
  // project (BF-080).
  const [savedMode, setSavedMode] = useState<PlanMode>(() =>
    simpleAvailable ? readMode() : 'advanced',
  );
  const mode: PlanMode = simpleAvailable ? savedMode : 'advanced';
  const changeMode = (next: PlanMode) => {
    if (!simpleAvailable) return;
    writeMode(next);
    setSavedMode(next);
  };
  const [plans, setPlans] = useState<StoredPlanMeta[]>([]);
  const [scenes, setScenes] = useState<Record<string, PlanScene | null>>({});
  const [start, setStart] = useState<Start>(null);
  const [canSave, setCanSave] = useState(true);
  const [problem, setProblem] = useState<StorageProblem | null>(null);
  const [moveFailed, setMoveFailed] = useState<{ id: string; name: string }[]>([]);
  const [fileNotes, setFileNotes] = useState<string[]>([]);
  const [confirmDelete, setConfirmDelete] = useState<StoredPlanMeta | null>(null);
  const [draftExists, setDraftExists] = useState(false);
  // BF-020: the open "make my designs" request from the conversation, settled by the wizard.
  const confirmRef = useRef<{
    draft: ConversationDraft;
    settle: (o: ConfirmOutcome) => void;
  } | null>(null);
  // BF-032 (D-BF-0320): the brief and layouts made from the conversation's requirements, shown in
  // the wizard's Layouts step until BF-050 brings option cards.
  const [fromRequirements, setFromRequirements] = useState<{
    brief: PlanBrief;
    layouts: WizardLayouts;
  } | null>(null);

  /** BF-080: the saved plans and their scenes (null: could not be read). */
  const refresh = useCallback(async () => {
    const list = await listPlans();
    const entries = await Promise.all(list.map(async (p) => [p.id, await loadPlan(p.id)] as const));
    setPlans(list);
    setScenes(Object.fromEntries(entries));
    setDraftExists(simpleAvailable && hasDraft());
  }, [simpleAvailable]);

  useEffect(() => {
    let live = true;
    const off = onStorageProblem((p) => {
      if (live) setProblem(p);
    });
    void (async () => {
      const r = await openProjectStore({
        onMoving: () => {
          if (live) setBoot('moving');
        },
      });
      if (!live) return;
      setCanSave(storageAvailable());
      if (r.privateMode) setProblem('private');
      setMoveFailed(r.moveFailed);
      // BF-081 (DS-010 item 14): `?plan=<account plan id>` opens the account copy in this
      // browser (as a linked design), or says it was not found in the account.
      if (accountFlag.openAccountPlanId) {
        const opened = await openAccountPlan(accountFlag.openAccountPlanId);
        if (!live) return;
        try {
          window.history.replaceState(null, '', window.location.pathname);
        } catch {
          // Opening still works without a history API.
        }
        if (opened) {
          // PS-06: the drawing kept in this browser comes back with the account plan (another
          // computer has no copy of the picture: the plan opens without it).
          const underlayUrl = await underlayUrlFor(opened.id, opened.scene);
          if (!live) return;
          setScreen({ kind: 'editor', id: opened.id, scene: opened.scene, underlayUrl });
        } else setAccountMissing(true);
      }
      const scene = simpleAvailable && openPlanId ? await loadPlan(openPlanId) : null;
      if (scene && openPlanId) {
        // The plan id leaves the address once opened, so a reload or "Plans" returns home.
        try {
          window.history.replaceState(null, '', window.location.pathname);
        } catch {
          // Opening still works without a history API.
        }
        const underlayUrl = await underlayUrlFor(openPlanId, scene);
        if (live) setScreen({ kind: 'editor', id: openPlanId, scene, underlayUrl });
      }
      await refresh();
      if (live) setBoot('ready');
    })();
    return () => {
      live = false;
      off();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the flag is fixed for the page
  }, [refresh, simpleAvailable, openPlanId]);

  // PS-06: the project hub's "Upload a plan" (`?upload=1&project=<id>`) opens the upload step at
  // once; the project is remembered for "Save to my project" as its default choice.
  useEffect(() => {
    if (boot !== 'ready' || spatial.uploadInProject !== true) return;
    const q = new URLSearchParams(window.location.search);
    if (q.get('upload') !== '1') return;
    const project = q.get('project');
    try {
      if (project && /^[0-9a-f-]{36}$/i.test(project))
        window.sessionStorage.setItem(UPLOAD_PROJECT_KEY, project);
      window.history.replaceState(null, '', window.location.pathname);
    } catch {
      // The upload step still opens without session storage or a history API.
    }
    // A one-time read of the address once the store is open (an outside system), like the boot above.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setStart('upload');
  }, [boot, spatial.uploadInProject]);

  /** A new plan, saved at once; an uploaded image is kept with it (BF-080 item 5). */
  const open = (scene: PlanScene, image: LoadedPlanImage | null = null, note?: string) => {
    const id = newPlanId();
    void (async () => {
      await savePlan(id, scene);
      const level = scene.levels.find((l) => l.underlay);
      if (image && level) await saveUnderlayImage(id, level.id, image.blob, image.name);
    })();
    setStart(null);
    setAskText(null);
    setFileNotes([]);
    setScreen({
      kind: 'editor',
      id,
      scene,
      underlayUrl: image?.url ?? null,
      found: image?.vectorWalls ?? null,
      ...(note ? { note } : {}),
    });
  };

  /** A saved plan; its kept image comes back as a new object URL (BF-080 item 5). */
  const openSaved = (id: string, scene: PlanScene) => {
    setFileNotes([]);
    if (!scene.levels.some((l) => l.underlay)) {
      setScreen({ kind: 'editor', id, scene, underlayUrl: null });
      return;
    }
    void underlayUrlFor(id, scene).then((underlayUrl) =>
      setScreen({ kind: 'editor', id, scene, underlayUrl }),
    );
  };

  /** BF-080 item 10: a project or plan file, kept as a new design. */
  const openFile = (p: OpenedProject) => {
    if (screen.kind === 'editor' && screen.underlayUrl) URL.revokeObjectURL(screen.underlayUrl);
    setStart(null);
    setFileNotes(p.notes);
    setScreen({ kind: 'editor', id: p.id, scene: p.scene, underlayUrl: p.underlayUrl });
  };

  if (screen.kind === 'home' && boot !== 'ready') {
    return (
      <div className={`${styles.app} ${styles.homeApp}`}>
        <main className={styles.home}>
          <p className={styles.muted} role="status">
            {boot === 'moving' ? SAVE_COPY['save.moving'] : SAVE_COPY['save.opening']}
          </p>
        </main>
      </div>
    );
  }

  if (screen.kind === 'editor') {
    return (
      <Editor
        key={screen.id}
        planId={screen.id}
        initial={screen.scene}
        underlayUrl={screen.underlayUrl}
        initialFound={screen.found ?? null}
        initialNote={screen.note ?? null}
        simpleAvailable={simpleAvailable}
        vastuEngine={vastuEngine}
        spatial={spatial}
        mode={mode}
        onModeChange={changeMode}
        privateMode={problem === 'private'}
        notes={fileNotes}
        onOpenProject={openFile}
        onExit={() => {
          if (screen.underlayUrl) URL.revokeObjectURL(screen.underlayUrl);
          setFileNotes([]);
          setScreen({ kind: 'home' });
          void refresh();
        }}
      />
    );
  }

  const closeStart = () => {
    setStart(null);
    setAskText(null);
    setFromRequirements(null);
    const pending = confirmRef.current;
    confirmRef.current = null;
    pending?.settle('cancelled');
  };

  const startConversation = (initialText: string | null) => {
    const draft = readDraft() ?? newDraft(newPlanId());
    setScreen({ kind: 'conversation', draft, initialText });
  };

  const generateModal = (
    <Modal open={start === 'generate'} onClose={closeStart} title="New plan" wide>
      <BriefWizard
        onCancel={closeStart}
        onDone={(scene) => {
          const pending = confirmRef.current;
          confirmRef.current = null;
          if (!pending) {
            open(scene);
            return;
          }
          // The plan made from the draft takes the draft's id; its conversation moves with it.
          const id = pending.draft.id;
          void savePlan(id, scene);
          moveDraftToPlan(id);
          setDraftExists(false);
          setStart(null);
          setAskText(null);
          setFromRequirements(null);
          pending.settle('generated');
          setScreen({ kind: 'editor', id, scene, underlayUrl: null });
        }}
        defaultEngine={generatorV2 ? 'v2' : 'v1'}
        mode={mode}
        initialText={askText ?? undefined}
        {...(fromRequirements
          ? {
              initialBrief: fromRequirements.brief,
              startAt: 'Layouts' as const,
              initialLayouts: fromRequirements.layouts,
            }
          : {})}
      />
    </Modal>
  );

  // BF-021: the conversation offers "Upload a plan I have" while the plot is not known.
  const uploadModal = (
    <Modal open={start === 'upload'} onClose={() => setStart(null)} title="Upload a floor plan">
      <UploadStart
        planInput={spatial.input === true}
        onDone={(scene, image, note) => open(scene, image, note)}
      />
    </Modal>
  );

  if (screen.kind === 'conversation') {
    return (
      <div className={`${styles.app} ${styles.homeApp}`}>
        {chooseError ? (
          <p className={styles.storageNotice} role="alert" data-testid="choose-not-saved">
            {chooseError}
          </p>
        ) : null}
        <ConversationScreen
          draft={screen.draft}
          initialText={screen.initialText}
          mode={mode}
          onBack={() => {
            setScreen({ kind: 'home' });
            void refresh();
          }}
          onUpload={() => setStart('upload')}
          interpret={conversationInterpret}
          confirmGenerates
          // BF-050: the option cards replace the wizard hand-off on this screen. Choosing one saves
          // it as the plan under the draft's id (the conversation and the options move with it)
          // and opens it, as the wizard did.
          optionCards={{
            engine: generatorV2 ? 'v2' : 'v1',
            onChoose: (draft, option) => {
              const id = draft.id;
              setChooseError(null);
              // int-7 follow-up, fixed in BF-073: the save is awaited. A design that cannot be
              // stored at all (INVALID) is not opened and the person is told; any other failure
              // opens it, and the editor shows "Not saved yet. Retry" (the change stays on screen).
              void savePlan(id, option.scene).then((r) => {
                if (!r.ok && r.code === 'invalid') {
                  setChooseError(CHOOSE_NOT_SAVED);
                  return;
                }
                moveDraftToPlan(id);
                setDraftExists(false);
                setScreen({ kind: 'editor', id, scene: option.scene, underlayUrl: null });
              });
            },
          }}
          onConfirm={(draft) =>
            new Promise<ConfirmOutcome>((settle) => {
              // BF-032 (D-BF-0320): the requirements become a brief and the layouts are made
              // once through `generateHome`; the wizard opens at its Layouts step with them. A
              // tick first, so "Making designs for your home" shows before the engine runs.
              window.setTimeout(() => {
                const req = draft.requirements;
                if (!req) {
                  settle('failed');
                  return;
                }
                const stages: string[] = [];
                let made: ReturnType<typeof startDesigns>;
                try {
                  made = startDesigns(req, generatorV2 ? 'v2' : 'v1', (s, v, l) =>
                    stages.push(stageText(s, v, l)),
                  );
                } catch {
                  settle('failed');
                  return;
                }
                if (!made.ok) {
                  settle('failed');
                  return;
                }
                if (!made.home.ok) {
                  settle({ no_layouts: noLayoutsText(made.home) });
                  return;
                }
                confirmRef.current = { draft, settle };
                setFromRequirements({ brief: made.brief, layouts: { home: made.home, stages } });
                setStart('generate');
              }, 0);
            })
          }
        />
        {generateModal}
        {uploadModal}
      </div>
    );
  }

  const notice = (
    <>
      <StorageNotice problem={problem} />
      {accountMissing ? (
        <p className={styles.notice} role="alert" data-testid="account-plan-missing">
          {ACCOUNT_PLAN_MISSING} <a href="/studio/plan/projects">Your home projects</a>
        </p>
      ) : null}
      {moveFailed.length ? (
        <p className={styles.muted} role="status">
          {moveFailed.length === 1
            ? SAVE_COPY['save.move_failed_one']
            : SAVE_COPY['save.move_failed_many'].replace('{count}', String(moveFailed.length))}
        </p>
      ) : null}
    </>
  );

  return (
    <div className={`${styles.app} ${styles.homeApp}`}>
      {simpleAvailable ? (
        <HomeAsk
          plans={plans}
          scenes={scenes}
          notice={notice}
          canSave={canSave}
          hasDraft={draftExists}
          onContinueDraft={() => startConversation(null)}
          onAsk={(text) => startConversation(text)}
          onOpen={openSaved}
          onDelete={setConfirmDelete}
          onUpload={() => setStart('upload')}
          onOtherWays={() => setStart('choose')}
        />
      ) : (
        <PlanStudioHome
          plans={plans}
          scenes={scenes}
          notice={notice}
          canSave={canSave}
          setStart={setStart}
          setConfirmDelete={setConfirmDelete}
          onOpen={openSaved}
        />
      )}

      <Modal open={start === 'choose'} onClose={() => setStart(null)} title="Start a plan">
        <div className={styles.grid3}>
          <button type="button" className={styles.card} onClick={() => setStart('generate')}>
            <Icon name="ai" size={20} />
            <span className={styles.cardTitle}>Generate</span>
            <span className={styles.caption}>From a brief</span>
          </button>
          <button type="button" className={styles.card} onClick={() => setStart('upload')}>
            <Icon name="file-upload" size={20} />
            <span className={styles.cardTitle}>Upload</span>
            <span className={styles.caption}>PNG, JPG, PDF</span>
          </button>
          <button type="button" className={styles.card} onClick={() => setStart('blank')}>
            <Icon name="edit" size={20} />
            <span className={styles.cardTitle}>Blank</span>
            <span className={styles.caption}>Draw it yourself</span>
          </button>
        </div>
        {simpleAvailable ? (
          // BF-012: the Simple home has no file link of its own, so it stays one click away here.
          <p className={styles.caption}>
            <button type="button" className={styles.btnGhost} onClick={() => setStart('import')}>
              {HOME_COPY['home.other.file']}
            </button>{' '}
            {/* BF-080 item 11: the same opener, which also takes project files. */}
            <button type="button" className={styles.btnGhost} onClick={() => setStart('import')}>
              {SAVE_COPY['menu.open_file']}
            </button>
          </p>
        ) : null}
      </Modal>
      {generateModal}
      {uploadModal}
      <Modal open={start === 'blank'} onClose={() => setStart(null)} title="Draw from scratch">
        <BlankStart onDone={(scene) => open(scene)} />
      </Modal>
      <Modal
        open={start === 'import'}
        onClose={() => setStart(null)}
        title={SAVE_COPY['menu.open_file']}
      >
        <ImportStart onOpened={openFile} />
      </Modal>
      <Modal
        open={confirmDelete !== null}
        onClose={() => setConfirmDelete(null)}
        title="Delete this plan?"
      >
        <p className={styles.cardTitle}>{confirmDelete?.name}</p>
        <p className={styles.muted}>{SAVE_COPY['save.delete_confirm']}</p>
        <div className={styles.row}>
          {confirmDelete && scenes[confirmDelete.id] ? (
            <button
              type="button"
              className={styles.btn}
              onClick={() => void downloadProject(confirmDelete.id)}
            >
              {SAVE_COPY['menu.download']}
            </button>
          ) : null}
          <button type="button" className={styles.btn} onClick={() => setConfirmDelete(null)}>
            Cancel
          </button>
          <button
            type="button"
            className={styles.btnPrimary}
            onClick={() => {
              const gone = confirmDelete;
              setConfirmDelete(null);
              if (gone) void deletePlan(gone.id).then(refresh);
            }}
          >
            Delete
          </button>
        </div>
      </Modal>
    </div>
  );
}

/** PS-1's home screen, unchanged; shown when `PLAN_STUDIO_SIMPLE` is off (BF-012). */
function PlanStudioHome({
  plans,
  scenes,
  notice,
  canSave,
  setStart,
  setConfirmDelete,
  onOpen,
}: {
  plans: StoredPlanMeta[];
  scenes: Readonly<Record<string, PlanScene | null>>;
  notice: ReactNode;
  canSave: boolean;
  setStart: (s: Start) => void;
  setConfirmDelete: (p: StoredPlanMeta) => void;
  onOpen: (id: string, scene: PlanScene) => void;
}) {
  return (
    <>
      <header className={styles.topbar}>
        <span className={styles.brand}>Tatva Plan Studio</span>
        <span className={styles.badge}>Preview</span>
        <span className={styles.spacer} />
        <button type="button" className={styles.btnPrimary} onClick={() => setStart('choose')}>
          New plan
        </button>
      </header>
      <main className={styles.home}>
        <div className={styles.homeInner}>
          {notice}
          <h1 className={styles.display}>Plan your home, then make it real.</h1>
          <p className={styles.lede}>
            Generate layouts from a short brief, trace a plan you already have, or draw from
            scratch. Every length says where it came from, and the checks run on every change.
          </p>
          {!canSave ? (
            <p className={styles.error}>
              This browser does not allow saving on the device, so plans will be lost when you close
              the tab. Export them to keep them.
            </p>
          ) : null}
          <p className={styles.caption}>
            Plans are saved in this browser only, until web sign-in arrives. Nothing is uploaded.
          </p>
          <div className={styles.cards}>
            <button type="button" className={styles.card} onClick={() => setStart('generate')}>
              <Icon name="ai" size={20} />
              <span className={styles.cardTitle}>Generate from a brief</span>
              <span className={styles.caption}>
                A few questions, then three layouts to compare.
              </span>
            </button>
            <button type="button" className={styles.card} onClick={() => setStart('upload')}>
              <Icon name="file-upload" size={20} />
              <span className={styles.cardTitle}>Upload a floor plan</span>
              <span className={styles.caption}>
                PNG, JPG or PDF. Set the scale, then trace or find walls.
              </span>
            </button>
            <button type="button" className={styles.card} onClick={() => setStart('blank')}>
              <Icon name="edit" size={20} />
              <span className={styles.cardTitle}>Draw from scratch</span>
              <span className={styles.caption}>
                Walls, rooms, doors and windows with snapping and undo.
              </span>
            </button>
          </div>
          <h2 className={styles.h2}>Your plans</h2>
          {plans.length === 0 ? <p className={styles.muted}>No plans yet.</p> : null}
          <div className={styles.cards}>
            {plans.map((p) => {
              const scene = scenes[p.id] ?? null;
              return (
                <div key={p.id} className={styles.card}>
                  <button
                    type="button"
                    className={styles.btnGhost}
                    onClick={() => scene && onOpen(p.id, scene)}
                    disabled={!scene}
                  >
                    {scene ? <PlanThumb scene={scene} label={p.name} /> : null}
                  </button>
                  <span className={styles.cardTitle}>{p.name}</span>
                  <span
                    className={styles.caption}
                  >{`${p.rooms} rooms · ${new Date(p.updated_at).toLocaleString('en-IN')}`}</span>
                  {!scene ? (
                    <span className={styles.error} role="status">
                      This plan could not be read. Download the saved file to keep it.{' '}
                      <button
                        type="button"
                        className={styles.btn}
                        onClick={() =>
                          void loadRawPlan(p.id).then((raw) => {
                            if (raw)
                              download(
                                `${safeFileName(p.name)}.unreadable.json`,
                                'application/json',
                                raw,
                              );
                          })
                        }
                      >
                        Download the saved file
                      </button>
                    </span>
                  ) : null}
                  <div className={styles.row}>
                    <button
                      type="button"
                      className={styles.btn}
                      disabled={!scene}
                      onClick={() => scene && onOpen(p.id, scene)}
                    >
                      Open
                    </button>
                    <button
                      type="button"
                      className={styles.iconBtn}
                      aria-label={`Delete ${p.name}`}
                      onClick={() => setConfirmDelete(p)}
                    >
                      <Icon name="delete" size={16} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
          <p className={styles.caption}>
            <button type="button" className={styles.btnGhost} onClick={() => setStart('import')}>
              Open a Tatva plan file
            </button>
          </p>
        </div>
      </main>
    </>
  );
}

function UploadStart({
  onDone,
  planInput = false,
}: {
  onDone: (scene: PlanScene, image: LoadedPlanImage | null, note?: string) => void;
  planInput?: boolean;
}) {
  const [stage, setStage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // G-21: a multi-page PDF is offered page by page; the chosen page is read again.
  const [pdf, setPdf] = useState<{ file: File; pages: number; page: number } | null>(null);
  // G-21: a DXF reading waiting in the rotate step.
  const [turn, setTurn] = useState<{ reading: PlanReading; name: string } | null>(null);

  const blank = (name: string) => ({
    ...createBlankPlan(name.replace(/\.[a-z]+$/i, '').slice(0, 60) || 'Uploaded plan'),
    origin: { kind: 'uploaded' as const, variant: null, seed: null, edited: false },
  });

  const placeReading = (reading: PlanReading, name: string) => {
    const placed = applyPlanReading(blank(name), reading);
    const scale = reading.mm_per_unit
      ? ''
      : ' The drawing did not say its units, so set the scale by marking one length you know.';
    onDone(
      placed.plan,
      null,
      `${UPLOAD_PRECISION_LABEL} Read ${placed.walls} walls and ${placed.openings} doors and windows from ${name}.${scale}`,
    );
  };

  const load = async (f: File, page?: number) => {
    setError(null);
    setTurn(null);
    const r = await loadPlanFile(f, setStage, { planInput, ...(page ? { page } : {}) });
    if (!r.ok) {
      setStage(null);
      setError(r.reason);
      return;
    }
    if ('dxf' in r) {
      // G-21: a DXF is read into walls, doors and windows; the rotate step comes first (Straighten
      // and quarter turns), then they are placed, in millimetres when its units are known.
      setStage(null);
      setTurn({ reading: r.dxf, name: r.name });
      return;
    }
    if (planInput && r.image.pages && r.image.pages > 1 && !page) {
      // Page 1 was drawn to learn the page count; the person picks the plan page first.
      URL.revokeObjectURL(r.image.url);
      setStage(null);
      setPdf({ file: f, pages: Math.min(r.image.pages, MAX_PDF_PAGES), page: 1 });
      return;
    }
    const scene = applyPlanCommand(blank(f.name), {
      type: 'set_underlay',
      underlay: {
        file_name: r.image.name.slice(0, 200),
        width_px: r.image.width,
        height_px: r.image.height,
        mm_per_px: UNCALIBRATED_MM_PER_PX,
        calibrated: false,
        opacity: 0.6,
      },
    });
    onDone(scene, r.image, planInput ? UPLOAD_PRECISION_LABEL : undefined);
  };

  return (
    <>
      <p className={styles.muted}>
        {planInput
          ? 'Choose a PDF, PNG, JPG or DXF of your plan, up to 20 MB. A clear photo of a paper plan or a hand sketch works too. It stays on this device.'
          : 'Choose a PNG, JPG or PDF of your plan, up to 20 MB. A clear photo of a paper plan works too. It stays on this device.'}
      </p>
      <input
        type="file"
        accept={planInput ? ACCEPT_WITH_DXF : ACCEPT}
        aria-label="Plan file"
        onChange={(e) =>
          void (async () => {
            const f = e.target.files?.[0];
            if (!f) return;
            setPdf(null);
            await load(f);
          })()
        }
      />
      {turn ? (
        <ReadingTurnStep
          key={turn.name}
          reading={turn.reading}
          name={turn.name}
          onUse={(rd) => placeReading(rd, turn.name)}
          onCancel={() => setTurn(null)}
        />
      ) : null}
      {pdf ? (
        <div className={styles.row}>
          <label className={styles.field}>
            <span>{`This PDF has ${pdf.pages} pages. Which page is the plan?`}</span>
            <select
              aria-label="PDF page"
              value={pdf.page}
              onChange={(e) => setPdf({ ...pdf, page: Number(e.target.value) })}
            >
              {Array.from({ length: pdf.pages }, (_, i) => (
                <option key={i + 1} value={i + 1}>{`Page ${i + 1}`}</option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className={styles.btnPrimary}
            onClick={() => void load(pdf.file, pdf.page)}
          >
            Use this page
          </button>
        </div>
      ) : null}
      {stage ? (
        <p className={styles.muted} role="status">
          {stage}
        </p>
      ) : null}
      {error ? <p className={styles.error}>{error}</p> : null}
      <p className={styles.caption}>
        {planInput
          ? 'A DXF is read first, so you can straighten or turn it, then its walls and doors are placed. A PDF drawn on a computer has its lines read; a scan or photo goes through Find walls. Then set the scale and check what is marked Check this or Not sure.'
          : 'Next: click two ends of a length printed on the plan and type it (Calibrate). Then trace with the Wall tool, or try Find walls (experimental).'}
      </p>
    </>
  );
}

function BlankStart({ onDone }: { onDone: (scene: PlanScene) => void }) {
  const [name, setName] = useState('My home');
  const [w, setW] = useState('9 m');
  const [d, setD] = useState('12 m');
  const [error, setError] = useState<string | null>(null);
  // DS-018: an independent house can start from its plot shape, roads and rules.
  const [siteOpen, setSiteOpen] = useState(false);
  if (siteOpen)
    return (
      <SiteSetup
        units="metric"
        onCancel={() => setSiteOpen(false)}
        onDone={(r) => {
          const blank = createBlankPlan(name.trim() || 'My home');
          onDone(applyPlanCommands(blank, siteSetupCommands(blank, r)));
        }}
      />
    );
  return (
    <form
      className={styles.field}
      onSubmit={(e) => {
        e.preventDefault();
        const wm = w.trim() ? parseLength(w) : null;
        const dm = d.trim() ? parseLength(d) : null;
        if ((w.trim() && (!wm || wm < 1_000)) || (d.trim() && (!dm || dm < 1_000))) {
          setError('Type sizes such as 9 m, 30 ft or 9000, or leave both empty.');
          return;
        }
        onDone(
          createBlankPlan(
            name.trim() || 'My home',
            wm && dm ? { width_mm: wm, depth_mm: dm, source: 'user' } : null,
          ),
        );
      }}
    >
      <label className={styles.field}>
        <span>Name</span>
        <input
          className={styles.input}
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={80}
        />
      </label>
      <div className={styles.grid2}>
        <label className={styles.field}>
          <span>Plot or flat width (optional)</span>
          <input className={styles.input} value={w} onChange={(e) => setW(e.target.value)} />
        </label>
        <label className={styles.field}>
          <span>Depth (optional)</span>
          <input className={styles.input} value={d} onChange={(e) => setD(e.target.value)} />
        </label>
      </div>
      {error ? <p className={styles.error}>{error}</p> : null}
      <div className={styles.row}>
        <button type="submit" className={styles.btnPrimary}>
          Start drawing
        </button>
        <button type="button" className={styles.btn} onClick={() => setSiteOpen(true)}>
          Set up the plot shape, roads and rules first
        </button>
      </div>
    </form>
  );
}

function ImportStart({ onOpened }: { onOpened: (p: OpenedProject) => void }) {
  return (
    <>
      <p className={styles.muted}>
        Choose a .tatva-plan.json file exported from Plan Studio, or a .tatva-project.json file
        saved with Download my project. It opens as a new design.
      </p>
      <OpenProjectFile onOpened={onOpened} />
    </>
  );
}
