'use client';

/*
 * Version history (02-SCREEN-SPECS 4.8) in the Versions tab: every `RedesignVersion` of the project,
 * newest first, with its thumbnail, name (the note until P10 adds `label`), kind and Current badge.
 * Actions on the existing routes: view, restore (409 conflict reloads and says so), duplicate (opens
 * the copy), rename (the note), pick two to compare, and share or download while those flags are on.
 * ARD 06: a concept is stored as an unkept version, so each concept version says "Kept" or "Not kept".
 */

import type { RedesignVersion } from '@tatva/contracts';
import { useId, useState } from 'react';
import { fileSrc } from '@/components/wall-studio/paths';
import { t } from './workspace-copy';
import { versionKind, versionName, versionsNewestFirst } from './workspace-model';
import styles from './workspace.module.css';

export interface VersionActions {
  onView: (v: RedesignVersion) => void;
  onRestore: (v: RedesignVersion) => void;
  onDuplicate: (v: RedesignVersion) => void;
  onRename: (v: RedesignVersion, name: string) => Promise<boolean>;
  onPick: (v: RedesignVersion) => void;
  onShare: ((v: RedesignVersion) => void) | null;
  onExport: ((v: RedesignVersion) => void) | null;
}

export function VersionList({
  versions,
  currentId,
  picked,
  busy,
  readOnly,
  actions,
  keptOf,
}: {
  versions: readonly RedesignVersion[];
  currentId: string | null;
  picked: readonly string[];
  busy: boolean;
  /** Offline: look only. */
  readOnly: boolean;
  actions: VersionActions;
  /** ARD 06: a concept version's Kept or Not kept tag (null: no tag). */
  keptOf?: (v: RedesignVersion) => boolean | null;
}) {
  if (versions.length === 0) return <p className={styles.help}>{t('ws.versions.empty')}</p>;
  return (
    <>
      <p className={styles.help}>{t('ws.compare.pick_two')}</p>
      <ul className={styles.versions}>
        {versionsNewestFirst(versions).map((v) => (
          <VersionRow
            key={v.id}
            v={v}
            current={v.id === currentId || v.is_current}
            picked={picked.includes(v.id)}
            busy={busy}
            readOnly={readOnly}
            actions={actions}
            kept={keptOf?.(v) ?? null}
          />
        ))}
      </ul>
    </>
  );
}

function VersionRow({
  v,
  current,
  picked,
  busy,
  readOnly,
  actions,
  kept,
}: {
  v: RedesignVersion;
  current: boolean;
  picked: boolean;
  busy: boolean;
  readOnly: boolean;
  actions: VersionActions;
  kept: boolean | null;
}) {
  const id = useId();
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(v.note ?? '');
  const [saving, setSaving] = useState(false);
  const title = versionName(v);
  return (
    <li className={styles.version} data-picked={picked || undefined} data-version={v.id}>
      <button
        type="button"
        className={styles.linkButton}
        aria-label={title}
        onClick={() => actions.onView(v)}
      >
        {/* A private image through the API; never next/image. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className={styles.versionThumb} src={fileSrc(v.file_id, 'thumb')} alt="" />
      </button>
      <div className={styles.versionBody}>
        <p className={styles.label}>{title}</p>
        <p className={styles.row}>
          <span className={styles.meta}>{versionKind(v)}</span>
          {current ? (
            <span className={`${styles.badge} ${styles.badgeCurrent}`}>
              {t('ws.versions.current')}
            </span>
          ) : null}
          {kept !== null ? (
            <span className={styles.badge} data-kept={kept}>
              {kept ? t('ws.canvas.kept') : t('ws.canvas.not_kept')}
            </span>
          ) : null}
        </p>
        {renaming ? (
          <form
            className={styles.dialogFields}
            onSubmit={(e) => {
              e.preventDefault();
              setSaving(true);
              void actions.onRename(v, name.trim()).then((ok) => {
                setSaving(false);
                if (ok) setRenaming(false);
              });
            }}
          >
            <label htmlFor={`${id}-name`} className={styles.meta}>
              {t('ws.versions.rename_label')}
            </label>
            <input
              id={`${id}-name`}
              className={styles.input}
              value={name}
              maxLength={80}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.stopPropagation();
                  setRenaming(false);
                }
              }}
            />
            <div className={styles.versionActions}>
              <button
                type="submit"
                className={styles.linkButton}
                disabled={saving || /[<>]/.test(name)}
              >
                {t('ws.versions.rename')}
              </button>
            </div>
          </form>
        ) : null}
        <div className={styles.versionActions}>
          {!current ? (
            <button
              type="button"
              className={styles.linkButton}
              disabled={busy || readOnly}
              onClick={() => actions.onRestore(v)}
            >
              {t('ws.versions.restore')}
            </button>
          ) : null}
          <button
            type="button"
            className={styles.linkButton}
            disabled={busy || readOnly}
            onClick={() => actions.onDuplicate(v)}
          >
            {t('ws.versions.duplicate')}
          </button>
          {!renaming ? (
            <button
              type="button"
              className={styles.linkButton}
              disabled={readOnly}
              onClick={() => setRenaming(true)}
            >
              {t('ws.versions.rename')}
            </button>
          ) : null}
          <button
            type="button"
            className={styles.linkButton}
            aria-pressed={picked}
            onClick={() => actions.onPick(v)}
          >
            {t('ws.versions.compare')}
          </button>
          {actions.onShare && v.kind !== 'original' ? (
            <button
              type="button"
              className={styles.linkButton}
              disabled={readOnly}
              onClick={() => actions.onShare?.(v)}
            >
              {t('ws.canvas.share')}
            </button>
          ) : null}
          {actions.onExport && v.made_with_ai ? (
            <button
              type="button"
              className={styles.linkButton}
              disabled={readOnly}
              onClick={() => actions.onExport?.(v)}
            >
              {t('ws.canvas.export')}
            </button>
          ) : null}
        </div>
      </div>
    </li>
  );
}
