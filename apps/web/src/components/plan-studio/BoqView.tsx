'use client';

import {
  BOQ_CAUTION_TEXT,
  BOQ_CATEGORY_LABEL,
  type BoqLine,
  type BoqUnitPreference,
  type PlanScene,
  QUOTATION_UNIT_LABEL,
} from '@tatva/contracts';
import { finishSchedule, furnitureFinishRows, materialBoq, planBoq } from '@tatva/design';
import { Fragment, useId, useMemo, useState } from 'react';
import { Tabs, tabId, tabPanelId } from '@/components/ui/Tabs';
import { FinishScheduleTable, FurnitureFinishTable, MaterialBoqTable } from './FinishViews';
import { STATE_LABEL, type Units } from './format';
import styles from './studio.module.css';

/**
 * DS-056: the bill of quantities by room, worked out in the browser from the plan on screen (web
 * plans live on the device). Quantities only: no price, rate, amount or currency appears here.
 * Tokens (studio.module.css): ivory surface `--tv-color-surface`, charcoal text
 * `--tv-text-primary`, antique gold room headings `--tv-color-brand`, beige rules
 * `--tv-border-subtle`, and the warning token `--tv-color-warn` for caution lines.
 */

const isCount = (l: BoqLine) => l.unit === 'nos' || l.unit === 'point';

export function boqNumber(l: BoqLine): string {
  return isCount(l)
    ? l.quantity.toLocaleString('en-IN')
    : l.quantity.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function LineRows({
  lines,
  alt,
  open,
  onToggle,
}: {
  lines: BoqLine[];
  alt: Map<string, BoqLine>;
  open: ReadonlySet<string>;
  onToggle: (id: string) => void;
}) {
  return (
    <>
      {lines.map((l) => {
        const other = alt.get(l.id);
        const shown = open.has(l.id);
        return (
          <Fragment key={l.id}>
            <tr>
              <td>
                {l.item}
                <span className={styles.qtyDefinition}>{BOQ_CATEGORY_LABEL[l.category]}</span>
                {l.caution ? <span className={styles.boqCaution}>{BOQ_CAUTION_TEXT}</span> : null}
              </td>
              <td className={styles.num}>
                {boqNumber(l)}
                {other && !isCount(l) ? (
                  <span className={styles.qtyDefinition}>
                    {`${boqNumber(other)} ${QUOTATION_UNIT_LABEL[other.unit]}`}
                  </span>
                ) : null}
              </td>
              <td>{QUOTATION_UNIT_LABEL[l.unit]}</td>
              <td>
                <span
                  className={`${styles.badge} ${
                    l.depends_on_state === 'site_verified'
                      ? styles.badgeOk
                      : l.depends_on_state === 'estimated'
                        ? styles.badgeWarn
                        : ''
                  }`}
                >
                  {l.depends_on_state ? STATE_LABEL[l.depends_on_state] : 'Count'}
                </span>
              </td>
              <td>
                <button
                  type="button"
                  className={styles.btnGhost}
                  aria-expanded={shown}
                  aria-label={`How ${l.item} is measured`}
                  onClick={() => onToggle(l.id)}
                >
                  How
                </button>
              </td>
            </tr>
            {shown ? (
              <tr>
                <td colSpan={5} className={styles.boqFormula}>
                  {l.formula}
                </td>
              </tr>
            ) : null}
          </Fragment>
        );
      })}
    </>
  );
}

function LinesTable(props: {
  caption: string;
  lines: BoqLine[];
  alt: Map<string, BoqLine>;
  open: ReadonlySet<string>;
  onToggle: (id: string) => void;
}) {
  return (
    <table className={styles.table}>
      <caption className={styles.srOnly}>{props.caption}</caption>
      <thead>
        <tr>
          <th scope="col">Item</th>
          <th scope="col">Quantity</th>
          <th scope="col">Unit</th>
          <th scope="col">Measured from</th>
          <th scope="col">Formula</th>
        </tr>
      </thead>
      <tbody>
        <LineRows lines={props.lines} alt={props.alt} open={props.open} onToggle={props.onToggle} />
      </tbody>
    </table>
  );
}

type Group = 'room' | 'material' | 'finishes';
const GROUP_TABS: { key: Group; label: string }[] = [
  { key: 'room', label: 'By room' },
  { key: 'material', label: 'By material' },
  { key: 'finishes', label: 'Finish schedule' },
];

export function BoqView({
  doc,
  units,
  onSelectThing,
}: {
  doc: PlanScene;
  units: Units;
  /** Scenario 2 W2.08: a finish schedule row selects its room or wall on the plan. */
  onSelectThing?: (item: { kind: 'room' | 'wall'; id: string }) => void;
}) {
  const [unit, setUnit] = useState<BoqUnitPreference>(units);
  const [group, setGroup] = useState<Group>('room');
  const grouped = useMemo(() => {
    if (group === 'room') return null;
    const generated_at = new Date().toISOString();
    return group === 'material'
      ? ({ kind: 'material', boq: materialBoq(doc, { generated_at, units: unit }) } as const)
      : ({
          kind: 'finishes',
          schedule: finishSchedule(doc, { generated_at, units: unit }),
          // AHS-P05.7: the parts of modelled pieces and their finishes, from the same plan.
          furniture: furnitureFinishRows(doc),
        } as const);
  }, [doc, unit, group]);
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const name = useId();
  const { boq, alt } = useMemo(() => {
    const generated_at = new Date().toISOString();
    const main = planBoq(doc, { generated_at, units: unit });
    const other = planBoq(doc, {
      generated_at,
      units: unit === 'metric' ? 'imperial' : 'metric',
    });
    const all = [...other.rooms.flatMap((r) => r.lines), ...other.home_lines];
    return { boq: main, alt: new Map(all.map((l) => [l.id, l])) };
  }, [doc, unit]);
  const toggle = (id: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const measured = boq.rooms.filter((r) => r.status === 'measured');
  const notClosed = boq.rooms.filter((r) => r.status === 'not_closed');
  const failed = boq.rooms.filter((r) => r.status === 'failed');
  return (
    <div className={styles.boq} data-testid="boq-view">
      <p className={styles.boqNote} role="note">
        {boq.disclaimer}
      </p>
      <fieldset className={styles.boqUnits}>
        <legend className={styles.caption}>Show quantities in</legend>
        {(['metric', 'imperial'] as const).map((u) => (
          <label key={u} className={styles.boqRadio}>
            <input
              type="radio"
              name={name}
              value={u}
              checked={unit === u}
              onChange={() => setUnit(u)}
            />
            {u === 'metric' ? 'Metres' : 'Feet'}
          </label>
        ))}
      </fieldset>
      <Tabs
        label="Group the quantities"
        tabs={GROUP_TABS}
        value={group}
        onChange={setGroup}
        idPrefix={`${name}-group`}
      />
      {grouped ? (
        <div
          role="tabpanel"
          id={tabPanelId(`${name}-group`, group)}
          aria-labelledby={tabId(`${name}-group`, group)}
        >
          {grouped.kind === 'material' ? (
            <MaterialBoqTable boq={grouped.boq} />
          ) : (
            <>
              <FinishScheduleTable
                schedule={grouped.schedule}
                units={unit}
                onSelect={onSelectThing}
              />
              {grouped.furniture.length ? (
                <section aria-label="Furniture finishes">
                  <h4 className={styles.boqRoomName}>Furniture</h4>
                  <FurnitureFinishTable rows={grouped.furniture} />
                </section>
              ) : null}
            </>
          )}
        </div>
      ) : null}
      {group !== 'room' ? null : measured.length === 0 && boq.home_lines.length === 0 ? (
        <p className={styles.muted}>{boq.notes[0]}</p>
      ) : null}
      {group !== 'room'
        ? null
        : measured.map((r, i) => (
            <section key={r.room_id} aria-label={r.room_name} className={styles.boqRoom}>
              {r.level_name && r.level_name !== measured[i - 1]?.level_name ? (
                <h3 className={styles.h3}>{r.level_name}</h3>
              ) : null}
              <h4 className={styles.boqRoomName}>{r.room_name}</h4>
              <LinesTable
                caption={`Bill of quantities for ${r.room_name}`}
                lines={r.lines}
                alt={alt}
                open={open}
                onToggle={toggle}
              />
            </section>
          ))}
      {group === 'room' && notClosed.length ? (
        <section aria-label="Rooms not closed" className={styles.boqRoom}>
          <h4 className={styles.boqRoomName}>Rooms not closed</h4>
          <ul className={styles.list}>
            {notClosed.map((r) => (
              <li key={r.room_id} className={styles.muted}>
                {`${r.room_name}: ${r.reason ?? ''}`}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {group === 'room' && failed.length ? (
        <section aria-label="Could not measure" className={styles.boqRoom}>
          <h4 className={styles.boqRoomName}>Could not measure</h4>
          <ul className={styles.list}>
            {failed.map((r) => (
              <li key={r.room_id} className={styles.muted}>
                {`${r.room_name}: ${r.reason ?? ''}`}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {group === 'room' && boq.home_lines.length ? (
        <section aria-label="Whole home" className={styles.boqRoom}>
          <h4 className={styles.boqRoomName}>Whole home</h4>
          <LinesTable
            caption="Bill of quantities for the whole home"
            lines={boq.home_lines}
            alt={alt}
            open={open}
            onToggle={toggle}
          />
        </section>
      ) : null}
      {boq.notes.length ? (
        <ul className={styles.list}>
          {boq.notes.map((n) => (
            <li key={n} className={styles.caption}>
              {n}
            </li>
          ))}
        </ul>
      ) : null}
      <button type="button" className={styles.btn} disabled aria-describedby={`${name}-prices`}>
        Get prices
      </button>
      <p id={`${name}-prices`} className={styles.caption}>
        Prices need a rate source. Ask a professional for a quote.
      </p>
    </div>
  );
}
