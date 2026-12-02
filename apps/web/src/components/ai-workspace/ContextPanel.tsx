'use client';

/*
 * Context panel (02-SCREEN-SPECS 4.2): "Your room" (the room reading, ARD 05) above the tabs
 * Versions and Details. ARD 10: a Chat tab first when the page passes `chat` (the project's
 * `chat_state` is `on` or `not_set_up`; absent or `off` shows no tab). Details shows the selection's name and kind and the
 * plain maturity words. ARD 06: a selected concept with `why` lines shows "Why this design" above
 * the tabs: the lines, the palette chips, "Brief made from your choices" when the directions were
 * made in code, and the "Conceptual idea" chip. Nothing is shown for older runs (no `why`).
 * ARD 07: each line is grounded (`{ text, cites }`); a cite `direction.palette[i]` shows that
 * colour as a dot beside the line, named in plain words ("teak brown") for screen readers.
 */

import { colourName, type DesignOutputStatus, type RedesignVersion } from '@tatva/contracts';
import { useId, useState, type ReactNode } from 'react';
import { Tabs, tabId, tabPanelId } from '@/components/ui/Tabs';
import { DesignStatusChip } from './DesignStatusChip';
import { VersionList, type VersionActions } from './VersionList';
import { UX_COPY } from './studio-ux';
import { t } from './workspace-copy';
import { citedColours, type ConceptWhy } from './workspace-model';
import styles from './workspace.module.css';

/** The right panel's tabs; `checks` exists only in the Studio layout (AI3-14). */
export type ContextTab = 'chat' | 'versions' | 'details' | 'spec' | 'checks';

export interface SelectionDetails {
  name: string;
  kind: string;
  ai: boolean;
  /** ARD 09: a region edit ("One part changed by Tatva AI"). */
  edit?: boolean;
}

export function ContextPanel({
  versions,
  currentId,
  picked,
  busy,
  readOnly,
  actions,
  details,
  reading,
  why = null,
  designStatus = null,
  keptOf,
  editAction = null,
  chat = null,
  scene = null,
  history = false,
  spec = null,
  layout = 'classic',
  checks = null,
  inspector = null,
  tab: controlledTab,
  onTab,
}: {
  versions: readonly RedesignVersion[];
  currentId: string | null;
  picked: readonly string[];
  busy: boolean;
  readOnly: boolean;
  actions: VersionActions;
  details: SelectionDetails | null;
  /** ARD 05: "Your room" (the room reading), above the tabs. */
  reading?: ReactNode;
  /** ARD 06: "Why this design" for the selected concept (null: not shown). */
  why?: ConceptWhy | null;
  /** AI3-02: the selected concept's honest status, a chip above "Why this design" (null: none). */
  designStatus?: DesignOutputStatus | null;
  /** ARD 06: a version's Kept or Not kept tag (null: no tag). */
  keptOf?: (v: RedesignVersion) => boolean | null;
  /** ARD 09: "Change one part" on the selected version (null: not offered). */
  editAction?: ReactNode;
  /** ARD 10: the Chat tab's body (null: no Chat tab). */
  chat?: ReactNode;
  /**
   * ARD 11: "Make an approximate room" under the reading (`ApproximateRoomPanel`, which shows
   * nothing while `scene_state` is off).
   */
  scene?: ReactNode;
  /** G-12 gap: the Versions tab shows each version's instruction summary and model. */
  history?: boolean;
  /** AI3-08: the Spec tab's body (null: no Spec tab, as while the switch is off). */
  spec?: ReactNode;
  /**
   * AI3-14: `studio` is the Studio layout's right panel: the tabs Tatva AI (chat), Inspector (the
   * selection's status, reasons, edit and details), Spec and Checks. The versions and the room move
   * to the left panel, so this panel shows neither.
   */
  layout?: 'classic' | 'studio';
  /** AI3-14: the Checks tab's body (null: no Checks tab, as while its switch is off). */
  checks?: ReactNode;
  /** AI3-14: more of the Inspector for the selection (similar products). */
  inspector?: ReactNode;
  /** AI3-14: the page can open a tab (a project step or a result action); otherwise internal. */
  tab?: ContextTab;
  onTab?: (tab: ContextTab) => void;
}) {
  const prefix = useId();
  const [chosen, setChosen] = useState<ContextTab>(
    layout === 'studio' ? (chat ? 'chat' : 'details') : 'versions',
  );
  const want = controlledTab ?? chosen;
  const setTab = (next: ContextTab) => {
    setChosen(next);
    onTab?.(next);
  };
  if (layout === 'studio') {
    const tab =
      (want === 'chat' && !chat) ||
      (want === 'spec' && !spec) ||
      (want === 'checks' && !checks) ||
      want === 'versions'
        ? 'details'
        : want;
    return (
      <div data-layout="studio">
        {/* AI3-02: the honest status stays above the tabs, whichever tab is open. */}
        {designStatus ? (
          <div className={styles.section}>
            <DesignStatusChip status={designStatus} />
          </div>
        ) : null}
        <Tabs
          label={t('ws.shell.context')}
          idPrefix={prefix}
          value={tab}
          onChange={setTab}
          tabs={[
            ...(chat ? [{ key: 'chat' as const, label: UX_COPY.tabAssistant }] : []),
            { key: 'details' as const, label: UX_COPY.tabInspector },
            ...(spec ? [{ key: 'spec' as const, label: t('ws.spec.tab') }] : []),
            ...(checks ? [{ key: 'checks' as const, label: UX_COPY.tabChecks }] : []),
          ]}
        />
        <div
          role="tabpanel"
          id={tabPanelId(prefix, tab)}
          aria-labelledby={tabId(prefix, tab)}
          className={styles.section}
        >
          {tab === 'chat' ? (
            chat
          ) : tab === 'spec' ? (
            spec
          ) : tab === 'checks' ? (
            checks
          ) : (
            <>
              {why ? <WhyThisDesign why={why} /> : null}
              {editAction ? <div>{editAction}</div> : null}
              {details ? (
                <div className={styles.dialogFields}>
                  <p className={styles.label}>{details.name}</p>
                  <p className={styles.meta}>{details.kind}</p>
                  {details.ai ? (
                    <p className={styles.help}>
                      {details.edit ? t('ws.level.ai_edit_help') : t('ws.level.ai_image_help')}
                    </p>
                  ) : null}
                </div>
              ) : (
                <p className={styles.help}>{UX_COPY.inspectorEmpty}</p>
              )}
              {inspector}
            </>
          )}
        </div>
      </div>
    );
  }
  const tab =
    (want === 'chat' && !chat) || (want === 'spec' && !spec) || want === 'checks'
      ? 'versions'
      : want;
  return (
    <div>
      {reading}
      {scene}
      {designStatus ? (
        <div className={styles.section}>
          <DesignStatusChip status={designStatus} />
        </div>
      ) : null}
      {why ? <WhyThisDesign why={why} /> : null}
      {editAction ? <div className={styles.section}>{editAction}</div> : null}
      <Tabs
        label={t('ws.shell.context')}
        idPrefix={prefix}
        value={tab}
        onChange={setTab}
        tabs={[
          ...(chat ? [{ key: 'chat' as const, label: t('ws.chat.title') }] : []),
          { key: 'versions', label: t('ws.versions.title') },
          { key: 'details', label: detailsLabel },
          ...(spec ? [{ key: 'spec' as const, label: t('ws.spec.tab') }] : []),
        ]}
      />
      <div
        role="tabpanel"
        id={tabPanelId(prefix, tab)}
        aria-labelledby={tabId(prefix, tab)}
        className={styles.section}
      >
        {tab === 'chat' ? (
          chat
        ) : tab === 'spec' ? (
          spec
        ) : tab === 'versions' ? (
          <VersionList
            versions={versions}
            currentId={currentId}
            picked={picked}
            busy={busy}
            readOnly={readOnly}
            actions={actions}
            keptOf={keptOf}
            history={history}
          />
        ) : details ? (
          <div className={styles.dialogFields}>
            <p className={styles.label}>{details.name}</p>
            <p className={styles.meta}>{details.kind}</p>
            {details.ai ? (
              <p className={styles.help}>
                {details.edit ? t('ws.level.ai_edit_help') : t('ws.level.ai_image_help')}
              </p>
            ) : null}
          </div>
        ) : (
          <p className={styles.help}>{t('ws.versions.empty')}</p>
        )}
      </div>
    </div>
  );
}

/** The Details tab's name: the canvas label "Your design" (04-COPY has no separate key). */
const detailsLabel = t('ws.canvas.label');

/** ARD 06: the selected concept's reasons and colours, from the run (never written here). */
export function WhyThisDesign({ why }: { why: ConceptWhy }) {
  const headingId = useId();
  const n = why.palette.length;
  return (
    <section className={styles.section} aria-labelledby={headingId} data-why="">
      <h3 id={headingId} className={styles.label}>
        {t('ws.canvas.why')}
      </h3>
      {why.conceptual || why.fromChoices ? (
        <p className={styles.row}>
          {why.conceptual ? (
            <span className={styles.badge}>{t('ws.stays.conceptual_label')}</span>
          ) : null}
          {why.fromChoices ? (
            <span className={styles.meta}>{t('ws.canvas.why_from_choices')}</span>
          ) : null}
        </p>
      ) : null}
      <ul className={styles.whyList}>
        {why.lines.map((line, i) => {
          const dots = citedColours(line, why.palette);
          return (
            <li key={i}>
              <span className={styles.whyLine}>
                <span>{line.text}</span>
                {dots.map((hex) => (
                  <span
                    key={hex}
                    role="img"
                    aria-label={colourName(hex)}
                    className={styles.whyDot}
                    data-why-dot=""
                    style={{ backgroundColor: hex }}
                  />
                ))}
              </span>
            </li>
          );
        })}
      </ul>
      {n > 0 ? (
        <ul className={styles.palette}>
          {why.palette.map((hex, i) => (
            <li key={`${hex}-${i}`}>
              <span
                role="img"
                aria-label={t('ws.canvas.palette_chip', { n: i + 1, of: n })}
                className={styles.paletteChip}
                style={{ backgroundColor: hex }}
              />
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
