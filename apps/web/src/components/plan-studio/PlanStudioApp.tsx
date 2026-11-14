'use client';

import type { PlanBrief, PlanScene } from '@tatva/contracts';
import {
  applyPlanCommand,
  applyPlanCommands,
  createBlankPlan,
  normalisePlanProvenance,
  parseLength,
  type VastuEngineVersion,
} from '@tatva/design';
import { FileUp, PenLine, Sparkles, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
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
import { download, safeFileName } from './format';
import { Modal } from './Modal';
import { type PlanMode, readMode, writeMode } from './prefs';
import {
  deletePlan,
  listPlans,
  loadPlan,
  loadRawPlan,
  newPlanId,
  readPlanFile,
  savePlan,
  type StoredPlanMeta,
  storageAvailable,
} from './store';
import { siteSetupCommands } from './SitePanel';
import { SiteSetup } from './SiteSetup';
import styles from './studio.module.css';
import { ACCEPT, loadPlanFile, UNCALIBRATED_MM_PER_PX } from './upload';

type Screen =
  | { kind: 'home' }
  | { kind: 'editor'; id: string; scene: PlanScene; underlayUrl: string | null }
  | { kind: 'conversation'; draft: ConversationDraft; initialText: string | null };
type Start = null | 'choose' | 'generate' | 'upload' | 'blank' | 'import';

/**
 * DS-019: `generatorV2` makes generator v2 the wizard's default (`PLAN_GENERATOR_V2=on`).
 * BF-011: `simpleAvailable` (`PLAN_STUDIO_SIMPLE=on`) offers Simple and Advanced editing.
 * BF-012: with `simpleAvailable`, home is "What would you like to build?" (`HomeAsk`); the words go
 * to the brief wizard's Describe step (D-BF-0120). `openPlanId` opens a saved plan straight away
 * (the examples page's "Start from this example").
 * BF-020: with `simpleAvailable`, the home ask box starts or continues the draft conversation
 * (`ConversationScreen`); the wizard hand-off stays behind "Other ways to start". "Looks right,
 * make my designs" opens the wizard with the person's words until BF-021 (D-BF-0203); the plan
 * it makes takes the draft's id and the conversation moves to that plan (D-BF-0201).
 */
export default function PlanStudioApp({
  generatorV2 = false,
  simpleAvailable = false,
  openPlanId = null,
  vastuEngine = 'v1',
}: {
  generatorV2?: boolean;
  simpleAvailable?: boolean;
  openPlanId?: string | null;
  /** BF-191: which Vastu engine the editor's checks read (`PLAN_VASTU_ENGINE`, default v1). */
  vastuEngine?: VastuEngineVersion;
}) {
  const [screen, setScreen] = useState<Screen>(() => {
    const scene = simpleAvailable && openPlanId ? loadPlan(openPlanId) : null;
    if (!scene || !openPlanId) return { kind: 'home' };
    // The plan id leaves the address once opened, so a reload or "Plans" returns home.
    try {
      window.history.replaceState(null, '', window.location.pathname);
    } catch {
      // Opening still works without a history API.
    }
    return { kind: 'editor', id: openPlanId, scene, underlayUrl: null };
  });
  // BF-012 (D-BF-0120): the words from the home ask box, read once by the wizard's Describe step.
  const [askText, setAskText] = useState<string | null>(null);
  // BF-011 (D-BF-0115): the one place the mode lives. It is read before the first render, so the
  // editor never flashes the other mode, and it is passed down as a prop. With the switch off it
  // is always Advanced (the PS-1 editor) and no mode control renders.
  const [savedMode, setSavedMode] = useState<PlanMode>(() =>
    simpleAvailable ? readMode() : 'advanced',
  );
  const mode: PlanMode = simpleAvailable ? savedMode : 'advanced';
  const changeMode = (next: PlanMode) => {
    if (!simpleAvailable) return;
    writeMode(next);
    setSavedMode(next);
  };
  const [plans, setPlans] = useState<StoredPlanMeta[]>(() => listPlans());
  const [start, setStart] = useState<Start>(null);
  const [canSave] = useState(() => storageAvailable());
  const [confirmDelete, setConfirmDelete] = useState<StoredPlanMeta | null>(null);
  const [draftExists, setDraftExists] = useState(() => simpleAvailable && hasDraft());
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

  const open = (scene: PlanScene, underlayUrl: string | null = null) => {
    const id = newPlanId();
    savePlan(id, scene);
    setStart(null);
    setAskText(null);
    setScreen({ kind: 'editor', id, scene, underlayUrl });
  };

  if (screen.kind === 'editor') {
    return (
      <Editor
        planId={screen.id}
        initial={screen.scene}
        underlayUrl={screen.underlayUrl}
        simpleAvailable={simpleAvailable}
        vastuEngine={vastuEngine}
        mode={mode}
        onModeChange={changeMode}
        onExit={() => {
          setPlans(listPlans());
          setScreen({ kind: 'home' });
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
          savePlan(id, scene);
          moveDraftToPlan(id);
          setDraftExists(false);
          setStart(null);
          setAskText(null);
          setFromRequirements(null);
          pending.settle('generated');
          setScreen({ kind: 'editor', id, scene, underlayUrl: null });
        }}
        defaultEngine={generatorV2 ? 'v2' : 'v1'}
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
      <UploadStart onDone={(scene, url) => open(scene, url)} />
    </Modal>
  );

  if (screen.kind === 'conversation') {
    return (
      <div className={`${styles.app} ${styles.homeApp}`}>
        <ConversationScreen
          draft={screen.draft}
          initialText={screen.initialText}
          mode={mode}
          onBack={() => {
            setPlans(listPlans());
            setDraftExists(hasDraft());
            setScreen({ kind: 'home' });
          }}
          onUpload={() => setStart('upload')}
          confirmGenerates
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

  return (
    <div className={`${styles.app} ${styles.homeApp}`}>
      {simpleAvailable ? (
        <HomeAsk
          plans={plans}
          canSave={canSave}
          hasDraft={draftExists}
          onContinueDraft={() => startConversation(null)}
          onAsk={(text) => startConversation(text)}
          onOpen={(id, scene) => setScreen({ kind: 'editor', id, scene, underlayUrl: null })}
          onDelete={setConfirmDelete}
          onUpload={() => setStart('upload')}
          onOtherWays={() => setStart('choose')}
        />
      ) : (
        <PlanStudioHome
          plans={plans}
          canSave={canSave}
          setStart={setStart}
          setConfirmDelete={setConfirmDelete}
          onOpen={(id, scene) => setScreen({ kind: 'editor', id, scene, underlayUrl: null })}
        />
      )}

      <Modal open={start === 'choose'} onClose={() => setStart(null)} title="Start a plan">
        <div className={styles.grid3}>
          <button type="button" className={styles.card} onClick={() => setStart('generate')}>
            <Sparkles size={20} aria-hidden="true" />
            <span className={styles.cardTitle}>Generate</span>
            <span className={styles.caption}>From a brief</span>
          </button>
          <button type="button" className={styles.card} onClick={() => setStart('upload')}>
            <FileUp size={20} aria-hidden="true" />
            <span className={styles.cardTitle}>Upload</span>
            <span className={styles.caption}>PNG, JPG, PDF</span>
          </button>
          <button type="button" className={styles.card} onClick={() => setStart('blank')}>
            <PenLine size={20} aria-hidden="true" />
            <span className={styles.cardTitle}>Blank</span>
            <span className={styles.caption}>Draw it yourself</span>
          </button>
        </div>
        {simpleAvailable ? (
          // BF-012: the Simple home has no file link of its own, so it stays one click away here.
          <p className={styles.caption}>
            <button type="button" className={styles.btnGhost} onClick={() => setStart('import')}>
              {HOME_COPY['home.other.file']}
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
        title="Open a Tatva plan file"
      >
        <ImportStart onDone={(scene) => open(scene)} />
      </Modal>
      <Modal
        open={confirmDelete !== null}
        onClose={() => setConfirmDelete(null)}
        title="Delete this plan?"
      >
        <p
          className={styles.muted}
        >{`"${confirmDelete?.name}" and its versions will be removed from this device. This cannot be undone.`}</p>
        <div className={styles.row}>
          <button type="button" className={styles.btn} onClick={() => setConfirmDelete(null)}>
            Cancel
          </button>
          <button
            type="button"
            className={styles.btnPrimary}
            onClick={() => {
              if (confirmDelete) deletePlan(confirmDelete.id);
              setConfirmDelete(null);
              setPlans(listPlans());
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
  canSave,
  setStart,
  setConfirmDelete,
  onOpen,
}: {
  plans: StoredPlanMeta[];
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
              <Sparkles size={20} aria-hidden="true" />
              <span className={styles.cardTitle}>Generate from a brief</span>
              <span className={styles.caption}>
                A few questions, then three layouts to compare.
              </span>
            </button>
            <button type="button" className={styles.card} onClick={() => setStart('upload')}>
              <FileUp size={20} aria-hidden="true" />
              <span className={styles.cardTitle}>Upload a floor plan</span>
              <span className={styles.caption}>
                PNG, JPG or PDF. Set the scale, then trace or find walls.
              </span>
            </button>
            <button type="button" className={styles.card} onClick={() => setStart('blank')}>
              <PenLine size={20} aria-hidden="true" />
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
              const scene = loadPlan(p.id);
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
                        onClick={() => {
                          const raw = loadRawPlan(p.id);
                          if (raw)
                            download(
                              `${safeFileName(p.name)}.unreadable.json`,
                              'application/json',
                              raw,
                            );
                        }}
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
                      <Trash2 size={16} aria-hidden="true" />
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

function UploadStart({ onDone }: { onDone: (scene: PlanScene, url: string) => void }) {
  const [stage, setStage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <p className={styles.muted}>
        Choose a PNG, JPG or PDF of your plan, up to 20 MB. A clear photo of a paper plan works too.
        It stays on this device.
      </p>
      <input
        type="file"
        accept={ACCEPT}
        aria-label="Plan file"
        onChange={(e) =>
          void (async () => {
            const f = e.target.files?.[0];
            if (!f) return;
            setError(null);
            const r = await loadPlanFile(f, setStage);
            if (!r.ok) {
              setStage(null);
              setError(r.reason);
              return;
            }
            const scene = applyPlanCommand(
              {
                ...createBlankPlan(
                  f.name.replace(/\.[a-z]+$/i, '').slice(0, 60) || 'Uploaded plan',
                ),
                origin: { kind: 'uploaded', variant: null, seed: null, edited: false },
              },
              {
                type: 'set_underlay',
                underlay: {
                  file_name: r.image.name.slice(0, 200),
                  width_px: r.image.width,
                  height_px: r.image.height,
                  mm_per_px: UNCALIBRATED_MM_PER_PX,
                  calibrated: false,
                  opacity: 0.6,
                },
              },
            );
            onDone(scene, r.image.url);
          })()
        }
      />
      {stage ? (
        <p className={styles.muted} role="status">
          {stage}
        </p>
      ) : null}
      {error ? <p className={styles.error}>{error}</p> : null}
      <p className={styles.caption}>
        Next: click two ends of a length printed on the plan and type it (Calibrate). Then trace
        with the Wall tool, or try Find walls (experimental).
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

function ImportStart({ onDone }: { onDone: (scene: PlanScene) => void }) {
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <p className={styles.muted}>Choose a .tatva-plan.json file exported from Plan Studio.</p>
      <input
        type="file"
        accept="application/json,.json"
        aria-label="Plan file"
        onChange={(e) =>
          void (async () => {
            const f = e.target.files?.[0];
            if (!f) return;
            if (f.size > 2 * 1024 * 1024) {
              setError('That file is too large to be a plan file.');
              return;
            }
            try {
              // DS-006: plan-1 files upgrade to plan-2; a newer schema is refused.
              const read = readPlanFile(JSON.parse(await f.text()));
              if (!read.ok) {
                setError(read.reason);
                return;
              }
              // A file cannot claim site verification: there is no review on this device (D-PS-05).
              onDone(normalisePlanProvenance(read.scene, -1));
            } catch {
              setError('That file could not be read.');
            }
          })()
        }
      />
      {error ? <p className={styles.error}>{error}</p> : null}
    </>
  );
}
