import type { PlanScene } from '@tatva/contracts';
import {
  KITCHEN_FIGURES,
  kitchenLayoutCandidates,
  kitchenModuleGrid,
  type KitchenLayoutKind,
  type PlanAnalysis,
  sourceRef,
} from '@tatva/design';
import { len, type Units } from './format';
import styles from './studio.module.css';

/**
 * DS-052 web parts: the "Wet areas" overlay switch with its legend, the kitchen layout cards and
 * the fixed note on kitchen and bathroom inspectors. Layout guidance only, never plumbing design.
 */

/** The fixed note on kitchen, bathroom and utility inspectors (DS-052 section 7). */
export const WET_NOTE = 'Layout guidance only. A plumber or engineer designs pipes and drainage.';

export function WetAreasToggle({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return (
    <section aria-label="Water and air">
      <h3 className={styles.h3}>Water and air</h3>
      <label className={styles.row}>
        <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} />
        <span>Show wet areas on the plan</span>
      </label>
      {on ? (
        <ul className={styles.list} aria-label="Wet areas legend">
          <li className={styles.wetLegend}>
            <span className={styles.wetSwatch} aria-hidden="true" />
            <span>Bathrooms, kitchen and utility (rooms that carry water)</span>
          </li>
          <li className={styles.wetLegend}>
            <span className={styles.wetSwatchWall} aria-hidden="true" />
            <span>Walls two wet rooms share: the likely service walls</span>
          </li>
        </ul>
      ) : null}
      <p className={styles.caption}>{WET_NOTE}</p>
    </section>
  );
}

/** A short source line for the cards; the checks list carries the full one. */
const NKBA = `NKBA ${sourceRef('nkba-kpg')?.title ?? 'Kitchen Planning Guidelines'}, Guideline 3 (work triangle)`;
const RUN_GUIDE = `Tatva guide: at least ${KITCHEN_FIGURES.counter_run_min_mm.value.toLocaleString('en-IN')} mm of counter`;

export function KitchenLayoutCards({
  plan,
  analysis,
  roomId,
  units,
  pick,
  onPick,
}: {
  plan: PlanScene;
  analysis: PlanAnalysis;
  roomId: string;
  units: Units;
  pick: KitchenLayoutKind | null;
  onPick: (kind: KitchenLayoutKind | null) => void;
}) {
  const k = kitchenLayoutCandidates(plan, analysis, roomId);
  return (
    <section aria-label="Kitchen layouts">
      <h3 className={styles.h3}>Kitchen layouts</h3>
      {k.reason ? (
        <p className={styles.muted}>{k.reason}</p>
      ) : (
        <>
          <p className={styles.caption}>
            Pick a layout to see its counters and the sink, hob and fridge on the plan. Shown only,
            not saved: Tatva has no kitchen fittings in plans yet.
          </p>
          <ul className={styles.kitchenCards}>
            {k.candidates.map((c) => {
              const tri = c.triangle;
              return (
                <li key={c.kind}>
                  <button
                    type="button"
                    className={styles.kitchenCard}
                    aria-pressed={c.fits ? pick === c.kind : undefined}
                    aria-disabled={c.fits ? undefined : 'true'}
                    aria-label={
                      c.fits
                        ? `${c.label} layout: counter ${len(c.counter_run_mm, units)}`
                        : `${c.label} layout: does not fit. ${c.reason}`
                    }
                    title={c.fits ? undefined : (c.reason ?? undefined)}
                    onClick={() => {
                      if (!c.fits) return;
                      onPick(pick === c.kind ? null : c.kind);
                    }}
                  >
                    <strong>{c.label}</strong>
                    <br />
                    {c.fits ? (
                      <>
                        {`Counter run ${len(c.counter_run_mm, units)}`}
                        <span className={styles.caption}>{` (${RUN_GUIDE})`}</span>
                        <br />
                        {tri
                          ? `Work triangle ${len(tri.total_mm, units)}${tri.within ? ', inside the guide' : ', outside the guide'}`
                          : 'No work triangle'}
                        <br />
                        <span className={styles.caption}>{`Source: ${NKBA}`}</span>
                        {(() => {
                          const g = kitchenModuleGrid(c);
                          if (g.reason) return null;
                          const n = g.modules.filter((m) => m.kind !== 'filler').length;
                          return (
                            <>
                              <br />
                              {`${n} base modules, filler ${len(g.filler_mm, units)}`}
                              <span className={styles.caption}>
                                {
                                  ' (standard widths, an estimate; real modules come from the catalogue)'
                                }
                              </span>
                            </>
                          );
                        })()}
                      </>
                    ) : (
                      <span className={styles.caption}>{c.reason}</span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
