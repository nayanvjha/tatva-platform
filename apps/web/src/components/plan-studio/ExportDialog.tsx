'use client';

import { PLAN_PRECISION_SENTENCE, type PlanScene, type PlanStatusStep } from '@tatva/contracts';
import {
  boqCsv,
  boqXlsx,
  DEFAULT_DXF_VERSION,
  DXF_VERSIONS,
  type DxfVersion,
  planIfc,
  PLAN_DXF_LAYERS,
  planBoq,
  planDxfByLevel,
  planLevel,
  planSvg,
} from '@tatva/design';
import { useState } from 'react';
import { printBoq } from './boq-print';
import { DrawingSetCard } from './DrawingSetCard';
import { DrawingSheetsCard, type SheetsAccount } from './DrawingSheetsCard';
import { download, safeFileName, STEP_LABEL } from './format';
import { Modal } from './Modal';
import { type ExportPiece, PartExportCard } from './PartExportCard';
import { PICTURE_STAMP_FAILED, pictureNote, stampPicture } from './picture-stamp';
import { type OpenedProject, ProjectFileActions } from './ProjectFileActions';
import styles from './studio.module.css';

/**
 * Exports (spec §4 S27). Every file is made in the browser from the same plan: SVG and PNG
 * drawings, DXF for CAD tools (DS-062: the shared layer standard, one file per floor,
 * millimetres), the plan as JSON, a quick print sheet the browser can save as PDF, and the current
 * 3D view as a picture. DS-063: drawing sheets made on the server from the saved version
 * (`DrawingSheetsCard`), which needs the plan saved to the member's account (`sheets`).
 */

/** "WALLS, OPENINGS, ... and STAIRS": the plan DXF layers, from the engine's list. */
/** G-23: said on the DXF card when the running dimensions go into the file. */
export const DXF_RUNNING_DIMS_CAPTION = 'Wall lengths are on their own layer, DIMENSIONS.';
export const DXF_LAYER_CAPTION = `Millimetres. Layers ${PLAN_DXF_LAYERS.slice(0, -1).join(', ')} and ${PLAN_DXF_LAYERS[PLAN_DXF_LAYERS.length - 1]}. Opens in AutoCAD and most CAD tools.`;
/** W1.05: the DXF versions as the dialog names them (the same words as the phone). */
export const DXF_VERSION_LABEL: Record<DxfVersion, string> = {
  R2000: 'DXF 2000',
  R12: 'DXF R12',
};
export const DXF_VERSION_HINT: Record<DxfVersion, string> = {
  R2000: 'Opens at true size in millimetres. Best for AutoCAD, LibreCAD and most CAD tools.',
  R12: 'For older CAD tools. Set the units to millimetres when it opens.',
};
/** W1.05: the DXF card caption, naming the version and millimetres. */
export function dxfCaption(version: DxfVersion): string {
  return `${DXF_VERSION_LABEL[version]}, millimetres. ${DXF_LAYER_CAPTION.replace(/^Millimetres\. /, '')}`;
}
/** W1.05: the chosen version is kept for this browser session. */
const DXF_VERSION_KEY = 'tatva:plan-dxf-version';
function savedDxfVersion(): DxfVersion {
  try {
    const v = window.sessionStorage.getItem(DXF_VERSION_KEY);
    return v === 'R12' || v === 'R2000' ? v : DEFAULT_DXF_VERSION;
  } catch {
    return DEFAULT_DXF_VERSION;
  }
}

/** W2.09: the plan GLB card and its status lines. */
export const GLB_COPY = {
  title: '3D model (GLB)',
  caption:
    'The saved plan in 3D for other viewers: walls with their thickness, floors, and real product models where the maker allows it (boxes otherwise).',
  working: 'Preparing the 3D model...',
  done: '3D model downloaded.',
  tooBig: 'The real product models are too large for one file. Try again with fewer products.',
  error: 'The 3D model could not be prepared. Save the plan and try again.',
} as const;

export const DXF_ERROR =
  'This plan could not be turned into DXF. Save it and try again, or download the plan file.';
export const EMPTY_FLOOR_CAPTION = 'Empty floor: the file holds only notes';

/** The DXF status line: how many files, and any walls that could not be drawn. */
export function dxfStatus(files: number, skipped: number): string {
  const head = files === 1 ? 'DXF downloaded.' : `${files} DXF files downloaded, one per floor.`;
  if (!skipped) return head;
  return `${head} ${skipped} ${skipped === 1 ? 'wall' : 'walls'} could not be drawn.`;
}
const NO_PRO = { ifc: false, xlsx: false, confirmed: true };

export function ExportDialog({
  open,
  onClose,
  plan,
  levelId,
  status,
  has3d,
  sheets = null,
  planId,
  onOpenProject,
  pro = NO_PRO,
  piece = null,
  fileVersion = null,
}: {
  open: boolean;
  onClose: () => void;
  /** The whole plan (the plan file holds every floor). */
  plan: PlanScene;
  /** DS-015: the floor the drawings show (the lowest when not given). */
  levelId?: string;
  status: PlanStatusStep;
  has3d: boolean;
  /** DS-063: the saved plan on the member's account; null while the web has no sign-in. */
  sheets?: SheetsAccount | null;
  /** BF-080: the saved design's id, for "Download my project" (until BF-060's project menu). */
  planId?: string;
  /** BF-080: "Open a project file" opens the file as a new design. */
  onOpenProject?: (p: OpenedProject) => void;
  /** G-23: IFC4 and the BOQ spreadsheet, each behind its switch; `confirmed` marks the IFC header.
   * `runningDims`: the DXF also carries the running dimensions (the "Wall lengths" switch is on). */
  pro?: { ifc: boolean; xlsx: boolean; confirmed: boolean; runningDims?: boolean };
  /** AHS-P03.5: the selected piece with a part spec, while `part_model` is on (null otherwise). */
  piece?: ExportPiece | null;
  /**
   * AHS-P05.8 (doc 23 section 5.14): the saved version the files are named with ("-v14"), from the
   * 3D editor on an account plan; null keeps today's names. DXF and IFC names are unchanged.
   */
  fileVersion?: number | null;
}) {
  const [msg, setMsg] = useState<string | null>(null);
  const [dxfVersion, setDxfVersion] = useState<DxfVersion>(savedDxfVersion);
  const chooseDxfVersion = (v: DxfVersion) => {
    setDxfVersion(v);
    try {
      window.sessionStorage.setItem(DXF_VERSION_KEY, v);
    } catch {
      // Private windows may refuse storage; the choice still holds while the dialog is open.
    }
  };
  const multi = plan.levels.length > 1;
  const level = planLevel(plan, levelId);
  // DS-015: drawings of a plan with floors are one floor each, named in the file and title.
  const base = safeFileName(multi ? `${plan.name} ${level.name}` : plan.name);
  const fileBase = safeFileName(plan.name);
  const v = fileVersion ? `-v${fileVersion}` : '';
  const svg = () => planSvg(plan, { title: true, status: STEP_LABEL[status], levelId: level.id });
  const levelHasWalls = (id: string) =>
    plan.walls.some((w) => plan.nodes.find((n) => n.id === w.a)?.level_id === id);

  /** W2.09: the saved plan as a GLB from the server (real models where their right allows). */
  const glb = async (id: string) => {
    setMsg(GLB_COPY.working);
    try {
      const res = await fetch(`/api/v1/plans/${id}/exports/glb`, { credentials: 'same-origin' });
      if (!res.ok) {
        setMsg(res.status === 413 ? GLB_COPY.tooBig : GLB_COPY.error);
        return;
      }
      download(`${fileBase}${v}.glb`, 'model/gltf-binary', await res.arrayBuffer());
      setMsg(GLB_COPY.done);
    } catch {
      setMsg(GLB_COPY.error);
    }
  };

  /** DS-062: every floor's DXF (`only`: one floor), downloaded in turn. */
  const dxf = (only?: string) => {
    try {
      const files = planDxfByLevel(plan, {
        status: STEP_LABEL[status],
        version: dxfVersion,
        ...(pro.runningDims ? { runningDims: true } : {}),
      }).filter((f) => !only || f.level_id === only);
      for (const f of files) {
        const name = multi ? `${fileBase}-${safeFileName(f.level_name)}` : fileBase;
        download(`${name}.dxf`, 'application/dxf', f.dxf);
      }
      setMsg(
        dxfStatus(
          files.length,
          files.reduce((n, f) => n + f.skipped, 0),
        ),
      );
    } catch {
      setMsg(DXF_ERROR);
    }
  };

  const png = async () => {
    setMsg('Drawing the picture');
    const url = URL.createObjectURL(new Blob([svg()], { type: 'image/svg+xml' }));
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const scale = Math.min(3, 4_000 / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * scale);
      c.height = Math.round(img.naturalHeight * scale);
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
      const blob: Blob | null = await new Promise((r) => c.toBlob(r, 'image/png'));
      if (!blob) throw new Error('png');
      download(`${base}${v}.png`, 'image/png', blob);
      setMsg('PNG downloaded.');
    } catch {
      setMsg('This browser could not make the PNG. Use SVG instead.');
    } finally {
      URL.revokeObjectURL(url);
    }
  };

  const pdf = () => {
    const w = window.open('', '_blank');
    if (!w) {
      setMsg('The browser blocked the print window. Allow pop-ups for this page and try again.');
      return;
    }
    w.document.title = multi ? `${plan.name}, ${level.name}` : plan.name;
    w.document.body.innerHTML = svg().replace('<svg ', '<svg preserveAspectRatio="xMidYMin meet" ');
    const el = w.document.body.querySelector('svg');
    if (el) {
      el.setAttribute('width', '100%');
      el.removeAttribute('height');
    }
    w.focus();
    w.print();
    setMsg('Print window opened. Choose "Save as PDF" as the printer.');
  };

  // DS-056: the bill of quantities of the whole plan (every floor), in the plan's display units.
  const boq = () =>
    planBoq(plan, {
      generated_at: new Date().toISOString(),
      units: plan.display_units === 'imperial' ? 'imperial' : 'metric',
    });
  const boqSheet = () => {
    if (!printBoq(boq())) {
      setMsg('The browser blocked the print window. Allow pop-ups for this page and try again.');
      return;
    }
    setMsg('Print window opened. Choose "Save as PDF" as the printer.');
  };

  const shot3d = () => {
    const c = document.querySelector<HTMLCanvasElement>('[data-testid="view3d"] canvas');
    if (!c) {
      setMsg('Open the 3D, Isometric or Walk view first.');
      return;
    }
    // EC-014 (D-EC-1404): the note and status go under the picture, as on every drawing.
    const stamped = stampPicture(c, pictureNote(STEP_LABEL[status]));
    if (!stamped) {
      setMsg(PICTURE_STAMP_FAILED);
      return;
    }
    stamped.toBlob((b) => {
      if (b) {
        download(`${base}${v}-3d.png`, 'image/png', b);
        setMsg('3D picture downloaded.');
      } else setMsg(PICTURE_STAMP_FAILED);
    }, 'image/png');
  };

  return (
    <Modal open={open} onClose={onClose} title="Export">
      {planId ? (
        <section aria-labelledby={`${planId}-project`} className={styles.list}>
          <h3 id={`${planId}-project`} className={styles.cardTitle}>
            Your project
          </h3>
          <ProjectFileActions planId={planId} plan={plan} onOpened={onOpenProject} />
        </section>
      ) : null}
      <p className={styles.muted}>
        Files are made on this device from the plan as it is now. Status on every drawing:{' '}
        {STEP_LABEL[status]}.
      </p>
      {multi ? (
        <p className={styles.muted} role="note">
          {`Quick print, PNG and SVG show the ${level.name} only (the floor on screen). The DXF gives one file per floor, and the drawing sheets one sheet per floor. The plan file holds every floor.`}
        </p>
      ) : null}
      <div className={styles.grid2}>
        <DrawingSheetsCard account={sheets} />
        <DrawingSetCard account={sheets} />
        {piece ? <PartExportCard account={sheets} piece={piece} /> : null}
        <button type="button" className={`${styles.card}`} onClick={pdf}>
          <span className={styles.cardTitle}>Quick print (this browser)</span>
          <span className={styles.caption}>
            Plan with names, areas, overall sizes and a title line, made by this browser with no
            scale. Opens the print window: choose Save as PDF.
          </span>
        </button>
        <button type="button" className={styles.card} onClick={() => dxf()}>
          <span className={styles.cardTitle}>
            {multi ? `DXF for CAD, ${plan.levels.length} files` : 'DXF for CAD'}
          </span>
          <span className={styles.caption}>
            {multi
              ? `One file per floor. ${dxfCaption(dxfVersion)}`
              : levelHasWalls(level.id)
                ? dxfCaption(dxfVersion)
                : `${EMPTY_FLOOR_CAPTION}. ${dxfCaption(dxfVersion)}`}
            {pro.runningDims ? ` ${DXF_RUNNING_DIMS_CAPTION}` : ''}
          </span>
        </button>
        <fieldset className={styles.shareChoices}>
          <legend>DXF version</legend>
          {DXF_VERSIONS.map((v) => (
            <label key={v} className={styles.shareChoice}>
              <input
                type="radio"
                name="plan-dxf-version"
                value={v}
                checked={dxfVersion === v}
                onChange={() => chooseDxfVersion(v)}
              />
              <span>
                {DXF_VERSION_LABEL[v]}
                <span className={styles.caption}>{` ${DXF_VERSION_HINT[v]}`}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <button type="button" className={styles.card} onClick={() => void png()}>
          <span className={styles.cardTitle}>PNG image</span>
          <span className={styles.caption}>A picture of the plan drawing.</span>
        </button>
        <button
          type="button"
          className={styles.card}
          onClick={() => {
            download(`${base}${v}.svg`, 'image/svg+xml', svg());
            setMsg('SVG downloaded.');
          }}
        >
          <span className={styles.cardTitle}>SVG drawing</span>
          <span className={styles.caption}>
            Sharp at any size; opens in browsers and design tools.
          </span>
        </button>
        <button
          type="button"
          className={styles.card}
          onClick={() => {
            download(`${fileBase}${v}-boq.csv`, 'text/csv;charset=utf-8', boqCsv(boq()));
            setMsg('BOQ (CSV) downloaded.');
          }}
        >
          <span className={styles.cardTitle}>BOQ (CSV)</span>
          <span className={styles.caption}>
            Bill of quantities by room, every floor. Opens in spreadsheet apps. Quantities only, no
            prices.
          </span>
        </button>
        {pro.xlsx ? (
          <button
            type="button"
            className={styles.card}
            onClick={() => {
              download(
                `${fileBase}${v}-boq.xlsx`,
                'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                boqXlsx(boq()),
              );
              setMsg('BOQ spreadsheet downloaded.');
            }}
          >
            <span className={styles.cardTitle}>BOQ spreadsheet (XLSX)</span>
            <span className={styles.caption}>
              Opens in Excel, Google Sheets or LibreOffice. A summary and one sheet per floor.
              Quantities only, no prices.
            </span>
          </button>
        ) : null}
        {pro.ifc ? (
          <button
            type="button"
            className={styles.card}
            onClick={() => {
              try {
                download(
                  `${fileBase}.ifc`,
                  'application/x-step',
                  planIfc(plan, {
                    generated_at: new Date().toISOString(),
                    confirmed: pro.confirmed,
                  }),
                );
                setMsg('IFC4 file downloaded.');
              } catch {
                setMsg('This plan could not be turned into IFC. Save it and try again.');
              }
            }}
          >
            <span className={styles.cardTitle}>IFC4 model</span>
            <span className={styles.caption}>
              For BIM software: floors, walls, doors, windows, rooms and furniture as boxes.
            </span>
          </button>
        ) : null}
        {pro.ifc || pro.xlsx ? <p className={styles.caption}>{PLAN_PRECISION_SENTENCE}</p> : null}
        <button type="button" className={styles.card} onClick={boqSheet}>
          <span className={styles.cardTitle}>BOQ sheet (print)</span>
          <span className={styles.caption}>
            The bill of quantities on A4 with a title block. Opens the print window.
          </span>
        </button>
        {planId ? (
          <button type="button" className={styles.card} onClick={() => void glb(planId)}>
            <span className={styles.cardTitle}>{GLB_COPY.title}</span>
            <span className={styles.caption}>{GLB_COPY.caption}</span>
          </button>
        ) : null}
        <button
          type="button"
          className={styles.card}
          onClick={shot3d}
          disabled={!has3d}
          aria-disabled={!has3d}
        >
          <span className={styles.cardTitle}>3D picture</span>
          <span className={styles.caption}>
            {has3d
              ? 'The 3D view as it is on screen, with the drawing note and status under it.'
              : 'Open a 3D view first.'}
          </span>
        </button>
        <button
          type="button"
          className={styles.card}
          onClick={() => {
            download(
              `${fileBase}.tatva-plan.json`,
              'application/json',
              JSON.stringify(plan, null, 2),
            );
            setMsg('Plan file downloaded.');
          }}
        >
          <span className={styles.cardTitle}>Tatva plan file</span>
          <span className={styles.caption}>
            The full plan with every length&apos;s source, to keep or open again.
          </span>
        </button>
      </div>
      {multi ? (
        <div className={styles.list} aria-label="DXF by floor">
          {[...plan.levels]
            .sort((a, b) => a.order - b.order)
            .map((l) => (
              <div key={l.id} className={styles.row}>
                <button type="button" className={styles.btn} onClick={() => dxf(l.id)}>
                  {`DXF: ${l.name}`}
                </button>
                {levelHasWalls(l.id) ? null : (
                  <span className={styles.caption}>{EMPTY_FLOOR_CAPTION}</span>
                )}
              </div>
            ))}
        </div>
      ) : null}
      {msg ? (
        <p className={styles.muted} role="status">
          {msg}
        </p>
      ) : null}
      <p className={styles.caption}>
        Concept drawings: not for construction until professionally reviewed and site verified.
      </p>
      <p className={styles.caption}>
        The DXF holds wall and room dimensions and your own dimensions and notes. Quick print, the
        drawing sheets, PNG and SVG do not show your dimensions and notes yet; they are saved with
        the plan and in the plan file.
      </p>
    </Modal>
  );
}
