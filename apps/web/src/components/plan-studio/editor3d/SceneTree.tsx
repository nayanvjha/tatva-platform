'use client';

import type { SelectionItem, SelectionSet } from '@tatva/design';
import { useId, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import studio from '../studio.module.css';
import styles from './editor3d.module.css';
import {
  defaultExpanded,
  rowSelected,
  type SceneNode,
  TREE_COPY,
  treeKey,
  visibleRows,
} from './scene-tree';

/**
 * AHS-P05.2 (doc 23 section 4.3): the 3D editor's scene hierarchy (Professional). A WAI-ARIA tree:
 * one tab stop, arrow keys move and open, Enter selects (Shift and Enter adds), H hides a piece in
 * the view, L locks it. A search box filters the rows. The selection is the editor's one
 * selection, so a row picked here is the thing selected in 3D and in 2D.
 *
 * The rows hold no buttons (a tree row may not contain controls); hide and lock for the focused
 * piece are the two buttons under the tree and the H and L keys. Hiding is a view choice only:
 * the plan and its checks keep the piece. Lock is a plan change (`set_furniture_lock`) and is
 * offered only to a person who may edit.
 */
export function SceneTree({
  tree,
  selection,
  onSelect,
  hidden,
  onToggleHidden,
  locked,
  onToggleLock,
  onOpenLevel,
}: {
  tree: readonly SceneNode[];
  selection: SelectionSet;
  onSelect: (items: SelectionItem[], add: boolean) => void;
  hidden: ReadonlySet<string>;
  onToggleHidden: (pieceId: string) => void;
  /** The pieces locked in the plan. */
  locked: ReadonlySet<string>;
  /** Absent for a viewer or commenter: no lock is offered. */
  onToggleLock?: (pieceId: string) => void;
  /** Another floor's row opens that floor. */
  onOpenLevel?: (levelId: string) => void;
}) {
  const ids = useId();
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(() => defaultExpanded(tree));
  const rows = useMemo(() => visibleRows(tree, expanded, query), [tree, expanded, query]);
  const selectedKey = rows.find((r) => rowSelected(r.node, selection))?.node.key ?? null;
  const [focusChoice, setFocus] = useState<string | null>(null);
  const focus = rows.some((r) => r.node.key === focusChoice)
    ? focusChoice
    : (selectedKey ?? rows[0]?.node.key ?? null);
  const focused = rows.find((r) => r.node.key === focus)?.node ?? null;
  const rowRefs = useRef(new Map<string, HTMLLIElement>());

  const moveTo = (key: string) => {
    setFocus(key);
    rowRefs.current.get(key)?.focus();
  };
  const toggle = (key: string, open: boolean) =>
    setExpanded((s) => {
      const next = new Set(s);
      if (open) next.add(key);
      else next.delete(key);
      return next;
    });
  const activate = (n: SceneNode, add: boolean) => {
    setFocus(n.key);
    if (n.item) onSelect([n.item], add);
    else if (n.kind === 'level' && n.levelId && !n.children.length) onOpenLevel?.(n.levelId);
    else if (n.children.length) toggle(n.key, !expanded.has(n.key));
  };
  const onKey = (e: KeyboardEvent<HTMLUListElement>) => {
    const a = treeKey(rows, focus, e.key, e.shiftKey);
    if (!a) return;
    e.preventDefault();
    const node = rows.find((r) => r.node.key === a.key)?.node;
    if (a.type === 'focus') moveTo(a.key);
    if (a.type === 'expand') toggle(a.key, true);
    if (a.type === 'collapse') toggle(a.key, false);
    if (a.type === 'activate' && node) activate(node, a.add);
    if (a.type === 'hide' && node?.pieceId) onToggleHidden(node.pieceId);
    if (a.type === 'lock' && node?.pieceId) onToggleLock?.(node.pieceId);
  };
  const onRowClick = (n: SceneNode) => (e: MouseEvent) => {
    e.stopPropagation();
    activate(n, e.shiftKey || e.ctrlKey || e.metaKey);
  };

  const piece = focused?.kind === 'furniture' ? focused.pieceId : null;

  return (
    <div className={styles.tree} data-testid="scene-tree">
      <label className={styles.treeSearch}>
        <span>{TREE_COPY.search}</span>
        <input
          type="search"
          className={studio.input}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-controls={`${ids}-tree`}
        />
      </label>
      <p id={`${ids}-help`} className={styles.treeHelp}>
        {TREE_COPY.rowHelp}
      </p>
      {rows.length ? (
        <ul
          id={`${ids}-tree`}
          role="tree"
          aria-label={TREE_COPY.label}
          aria-describedby={`${ids}-help`}
          aria-multiselectable="true"
          className={styles.treeList}
          onKeyDown={onKey}
        >
          {rows.map((r) => {
            const n = r.node;
            const sel = rowSelected(n, selection);
            const isHidden = !!n.pieceId && n.kind === 'furniture' && hidden.has(n.pieceId);
            const isLocked = !!n.pieceId && n.kind === 'furniture' && locked.has(n.pieceId);
            const states = [
              sel ? TREE_COPY.selected : null,
              isHidden ? TREE_COPY.hidden : null,
              isLocked ? TREE_COPY.locked : null,
            ].filter(Boolean);
            return (
              <li
                key={n.key}
                ref={(el) => {
                  if (el) rowRefs.current.set(n.key, el);
                  else rowRefs.current.delete(n.key);
                }}
                role="treeitem"
                aria-level={r.level}
                aria-expanded={r.expanded === null ? undefined : r.expanded}
                aria-selected={n.item ? sel : undefined}
                tabIndex={n.key === focus ? 0 : -1}
                className={styles.treeRow}
                data-selected={sel ? 'true' : undefined}
                data-key={n.key}
                style={{ paddingInlineStart: `calc(${r.level - 1} * var(--tv-space-16))` }}
                onClick={onRowClick(n)}
                onFocus={() => setFocus(n.key)}
              >
                <span className={styles.treeTwisty} aria-hidden="true">
                  {r.expanded === null ? '' : r.expanded ? '-' : '+'}
                </span>
                <span className={styles.treeLabel}>{n.label}</span>
                {states.length ? (
                  <span className={styles.treeState}>{states.join(', ')}</span>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className={styles.empty}>{TREE_COPY.noMatch}</p>
      )}
      {piece ? (
        <div className={styles.treeActions} role="group" aria-label={focused?.label}>
          <button
            type="button"
            className={studio.btn}
            aria-pressed={hidden.has(piece)}
            onClick={() => onToggleHidden(piece)}
          >
            {hidden.has(piece) ? TREE_COPY.show : TREE_COPY.hide}
          </button>
          {onToggleLock ? (
            <button
              type="button"
              className={studio.btn}
              aria-pressed={locked.has(piece)}
              onClick={() => onToggleLock(piece)}
            >
              {locked.has(piece) ? TREE_COPY.unlock : TREE_COPY.lock}
            </button>
          ) : null}
          <p className={styles.treeHelp}>{TREE_COPY.hideHint}</p>
        </div>
      ) : null}
    </div>
  );
}

/**
 * AHS-P05.2 (doc 23 section 5.6): Simple mode's "In this room" list in place of the tree: the
 * pieces in the room selected (or in the room of the piece selected). Each is a button that
 * selects it; the selected one says "Selected".
 */
export function InThisRoom({
  room,
  selection,
  onSelect,
}: {
  room: { roomId: string; name: string; pieces: { id: string; label: string }[] } | null;
  selection: SelectionSet;
  onSelect: (items: SelectionItem[], add: boolean) => void;
}) {
  if (!room) return <p className={styles.empty}>{TREE_COPY.inRoomPick}</p>;
  return (
    <section aria-label={`${TREE_COPY.inRoom}: ${room.name}`} data-testid="in-this-room">
      <h3 className={styles.panelTitle}>{`${TREE_COPY.inRoom}: ${room.name}`}</h3>
      {room.pieces.length ? (
        <ul className={styles.roomList}>
          {room.pieces.map((p) => {
            const sel = selection.items.some(
              (x) => (x.kind === 'furniture' || x.kind === 'part') && x.id === p.id,
            );
            return (
              <li key={p.id}>
                <button
                  type="button"
                  className={studio.btn}
                  aria-pressed={sel}
                  onClick={() => onSelect([{ kind: 'furniture', id: p.id }], false)}
                >
                  {p.label}
                  {sel ? <span className={styles.treeState}>{TREE_COPY.selected}</span> : null}
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className={styles.empty}>{TREE_COPY.inRoomEmpty}</p>
      )}
    </section>
  );
}
