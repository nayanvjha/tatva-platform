import type {
  AdminCollection,
  AdminCollectionDetail,
  AdminTaxonomyNode,
  ExpiryList,
  IngestionOverview,
  TaggingQueue,
} from '@tatva/contracts';
import Link from 'next/link';
import { PageHeader } from '@/components/admin/PageHeader';
import styles from '@/components/admin/console.module.css';
import { DataTable, loadFailed, type Column } from '@/components/ui/DataTable';
import {
  BuilderItems,
  CollectionControls,
  ConfirmSpec,
  CreateCollection,
  NodeActions,
} from './CollectionActions';

/**
 * G-06 console Collections screens (07 section 14). Server-drawn lists on the console kit; the
 * write controls are client components that ask for a reason. Support reads every page and gets
 * no write control. Copy is plain; nothing is shown that the API did not return.
 */
const EYEBROW = 'Collections';
const STATUS: Record<AdminCollection['status'], string> = {
  draft: 'Draft',
  scheduled: 'Scheduled',
  live: 'Live',
  unpublished: 'Unpublished',
};
const when = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString('en-IN', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'Asia/Kolkata',
      })
    : '';

export function CollectionsListView({
  rows,
  minLive,
  canEdit,
  failed,
}: {
  rows: AdminCollection[];
  minLive: number;
  canEdit: boolean;
  failed: boolean;
}) {
  const columns: Column<AdminCollection>[] = [
    {
      key: 'title',
      label: 'Title',
      wrap: true,
      render: (c) => <Link href={`/collections/${c.id}`}>{c.title}</Link>,
    },
    { key: 'kind', label: 'Kind', wide: true, render: (c) => c.kind },
    { key: 'status', label: 'Status', render: (c) => STATUS[c.status] },
    {
      key: 'items',
      label: 'Live items',
      align: 'end',
      render: (c) => `${c.visible_count} of ${c.item_count}`,
    },
    { key: 'published', label: 'Published', wide: true, render: (c) => when(c.published_at) },
  ];
  return (
    <>
      <PageHeader
        eyebrow={EYEBROW}
        title="Collections"
        actions={canEdit ? <CreateCollection /> : undefined}
      />
      <p className={styles.roleLine}>
        A collection is published only with at least {minLive} live items.
      </p>
      <DataTable
        caption="Collections"
        columns={columns}
        rows={rows}
        rowKey={(c) => c.id}
        state={failed ? 'error' : 'ready'}
        resultCount={null}
        empty={{
          kind: 'cleared',
          title: 'No collections yet.',
          line: canEdit ? 'Create the first one.' : undefined,
        }}
        error={loadFailed("We couldn't load this list.", '/collections')}
      />
    </>
  );
}

export function CollectionBuilderView({
  detail,
  canEdit,
  nodes = [],
}: {
  detail: AdminCollectionDetail;
  canEdit: boolean;
  nodes?: AdminTaxonomyNode[];
}) {
  const c = detail.collection;
  return (
    <>
      <PageHeader eyebrow={EYEBROW} title={c.title} />
      <p className={styles.roleLine} data-testid="collection-status">
        {STATUS[c.status]} · {c.visible_count} live items of {c.item_count}
        {c.published_at
          ? ` · ${c.status === 'scheduled' ? 'publishes' : 'published'} ${when(c.published_at)}`
          : ''}
      </p>
      {canEdit ? <CollectionControls collection={c} /> : null}
      {detail.items.length === 0 ? (
        <p>No items yet. Add a published design by its Studio design id.</p>
      ) : null}
      <BuilderItems collectionId={c.id} items={detail.items} canEdit={canEdit} nodes={nodes} />
    </>
  );
}

export function TaxonomyView({
  nodes,
  minLive,
  canEdit,
  failed,
}: {
  nodes: AdminTaxonomyNode[];
  minLive: number;
  canEdit: boolean;
  failed: boolean;
}) {
  const live = nodes.filter((n) => n.status === 'live');
  const columns: Column<AdminTaxonomyNode>[] = [
    {
      key: 'path',
      label: 'Node',
      wrap: true,
      render: (n) => (n.parent_id ? `\u2003${n.title}` : n.title),
    },
    { key: 'address', label: 'Address', wide: true, render: (n) => n.path },
    {
      key: 'status',
      label: 'Status',
      render: (n) => ({ draft: 'Draft', live: 'Live', retired: 'Retired' })[n.status],
    },
    { key: 'live', label: 'Live items', align: 'end', render: (n) => n.live_items },
    {
      key: 'fields',
      label: 'Spec fields',
      align: 'end',
      wide: true,
      render: (n) => n.spec_field_count,
    },
    ...(canEdit
      ? [
          {
            key: 'act',
            label: 'Actions',
            render: (n: AdminTaxonomyNode) => <NodeActions node={n} live={live} />,
          },
        ]
      : []),
  ];
  return (
    <>
      <PageHeader eyebrow={EYEBROW} title="Taxonomy" />
      <p className={styles.roleLine}>
        A node goes live only with at least {minLive} live items. A retired node points its address
        to its replacement.
      </p>
      <DataTable
        caption="Taxonomy nodes"
        columns={columns}
        rows={nodes}
        rowKey={(n) => n.id}
        state={failed ? 'error' : 'ready'}
        resultCount={`${nodes.length} nodes, ${live.length} live`}
        empty={{ kind: 'cleared', title: 'No nodes yet.' }}
        error={loadFailed("We couldn't load the taxonomy.", '/collections/taxonomy')}
      />
    </>
  );
}

export function TaggingView({ queue, canEdit }: { queue: TaggingQueue; canEdit: boolean }) {
  return (
    <>
      <PageHeader eyebrow={EYEBROW} title="Tagging" />
      {queue.suggestions === 'not_set_up' ? (
        <p className={styles.roleLine} data-testid="suggestions-not-set-up">
          Suggestions not set up yet. Tag items by hand in the collection.
        </p>
      ) : null}
      {queue.data.length === 0 ? (
        <p>Nothing waiting. Every item has its nodes and no unchecked values.</p>
      ) : null}
      <ul className={styles.stack}>
        {queue.data.map((x) => (
          <li key={x.item_id} className={styles.block}>
            <p>
              <Link href={`/collections/${x.collection_id}`}>{x.title ?? 'Untitled design'}</Link>{' '}
              in {x.collection_title}
              {x.node_ids.length === 0 ? ' · No nodes yet' : ''}
            </p>
            {x.suggestions.length ? (
              <p>Suggestion: {x.suggestions.map((s) => s.slug).join(', ')}</p>
            ) : null}
            {x.ai_read_values.map((v) => (
              <p key={v.key} className={styles.apart}>
                <span>
                  Suggestion for {v.key}: {v.value}
                </span>
                {canEdit ? (
                  <ConfirmSpec
                    collectionId={x.collection_id}
                    itemId={x.item_id}
                    keyName={v.key}
                    value={v}
                  />
                ) : null}
              </p>
            ))}
          </li>
        ))}
      </ul>
    </>
  );
}

export function ExpiryView({ list }: { list: ExpiryList }) {
  const columns: Column<ExpiryList['data'][number]>[] = [
    {
      key: 'title',
      label: 'Design',
      wrap: true,
      render: (r) => (
        <Link href={`/collections/${r.collection_id}`}>{r.title ?? 'Untitled design'}</Link>
      ),
    },
    { key: 'collection', label: 'Collection', wide: true, render: (r) => r.collection_title },
    {
      key: 'state',
      label: 'State',
      render: (r) => (r.state === 'hidden' ? 'Hidden now' : 'Expiring'),
    },
    { key: 'expires', label: 'Expires', render: (r) => when(r.expires_at) },
  ];
  return (
    <>
      <PageHeader eyebrow={EYEBROW} title="Expiry" />
      <p className={styles.roleLine}>
        Items whose licence ends in the next {list.warning_days} days, and items already hidden.
      </p>
      <DataTable
        caption="Expiring and hidden items"
        columns={columns}
        rows={list.data}
        rowKey={(r) => r.item_id}
        state="ready"
        resultCount={null}
        empty={{ kind: 'cleared', title: 'Nothing expiring.' }}
        error={loadFailed("We couldn't load this list.", '/collections/expiry')}
      />
    </>
  );
}

export function IngestionView({ overview }: { overview: IngestionOverview }) {
  const columns: Column<IngestionOverview['sources'][number]>[] = [
    { key: 'name', label: 'Source', wrap: true, render: (s) => s.name },
    { key: 'channel', label: 'Channel', wide: true, render: (s) => s.channel.replace(/_/g, ' ') },
    { key: 'licences', label: 'Licences', align: 'end', render: (s) => s.licences },
    {
      key: 'assets',
      label: 'Published',
      align: 'end',
      render: (s) => `${s.assets_published} of ${s.assets_total}`,
    },
    { key: 'last', label: 'Last import', wide: true, render: (s) => when(s.last_import_at) },
  ];
  return (
    <>
      <PageHeader eyebrow={EYEBROW} title="Ingestion" />
      <p className={styles.roleLine} data-testid="provider-state">
        {overview.provider === 'fixture_only'
          ? 'No licensed provider is on file. Imports run through the test provider only, and Tatva editorial images are uploaded by staff in the library.'
          : 'A licensed provider is on file.'}
      </p>
      <p>
        <Link href="/studio/library/sources">Sources and licences</Link> ·{' '}
        <Link href="/studio/library">Library</Link> ·{' '}
        <Link href="/removal-requests">Removal requests</Link> ·{' '}
        <Link href="/images">Image review</Link>
      </p>
      <DataTable
        caption="Sources"
        columns={columns}
        rows={overview.sources}
        rowKey={(s) => s.id}
        state="ready"
        resultCount={null}
        empty={{
          kind: 'cleared',
          title: 'No sources registered.',
          line: 'Register a source with its licence in the library first.',
        }}
        error={loadFailed("We couldn't load the sources.", '/collections/ingestion')}
      />
    </>
  );
}
