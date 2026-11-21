'use client';

import type { BudgetBand } from '@tatva/contracts';
import {
  BAND_COPY,
  BUDGET_CHOICE_BAND,
  BUDGET_CHOICE_LABEL,
  boqCsv,
  type EstimateLine,
  ESTIMATE_COPY,
  type EstimateView as EstimateViewData,
  type TradeGroup,
  type ViewBands,
} from '@tatva/design';
import { createContext, useContext, useId, useState } from 'react';
import type { QuotesState } from '@/lib/plan-quotes';
import { printBoq } from './boq-print';
import { download, safeFileName } from './format';
import { QuotesReceived } from './QuotesReceived';
import styles from './studio.module.css';

/**
 * BF-130 (D-BF-1304, REVIEW): "What it takes to build your home", the honest estimate view of the
 * simple workspace. It shows only what `estimateView` gives: quantities by trade (building work and
 * interior work apart), facts about the home, the budget choice as an assumption, and what the
 * four kinds of figure mean. No money appears here: no rate, total, amount or currency (SD-12 B:
 * homeowners see no rupee figure until approved rate data exists; BF-131 adds it).
 *
 * Laptop: tables with headers, inside the dialog over the plan. Phone (`phone`): the dialog is a
 * full-height sheet and every table is a list. Tokens only (studio.module.css).
 *
 * BF-131 (D-BF-1310 to D-BF-1313, REVIEW): when `bands` is ready (a published rate card and the
 * member display switched on at the server), each trade line also shows its indicative range with
 * the card's source, city and date, or "No rate yet. Ask for quotes."; facts never get one.
 * There is no total of any kind; EC-016 says once how many lines have no rate yet (D-EC-1602) and
 * adds "Quotations received" as a section of its own (D-EC-1603), never mixed into the bands. Every rupee string comes from `viewBands` (a published card), so
 * this file writes no figure itself. With `bands` off the view is BF-130's, unchanged.
 */

const Bands = createContext<ViewBands>({ state: 'off' });

/** A trade line's range (or the not-covered line); nothing for facts or while bands are off. */
function Band({ line }: { line: EstimateLine }) {
  const bands = useContext(Bands);
  if (bands.state !== 'ready') return null;
  const band = bands.bands[line.id];
  if (!band) {
    return bands.not_covered.has(line.id) ? (
      <span className={styles.estimateBand} data-testid="estimate-no-rate">
        {BAND_COPY.not_covered}
      </span>
    ) : null;
  }
  return (
    <span className={styles.estimateBand} data-testid="estimate-band">
      <span className={styles.srOnly}>{`${BAND_COPY.label} ${band.spoken}`}</span>
      <span aria-hidden="true">
        {`${BAND_COPY.label}: `}
        <span className={styles.estimateBandRange}>{band.range}</span>
        {`. ${band.source}`}
      </span>
      {band.budget_line ? <span className={styles.caption}>{band.budget_line}</span> : null}
      {band.measure_line ? <span className={styles.boqCaution}>{band.measure_line}</span> : null}
    </span>
  );
}

type Choice = keyof typeof BUDGET_CHOICE_BAND;
const CHOICES = Object.keys(BUDGET_CHOICE_BAND) as Choice[];

function Quantity({ line }: { line: EstimateLine }) {
  return (
    <span className={styles.estimateQty}>
      <span>{line.quantity_text}</span> <span>{line.unit_label}</span>
    </span>
  );
}

function Caution({ line }: { line: EstimateLine }) {
  return line.caution ? <span className={styles.boqCaution}>{ESTIMATE_COPY.caution}</span> : null;
}

function LinesTable({ caption, lines }: { caption: string; lines: EstimateLine[] }) {
  return (
    <table className={styles.table}>
      <caption className={styles.srOnly}>{caption}</caption>
      <thead>
        <tr>
          <th scope="col">Where</th>
          <th scope="col">Item</th>
          <th scope="col">Quantity</th>
          <th scope="col">Kind of figure</th>
        </tr>
      </thead>
      <tbody>
        {lines.map((l) => (
          <tr key={l.id}>
            <td>
              {l.where}
              {l.level ? <span className={styles.qtyDefinition}>{l.level}</span> : null}
            </td>
            <td>
              {l.item}
              <Caution line={l} />
              <Band line={l} />
            </td>
            <td className={styles.num}>
              <Quantity line={l} />
            </td>
            <td>
              <span className={styles.badge}>{l.label}</span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function LinesList({ caption, lines }: { caption: string; lines: EstimateLine[] }) {
  return (
    <ul className={styles.estimateList} aria-label={caption}>
      {lines.map((l) => (
        <li key={l.id} className={styles.estimateItem}>
          <span className={styles.estimateItemHead}>
            <span>{l.item}</span>
            <Quantity line={l} />
          </span>
          <span className={styles.caption}>{l.level ? `${l.where}, ${l.level}` : l.where}</span>
          <span className={styles.badge}>{l.label}</span>
          <Caution line={l} />
          <Band line={l} />
        </li>
      ))}
    </ul>
  );
}

export function EstimateView({
  view,
  title,
  phone = false,
  onBudget,
  onSmaller,
  bands = { state: 'off' },
  quotes,
  onQuotesRetry,
}: {
  /** EC-016: the quotations linked to this design; the section is left out when not given. */
  quotes?: QuotesState;
  onQuotesRetry?: () => void;
  view: EstimateViewData;
  /** BF-131: the rate card bands (`viewBands`); off keeps the BF-130 view exactly. */
  bands?: ViewBands;
  /** The plan's name, for the downloaded file's name. */
  title: string;
  phone?: boolean;
  /** "Change": the person picks one of the three choices (stored on the existing enum). */
  onBudget: (band: BudgetBand, label: string) => void;
  /** "See a smaller design": BF-051's regenerate with the more affordable preference. */
  onSmaller?: () => void;
}) {
  const [changing, setChanging] = useState(false);
  const [fileError, setFileError] = useState(false);
  const name = useId();
  const Lines = phone ? LinesList : LinesTable;

  const trades = (heading: string, groups: TradeGroup[], empty: string | null) => (
    <section className={styles.estimateSection} aria-labelledby={`${name}-${heading}`}>
      <h3 id={`${name}-${heading}`} className={styles.h3}>
        {heading}
      </h3>
      {groups.length === 0 && empty ? <p className={styles.muted}>{empty}</p> : null}
      {groups.map((g) => (
        <section key={g.category} aria-label={g.title} className={styles.estimateTrade}>
          <h4 className={styles.boqRoomName}>{g.title}</h4>
          <Lines caption={g.title} lines={g.lines} />
        </section>
      ))}
    </section>
  );

  const csv = () => {
    try {
      download(`${safeFileName(title)}-quantities.csv`, 'text/csv;charset=utf-8', boqCsv(view.boq));
      setFileError(false);
    } catch {
      setFileError(true);
    }
  };
  const sheet = () => {
    try {
      setFileError(!printBoq(view.boq));
    } catch {
      setFileError(true);
    }
  };

  return (
    <Bands.Provider value={bands}>
      <div className={styles.estimate} data-testid="estimate-view">
        {bands.state === 'ready' ? (
          <div className={styles.checksScreening} role="note" data-testid="estimate-bands-note">
            <p>{bands.under_line}</p>
            {bands.stale_line ? <p data-testid="estimate-stale">{bands.stale_line}</p> : null}
            {bands.no_rate_line ? (
              <p data-testid="estimate-no-rate-count">{bands.no_rate_line}</p>
            ) : null}
            <p>{BAND_COPY.professional_link}</p>
          </div>
        ) : (
          <p className={styles.checksScreening} role="note" data-testid="estimate-rupee-line">
            {ESTIMATE_COPY.rupee_line}
          </p>
        )}
        {bands.state === 'error' ? (
          <p className={styles.muted} role="status" data-testid="estimate-bands-error">
            {bands.line}
          </p>
        ) : null}
        <div className={styles.estimateBudget} data-testid="estimate-budget">
          <p>{view.budget.line}</p>
          <button
            type="button"
            className={styles.btn}
            aria-expanded={changing}
            onClick={() => setChanging((c) => !c)}
          >
            {ESTIMATE_COPY.budget_change}
          </button>
          {changing ? (
            <fieldset className={styles.boqUnits}>
              <legend className={styles.caption}>{ESTIMATE_COPY.budget_prefix}</legend>
              {CHOICES.map((c) => (
                <label key={c} className={styles.boqRadio}>
                  <input
                    type="radio"
                    name={`${name}-budget`}
                    value={c}
                    checked={view.budget.choice === c}
                    onChange={() => {
                      onBudget(BUDGET_CHOICE_BAND[c], BUDGET_CHOICE_LABEL[c]);
                      setChanging(false);
                    }}
                  />
                  {BUDGET_CHOICE_LABEL[c]}
                </label>
              ))}
            </fieldset>
          ) : null}
        </div>
        {view.empty ? (
          <p className={styles.muted} role="status">
            {ESTIMATE_COPY.empty}
          </p>
        ) : (
          <>
            {trades(ESTIMATE_COPY.building, view.building, null)}
            {trades(ESTIMATE_COPY.interior, view.interior, ESTIMATE_COPY.interior_empty)}
            <section className={styles.estimateSection} aria-labelledby={`${name}-about`}>
              <h3 id={`${name}-about`} className={styles.h3}>
                {ESTIMATE_COPY.about}
              </h3>
              {view.about.length ? (
                <Lines caption={ESTIMATE_COPY.about} lines={view.about} />
              ) : null}
              {view.unmeasured.length ? (
                <>
                  <h4 className={styles.boqRoomName}>{ESTIMATE_COPY.unmeasured}</h4>
                  <ul className={styles.list}>
                    {view.unmeasured.map((u) => (
                      <li key={u.room} className={styles.muted}>
                        {`${u.room}: ${u.reason}`}
                      </li>
                    ))}
                  </ul>
                </>
              ) : null}
              {view.notes.length ? (
                <ul className={styles.list}>
                  {view.notes.map((n) => (
                    <li key={n} className={styles.caption}>
                      {n}
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>
          </>
        )}
        <section className={styles.estimateSection} aria-labelledby={`${name}-words`}>
          <h3 id={`${name}-words`} className={styles.h3}>
            {ESTIMATE_COPY.words}
          </h3>
          <dl className={styles.estimateWords}>
            {view.labels.map((l) => {
              // BF-131: with a published card on screen, the indicative label is available now.
              const now = l.available || (l.kind === 'indicative' && bands.state === 'ready');
              return (
                <div key={l.kind} data-available={now ? 'true' : 'false'}>
                  <dt>{`${l.name}:`}</dt>
                  <dd>
                    {` ${now && !l.available ? BAND_COPY.label_meaning : l.meaning} `}
                    <span className={now ? styles.badgeOk : styles.badge}>
                      {now && !l.available ? BAND_COPY.available_now : l.availability}
                    </span>
                  </dd>
                </div>
              );
            })}
          </dl>
        </section>
        {quotes ? <QuotesReceived quotes={quotes} onRetry={onQuotesRetry} /> : null}
        <div className={styles.row}>
          {view.empty ? null : (
            <>
              <button type="button" className={styles.btn} onClick={csv}>
                {ESTIMATE_COPY.download}
              </button>
              <button type="button" className={styles.btnGhost} onClick={sheet}>
                {ESTIMATE_COPY.download_sheet}
              </button>
            </>
          )}
          {onSmaller && !view.empty ? (
            <button type="button" className={styles.btnGhost} onClick={onSmaller}>
              {ESTIMATE_COPY.smaller}
            </button>
          ) : null}
        </div>
        {fileError ? (
          <p className={styles.boqCaution} role="alert">
            {ESTIMATE_COPY.download_failed}
          </p>
        ) : null}
      </div>
    </Bands.Provider>
  );
}
