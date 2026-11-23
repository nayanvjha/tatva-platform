'use client';

/*
 * Context panel (02-SCREEN-SPECS 4.2): "Your room" (the room reading, ARD 05) above the tabs
 * Versions and Details. Chat (flag `ai_workspace_chat`)
 * is added by P10 and is not rendered here. Details shows the selection's name and kind and the
 * plain maturity words; "Why this design" waits for P06 to send `why`, so it is not shown.
 */

import type { RedesignVersion } from '@tatva/contracts';
import { useId, useState, type ReactNode } from 'react';
import { Tabs, tabId, tabPanelId } from '@/components/ui/Tabs';
import { VersionList, type VersionActions } from './VersionList';
import { t } from './workspace-copy';
import styles from './workspace.module.css';

export interface SelectionDetails {
  name: string;
  kind: string;
  ai: boolean;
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
}) {
  const prefix = useId();
  const [tab, setTab] = useState<'versions' | 'details'>('versions');
  return (
    <div>
      {reading}
      <Tabs
        label={t('ws.shell.context')}
        idPrefix={prefix}
        value={tab}
        onChange={setTab}
        tabs={[
          { key: 'versions', label: t('ws.versions.title') },
          { key: 'details', label: detailsLabel },
        ]}
      />
      <div
        role="tabpanel"
        id={tabPanelId(prefix, tab)}
        aria-labelledby={tabId(prefix, tab)}
        className={styles.section}
      >
        {tab === 'versions' ? (
          <VersionList
            versions={versions}
            currentId={currentId}
            picked={picked}
            busy={busy}
            readOnly={readOnly}
            actions={actions}
          />
        ) : details ? (
          <div className={styles.dialogFields}>
            <p className={styles.label}>{details.name}</p>
            <p className={styles.meta}>{details.kind}</p>
            {details.ai ? <p className={styles.help}>{t('ws.level.ai_image_help')}</p> : null}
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
