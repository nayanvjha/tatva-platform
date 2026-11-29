'use client';

/*
 * Version history (02-SCREEN-SPECS 4.8) in the Versions tab. ARD 10: a tree of every
 * `RedesignVersion` of the project (a branch or an edit sits under the version it came from,
 * `source_version_id`), each row with its thumbnail, name (`label`, else "Version N"), kind chip
 * (Photo, AI image, AI edit, Copy), time and Current badge. Actions on the existing routes: view,
 * Compare (pick any two, A then B), Restore (the page offers Undo), Branch (a copy in this project,
 * made current), Rename inline (the label, 60 characters), Keep for a concept not kept yet, and
 * share or download while those flags are on.
 * ARD 06: a concept is stored as an unkept version, so each concept version says "Kept" or "Not kept".
 * G-12 gap (`history`, behind `studio_workspace_v2`): each row also shows the member's own words
 * the version was made from ("You asked: ...", already cut to about 80 characters by the API) and
 * the model that made it. A line is left out when the payload has nothing for it.
 */

import {
  OUTPUT_LEVEL_HINTS,
  OUTPUT_LEVEL_LABELS,
  REDESIGN_LABEL_MAX,
  type RedesignVersion,
} from '@tatva/contracts';
import { useId, useState, type ReactNode } from 'react';
import { fileSrc } from '@/components/wall-studio/paths';
import { t } from './workspace-copy';
import {
  versionKind,
  versionName,
  versionTime,
  versionTree,
  type VersionNode,
} from './workspace-model';
import styles from './workspace.module.css';

export interface VersionActions {
  onView: (v: RedesignVersion) => void;
  onRestore: (v: RedesignVersion) => void;
  /** ARD 10: a copy of the version in this project, made current. */
  onBranch: (v: RedesignVersion) => void;
  /** ARD 10: the version's name (`label`); empty clears it. */
  onRename: (v: RedesignVersion, label: string) => Promise<boolean>;
  onPick: (v: RedesignVersion) => void;
  /** ARD 06: keep a concept version that is not kept yet (null: not offered). */
  onKeep?: ((v: RedesignVersion) => void) | null;
  onShare: ((v: RedesignVersion) => void) | null;
  onExport: ((v: RedesignVersion) => void) | null;
}

interface TreeItem {
  node: VersionNode;
  children: TreeItem[];
}

/** The flat tree order (depth first) back into nested items for nested lists. */
function nest(nodes: readonly VersionNode[]): TreeItem[] {
  const roots: TreeItem[] = [];
  const stack: TreeItem[] = [];
  for (const node of nodes) {
    const item: TreeItem = { node, children: [] };
    while (stack.length > node.depth) stack.pop();
    const parent = stack[stack.length - 1];
    if (parent && node.depth > 0) parent.children.push(item);
    else roots.push(item);
    stack.push(item);
  }
  return roots;
}

export function VersionList({
  versions,
  currentId,
  picked,
  busy,
  readOnly,
  actions,
  keptOf,
  history = false,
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
  /** G-12 gap: show each version's instruction summary and model. */
  history?: boolean;
}) {
  if (versions.length === 0) return <p className={styles.help}>{t('ws.versions.empty')}</p>;
  const tree = nest(versionTree(versions));
  const [a, b] = picked.map((id) => versions.find((v) => v.id === id));
  const row = (item: TreeItem) => (
    <VersionRow
      key={item.node.version.id}
      v={item.node.version}
      depth={item.node.depth}
      current={item.node.version.id === currentId || item.node.version.is_current}
      picked={picked.includes(item.node.version.id)}
      busy={busy}
      readOnly={readOnly}
      actions={actions}
      kept={keptOf?.(item.node.version) ?? null}
      history={history}
    >
      {item.children.length > 0 ? (
        <ul className={styles.versions} data-branch="">
          {item.children.map(row)}
        </ul>
      ) : null}
    </VersionRow>
  );
  return (
    <>
      <p className={styles.help} role="status" data-compare-line="">
        {a && b
          ? t('ws.versions.compare_with', { a: versionName(a), b: versionName(b) })
          : t('ws.versions.compare_pick')}
      </p>
      <ul className={styles.versions}>{tree.map(row)}</ul>
    </>
  );
}

function VersionRow({
  v,
  depth,
  current,
  picked,
  busy,
  readOnly,
  actions,
  kept,
  history,
  children,
}: {
  v: RedesignVersion;
  depth: number;
  current: boolean;
  picked: boolean;
  busy: boolean;
  readOnly: boolean;
  actions: VersionActions;
  kept: boolean | null;
  history: boolean;
  children?: ReactNode;
}) {
  const id = useId();
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(v.label ?? '');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const title = versionName(v);
  const tooLong = name.trim().length > REDESIGN_LABEL_MAX;
  const markup = /[<>]/.test(name);
  return (
    <li data-version={v.id} data-depth={depth}>
      <div className={styles.version} data-picked={picked || undefined}>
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
          <p className={styles.label} data-version-name="">
            {title}
          </p>
          <p className={styles.row}>
            <span className={styles.badge} data-kind={v.kind}>
              {versionKind(v)}
            </span>
            <time className={styles.meta} dateTime={v.created_at}>
              {versionTime(v.created_at)}
            </time>
            {v.made_with_ai ? (
              // W1.01: a Tatva AI version is level 1, from the shared rule.
              <span className={styles.badge} data-output-level={1} title={OUTPUT_LEVEL_HINTS[1]}>
                {OUTPUT_LEVEL_LABELS[1]}
              </span>
            ) : null}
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
          {history && v.instruction_summary ? (
            <p className={styles.meta} data-version-asked="">
              {t('ws.versions.asked', { text: v.instruction_summary })}
            </p>
          ) : null}
          {history && v.model ? (
            <p className={styles.meta} data-version-model="">
              {t('ws.versions.model', { model: v.model.model_id })}
            </p>
          ) : null}
          {saved && !renaming ? (
            <p className={styles.meta} role="status">
              {t('ws.versions.renamed')}
            </p>
          ) : null}
          {renaming ? (
            <form
              className={styles.dialogFields}
              onSubmit={(e) => {
                e.preventDefault();
                if (tooLong || markup || saving) return;
                setSaving(true);
                void actions.onRename(v, name.trim()).then((ok) => {
                  setSaving(false);
                  if (ok) {
                    setRenaming(false);
                    setSaved(true);
                  }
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
                aria-invalid={tooLong || undefined}
                aria-describedby={tooLong ? `${id}-long` : undefined}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.stopPropagation();
                    setRenaming(false);
                  }
                }}
              />
              {tooLong ? (
                <p id={`${id}-long`} className={styles.error}>
                  {t('ws.versions.rename_too_long')}
                </p>
              ) : null}
              <div className={styles.versionActions}>
                <button
                  type="submit"
                  className={styles.linkButton}
                  disabled={saving || tooLong || markup}
                >
                  {t('ws.versions.rename_save')}
                </button>
                <button
                  type="button"
                  className={styles.linkButton}
                  onClick={() => {
                    setRenaming(false);
                    setName(v.label ?? '');
                  }}
                >
                  {t('ws.versions.rename_cancel')}
                </button>
              </div>
            </form>
          ) : null}
          <div className={styles.versionActions}>
            <button
              type="button"
              className={styles.linkButton}
              aria-pressed={picked}
              onClick={() => actions.onPick(v)}
            >
              {t('ws.versions.compare')}
            </button>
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
              onClick={() => actions.onBranch(v)}
            >
              {t('ws.versions.branch')}
            </button>
            {!renaming ? (
              <button
                type="button"
                className={styles.linkButton}
                disabled={readOnly}
                onClick={() => {
                  setName(v.label ?? '');
                  setSaved(false);
                  setRenaming(true);
                }}
              >
                {t('ws.versions.rename')}
              </button>
            ) : null}
            {actions.onKeep && kept === false ? (
              <button
                type="button"
                className={styles.linkButton}
                disabled={busy || readOnly}
                onClick={() => actions.onKeep?.(v)}
              >
                {t('ws.versions.keep')}
              </button>
            ) : null}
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
      </div>
      {children}
    </li>
  );
}
