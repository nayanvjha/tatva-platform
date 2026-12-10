'use client';

import type { HomeRequirements, PlanDisplayUnits, PlanScene } from '@tatva/contracts';
import {
  analysePlan,
  defaultLevel,
  focusLevel,
  simpleUnits,
  type ViewPresetId,
  type ViewPresets,
  viewPresets,
} from '@tatva/design';
import { Icon } from '@tatva/icons/web';
import { Component, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { HONESTY_LABELS } from '../honesty';
import type { LinkedCamera, View3DPreset } from '../View3D';
import { View3D } from '../View3DLazy';
import { type PresetChoice, View3DPresets } from '../View3DPresets';
import { OPTIONS_COPY as C, fill } from './copy';
import type { StoredOption } from './options-state';
import styles from './options.module.css';

/** BF-102 (D-BF-1020): side by side from 768 px (48rem); below it, one view and a toggle. */
export const COMPARE_3D_WIDE_QUERY = '(min-width: 48rem)';

function readWide(): boolean {
  try {
    return typeof window !== 'undefined' && !!window.matchMedia
      ? window.matchMedia(COMPARE_3D_WIDE_QUERY).matches
      : true;
  } catch {
    return true;
  }
}

export function useWide(): boolean {
  const [wide, setWide] = useState(readWide);
  useEffect(() => {
    const update = () => setWide(readWide());
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  return wide;
}

/** One option's 3D input: its ground floor, presets and labels (null: it cannot be shown). */
interface Side {
  option: StoredOption;
  letter: string;
  strength: string;
  plan: PlanScene;
  presets: ViewPresets;
  floorName: string;
  multi: boolean;
}

function sideOf(
  option: StoredOption,
  strength: string,
  units: PlanDisplayUnits,
  requirements: HomeRequirements | null,
): Side | null {
  try {
    const level = defaultLevel(option.scene);
    const plan = focusLevel(option.scene, level.id);
    const presets = viewPresets(
      plan,
      analysePlan(plan),
      requirements?.facing ?? option.scene.facing ?? null,
      simpleUnits(units),
    );
    return {
      option,
      letter: option.key,
      strength,
      plan,
      presets,
      floorName: level.name,
      multi: option.scene.levels.length > 1,
    };
  } catch {
    return null;
  }
}

/** The preset chosen, as this option's own camera (an option without it keeps its view). */
function cameraOf(side: Side, choice: PresetChoice | null): View3DPreset | null {
  if (!choice) return null;
  const p = side.presets;
  const r =
    choice.id === 'bedroom' && choice.roomId
      ? (p.bedrooms.find((b) => b.roomId === choice.roomId) ?? p.bedroom)
      : p[choice.id];
  return 'camera' in r
    ? { camera: r.camera, key: choice.key, walkNote: choice.id === 'walk' }
    : null;
}

/** A build that throws shows the plain message; the other side keeps working. */
class SideBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? <Failed /> : this.props.children;
  }
}

function Failed() {
  return (
    <p className={styles.view3dFailed} role="status">
      {C['compare3d.failed']}
    </p>
  );
}

/**
 * BF-102: two options in 3D, from the compare view. At 768 px and wider the two sit side by side;
 * turning or zooming one turns the other the same way (the same turn and tilt, each fitting its
 * own plan; D-BF-1022), and a preset applies to both. Walking is not shared (D-BF-1021). Below
 * 768 px one view shows one option at a time, with a toggle that keeps the turn, tilt and preset.
 * Room selection is off (D-BF-1023). Only these two scenes are built; leaving disposes both. When
 * the browser will not give a second 3D view, the toggle is used instead. Nothing is saved or
 * chosen until "Choose".
 */
export function Compare3D({
  pair,
  strengths,
  units,
  requirements,
  onBack,
  onChoose,
}: {
  pair: readonly [StoredOption, StoredOption];
  /** Each option's one-line strength from BF-050's cards (`optionStrengths`). */
  strengths: readonly [string, string];
  units: PlanDisplayUnits;
  requirements: HomeRequirements | null;
  onBack: () => void;
  onChoose: (o: StoredOption) => void;
}) {
  const wideScreen = useWide();
  const [oneAtATime, setOneAtATime] = useState(false);
  const wide = wideScreen && !oneAtATime;
  const [choice, setChoice] = useState<PresetChoice | null>({ id: 'above', key: 1 });
  const [linked, setLinked] = useState<LinkedCamera | null>(null);
  const [at, setAt] = useState<0 | 1>(0);
  const [refused, setRefused] = useState<readonly [boolean, boolean]>([false, false]);
  const headRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => headRef.current?.focus(), []);

  const [a, b] = pair;
  const sides = useMemo(
    () =>
      [
        sideOf(a, strengths[0], units, requirements),
        sideOf(b, strengths[1], units, requirements),
      ] as const,
    [a, b, strengths, units, requirements],
  );

  const pick = (id: ViewPresetId, roomId?: string) => {
    // A preset starts both views afresh: the shared turn is dropped until the next turn.
    setLinked(null);
    setChoice((p) => ({ id, ...(roomId ? { roomId } : {}), key: (p?.key ?? 0) + 1 }));
  };

  const view = (i: 0 | 1, loadingText?: string | null) => {
    const side = sides[i];
    if (!side) return <Failed />;
    if (refused[i]) return <Failed />;
    return (
      <SideBoundary key={side.option.key}>
        <View3D
          key={side.option.key}
          plan={side.plan}
          mode="orbit"
          preset={cameraOf(side, choice)}
          labels={side.presets.labels}
          camera={linked}
          onCameraChange={setLinked}
          ariaLabel={fill(C['compare3d.aria'], { letter: side.letter })}
          testName={side.letter}
          {...(loadingText !== undefined ? { loadingText } : {})}
          onFail={() => {
            if (wide) setOneAtATime(true);
            else setRefused((r) => (i === 0 ? [true, r[1]] : [r[0], true]));
          }}
        />
      </SideBoundary>
    );
  };

  const head = (side: Side | null, i: 0 | 1) => {
    const letter = side?.letter ?? pair[i].key;
    return (
      <div className={styles.view3dHead}>
        <h3 className={styles.cardTitle}>{fill(C['compare3d.side'], { letter })}</h3>
        <p className={styles.small}>{strengths[i]}</p>
        {side ? <View3DPresets presets={side.presets} active={choice} onPreset={pick} /> : null}
        {side?.multi ? (
          <p className={styles.small}>
            {fill(C['compare3d.floor_only'], { floor: side.floorName })}
          </p>
        ) : null}
      </div>
    );
  };

  return (
    <section
      className={styles.compare}
      aria-labelledby="compare3d-title"
      data-testid="compare-3d"
      onKeyDown={(e) => {
        if (e.key === 'Escape') onBack();
      }}
    >
      <div className={styles.spread}>
        <h2 id="compare3d-title" ref={headRef} tabIndex={-1} className={styles.title}>
          {C['compare3d.open']}
        </h2>
        <button type="button" className={`${styles.btn} ${styles.btnGhost}`} onClick={onBack}>
          <Icon name="back" size={16} />
          {C['compare3d.back']}
        </button>
      </div>
      {oneAtATime ? (
        <p className={styles.small} role="status">
          {C['compare3d.one_at_a_time']}
        </p>
      ) : null}
      {wide ? (
        <ul className={styles.view3dPair} data-layout="side-by-side">
          {([0, 1] as const).map((i) => (
            <li key={pair[i].key} className={styles.view3dItem}>
              {head(sides[i], i)}
              <div className={styles.view3dBox} data-testid={`compare3d-${pair[i].key}`}>
                {view(i, i === 0 ? C['compare3d.building'] : null)}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <div className={styles.view3dItem} data-layout="toggle">
          <div className={styles.toggle} role="group" aria-label={C['compare3d.toggle_aria']}>
            {([0, 1] as const).map((i) => (
              <button
                key={pair[i].key}
                type="button"
                className={`${styles.btn} ${at === i ? styles.btnPrimary : ''}`}
                aria-pressed={at === i}
                onClick={() => setAt(i)}
              >
                {fill(C['compare3d.side'], { letter: pair[i].key })}
              </button>
            ))}
          </div>
          {head(sides[at], at)}
          <div className={styles.view3dBox} data-testid={`compare3d-${pair[at].key}`}>
            {view(at)}
          </div>
        </div>
      )}
      <div className={styles.view3dChoose}>
        {pair.map((o) => (
          <button key={o.key} type="button" className={styles.btn} onClick={() => onChoose(o)}>
            {fill(C['compare3d.choose'], { letter: o.key })}
          </button>
        ))}
      </div>
      <p className={styles.honest}>{HONESTY_LABELS.layout}</p>
    </section>
  );
}
