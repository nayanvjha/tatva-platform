'use client';

import styles from './spatial-index.module.css';

/**
 * SI-007: the controls for the environmental simulation overlays. A layer switch (off / sun /
 * routes / air), a 24-hour slider for the sun layer, and a short legend. The overlay itself is
 * computed in the editor on the deterministic engine and drawn on the canvas; this panel only holds
 * the controls. All estimated, never measured.
 */
export type SpatialSimLayer = 'off' | 'sun' | 'heatmap' | 'ventilation';

const LAYERS: { id: SpatialSimLayer; label: string }[] = [
  { id: 'off', label: 'Off' },
  { id: 'sun', label: 'Sunlight' },
  { id: 'heatmap', label: 'Routes' },
  { id: 'ventilation', label: 'Air flow' },
];

const LEGEND: Record<Exclude<SpatialSimLayer, 'off'>, string> = {
  sun: 'Shaded rooms catch direct sun at this time (estimated from the plan).',
  heatmap: 'Darker rooms carry more of the routes through the home; dead ends are marked.',
  ventilation: 'Darker rooms have a better cross-breeze (windows on opposite walls).',
};

export function SpatialSimulationPanel({
  layer,
  onLayer,
  hour,
  onHour,
  hourLabels,
  sunAvailable,
}: {
  layer: SpatialSimLayer;
  onLayer: (l: SpatialSimLayer) => void;
  hour: number;
  onHour: (h: number) => void;
  hourLabels: readonly string[];
  /** Sun needs the city and true north; false disables the sun layer. */
  sunAvailable: boolean;
}) {
  return (
    <section className={styles.section} aria-label="Spatial simulation">
      <div>
        <h3 className={styles.sectionTitle}>See it on the plan</h3>
        <p className={styles.lead}>Sunlight, routes and air flow. Estimated, not measured.</p>
      </div>

      <div className={styles.simSwitch} role="group" aria-label="Simulation layer">
        {LAYERS.map((l) => {
          const disabled = l.id === 'sun' && !sunAvailable;
          return (
            <button
              key={l.id}
              type="button"
              className={styles.simBtn}
              aria-pressed={layer === l.id}
              disabled={disabled}
              title={disabled ? 'Set the city and true north to estimate sunlight' : undefined}
              onClick={() => onLayer(l.id)}
            >
              {l.label}
            </button>
          );
        })}
      </div>

      {layer === 'sun' && sunAvailable && hourLabels.length > 0 && (
        <label className={styles.simSlider}>
          <span>Time of day: {hourLabels[Math.min(hour, hourLabels.length - 1)]}</span>
          <input
            type="range"
            min={0}
            max={hourLabels.length - 1}
            step={1}
            value={Math.min(hour, hourLabels.length - 1)}
            onChange={(e) => onHour(Number(e.target.value))}
            aria-label="Time of day"
          />
        </label>
      )}

      {layer !== 'off' && <p className={styles.lead}>{LEGEND[layer]}</p>}
    </section>
  );
}
