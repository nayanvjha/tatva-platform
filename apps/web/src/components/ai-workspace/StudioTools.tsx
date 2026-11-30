'use client';

import type { AiImageRun, AppFeatures, RedesignVersion, WorkspaceEditView } from '@tatva/contracts';
import { Icon } from '@tatva/icons/web';
import type { IconName } from '@tatva/icons';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { useJobStatus } from '@/lib/use-job-status';
import { webEvent } from '@/lib/web-events';
import { featureState } from '@/components/ai-helpers/ai-model';
import { SendToCanvas } from './SendToCanvas';
import {
  initialMask,
  keyAction,
  maskCoverage,
  maskReducer,
  rasterise,
  type MaskToolName,
  type Pt,
} from './mask-tool';
import {
  readEdit,
  readImageRun,
  startEdit,
  startEnhance,
  startOutpaint,
  startUpscale,
  startVariations,
  uploadMask,
} from './studio-client';
import styles from './workspace.module.css';

/**
 * G-12 tasks 5, 6 and 7 (08_STUDIO sections 5 to 7): the Studio tools under the stage for the version
 * on screen. A mask layer (brush, eraser, lasso, box; undo and redo; keyboard) over the picture with a
 * contextual toolbar (Edit, Remove, Clear) and, on a version, Make variations, Extend frame, Enhance and
 * Upscale. Each tool is present only when its G-11 flag is on (no disabled placeholder); without the
 * image key the route answers "not set up" and the words say so. The original is never changed: an
 * edit makes a new version.
 */
export const STUDIO_COPY = {
  mask: 'Change one part',
  maskHelp:
    'Paint over the part to change. One finger or the mouse paints; the original stays as it is.',
  tools: { brush: 'Brush', eraser: 'Eraser', lasso: 'Lasso', box: 'Box' } as Record<
    MaskToolName,
    string
  >,
  size: 'Brush size',
  undo: 'Undo stroke',
  redo: 'Redo stroke',
  clear: 'Clear',
  edit: 'Edit',
  remove: 'Remove',
  instruction: 'What should change?',
  run: 'Change this part',
  removeWords: 'Remove the painted object and fill the space so it matches the room.',
  empty: 'Paint the part you want to change first.',
  full: 'You painted the whole picture. Leave some of it as it is, or edit the whole picture instead.',
  uploading: 'Saving your selection',
  working: 'Changing the painted part',
  done: 'Done. The change is saved as a new version.',
  failed: 'That did not work. Your selection is kept; try again.',
  stalled: 'This is taking longer than usual. Refresh to check.',
  notSetUp: 'Not set up yet. Your settings are saved.',
  limit: 'You have used this for now. It will be available again later.',
  variations: 'Make variations',
  extend: 'Extend frame',
  enhance: 'Enhance',
  upscale: 'Upscale',
  enhanceLabel: 'Adjusted, no Tatva AI',
  upscaleLabel: 'Enlarged, no detail added',
  variationsLabel: 'Variations are not reproducible',
  madeWithAi: 'Made with Tatva AI',
  stopping: 'Stopping after the current picture',
};

const TOOL_ICON: Record<MaskToolName, IconName> = {
  brush: 'edit',
  eraser: 'eraser',
  lasso: 'crop',
  box: 'crop',
};

type Feedback = { tone: 'info' | 'error'; text: string } | null;

function refusalText(r: {
  status: number;
  code: string;
  details: Record<string, unknown>;
}): string {
  if (r.code === 'AI_DISABLED') return STUDIO_COPY.notSetUp;
  if (r.code === 'AI_LIMIT_REACHED') return STUDIO_COPY.limit;
  if (r.code === 'MASK_EMPTY') return STUDIO_COPY.empty;
  if (r.code === 'MASK_FULL') return STUDIO_COPY.full;
  return STUDIO_COPY.failed;
}

/** Whether a G-11 tool may appear: the Studio flag and the tool's own flag both on. */
export function toolOn(
  features: AppFeatures,
  flag: 'image_edit' | 'image_generate' | 'image_outpaint' | 'image_enhance' | 'image_upscale',
): boolean {
  return (
    featureState(features, 'studio_workspace_v2') === 'on' && featureState(features, flag) !== 'off'
  );
}

/** Encodes a single-channel 0/255 mask as a PNG through a canvas (white = change). */
async function maskPng(mask: Uint8Array, w: number, h: number): Promise<Blob | null> {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const img = ctx.createImageData(w, h);
  for (let i = 0; i < mask.length; i++) {
    const v = mask[i]!;
    img.data[i * 4] = v;
    img.data[i * 4 + 1] = v;
    img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return new Promise((r) => canvas.toBlob((b) => r(b), 'image/png'));
}

export function StudioTools({
  features,
  projectId,
  version,
  image,
  onChanged,
}: {
  features: AppFeatures;
  projectId: string;
  version: RedesignVersion;
  image: { src: string; alt: string };
  /** Called when a new version or picture exists, so the page reads the project again. */
  onChanged: () => void;
}) {
  const editOn = toolOn(features, 'image_edit');
  const [masking, setMasking] = useState(false);
  const [mask, dispatch] = useReducer(maskReducer, undefined, initialMask);
  const [instruction, setInstruction] = useState('');
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [busy, setBusy] = useState(false);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [edit, setEdit] = useState<WorkspaceEditView | null>(null);
  const [run, setRun] = useState<AiImageRun | null>(null);

  const editPoll = useJobStatus<WorkspaceEditView>({
    read: async () =>
      edit ? ((r) => (r.ok ? r.data : null))(await readEdit(projectId, edit.id)) : null,
    terminal: (e) => e.status !== 'queued' && e.status !== 'running',
    signature: (e) => e.status,
  });
  const runPoll = useJobStatus<AiImageRun>({
    read: async () =>
      run ? ((r) => (r.ok ? r.data : null))(await readImageRun(run.run_id)) : null,
    terminal: (x) => !['queued', 'running', 'partial'].includes(x.status),
    signature: (x) => `${x.status}:${x.outputs.length}`,
  });

  useEffect(() => {
    if (edit) editPoll.start();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- start once per edit
  }, [edit?.id]);
  useEffect(() => {
    if (run) runPoll.start();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- start once per run
  }, [run?.run_id]);

  const editDone = editPoll.poll.kind === 'done' ? editPoll.poll.data : null;
  const runDone = runPoll.poll.kind === 'done' ? runPoll.poll.data : null;
  useEffect(() => {
    if (editDone?.status === 'done' || runDone?.status === 'done') onChanged();
  }, [editDone?.status, runDone?.status, onChanged]);

  // The mask overlay: strokes drawn at display size in the selection colour at 40 per cent.
  useEffect(() => {
    const c = canvasRef.current;
    const img = imgRef.current;
    if (!c || !img || !masking) return;
    const w = img.clientWidth;
    const h = img.clientHeight;
    if (!w || !h) return;
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    const raster = rasterise(mask.drawing ? [...mask.strokes, mask.drawing] : mask.strokes, w, h);
    const data = ctx.createImageData(w, h);
    const colour = getComputedStyle(c).getPropertyValue('color') || 'rgb(0, 120, 255)'; // token-lint-ignore: fallback when the mask colour cannot be read
    const [r, g, b] = (colour.match(/\d+/g) ?? ['0', '120', '255']).map(Number);
    for (let i = 0; i < raster.length; i++)
      if (raster[i]) {
        data.data[i * 4] = r!;
        data.data[i * 4 + 1] = g!;
        data.data[i * 4 + 2] = b!;
        data.data[i * 4 + 3] = 102;
      }
    ctx.putImageData(data, 0, 0);
  }, [mask, masking]);

  const at = (e: React.PointerEvent<HTMLCanvasElement>): Pt => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  };

  const onKey = useCallback((e: React.KeyboardEvent) => {
    const a = keyAction(e);
    if (a) {
      e.preventDefault();
      dispatch(a);
    }
  }, []);

  const runEdit = async (words: string, kind: 'material' | 'remove') => {
    setFeedback(null);
    const img = imgRef.current;
    const w = img?.naturalWidth ?? 0;
    const h = img?.naturalHeight ?? 0;
    if (!w || !h) return setFeedback({ tone: 'error', text: STUDIO_COPY.failed });
    const raster = rasterise(mask.strokes, w, h);
    const cover = maskCoverage(raster);
    if (cover !== 'ok')
      return setFeedback({
        tone: 'error',
        text: cover === 'empty' ? STUDIO_COPY.empty : STUDIO_COPY.full,
      });
    setBusy(true);
    setFeedback({ tone: 'info', text: STUDIO_COPY.uploading });
    const blob = await maskPng(raster, w, h);
    const up = blob ? await uploadMask(blob) : null;
    if (!up || !up.ok) {
      setBusy(false);
      return setFeedback({
        tone: 'error',
        text: up && !up.ok ? refusalText(up) : STUDIO_COPY.failed,
      });
    }
    webEvent('studio_mask_edit_started', { kind: kind === 'remove' ? 'remove' : 'edit' });
    const r = await startEdit(projectId, {
      base_version_id: version.id,
      mask_file_id: up.data.file_id,
      kind,
      scope: 'local',
      instruction: words,
    });
    setBusy(false);
    if (!r.ok) return setFeedback({ tone: 'error', text: refusalText(r) });
    setEdit(r.data);
    setFeedback({ tone: 'info', text: STUDIO_COPY.working });
  };

  const spend = async (
    call: () => Promise<
      | { ok: true; data: AiImageRun }
      | { ok: false; status: number; code: string; details: Record<string, unknown> }
    >,
  ) => {
    setFeedback(null);
    setBusy(true);
    const r = await call();
    setBusy(false);
    if (!r.ok) return setFeedback({ tone: 'error', text: refusalText(r) });
    setRun(r.data);
    setFeedback({ tone: 'info', text: STUDIO_COPY.working });
  };

  const editState =
    editPoll.poll.kind === 'done'
      ? editPoll.poll.data.status === 'done'
        ? STUDIO_COPY.done
        : STUDIO_COPY.failed
      : editPoll.poll.kind === 'stalled'
        ? STUDIO_COPY.stalled
        : editPoll.poll.kind === 'failed'
          ? STUDIO_COPY.failed
          : null;
  const runState =
    runPoll.poll.kind === 'done'
      ? runPoll.poll.data.status === 'done'
        ? [
            STUDIO_COPY.done,
            ...runPoll.poll.data.labels.map((l) =>
              l === 'adjusted_no_ai'
                ? STUDIO_COPY.enhanceLabel
                : l === 'enlarged_no_detail'
                  ? STUDIO_COPY.upscaleLabel
                  : l === 'variations_not_reproducible'
                    ? STUDIO_COPY.variationsLabel
                    : STUDIO_COPY.madeWithAi,
            ),
          ].join(' ')
        : STUDIO_COPY.failed
      : runPoll.poll.kind === 'stalled'
        ? STUDIO_COPY.stalled
        : null;

  const versionTools: { id: string; label: string; on: boolean; call: () => void }[] = [
    {
      id: 'variations',
      label: STUDIO_COPY.variations,
      on: toolOn(features, 'image_generate') && version.kind !== 'original',
      call: () => void spend(() => startVariations(projectId, version.id, 3)),
    },
    {
      id: 'extend',
      label: STUDIO_COPY.extend,
      on: toolOn(features, 'image_outpaint'),
      call: () => void spend(() => startOutpaint(version.id, { target_aspect: '16:9' })),
    },
    {
      id: 'enhance',
      label: STUDIO_COPY.enhance,
      on: toolOn(features, 'image_enhance'),
      call: () => void spend(() => startEnhance(version.id, { tier: 'basic' })),
    },
    {
      id: 'upscale',
      label: STUDIO_COPY.upscale,
      on: toolOn(features, 'image_upscale'),
      call: () => void spend(() => startUpscale(version.id, { factor: 2 })),
    },
  ].filter((t) => t.on);

  if (!editOn && versionTools.length === 0) return null;
  return (
    <section
      className={styles.dialogFields}
      aria-label="Studio tools"
      data-testid="studio-tools"
      onKeyDown={masking ? onKey : undefined}
    >
      <div className={styles.resultBar} role="toolbar" aria-label="Version tools">
        {editOn ? (
          <button
            type="button"
            className={styles.iconButton}
            aria-pressed={masking}
            onClick={() => setMasking((m) => !m)}
          >
            <Icon name="edit" size={16} /> {STUDIO_COPY.mask}
          </button>
        ) : null}
        {versionTools.map((t) => (
          <button
            key={t.id}
            type="button"
            className={styles.iconButton}
            disabled={busy}
            onClick={t.call}
            data-tool={t.id}
          >
            {t.label}
          </button>
        ))}
        {featureState(features, 'canvas_web') === 'on' &&
        featureState(features, 'canvas_interior_tools') === 'on' ? (
          <SendToCanvas version={version} />
        ) : null}
      </div>
      {masking ? (
        <div className={styles.dialogFields} data-testid="mask-layer">
          <p className={styles.help}>{STUDIO_COPY.maskHelp}</p>
          <div className={styles.resultBar} role="toolbar" aria-label="Mask tools">
            {(Object.keys(STUDIO_COPY.tools) as MaskToolName[]).map((tool) => (
              <button
                key={tool}
                type="button"
                className={styles.iconButton}
                aria-pressed={mask.tool === tool}
                title={`${STUDIO_COPY.tools[tool]} (${tool === 'brush' ? 'B' : tool === 'eraser' ? 'E' : tool === 'lasso' ? 'L' : 'M'})`}
                onClick={() => dispatch({ type: 'tool', tool })}
              >
                <Icon name={TOOL_ICON[tool]} size={16} /> {STUDIO_COPY.tools[tool]}
              </button>
            ))}
            <label className={styles.help}>
              {STUDIO_COPY.size}{' '}
              <input
                type="range"
                min={1}
                max={20}
                value={Math.round(mask.size * 100)}
                onChange={(e) =>
                  dispatch({ type: 'size', delta: Number(e.target.value) / 100 - mask.size })
                }
              />
            </label>
            <button
              type="button"
              className={styles.iconButton}
              onClick={() => dispatch({ type: 'undo' })}
              disabled={!mask.strokes.length}
            >
              <Icon name="undo" size={16} /> {STUDIO_COPY.undo}
            </button>
            <button
              type="button"
              className={styles.iconButton}
              onClick={() => dispatch({ type: 'redo' })}
              disabled={!mask.redo.length}
            >
              <Icon name="redo" size={16} /> {STUDIO_COPY.redo}
            </button>
          </div>
          <div
            className={styles.studioMaskStage}
            tabIndex={0}
            aria-label={`${image.alt}. Paint the part to change.`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- a private signed picture the mask is drawn over */}
            <img
              ref={imgRef}
              src={image.src}
              alt={image.alt}
              className={styles.studioMaskImage}
              crossOrigin="anonymous"
            />
            <canvas
              ref={canvasRef}
              className={styles.studioMaskCanvas}
              data-testid="mask-canvas"
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                dispatch({ type: 'down', at: at(e) });
              }}
              onPointerMove={(e) => {
                if (e.buttons) dispatch({ type: 'move', at: at(e) });
              }}
              onPointerUp={() => dispatch({ type: 'up' })}
            />
          </div>
          {mask.strokes.length ? (
            <div className={styles.dialogFields} role="toolbar" aria-label="Selection">
              <label className={styles.label} htmlFor="studio-instruction">
                {STUDIO_COPY.instruction}
              </label>
              <input
                id="studio-instruction"
                className={styles.titleInput}
                value={instruction}
                maxLength={1000}
                onChange={(e) => setInstruction(e.target.value)}
              />
              <div className={styles.resultBar}>
                <button
                  type="button"
                  className={styles.iconButton}
                  disabled={busy || !instruction.trim()}
                  onClick={() => void runEdit(instruction.trim(), 'material')}
                >
                  {STUDIO_COPY.edit}
                </button>
                <button
                  type="button"
                  className={styles.iconButton}
                  disabled={busy}
                  onClick={() => void runEdit(STUDIO_COPY.removeWords, 'remove')}
                >
                  {STUDIO_COPY.remove}
                </button>
                <button
                  type="button"
                  className={styles.iconButton}
                  onClick={() => dispatch({ type: 'clear' })}
                >
                  {STUDIO_COPY.clear}
                </button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
      {feedback || editState || runState ? (
        <p
          role={feedback?.tone === 'error' ? 'alert' : 'status'}
          className={styles.help}
          data-testid="studio-feedback"
        >
          {editState ?? runState ?? feedback?.text}
        </p>
      ) : null}
    </section>
  );
}
