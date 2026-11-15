'use client';

import type { PlanScene } from '@tatva/contracts';
import {
  buildableEnvelope,
  FACING_NORTH_BEARING,
  type PlanCommand,
  resolveSiteRules,
  ruleSetsInUse,
  SCREENING_NOTE,
  siteFacing,
  siteFromPlot,
} from '@tatva/design';
import { useState } from 'react';
import { area, type Units } from './format';
import { Modal } from './Modal';
import { SiteSetup, type SiteSetupResult } from './SiteSetup';
import styles from './studio.module.css';

/** The commands that apply a finished plot setup to a plan (one undo step). */
export function siteSetupCommands(plan: PlanScene, r: SiteSetupResult): PlanCommand[] {
  const out: PlanCommand[] = [{ type: 'set_site', site: r.site }];
  const same =
    (plan.north === null && r.north === null) ||
    (plan.north !== null &&
      r.north !== null &&
      plan.north.bearing_deg === r.north.bearing_deg &&
      plan.north.source === r.north.source);
  if (!same) out.push({ type: 'set_north', north: r.north });
  return out;
}

/**
 * The inspector's "Plot and site" section (DS-018): open the setup screen, convert a PS-1 plot
 * rectangle, show the Site layer, and, for an old plan with a facing but no north, offer to set
 * north from that facing (only when the person presses it).
 */
export function SitePanel({
  plan,
  units,
  run,
  showSite,
  onShowSite,
}: {
  plan: PlanScene;
  units: Units;
  run: (c: PlanCommand | PlanCommand[]) => void;
  showSite: boolean;
  onShowSite: (on: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const site = plan.site ?? null;
  const initial: SiteSetupResult | null = site
    ? { site, north: plan.north }
    : plan.plot
      ? { site: siteFromPlot(plan)!, north: plan.north }
      : null;
  const env = site ? buildableEnvelope(site, resolveSiteRules(site)) : null;
  const facing = siteFacing(plan);
  return (
    <section className={styles.field} aria-label="Plot and site">
      <h3 className={styles.h3}>Plot and site</h3>
      {/* BF-121: the same rule set lines as the checks list, read-only. */}
      {ruleSetsInUse(plan, null, { today: new Date().toISOString().slice(0, 10) }).map((r) => (
        <p key={r.key} className={styles.caption} data-testid="site-rule-set-line">
          {r.line}
        </p>
      ))}
      {site && env ? (
        <>
          <p className={styles.caption}>
            {`${site.plot.length} corners, ${site.road_edges.length} road${site.road_edges.length === 1 ? '' : 's'}. ${resolveSiteRules(site).title}.`}
          </p>
          <p className={styles.caption}>
            {env.ok ? `Buildable area after setbacks: ${area(env.area_mm2, units)}.` : env.reason}
          </p>
          <p className={styles.caption}>
            {facing.facing
              ? `The entrance edge faces ${facing.label}.`
              : `Facing not known: ${facing.reason}`}
          </p>
          <p className={styles.notice}>{SCREENING_NOTE}</p>
        </>
      ) : (
        <p className={styles.caption}>
          {plan.plot
            ? 'Your plot is a plain rectangle. Set it up as a site to add roads, setbacks and limits.'
            : 'No plot shape, roads or rules yet.'}
        </p>
      )}
      <div className={styles.row}>
        <button type="button" className={styles.btn} onClick={() => setOpen(true)}>
          {site ? 'Edit plot and rules' : plan.plot ? 'Convert to a site' : 'Set up the plot'}
        </button>
        {site ? (
          <button
            type="button"
            className={styles.btnGhost}
            onClick={() => run({ type: 'clear_site' })}
          >
            Remove the site
          </button>
        ) : null}
      </div>
      {site && plan.facing && !plan.north ? (
        <button
          type="button"
          className={styles.btnGhost}
          onClick={() =>
            run({
              type: 'set_north',
              north: {
                bearing_deg: FACING_NORTH_BEARING[plan.facing!],
                source: 'user',
                note: null,
              },
            })
          }
        >
          {`Use your earlier choice (the top faces ${plan.facing}) to set north`}
        </button>
      ) : null}
      {site ? (
        <label className={styles.row}>
          <input
            type="checkbox"
            checked={showSite}
            onChange={(e) => onShowSite(e.target.checked)}
          />
          <span>Show the Site layer on the drawing</span>
        </label>
      ) : null}
      <Modal open={open} onClose={() => setOpen(false)} title="Plot setup" wide>
        <SiteSetup
          units={units}
          initial={initial}
          onCancel={() => setOpen(false)}
          onDone={(r) => {
            run(siteSetupCommands(plan, r));
            setOpen(false);
          }}
        />
      </Modal>
    </section>
  );
}
