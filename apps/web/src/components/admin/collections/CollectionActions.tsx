'use client';

import {
  AdminCollection,
  AdminCollectionDetail,
  AdminTaxonomyNode,
  type AdminCollectionItem,
} from '@tatva/contracts';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ReasonDialog } from '@/components/admin/ReasonDialog';
import styles from '@/components/admin/console.module.css';
import builder from './builder.module.css';
import { Button } from '@/components/ui/Button';
import { adminSend, writeError } from '@/lib/admin-client';

/** A write behind the reason dialog: the reason goes to the audit log (08 section 4.1). */
function useReasonWrite() {
  const router = useRouter();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: (reason: string) => Promise<unknown>, reason: string, done: () => void) => {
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
      return 'An AI concept must be marked "Made with AI".';
    case 'COLLECTION_ITEM_EXISTS':
      return 'This design is already in the collection.';
    case 'COLLECTION_THIN':
      return `Not enough live items yet. It needs at least ${String(details.min_live_items ?? '')}.`;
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
            (r) => adminSend('POST', '/collections', { title: title.trim(), slug, kind }, AdminCollection, r),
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

type Act = { label: string; loading: string; title: string; body: string; run: (reason: string) => Promise<unknown>; destructive?: boolean };

/** One button that asks why, then writes. */
function ReasonButton({ act, variant = 'secondary' }: { act: Act; variant?: 'secondary' | 'tertiary' | 'primary' }) {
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
          <input id="schedule-at" type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} />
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
                    { status: 'scheduled', published_at: new Date(at).toISOString(), expected_updated_at: collection.updated_at },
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

/**
 * The builder's item list. Order changes by buttons (Move up, Move down) or by typing a position:
 * the keyboard and single-pointer alternative to dragging (WCAG 2.5.7). Each save sends the order
 * this screen showed, so a change by someone else answers "changed first" instead of overwriting.
 */
export function BuilderItems({ collectionId, items, canEdit }: { collectionId: string; items: AdminCollectionItem[]; canEdit: boolean }) {
  const router = useRouter();
  const [order, setOrder] = useState(items.map((i) => i.id));
  const [reasonOpen, setReasonOpen] = useState(false);
  const [designId, setDesignId] = useState('');
  const w = useReasonWrite();
  const byId = new Map(items.map((i) => [i.id, i]));
  const changed = order.join() !== items.map((i) => i.id).join();
  const move = (from: number, to: number) => {
    if (to < 0 || to >= order.length) return;
    const next = [...order];
    const [x] = next.splice(from, 1);
    next.splice(to, 0, x!);
    setOrder(next);
  };
  return (
    <div className={styles.stack}>
      <ol className={builder.items} data-testid="builder-items">
        {order.map((id, i) => {
          const it = byId.get(id)!;
          return (
            <li key={id} className={builder.row} data-item={id}>
              <span>
                {i + 1}. {it.title ?? 'Untitled design'} {it.pinned ? '· Pinned' : ''} {it.visible ? '' : '· Hidden now'}
              </span>
              {canEdit ? (
                <span className={styles.rowActions}>
                  <Button size="sm" variant="tertiary" onClick={() => move(i, i - 1)} disabled={i === 0} aria-label={`Move ${it.title ?? 'item'} up`}>
                    Move up
                  </Button>
                  <Button size="sm" variant="tertiary" onClick={() => move(i, i + 1)} disabled={i === order.length - 1} aria-label={`Move ${it.title ?? 'item'} down`}>
                    Move down
                  </Button>
                  <label className={styles.ctl}>
                    <span className="visually-hidden">Position of {it.title ?? 'item'}</span>
                    <input
                      type="number"
                      min={1}
                      max={order.length}
                      value={i + 1}
                      onChange={(e) => move(i, Number(e.target.value) - 1)}
                      className={builder.position}
                    />
                  </label>
                  <ReasonButton
                    variant="tertiary"
                    act={{
                      label: it.pinned ? 'Unpin' : 'Pin',
                      loading: 'Saving',
                      title: it.pinned ? 'Unpin this item?' : 'Pin this item to the top?',
                      body: 'Pinned items show first under Recommended.',
                      run: (r) => adminSend('PATCH', `/collections/${collectionId}/items/${id}`, { pinned: !it.pinned }, AdminCollectionDetail, r),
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
                      run: (r) => adminSend('DELETE', `/collections/${collectionId}/items/${id}`, {}, AdminCollectionDetail, r),
                    }}
                  />
                </span>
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
                run: (r) => adminSend('POST', `/collections/${collectionId}/items`, { studio_design_id: designId }, AdminCollectionDetail, r),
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
              adminSend('POST', `/collections/${collectionId}/items/reorder`, { item_ids: order, expected: items.map((i) => i.id) }, AdminCollectionDetail, r),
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

export function NodeActions({ node, live }: { node: AdminTaxonomyNode; live: AdminTaxonomyNode[] }) {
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
            run: (r) => adminSend('PATCH', `/taxonomy/nodes/${node.id}`, { status: 'live' }, AdminTaxonomyNode, r),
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
                adminSend('PATCH', `/taxonomy/nodes/${node.id}`, { status: 'retired', ...(replacement ? { replacement_id: replacement } : {}) }, AdminTaxonomyNode, r),
            }}
          />
        </>
      ) : null}
    </span>
  );
}

/** Confirms one AI-read value: it becomes a staff value and may be shown publicly. */
export function ConfirmSpec({ collectionId, itemId, keyName, value }: { collectionId: string; itemId: string; keyName: string; value: { value: string; band?: string } }) {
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
            { spec: { [keyName]: { value: value.value, state: 'staff', ...(value.band ? { band: value.band } : {}) } } },
            AdminCollectionDetail,
            r,
          ),
      }}
    />
  );
}
