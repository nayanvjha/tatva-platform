'use client';

import type { PlanScene, PlanStatusStep } from '@tatva/contracts';
import { boqCsv, planBoq, planDxf, planLevel, planSvg } from '@tatva/design';
import { useState } from 'react';
import { printBoq } from './boq-print';
import { download, safeFileName, STEP_LABEL } from './format';
import { Modal } from './Modal';
import styles from './studio.module.css';

/**
 * Exports (spec §4 S27). Every file is made in the browser from the same plan: SVG and PNG
 * drawings, a DXF for CAD tools (layers WALLS, OPENINGS, ROOMS, TEXT; millimetres), the plan as
 * JSON, a print sheet the browser can save as PDF, and the current 3D view as a picture.
 */
export function ExportDialog({
  open,
  onClose,
  plan,
  levelId,
  status,
  has3d,
}: {
  open: boolean;
  onClose: () => void;
  /** The whole plan (the plan file holds every floor). */
  plan: PlanScene;
  /** DS-015: the floor the drawings show (the lowest when not given). */
  levelId?: string;
  status: PlanStatusStep;
  has3d: boolean;
}) {
  const [msg, setMsg] = useState<string | null>(null);
  const multi = plan.levels.length > 1;
  const level = planLevel(plan, levelId);
  // DS-015: drawings of a plan with floors are one floor each, named in the file and title.
  const base = safeFileName(multi ? `${plan.name} ${level.name}` : plan.name);
  const fileBase = safeFileName(plan.name);
  const svg = () => planSvg(plan, { title: true, status: STEP_LABEL[status], levelId: level.id });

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
      download(`${base}.png`, 'image/png', blob);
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
    c.toBlob((b) => {
      if (b) {
        download(`${base}-3d.png`, 'image/png', b);
        setMsg('3D picture downloaded.');
      }
    }, 'image/png');
  };

  return (
    <Modal open={open} onClose={onClose} title="Export">
      <p className={styles.muted}>
        Files are made on this device from the plan as it is now. Status on every drawing:{' '}
        {STEP_LABEL[status]}.
      </p>
      {multi ? (
        <p className={styles.muted} role="note">
          {`The PDF, DXF, PNG and SVG show the ${level.name} only (the floor on screen). The plan file holds every floor. One drawing with all floors comes later.`}
        </p>
      ) : null}
      <div className={styles.grid2}>
        <button type="button" className={`${styles.card}`} onClick={pdf}>
          <span className={styles.cardTitle}>PDF sheet</span>
          <span className={styles.caption}>
            Plan with names, areas, overall sizes and a title line. Opens the print window: choose
            Save as PDF.
          </span>
        </button>
        <button
          type="button"
          className={styles.card}
          onClick={() => {
            download(`${base}.dxf`, 'application/dxf', planDxf(plan, level.id));
            setMsg('DXF downloaded.');
          }}
        >
          <span className={styles.cardTitle}>DXF for CAD</span>
          <span className={styles.caption}>
            Millimetres. Layers WALLS, OPENINGS, ROOMS and TEXT. Opens in AutoCAD and most CAD
            tools.
          </span>
        </button>
        <button type="button" className={styles.card} onClick={() => void png()}>
          <span className={styles.cardTitle}>PNG image</span>
          <span className={styles.caption}>A picture of the plan drawing.</span>
        </button>
        <button
          type="button"
          className={styles.card}
          onClick={() => {
            download(`${base}.svg`, 'image/svg+xml', svg());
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
            download(`${fileBase}-boq.csv`, 'text/csv;charset=utf-8', boqCsv(boq()));
            setMsg('BOQ (CSV) downloaded.');
          }}
        >
          <span className={styles.cardTitle}>BOQ (CSV)</span>
          <span className={styles.caption}>
            Bill of quantities by room, every floor. Opens in spreadsheet apps. Quantities only, no
            prices.
          </span>
        </button>
        <button type="button" className={styles.card} onClick={boqSheet}>
          <span className={styles.cardTitle}>BOQ sheet (print)</span>
          <span className={styles.caption}>
            The bill of quantities on A4 with a title block. Opens the print window.
          </span>
        </button>
        <button
          type="button"
          className={styles.card}
          onClick={shot3d}
          disabled={!has3d}
          aria-disabled={!has3d}
        >
          <span className={styles.cardTitle}>3D picture</span>
          <span className={styles.caption}>
            {has3d ? 'The 3D view as it is on screen.' : 'Open a 3D view first.'}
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
      {msg ? (
        <p className={styles.muted} role="status">
          {msg}
        </p>
      ) : null}
      <p className={styles.caption}>
        Concept drawings: not for construction until professionally reviewed and site verified.
      </p>
      <p className={styles.caption}>
        Dimensions and notes are not in exports yet. They are saved with the plan and in the plan
        file.
      </p>
    </Modal>
  );
}
