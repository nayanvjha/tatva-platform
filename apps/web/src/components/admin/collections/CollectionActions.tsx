'use client';

import {
  AdminCollection,
  AdminCollectionDetail,
  AdminTaxonomyNode,
  SpecFieldList,
  type AdminCollectionItem,
  type SpecField,
} from '@tatva/contracts';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { ReasonDialog } from '@/components/admin/ReasonDialog';
import styles from '@/components/admin/console.module.css';
import builder from './builder.module.css';
import { Button } from '@/components/ui/Button';
import { adminRead, adminSend, writeError } from '@/lib/admin-client';

/** A write behind the reason dialog: the reason goes to the audit log (08 section 4.1). */
function useReasonWrite() {
  const router = useRouter();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (
    fn: (reason: string) => Promise<unknown>,
    reason: string,
    done: () => void,
  ) => {
    setSubmitting(true);
    setError(null);
    try {
      await fn(reason);
      done();
      router.refresh();
    } catch (err) {
      setError(collectionsError(err));
    } finally {
      setSubmitting(false);
    }
  };
  return { submitting, error, run, setError };
}

/** Plain words for the collections refusals; everything else through the console's default. */
export function collectionsError(err: unknown): string {
  const code = (err as { code?: string })?.code;
  const details = (err as { details?: Record<string, unknown> })?.details ?? {};
  switch (code) {
    case 'LICENCE_NOT_DISPLAYABLE':
      return 'This image has no licence that allows display. It cannot be added.';
    case 'COLLECTION_ITEM_NOT_PUBLISHED':
      return 'This design is not published. Publish it in the library first.';
    case 'COLLECTION_ITEM_NOT_ALLOWED':
      return 'Member posts cannot be added to collections.';
    case 'COLLECTION_ITEM_AI_LABEL':
      return 'A Tatva AI concept must be marked "Made with Tatva AI".';
    case 'COLLECTION_ITEM_EXISTS':
      return 'This design is already in the collection.';
    case 'COLLECTION_THIN':
      return `Not enough live items yet. It needs at least ${typeof details.min_live_items === 'number' ? details.min_live_items : ''}.`;
    case 'COLLECTION_STALE':
      return 'Someone else changed this first. Reload to see their changes.';
    case 'TAXONOMY_IN_USE':
      return 'Items are filed under this node. Choose a replacement to move them to.';
    default:
      return writeError(err);
  }
}

export function CreateCollection() {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState('');
  const [kind, setKind] = useState<'editorial' | 'taxonomy' | 'seasonal'>('editorial');
  const w = useReasonWrite();
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        New collection
      </Button>
      <ReasonDialog
        open={open}
        title="New collection"
        body="It starts as a draft. Nothing is public until you publish it."
        confirmLabel="Create"
        confirmLoadingLabel="Creating"
        level="R"
        submitting={w.submitting}
        error={w.error}
        confirmDisabled={title.trim().length < 3 || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)}
        onClose={() => setOpen(false)}
        onConfirm={(reason) =>
          void w.run(
            (r) =>
              adminSend(
                'POST',
                '/collections',
                { title: title.trim(), slug, kind },
                AdminCollection,
                r,
              ),
            reason,
            () => setOpen(false),
          )
        }
      >
        <label className={styles.ctl}>
          Title
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} />
        </label>
        <label className={styles.ctl}>
          Address (lower case, hyphens)
          <input value={slug} onChange={(e) => setSlug(e.target.value)} maxLength={80} />
        </label>
        <label className={styles.ctl}>
          Kind
          <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
            <option value="editorial">Editorial</option>
            <option value="taxonomy">Taxonomy page</option>
          </select>
        </label>
      </ReasonDialog>
    </>
  );
}

type Act = {
  label: string;
  loading: string;
  title: string;
  body: string;
  run: (reason: string) => Promise<unknown>;
  destructive?: boolean;
};

/** One button that asks why, then writes. */
function ReasonButton({
  act,
  variant = 'secondary',
}: {
  act: Act;
  variant?: 'secondary' | 'tertiary' | 'primary';
}) {
  const [open, setOpen] = useState(false);
  const w = useReasonWrite();
  return (
    <>
      <Button size="sm" variant={variant} onClick={() => setOpen(true)}>
        {act.label}
      </Button>
      <ReasonDialog
        open={open}
        title={act.title}
        body={act.body}
        confirmLabel={act.label}
        confirmLoadingLabel={act.loading}
        level="R"
        destructive={act.destructive}
        submitting={w.submitting}
        error={w.error}
        onClose={() => setOpen(false)}
        onConfirm={(reason) => void w.run(act.run, reason, () => setOpen(false))}
      />
    </>
  );
}

export function CollectionControls({ collection }: { collection: AdminCollection }) {
  const [at, setAt] = useState('');
  const id = collection.id;
  return (
    <div className={styles.actions}>
      {collection.status !== 'live' ? (
        <ReasonButton
          variant="primary"
          act={{
            label: 'Publish',
            loading: 'Publishing',
            title: 'Publish this collection?',
            body: 'It becomes public at once if it has enough live items.',
            run: (r) => adminSend('POST', `/collections/${id}/publish`, {}, AdminCollection, r),
          }}
        />
      ) : (
        <ReasonButton
          act={{
            label: 'Unpublish',
            loading: 'Unpublishing',
            title: 'Unpublish this collection?',
            body: 'It leaves the public site at once. Nothing is deleted.',
            destructive: true,
            run: (r) => adminSend('POST', `/collections/${id}/unpublish`, {}, AdminCollection, r),
          }}
        />
      )}
      {collection.status !== 'live' ? (
        <span className={styles.ctl}>
          <label htmlFor="schedule-at">Publish at</label>
          <input
            id="schedule-at"
            type="datetime-local"
            value={at}
            onChange={(e) => setAt(e.target.value)}
          />
          {at ? (
            <ReasonButton
              act={{
                label: 'Schedule',
                loading: 'Scheduling',
                title: 'Schedule this collection?',
                body: 'It is published automatically at the time you chose.',
                run: (r) =>
                  adminSend(
                    'PATCH',
                    `/collections/${id}`,
                    {
                      status: 'scheduled',
                      published_at: new Date(at).toISOString(),
                      expected_updated_at: collection.updated_at,
                    },
                    AdminCollection,
                    r,
                  ),
              }}
            />
          ) : null}
        </span>
      ) : null}
    </div>
  );
}

/** The order with the item at `from` moved to `to` (both clamped to the list). */
export function moveTo(order: string[], from: number, to: number): string[] {
  const target = Math.max(0, Math.min(order.length - 1, to));
  if (from < 0 || from >= order.length || target === from) return order;
  const next = [...order];
  const [x] = next.splice(from, 1);
  next.splice(target, 0, x!);
  return next;
}

/**
 * Where a dragged row lands: the number of other rows whose middle is above the pointer. `mids`
 * are the rows' vertical middles in the current order; the dragged row (`from`) is not counted.
 */
export function dropIndex(mids: number[], y: number, from: number): number {
  return mids.filter((m, i) => i !== from && m < y).length;
}

/**
 * The builder's item list. Order changes by dragging a row's handle (pointer, or the keyboard:
 * Space picks it up, the arrow keys move it, Space drops it and Escape puts it back), by the
 * buttons (Move up, Move down) or by typing a position: the buttons and the typed position are the
 * single-pointer alternative to dragging (WCAG 2.5.7). Nothing is saved until "Save order"; each
 * save sends the order this screen showed, so a change by someone else answers "changed first"
 * instead of overwriting.
 */
export function BuilderItems({
  collectionId,
  items,
  canEdit,
  nodes = [],
}: {
  collectionId: string;
  items: AdminCollectionItem[];
  canEdit: boolean;
  /** Draft and live taxonomy nodes, for each item's details form. */
  nodes?: AdminTaxonomyNode[];
}) {
  const router = useRouter();
  const [order, setOrder] = useState(items.map((i) => i.id));
  const [reasonOpen, setReasonOpen] = useState(false);
  const [designId, setDesignId] = useState('');
  const [lifted, setLifted] = useState<{
    id: string;
    before: string[];
    by: 'pointer' | 'keys';
  } | null>(null);
  const [announce, setAnnounce] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const rowEls = useRef(new Map<string, HTMLLIElement>());
  const w = useReasonWrite();
  const byId = new Map(items.map((i) => [i.id, i]));
  const changed = order.join() !== items.map((i) => i.id).join();
  const name = (id: string) => byId.get(id)?.title ?? 'Untitled design';
  const move = (from: number, to: number) => setOrder((o) => moveTo(o, from, to));

  const onPointerDown = (e: PointerEvent<HTMLButtonElement>, id: string) => {
    if (e.button !== 0) return;
    e.preventDefault();
    setLifted({ id, before: order, by: 'pointer' });
  };
  // While a row is lifted by the pointer, follow the pointer on the window: the list reorders as
  // it moves, which would drop a capture held by the handle.
  const pointerId = lifted?.by === 'pointer' ? lifted.id : null;
  useEffect(() => {
    if (!pointerId) return;
    const onMove = (e: globalThis.PointerEvent) => {
      setOrder((o) => {
        const mids = o.map((x) => {
          const r = rowEls.current.get(x)?.getBoundingClientRect();
          return r ? r.top + r.height / 2 : 0;
        });
        const from = o.indexOf(pointerId);
        return moveTo(o, from, dropIndex(mids, e.clientY, from));
      });
    };
    const onUp = () => {
      setLifted(null);
      setOrder((o) => {
        setAnnounce(
          `${name(pointerId)} is now number ${o.indexOf(pointerId) + 1} of ${o.length}. Save order to keep it.`,
        );
        return o;
      });
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `name` reads the same items for this lift
  }, [pointerId]);
  const onHandleKey = (e: KeyboardEvent<HTMLButtonElement>, id: string) => {
    const at = order.indexOf(id);
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      if (lifted?.id === id) {
        setLifted(null);
        setAnnounce(
          `${name(id)} dropped at number ${at + 1} of ${order.length}. Save order to keep it.`,
        );
      } else {
        setLifted({ id, before: order, by: 'keys' });
        setAnnounce(
          `${name(id)} picked up at number ${at + 1}. Use the arrow keys to move it, Space to drop it, Escape to cancel.`,
        );
      }
    } else if (lifted?.id === id && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      const to = Math.max(0, Math.min(order.length - 1, at + (e.key === 'ArrowUp' ? -1 : 1)));
      move(at, to);
      setAnnounce(`${name(id)} moved to number ${to + 1} of ${order.length}.`);
    } else if (lifted?.id === id && e.key === 'Escape') {
      e.preventDefault();
      setOrder(lifted.before);
      setLifted(null);
      setAnnounce(
        `Move cancelled. ${name(id)} is back at number ${lifted.before.indexOf(id) + 1}.`,
      );
    }
  };

  return (
    <div className={styles.stack}>
      <p className="visually-hidden" role="status" aria-live="assertive">
        {announce}
      </p>
      <ol className={builder.items} data-testid="builder-items">
        {order.map((id, i) => {
          const it = byId.get(id)!;
          const title = it.title ?? 'item';
          return (
            <li
              key={id}
              ref={(el) => {
                if (el) rowEls.current.set(id, el);
                else rowEls.current.delete(id);
              }}
              className={`${builder.row} ${lifted?.id === id ? builder.lifted : ''}`}
              data-item={id}
            >
              <span className={builder.rowStart}>
                {canEdit ? (
                  <button
                    type="button"
                    className={builder.handle}
                    aria-label={`Drag ${title} to reorder. Press Space to pick it up.`}
                    aria-pressed={lifted?.id === id}
                    data-testid="drag-handle"
                    onPointerDown={(e) => onPointerDown(e, id)}
                    onKeyDown={(e) => onHandleKey(e, id)}
                  >
                    <span aria-hidden="true">⋮⋮</span>
                  </button>
                ) : null}
                <span>
                  {i + 1}. {it.title ?? 'Untitled design'} {it.pinned ? '· Pinned' : ''}{' '}
                  {it.visible ? '' : '· Hidden now'}
                </span>
              </span>
              {canEdit ? (
                <span className={styles.rowActions}>
                  <Button
                    size="sm"
                    variant="tertiary"
                    onClick={() => move(i, i - 1)}
                    disabled={i === 0}
                    aria-label={`Move ${title} up`}
                  >
                    Move up
                  </Button>
                  <Button
                    size="sm"
                    variant="tertiary"
                    onClick={() => move(i, i + 1)}
                    disabled={i === order.length - 1}
                    aria-label={`Move ${title} down`}
                  >
                    Move down
                  </Button>
                  <label className={styles.ctl}>
                    <span className="visually-hidden">Position of {title}</span>
                    <input
                      type="number"
                      min={1}
                      max={order.length}
                      value={i + 1}
                      onChange={(e) => move(i, Number(e.target.value) - 1)}
                      className={builder.position}
                    />
                  </label>
                  <Button
                    size="sm"
                    variant="tertiary"
                    aria-expanded={editing === id}
                    aria-controls={`spec-${id}`}
                    onClick={() => setEditing(editing === id ? null : id)}
                  >
                    {editing === id ? 'Close details' : 'Edit details'}
                  </Button>
                  <ReasonButton
                    variant="tertiary"
                    act={{
                      label: it.pinned ? 'Unpin' : 'Pin',
                      loading: 'Saving',
                      title: it.pinned ? 'Unpin this item?' : 'Pin this item to the top?',
                      body: 'Pinned items show first under Recommended.',
                      run: (r) =>
                        adminSend(
                          'PATCH',
                          `/collections/${collectionId}/items/${id}`,
                          { pinned: !it.pinned },
                          AdminCollectionDetail,
                          r,
                        ),
                    }}
                  />
                  <ReasonButton
                    variant="tertiary"
                    act={{
                      label: 'Remove',
                      loading: 'Removing',
                      title: 'Remove this item?',
                      body: 'It leaves this collection. The design itself is kept.',
                      destructive: true,
                      run: (r) =>
                        adminSend(
                          'DELETE',
                          `/collections/${collectionId}/items/${id}`,
                          {},
                          AdminCollectionDetail,
                          r,
                        ),
                    }}
                  />
                </span>
              ) : null}
              {canEdit && editing === id ? (
                <ItemSpecForm
                  collectionId={collectionId}
                  item={it}
                  nodes={nodes}
                  onDone={() => setEditing(null)}
                />
              ) : null}
            </li>
          );
        })}
      </ol>
      {canEdit && changed ? (
        <div className={styles.actions}>
          <Button size="sm" onClick={() => setReasonOpen(true)}>
            Save order
          </Button>
          <Button size="sm" variant="tertiary" onClick={() => setOrder(items.map((i) => i.id))}>
            Undo
          </Button>
        </div>
      ) : null}
      {canEdit ? (
        <div className={styles.actions}>
          <label className={styles.ctl}>
            Studio design id
            <input value={designId} onChange={(e) => setDesignId(e.target.value.trim())} />
          </label>
          {/^[0-9a-f-]{36}$/.test(designId) ? (
            <ReasonButton
              act={{
                label: 'Add item',
                loading: 'Adding',
                title: 'Add this design?',
                body: 'Tatva checks its licence allows display before adding it.',
                run: (r) =>
                  adminSend(
                    'POST',
                    `/collections/${collectionId}/items`,
                    { studio_design_id: designId },
                    AdminCollectionDetail,
                    r,
                  ),
              }}
            />
          ) : null}
        </div>
      ) : null}
      <ReasonDialog
        open={reasonOpen}
        title="Save the new order?"
        body="The public order changes at once for a live collection."
        confirmLabel="Save order"
        confirmLoadingLabel="Saving"
        level="R"
        submitting={w.submitting}
        error={w.error}
        onClose={() => setReasonOpen(false)}
        onConfirm={(reason) =>
          void w.run(
            (r) =>
              adminSend(
                'POST',
                `/collections/${collectionId}/items/reorder`,
                { item_ids: order, expected: items.map((i) => i.id) },
                AdminCollectionDetail,
                r,
              ),
            reason,
            () => {
              setReasonOpen(false);
              router.refresh();
            },
          )
        }
      />
    </div>
  );
}

type SpecValue = AdminCollectionItem['spec'][string];
type Draft = Record<string, { value: string; band: string }>;
const BANDS = ['small', 'medium', 'large'] as const;

/**
 * The PATCH body for the details form: the full `node_ids` when they changed, and only the spec
 * keys whose value changed (an emptied value is null, which removes it). A changed value is saved
 * as checked by staff; untouched values keep their state (a member's stated value stays stated).
 */
export function specPatch(
  item: Pick<AdminCollectionItem, 'node_ids' | 'spec'>,
  nodeIds: string[],
  draft: Draft,
): {
  node_ids?: string[];
  spec?: Record<
    string,
    { value: string; state: 'staff'; band?: 'small' | 'medium' | 'large' } | null
  >;
} {
  const out: ReturnType<typeof specPatch> = {};
  if ([...nodeIds].sort().join() !== [...item.node_ids].sort().join()) out.node_ids = nodeIds;
  const spec: NonNullable<ReturnType<typeof specPatch>['spec']> = {};
  for (const [key, d] of Object.entries(draft)) {
    const was: SpecValue | undefined = item.spec[key];
    const value = d.value.trim();
    const band = (BANDS as readonly string[]).includes(d.band)
      ? (d.band as (typeof BANDS)[number])
      : undefined;
    if (!value) {
      if (was) spec[key] = null;
      continue;
    }
    if (was && was.value === value && (was.band ?? '') === (band ?? '')) continue;
    spec[key] = { value: value.slice(0, 200), state: 'staff', ...(band ? { band } : {}) };
  }
  if (Object.keys(spec).length) out.spec = spec;
  return out;
}

const STATE_WORDS: Record<SpecValue['state'], string> = {
  stated: 'Stated by the source',
  staff: 'Checked by staff',
  ai_read: 'Tatva AI suggestion, not checked',
};

/**
 * G-06 gap: one item's nodes and spec values, saved through `PATCH .../items/{itemId}` with a
 * reason. The fields are the spec fields of the nodes ticked here (read from the taxonomy), plus
 * any value the item already holds.
 */
export function ItemSpecForm({
  collectionId,
  item,
  nodes,
  onDone,
}: {
  collectionId: string;
  item: AdminCollectionItem;
  nodes: AdminTaxonomyNode[];
  onDone: () => void;
}) {
  const [nodeIds, setNodeIds] = useState(item.node_ids);
  const [fields, setFields] = useState<Record<string, SpecField[]>>({});
  const [loadFailed, setLoadFailed] = useState(false);
  const [draft, setDraft] = useState<Draft>(() =>
    Object.fromEntries(
      Object.entries(item.spec).map(([k, v]) => [k, { value: v.value, band: v.band ?? '' }]),
    ),
  );
  const [open, setOpen] = useState(false);
  const w = useReasonWrite();
  const requested = useRef(new Set<string>());
  useEffect(() => {
    for (const id of nodeIds) {
      if (requested.current.has(id)) continue;
      requested.current.add(id);
      adminRead(`/taxonomy/nodes/${id}/spec-fields`, SpecFieldList)
        .then((r) => setFields((f) => ({ ...f, [id]: r.data })))
        .catch(() => setLoadFailed(true));
    }
  }, [nodeIds]);
  const byKey = new Map<string, SpecField>();
  for (const id of nodeIds)
    for (const f of fields[id] ?? []) if (!byKey.has(f.key)) byKey.set(f.key, f);
  for (const k of Object.keys(item.spec))
    if (!byKey.has(k))
      byKey.set(k, { key: k, label: k.replace(/_/g, ' '), type: 'text', options: [] });
  const patch = specPatch(item, nodeIds, draft);
  const dirty = Object.keys(patch).length > 0;
  const kinds = [...new Set(nodes.map((n) => n.kind))];
  const set = (key: string, part: Partial<Draft[string]>) =>
    setDraft((d) => ({
      ...d,
      [key]: { value: d[key]?.value ?? '', band: d[key]?.band ?? '', ...part },
    }));
  return (
    <div className={builder.spec} id={`spec-${item.id}`} data-testid="spec-form">
      <details>
        <summary>Filed under ({nodeIds.length})</summary>
        {kinds.map((kind) => (
          <fieldset key={kind} className={builder.nodes}>
            <legend>{kind}</legend>
            {nodes
              .filter((n) => n.kind === kind && (n.status !== 'retired' || nodeIds.includes(n.id)))
              .map((n) => (
                <label key={n.id} className={styles.ctl}>
                  <input
                    type="checkbox"
                    checked={nodeIds.includes(n.id)}
                    onChange={(e) =>
                      setNodeIds((ids) =>
                        e.target.checked
                          ? [...ids, n.id].slice(0, 20)
                          : ids.filter((x) => x !== n.id),
                      )
                    }
                  />
                  {n.parent_id ? `${n.path}` : n.title}
                  {n.status === 'draft' ? ' (draft)' : ''}
                </label>
              ))}
          </fieldset>
        ))}
      </details>
      {loadFailed ? <p>Some spec fields could not be loaded. Reload to try again.</p> : null}
      {byKey.size === 0 ? (
        <p>No spec fields for these nodes yet. Add them on the Taxonomy page.</p>
      ) : null}
      {[...byKey.values()].map((f) => {
        const current = item.spec[f.key];
        const d = draft[f.key] ?? { value: '', band: '' };
        const inputId = `spec-${item.id}-${f.key}`;
        return (
          <div key={f.key} className={builder.field}>
            <label htmlFor={inputId}>{f.label}</label>
            {f.type === 'enum' && f.options.length ? (
              <select
                id={inputId}
                value={d.value}
                onChange={(e) => set(f.key, { value: e.target.value })}
              >
                <option value="">Not set</option>
                {[...new Set([...f.options, ...(d.value ? [d.value] : [])])].map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
            ) : (
              <input
                id={inputId}
                value={d.value}
                maxLength={200}
                inputMode={f.type === 'number_mm' ? 'numeric' : undefined}
                onChange={(e) => set(f.key, { value: e.target.value })}
              />
            )}
            {f.key === 'room_size' ? (
              <select
                aria-label={`${f.label} band`}
                value={d.band}
                onChange={(e) => set(f.key, { band: e.target.value })}
              >
                <option value="">No band</option>
                {BANDS.map((b) => (
                  <option key={b} value={b}>
                    {b[0]!.toUpperCase() + b.slice(1)}
                  </option>
                ))}
              </select>
            ) : null}
            <span className={styles.roleLine}>
              {current ? STATE_WORDS[current.state] : 'Not set'}
            </span>
          </div>
        );
      })}
      <div className={styles.actions}>
        <Button size="sm" onClick={() => setOpen(true)} disabled={!dirty}>
          Save details
        </Button>
        <Button size="sm" variant="tertiary" onClick={onDone}>
          Cancel
        </Button>
      </div>
      <ReasonDialog
        open={open}
        title="Save these details?"
        body="Changed values are saved as checked by staff and can show on the public page."
        confirmLabel="Save details"
        confirmLoadingLabel="Saving"
        level="R"
        submitting={w.submitting}
        error={w.error}
        onClose={() => setOpen(false)}
        onConfirm={(reason) =>
          void w.run(
            (r) =>
              adminSend(
                'PATCH',
                `/collections/${collectionId}/items/${item.id}`,
                patch,
                AdminCollectionDetail,
                r,
              ),
            reason,
            () => {
              setOpen(false);
              onDone();
            },
          )
        }
      />
    </div>
  );
}

export function NodeActions({
  node,
  live,
}: {
  node: AdminTaxonomyNode;
  live: AdminTaxonomyNode[];
}) {
  const [replacement, setReplacement] = useState('');
  const others = live.filter((n) => n.id !== node.id && n.kind === node.kind);
  return (
    <span className={styles.rowActions}>
      {node.status === 'draft' ? (
        <ReasonButton
          variant="tertiary"
          act={{
            label: 'Make live',
            loading: 'Publishing',
            title: `Make ${node.title} live?`,
            body: 'It needs enough live items first (the thin-page rule).',
            run: (r) =>
              adminSend(
                'PATCH',
                `/taxonomy/nodes/${node.id}`,
                { status: 'live' },
                AdminTaxonomyNode,
                r,
              ),
          }}
        />
      ) : null}
      {node.status !== 'retired' ? (
        <>
          <label className={styles.ctl}>
            <span className="visually-hidden">Replacement for {node.title}</span>
            <select value={replacement} onChange={(e) => setReplacement(e.target.value)}>
              <option value="">No replacement</option>
              {others.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.path}
                </option>
              ))}
            </select>
          </label>
          <ReasonButton
            variant="tertiary"
            act={{
              label: 'Retire',
              loading: 'Retiring',
              title: `Retire ${node.title}?`,
              body: 'Its address answers with the replacement. Items move to the replacement.',
              destructive: true,
              run: (r) =>
                adminSend(
                  'PATCH',
                  `/taxonomy/nodes/${node.id}`,
                  { status: 'retired', ...(replacement ? { replacement_id: replacement } : {}) },
                  AdminTaxonomyNode,
                  r,
                ),
            }}
          />
        </>
      ) : null}
    </span>
  );
}

/** Confirms one AI-read value: it becomes a staff value and may be shown publicly. */
export function ConfirmSpec({
  collectionId,
  itemId,
  keyName,
  value,
}: {
  collectionId: string;
  itemId: string;
  keyName: string;
  value: { value: string; band?: string };
}) {
  return (
    <ReasonButton
      variant="tertiary"
      act={{
        label: `Confirm ${keyName}`,
        loading: 'Confirming',
        title: 'Confirm this suggestion?',
        body: `"${value.value}" is saved as checked by staff and can show on the public page.`,
        run: (r) =>
          adminSend(
            'PATCH',
            `/collections/${collectionId}/items/${itemId}`,
            {
              spec: {
                [keyName]: {
                  value: value.value,
                  state: 'staff',
                  ...(value.band ? { band: value.band } : {}),
                },
              },
            },
            AdminCollectionDetail,
            r,
          ),
      }}
    />
  );
}
