'use client';

import type { PlanScene } from '@tatva/contracts';
import {
  analysePlan,
  currentStatus,
  type DetectedWall,
  PlanCommandError,
  type PlanCommand,
  parseLength,
  redoPlan,
  runPlan,
  startPlanHistory,
  statusLadder,
  undoPlan,
  validatePlan,
  pushPlan,
} from '@tatva/design';
import {
  ArrowLeft,
  Box,
  DoorOpen,
  Hand,
  Maximize,
  MousePointer2,
  PanelLeft,
  PanelRight,
  Redo2,
  Ruler,
  ScanLine,
  Square,
  Undo2,
  AppWindow,
  PenLine,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas2D, type Selection, type Tool } from './Canvas2D';
import { ExportDialog } from './ExportDialog';
import { len, STEP_LABEL, type Units } from './format';
import { Inspector } from './Inspector';
import { LeftPanel, type LeftTab } from './LeftPanel';
import { Modal } from './Modal';
import { savePlan } from './store';
import styles from './studio.module.css';
import { findWalls } from './upload';
import { type Mode3D, View3D } from './View3D';

type ViewMode = '2d' | Mode3D;

const TOOLS: { id: Tool; label: string; key: string; icon: typeof Square }[] = [
  { id: 'select', label: 'Select', key: 'V', icon: MousePointer2 },
  { id: 'wall', label: 'Wall', key: 'W', icon: PenLine },
  { id: 'room', label: 'Room box', key: 'R', icon: Square },
  { id: 'door', label: 'Door', key: 'D', icon: DoorOpen },
  { id: 'window', label: 'Window', key: 'N', icon: AppWindow },
  { id: 'measure', label: 'Measure', key: 'M', icon: Ruler },
  { id: 'pan', label: 'Pan', key: 'H', icon: Hand },
];

export function Editor({
  planId,
  initial,
  underlayUrl,
  onExit,
}: {
  planId: string;
  initial: PlanScene;
  underlayUrl: string | null;
  onExit: () => void;
}) {
  const [history, setHistory] = useState(() => startPlanHistory(initial));
  const plan = history.present;
  const [tool, setTool] = useState<Tool>(initial.walls.length ? 'select' : 'wall');
  const [selection, setSelection] = useState<Selection>(null);
  const [view, setView] = useState<ViewMode>('2d');
  const [units, setUnits] = useState<Units>('metric');
  const [leftTab, setLeftTab] = useState<LeftTab>(
    initial.origin.kind === 'generated' ? 'assistant' : 'checks',
  );
  const [snapOn, setSnapOn] = useState(true);
  const [gridMm, setGridMm] = useState(100);
  const [hint, setHint] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [saved, setSaved] = useState<string>('Saved');
  const [fitKey, setFitKey] = useState(0);
  const [exportOpen, setExportOpen] = useState(false);
  const [calib, setCalib] = useState<{
    a: { x: number; y: number };
    b: { x: number; y: number };
  } | null>(null);
  const [calibText, setCalibText] = useState('');
  const [calibError, setCalibError] = useState<string | null>(null);
  const [detected, setDetected] = useState<DetectedWall[] | null>(null);
  const [minConfidence, setMinConfidence] = useState(0.7);
  const [finding, setFinding] = useState(false);
  const [leftOpen, setLeftOpen] = useState(false);
  const [rightOpen, setRightOpen] = useState(false);
  const [unavailable, setUnavailable] = useState<{ title: string; body: string } | null>(null);

  const analysis = useMemo(() => analysePlan(plan), [plan]);
  const findings = useMemo(() => validatePlan(plan, analysis), [plan, analysis]);
  const ladder = useMemo(() => statusLadder(plan, findings, null), [plan, findings]);
  const status = currentStatus(ladder);
  const warnRooms = useMemo(
    () => new Set(findings.filter((f) => f.severity !== 'info').flatMap((f) => f.element_ids)),
    [findings],
  );

  const run = useCallback((c: PlanCommand | PlanCommand[]) => {
    setHistory((h) => {
      try {
        return runPlan(h, c);
      } catch (e) {
        setToast(e instanceof PlanCommandError ? e.message : 'That change could not be made.');
        return h;
      }
    });
  }, []);

  // Autosave, debounced.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      savePlan(planId, plan);
      return;
    }
    setSaved('Saving');
    const t = setTimeout(() => {
      const r = savePlan(planId, plan);
      setSaved(
        r.ok
          ? `Saved ${new Date(r.at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`
          : r.reason,
      );
    }, 500);
    return () => clearTimeout(t);
  }, [plan, planId]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4_000);
    return () => clearTimeout(t);
  }, [toast]);

  // Keyboard shortcuts (not while typing).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target instanceof Element ? e.target : null;
      if (el?.closest('input, textarea, select, [contenteditable="true"], dialog')) return;
      if (view !== '2d' && el?.tagName === 'CANVAS') return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        setHistory((h) => (e.shiftKey ? redoPlan(h) : undoPlan(h)));
        return;
      }
      if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        setHistory((h) => redoPlan(h));
        return;
      }
      if (mod) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && selection) {
        e.preventDefault();
        if (selection.kind === 'wall') run({ type: 'remove_wall', id: selection.id });
        if (selection.kind === 'opening') run({ type: 'remove_opening', id: selection.id });
        if (selection.kind === 'room') run({ type: 'remove_room', id: selection.id });
        setSelection(null);
        return;
      }
      if (e.key === 'Escape') {
        setTool('select');
        return;
      }
      const t = TOOLS.find((x) => x.key.toLowerCase() === e.key.toLowerCase());
      if (t && view === '2d') setTool(t.id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selection, run, view]);

  const applyCalibration = () => {
    if (!calib || !plan.underlay) return;
    const v = parseLength(calibText);
    const d = Math.hypot(calib.b.x - calib.a.x, calib.b.y - calib.a.y);
    if (!v || v < 100 || d < 1) {
      setCalibError('Type the real length, for example 3600, 3.6 m or 11 ft 10 in.');
      return;
    }
    const k = v / d;
    const u = plan.underlay;
    const cmds: PlanCommand[] = [
      { type: 'set_underlay', underlay: { ...u, mm_per_px: u.mm_per_px * k, calibrated: true } },
      ...plan.nodes.map((n) => ({
        type: 'move_node' as const,
        id: n.id,
        x_mm: n.x_mm * k,
        y_mm: n.y_mm * k,
      })),
      // Hand-traced walls now rest on the scale; walls from the wall finder stay "found" until checked.
      ...(plan.walls.some((w) => w.length.source === 'user')
        ? [
            {
              type: 'set_wall_source' as const,
              ids: plan.walls.filter((w) => w.length.source === 'user').map((w) => w.id),
              source: 'calibrated' as const,
            },
          ]
        : []),
    ];
    run(cmds);
    setCalib(null);
    setCalibText('');
    setCalibError(null);
    setTool('wall');
    setFitKey((x) => x + 1);
    setToast(
      `Scale set: 1 image pixel is ${(u.mm_per_px * k).toFixed(1)} mm. Hand-traced walls now rest on this scale; walls from the wall finder still need checking.`,
    );
  };

  const runFinder = async () => {
    if (!plan.underlay || !underlayUrl) return;
    setFinding(true);
    setHint(
      'Looking for straight, dark, wall-thick lines in your image. This runs on your device.',
    );
    try {
      const found = await findWalls(underlayUrl, plan.underlay.width_px, plan.underlay.height_px);
      setDetected(found);
      setHint(
        found.length
          ? `Found ${found.length} wall lines. Check them against your plan, then accept.`
          : 'No wall lines found. Trace the walls by hand with the Wall tool.',
      );
    } catch {
      setHint('The wall finder could not read this image. Trace the walls by hand.');
    } finally {
      setFinding(false);
    }
  };

  const acceptDetected = () => {
    if (!detected || !plan.underlay) return;
    const k = plan.underlay.mm_per_px;
    const keep = detected.filter((d) => d.confidence >= minConfidence);
    // Lines on the outer edge of everything found are taken as outer walls.
    const xs = keep.flatMap((d) => [d.x1, d.x2]);
    const ys = keep.flatMap((d) => [d.y1, d.y2]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const edge = (d: DetectedWall) => {
      const tol = d.thickness_px * 1.5;
      const vertical = Math.abs(d.x1 - d.x2) < Math.abs(d.y1 - d.y2);
      return vertical
        ? Math.abs(d.x1 - x0) < tol || Math.abs(d.x1 - x1) < tol
        : Math.abs(d.y1 - y0) < tol || Math.abs(d.y1 - y1) < tol;
    };
    const cmds: PlanCommand[] = keep.map((d) => ({
      type: 'add_wall',
      a: { x: Math.round(d.x1 * k), y: Math.round(d.y1 * k) },
      b: { x: Math.round(d.x2 * k), y: Math.round(d.y2 * k) },
      thickness_mm: Math.max(75, Math.min(450, Math.round((d.thickness_px * k) / 5) * 5)),
      kind: edge(d) ? 'exterior' : 'interior',
      source: 'extracted',
      confidence: d.confidence,
      snap_mm: Math.max(20, Math.round(k * 6)),
    }));
    // Walls shorter than 100 mm are skipped by the command; keep going past them.
    let h = history;
    let added = 0;
    for (const c of cmds) {
      try {
        h = runPlan(h, c);
        added++;
      } catch {
        /* too short: skipped */
      }
    }
    setHistory(pushPlan(history, h.present));
    setDetected(null);
    setToast(
      `${added} walls added as "found in your plan image". Confirm each in the inspector, or select and delete the wrong ones.`,
    );
    setLeftTab('checks');
  };

  const view2d = view === '2d';
  const has3d = !view2d;
  const unavailableButton = (label: string, title: string, body: string) => (
    <button
      type="button"
      className={`${styles.btn} ${styles.unavailable}`}
      aria-disabled="true"
      onClick={() => setUnavailable({ title, body })}
    >
      {label}
    </button>
  );

  return (
    <div className={styles.app}>
      <header className={styles.topbar}>
        <button type="button" className={styles.btnGhost} onClick={onExit}>
          <ArrowLeft size={16} aria-hidden="true" /> Plans
        </button>
        <input
          className={styles.nameInput}
          defaultValue={plan.name}
          key={plan.name}
          aria-label="Plan name"
          maxLength={80}
          onBlur={(e) =>
            e.target.value.trim() &&
            e.target.value !== plan.name &&
            run({ type: 'set_name', name: e.target.value })
          }
        />
        <span
          className={`${styles.badge} ${status === 'ai_generated' ? '' : styles.badgeOk}`}
          title="Status ladder: see the Status tab"
        >
          {STEP_LABEL[status]}
        </span>
        <span className={styles.saved} role="status" title="Saved in this browser only">
          {saved}
        </span>
        <span className={styles.spacer} />
        <span className={styles.group}>
          <button
            type="button"
            className={styles.iconBtn}
            aria-label="Undo"
            title="Undo (Ctrl or Cmd + Z)"
            disabled={!history.past.length}
            onClick={() => setHistory(undoPlan)}
          >
            <Undo2 size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            className={styles.iconBtn}
            aria-label="Redo"
            title="Redo (Shift + Ctrl or Cmd + Z)"
            disabled={!history.future.length}
            onClick={() => setHistory(redoPlan)}
          >
            <Redo2 size={16} aria-hidden="true" />
          </button>
        </span>
        <span className={styles.seg} role="group" aria-label="View">
          {(
            [
              ['2d', '2D'],
              ['orbit', '3D'],
              ['iso', 'Isometric'],
              ['walk', 'Walk'],
            ] as [ViewMode, string][]
          ).map(([v, label]) => (
            <button
              key={v}
              type="button"
              className={`${styles.btn} ${view === v ? styles.active : ''}`}
              aria-pressed={view === v}
              onClick={() => setView(v)}
              disabled={!plan.walls.length && v !== '2d'}
            >
              {label}
            </button>
          ))}
        </span>
        <span className={styles.seg} role="group" aria-label="Units">
          <button
            type="button"
            className={`${styles.btn} ${units === 'metric' ? styles.active : ''}`}
            aria-pressed={units === 'metric'}
            onClick={() => setUnits('metric')}
          >
            mm
          </button>
          <button
            type="button"
            className={`${styles.btn} ${units === 'imperial' ? styles.active : ''}`}
            aria-pressed={units === 'imperial'}
            onClick={() => setUnits('imperial')}
          >
            ft
          </button>
        </span>
        {unavailableButton(
          'Render',
          'AI render is not connected',
          'Photo-style AI renders need a paid image model, which is a founder decision (OD-02, OD-08). Until then, the 3D view with your chosen floor and wall finishes is the honest picture of this plan, and you can download it from Export.',
        )}
        {unavailableButton(
          'Share',
          'Sharing needs sign-in',
          'A share link needs the plan saved to a Tatva account. Web sign-in is not built yet. Export a PDF or PNG to share for now.',
        )}
        <button
          type="button"
          className={styles.btnPrimary}
          onClick={() => setExportOpen(true)}
          disabled={!plan.walls.length}
        >
          Export
        </button>
        <button
          type="button"
          className={`${styles.iconBtn} ${styles.drawerToggle}`}
          aria-label="Show tools panel"
          onClick={() => setLeftOpen((x) => !x)}
        >
          <PanelLeft size={16} aria-hidden="true" />
        </button>
        <button
          type="button"
          className={`${styles.iconBtn} ${styles.drawerToggle}`}
          aria-label="Show inspector"
          onClick={() => setRightOpen((x) => !x)}
        >
          <PanelRight size={16} aria-hidden="true" />
        </button>
      </header>

      <div className={styles.body}>
        <aside
          className={`${styles.left} ${leftOpen ? '' : styles.drawerClosed}`}
          aria-label="Assistant and checks"
        >
          <LeftPanel
            tab={leftTab}
            onTab={setLeftTab}
            plan={plan}
            analysis={analysis}
            findings={findings}
            ladder={ladder}
            selection={selection}
            units={units}
            planId={planId}
            run={run}
            onSelect={(s) => {
              setSelection(s);
              setView('2d');
            }}
            onRestore={(scene) => {
              setHistory((h) => pushPlan(h, scene));
              setFitKey((x) => x + 1);
              setToast('Version restored. Undo goes back.');
            }}
          />
        </aside>

        <main className={styles.canvasWrap} aria-label="Plan">
          {view2d ? (
            <Canvas2D
              plan={plan}
              analysis={analysis}
              selection={selection}
              tool={tool}
              units={units}
              snapOn={snapOn}
              gridMm={gridMm}
              warnRooms={warnRooms}
              underlayUrl={underlayUrl}
              detected={detected?.filter((d) => d.confidence >= minConfidence) ?? null}
              fitKey={fitKey}
              onSelect={(s) => {
                setSelection(s);
                if (s) setRightOpen(true);
              }}
              onCommand={run}
              onCalibrate={(a, b) => setCalib({ a, b })}
              onHint={setHint}
            />
          ) : (
            <View3D plan={plan} mode={view} />
          )}
          <div className={styles.hud}>
            {plan.walls.length === 0 && view2d && tool === 'wall' && !plan.underlay ? (
              <p className={styles.hint}>Start here: click to place the first corner of a wall.</p>
            ) : null}
            {hint && view2d ? <p className={styles.hint}>{hint}</p> : null}
            {view === 'walk' ? (
              <p className={styles.hint}>
                Click the view, then use the arrow keys or W, A, S, D to walk; drag to look around.
              </p>
            ) : null}
            {view === 'orbit' || view === 'iso' ? (
              <p className={styles.hint}>
                {view === 'iso'
                  ? 'Drag to turn a quarter at a time; scroll to zoom.'
                  : 'Drag to turn, scroll to zoom.'}{' '}
                This is the model, not an AI render.
              </p>
            ) : null}
            {detected ? (
              <div className={styles.preview}>
                <strong>{`${detected.filter((d) => d.confidence >= minConfidence).length} of ${detected.length} wall lines shown`}</strong>
                <label className={styles.field}>
                  <span>{`Show lines with confidence of at least ${Math.round(minConfidence * 100)}%`}</span>
                  <input
                    type="range"
                    min={0.3}
                    max={0.95}
                    step={0.05}
                    value={minConfidence}
                    onChange={(e) => setMinConfidence(Number(e.target.value))}
                  />
                </label>
                <p className={styles.caption}>
                  Experimental: straight, dark lines about as thick as a wall. Diagonal and curved
                  walls are not found. Check every wall.
                </p>
                <div className={styles.row}>
                  <button type="button" className={styles.btnPrimary} onClick={acceptDetected}>
                    Add these walls
                  </button>
                  <button type="button" className={styles.btn} onClick={() => setDetected(null)}>
                    Clear
                  </button>
                </div>
              </div>
            ) : null}
            {toast ? (
              <p className={styles.hint} role="status">
                {toast}
              </p>
            ) : null}
          </div>
          <div className={styles.north} aria-label="Orientation">
            {plan.facing ? `Entrance (top) faces ${plan.facing}` : 'Orientation not given'}
          </div>
        </main>

        <aside
          className={`${styles.right} ${rightOpen ? '' : styles.drawerClosed}`}
          aria-label="Inspector"
        >
          <Inspector
            plan={plan}
            analysis={analysis}
            selection={selection}
            findings={findings}
            units={units}
            run={run}
            onSelect={setSelection}
          />
        </aside>
      </div>

      <footer className={styles.bottombar} role="toolbar" aria-label="Drawing tools">
        {TOOLS.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`${styles.tool} ${tool === t.id && view2d ? styles.toolActive : ''}`}
            aria-pressed={tool === t.id}
            disabled={!view2d}
            onClick={() => setTool(t.id)}
            title={`${t.label} (${t.key})`}
          >
            <t.icon size={18} aria-hidden="true" />
            {t.label}
            <span className={styles.kbd}>{t.key}</span>
          </button>
        ))}
        {plan.underlay ? (
          <>
            <span className={styles.divider} />
            <button
              type="button"
              className={`${styles.tool} ${tool === 'calibrate' ? styles.toolActive : ''}`}
              disabled={!view2d}
              onClick={() => setTool('calibrate')}
            >
              <Ruler size={18} aria-hidden="true" />
              Calibrate
              <span className={styles.kbd}>{plan.underlay.calibrated ? 'set' : 'needed'}</span>
            </button>
            <button
              type="button"
              className={styles.tool}
              disabled={!view2d || finding || !underlayUrl}
              onClick={() => void runFinder()}
              title={
                underlayUrl
                  ? 'Experimental wall finder'
                  : 'Open the image again to use the wall finder'
              }
            >
              <ScanLine size={18} aria-hidden="true" />
              {finding ? 'Finding' : 'Find walls'}
              <span className={styles.kbd}>beta</span>
            </button>
          </>
        ) : null}
        <span className={styles.divider} />
        <label className={styles.row}>
          <input type="checkbox" checked={snapOn} onChange={(e) => setSnapOn(e.target.checked)} />
          <span className={styles.muted}>Snap</span>
        </label>
        <label className={styles.row}>
          <span className={styles.muted}>Grid</span>
          <select
            className={styles.select}
            value={gridMm}
            onChange={(e) => setGridMm(Number(e.target.value))}
            aria-label="Grid step"
          >
            <option value={50}>{len(50, units)}</option>
            <option value={100}>{len(100, units)}</option>
            <option value={250}>{len(250, units)}</option>
            <option value={500}>{len(500, units)}</option>
          </select>
        </label>
        <span className={styles.spacer} />
        <button
          type="button"
          className={styles.btn}
          onClick={() => setFitKey((x) => x + 1)}
          disabled={!view2d}
        >
          <Maximize size={16} aria-hidden="true" /> Fit
        </button>
        <span className={styles.caption}>
          <Box size={12} aria-hidden="true" />{' '}
          {`${analysis.rooms.filter((r) => r.polygon).length} rooms · ${findings.filter((f) => f.severity === 'error').length} errors · ${findings.filter((f) => f.severity === 'warning').length} warnings`}
        </span>
      </footer>

      <ExportDialog
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        plan={plan}
        status={status}
        has3d={has3d}
      />
      <Modal open={calib !== null} onClose={() => setCalib(null)} title="Set the scale">
        <p
          className={styles.muted}
        >{`You picked two points ${len(calib ? Math.hypot(calib.b.x - calib.a.x, calib.b.y - calib.a.y) : 0, units)} apart at the current scale. What is the real length between them, as printed on the plan?`}</p>
        <form
          className={styles.field}
          onSubmit={(e) => {
            e.preventDefault();
            applyCalibration();
          }}
        >
          <input
            className={`${styles.input} ${calibError ? styles.inputError : ''}`}
            value={calibText}
            onChange={(e) => setCalibText(e.target.value)}
            placeholder="3600, 3.6 m or 11 ft 10 in"
            aria-label="Real length"
          />
          {calibError ? <p className={styles.error}>{calibError}</p> : null}
          <div className={styles.row}>
            <button type="submit" className={styles.btnPrimary}>
              Set scale
            </button>
            <button type="button" className={styles.btn} onClick={() => setCalib(null)}>
              Cancel
            </button>
          </div>
        </form>
      </Modal>
      <Modal
        open={unavailable !== null}
        onClose={() => setUnavailable(null)}
        title={unavailable?.title ?? ''}
      >
        <p className={styles.muted}>{unavailable?.body}</p>
        <button type="button" className={styles.btn} onClick={() => setUnavailable(null)}>
          Close
        </button>
      </Modal>
    </div>
  );
}
