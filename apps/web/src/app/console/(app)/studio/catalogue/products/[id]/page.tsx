import {
  CATALOGUE_COLOUR_LABEL,
  CATALOGUE_MATERIAL_LABEL,
  CatalogueColour,
  CatalogueMaterial,
  AdminCatalogueProductDetail,
  AdminCatalogueSourceList,
  AdminCatalogueSupplierList,
  CatalogueCategory,
} from '@tatva/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import styles from '../../catalogue.module.css';
import { CatalogueWrite } from '../../CatalogueWrite';
import { PageHeader } from '@/components/admin/PageHeader';
import { DataStateLabel } from '@/components/ui/DataStateLabel';
import { adminGet } from '@/lib/admin-api';
import { shortDate } from '@/lib/admin-list';
import { requireStaff, signInAgain } from '@/lib/admin-session';
import {
  approveBlock,
  ASSET_KIND_LABEL,
  CATALOGUE_REVIEW_PATH,
  EVENT_LABEL,
  FIELD_LABEL,
  HOW_LABEL,
  importPath,
  priceLine,
  productPath,
  PROVENANCE_LABEL,
  REVIEW_LABEL,
  SOURCE_KIND_LABEL,
} from '@/lib/catalogue-model';

export const metadata: Metadata = { title: 'Catalogue product' };

const DUPLICATE_REASON = {
  same_gtin: 'Same barcode',
  same_sku: "Same maker's code",
  similar_name: 'Very similar name, same category',
} as const;

const AVAILABILITY = {
  available: 'Available',
  made_to_order: 'Made to order',
  not_available: 'Not available',
} as const;

/**
 * EC-A-03 (EC-004): one product with where each field came from, its sizes, prices (staff only),
 * availability, images, 3D slots, history and possible duplicates; correct, approve, send back,
 * merge, record a price, set availability and attach an image, each with the staff reason.
 */
export default async function CatalogueProductPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const me = await requireStaff();
  const canAct = me.role !== 'support';
  const { id } = await params;
  const [res, src, sup] = await Promise.all([
    adminGet(`/studio/catalogue/products/${encodeURIComponent(id)}`, AdminCatalogueProductDetail),
    adminGet('/studio/catalogue/sources', AdminCatalogueSourceList),
    adminGet('/studio/catalogue/suppliers', AdminCatalogueSupplierList),
  ]);
  if (!res.ok) {
    if (res.status === 401) await signInAgain(res.ended ?? null);
    notFound();
  }
  const p = res.data;
  const demo = p.maker_slug === 'tatva-demo';
  const block = approveBlock(p);
  const base = `/studio/catalogue/products/${p.id}`;
  const sourceOptions = (src.ok ? src.data.data : [])
    .filter((s) => s.status === 'active' && s.kind !== 'tatva_own')
    .map((s) => ({
      value: s.id,
      label: `${s.name} (${SOURCE_KIND_LABEL[s.kind]}${s.permission_on_file ? '' : ', no permission on file'})`,
    }));
  const supplierOptions = (sup.ok ? sup.data.data : []).map((s) => ({
    value: s.id,
    label: s.name,
  }));

  return (
    <>
      <PageHeader
        eyebrow="Platform / Studio / Catalogue"
        title={p.name}
        description={<Link href={CATALOGUE_REVIEW_PATH}>Back to the review queue</Link>}
      />
      <div className={styles.actions}>
        <DataStateLabel state={p.data_state} />
        <span>{REVIEW_LABEL[p.review_state]}</span>
        <span className={styles.help}>Version {p.version}</span>
      </div>
      {p.review_note ? <p role="note">Sent back: {p.review_note}</p> : null}
      {p.merged_into_id ? (
        <p role="note">
          Merged into <Link href={productPath(p.merged_into_id)}>another product</Link>.
        </p>
      ) : null}
      {canAct && !demo ? (
        <div className={styles.actions}>
          {p.review_state !== 'approved' ? (
            block ? (
              <span className={styles.help}>{block}</span>
            ) : (
              <CatalogueWrite
                label="Approve"
                title={`Approve ${p.name}`}
                body="Members can see it once its brand, source and supplier are active."
                method="POST"
                path={`${base}/approve`}
                response="productDetail"
                variant="primary"
              />
            )
          ) : null}
          {p.review_state !== 'rejected' ? (
            <CatalogueWrite
              label="Send back"
              title={`Send back ${p.name}`}
              body="Members stop seeing it. Say what needs fixing."
              method="POST"
              path={`${base}/reject`}
              response="productDetail"
              fields={[
                { name: 'note', label: 'What needs fixing', kind: 'textarea', required: true },
              ]}
            />
          ) : null}
          <CatalogueWrite
            label="Correct"
            title={`Correct ${p.name}`}
            body="Change only what is wrong. A new source sends it back to review."
            method="PATCH"
            path={base}
            response="productDetail"
            fixed={{ expected_version: p.version }}
            fields={[
              { name: 'name', label: 'Name', kind: 'text', initial: p.name },
              {
                name: 'category',
                label: 'Category',
                kind: 'select',
                initial: p.category,
                options: CatalogueCategory.options.map((c) => ({
                  value: c,
                  label: c.replace(/_/g, ' '),
                })),
              },
              {
                name: 'description',
                label: 'Description',
                kind: 'textarea',
                initial: p.description ?? '',
              },
              {
                name: 'styles',
                label: 'Styles',
                kind: 'list',
                initial: p.styles.join(', '),
                helper: 'Comma separated, lower case with hyphens (japandi, warm-modern).',
              },
              {
                name: 'materials',
                label: 'Materials (search tags)',
                kind: 'list',
                initial: p.materials.join(', '),
                helper: `Comma separated, from: ${CatalogueMaterial.options.join(', ')}.`,
              },
              {
                name: 'colours',
                label: 'Colours (search tags)',
                kind: 'list',
                initial: p.colours.join(', '),
                helper: `Comma separated, from: ${CatalogueColour.options.join(', ')}.`,
              },
              {
                name: 'source_id',
                label: 'Source',
                kind: 'select',
                initial: p.source?.id ?? '',
                options: sourceOptions,
              },
              {
                name: 'supplier_id',
                label: 'Supplier',
                kind: 'select',
                initial: p.supplier_id ?? '',
                options: supplierOptions,
              },
            ]}
          />
          <CatalogueWrite
            label="Attach an image"
            title="Attach an image"
            body="Use a library file that passed the scan. It is kept under the source's written permission."
            method="POST"
            path={`${base}/images`}
            response="productDetail"
            fields={[
              { name: 'file_id', label: 'Library file id', kind: 'text', required: true },
              { name: 'alt_text', label: 'What the photo shows', kind: 'text', required: true },
            ]}
          />
        </div>
      ) : null}

      <h2>Where each field comes from</h2>
      <dl className={styles.form}>
        {[
          ['Brand', p.maker],
          ['Supplier', p.supplier ?? 'None'],
          [
            'Source',
            p.source
              ? `${p.source.name} (${SOURCE_KIND_LABEL[p.source.kind as keyof typeof SOURCE_KIND_LABEL] ?? p.source.kind}). ${p.source.permission_on_file ? 'Written permission on file.' : 'No written permission on file.'}`
              : 'Not chosen',
          ],
          ['Category', p.category.replace(/_/g, ' ')],
          ['Description', p.description ?? 'None'],
          [
            'Search tags',
            [
              ...p.materials.map((m) => CATALOGUE_MATERIAL_LABEL[m]),
              ...p.colours.map((c) => CATALOGUE_COLOUR_LABEL[c]),
            ].join(', ') || 'None yet (homeowners filter only on tags staff set)',
          ],
          ['Sizes', 'Each size names its own evidence below'],
          ['Prices', 'Each price names its date, city and source below'],
          ['Reviewed', p.reviewed_at ? shortDate(p.reviewed_at) : 'Not yet'],
        ].map(([k, v]) => (
          <div key={k}>
            <dt className={styles.help}>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {p.field_sources.length ? (
        <table className={styles.table} aria-label="Imported fields">
          <thead>
            <tr>
              <th scope="col">Field</th>
              <th scope="col">Size</th>
              <th scope="col">From</th>
              <th scope="col">How it was read</th>
              <th scope="col">As written</th>
            </tr>
          </thead>
          <tbody>
            {p.field_sources.map((f) => (
              <tr key={`${f.field}-${f.variant_id ?? 'product'}`}>
                <td>{FIELD_LABEL[f.field] ?? f.field}</td>
                <td>
                  {f.variant_id
                    ? (p.variants.find((v) => v.id === f.variant_id)?.label ?? 'A size')
                    : 'Whole product'}
                </td>
                <td>
                  {f.source_name}
                  {f.job_id ? (
                    <>
                      , <Link href={importPath(f.job_id)}>import</Link>
                      {f.row ? ` row ${f.row}` : ''}
                    </>
                  ) : null}
                  {f.column ? `, column "${f.column}"` : ''}
                </td>
                <td>{HOW_LABEL[f.how]}</td>
                <td>{f.raw_value ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}

      <h2>Sizes</h2>
      <table className={styles.table} aria-label="Sizes">
        <thead>
          <tr>
            <th scope="col">Code</th>
            <th scope="col">Size (W × D × H mm)</th>
            <th scope="col">Where the size came from</th>
            <th scope="col">3D and plan symbol</th>
            {canAct && !demo ? <th scope="col">Action</th> : null}
          </tr>
        </thead>
        <tbody>
          {p.variants.map((v) => (
            <tr key={v.id}>
              <td>
                {v.code}
                <br />
                <span className={styles.help}>{v.label}</span>
              </td>
              <td>
                {v.width_mm} × {v.depth_mm} × {v.height_mm}
              </td>
              <td>
                {PROVENANCE_LABEL[v.size_provenance]}
                {v.size_evidence_ref ? `: ${v.size_evidence_ref}` : ''}
              </td>
              <td>
                {p.asset_slots
                  .filter((s) => s.variant_id === v.id)
                  .map((s) => `${ASSET_KIND_LABEL[s.kind]}: ${s.file_id ? 'attached' : 'none yet'}`)
                  .join('. ')}
              </td>
              {canAct && !demo ? (
                <td>
                  <div className={styles.actions}>
                    <CatalogueWrite
                      label="Record a price"
                      title={`Record a price for ${v.code}`}
                      body="A price as seen: always with its date, city and where it was seen. Members do not see prices yet."
                      method="POST"
                      path={`/studio/catalogue/variants/${v.id}/prices`}
                      response="product"
                      fields={[
                        {
                          name: 'amount_paise',
                          label: 'Amount in paise (₹1 = 100 paise)',
                          kind: 'number',
                          required: true,
                        },
                        {
                          name: 'city',
                          label: 'City (short name, e.g. gurugram)',
                          kind: 'text',
                          required: true,
                        },
                        { name: 'observed_on', label: 'Date seen', kind: 'date', required: true },
                        {
                          name: 'source',
                          label: 'Where it was seen',
                          kind: 'text',
                          required: true,
                        },
                        {
                          name: 'price_type',
                          label: 'Kind of price',
                          kind: 'select',
                          required: true,
                          initial: 'list',
                          options: [
                            { value: 'mrp', label: 'MRP' },
                            { value: 'list', label: 'List price' },
                            { value: 'retailer_advertised', label: 'Retailer advertised' },
                          ],
                        },
                      ]}
                    />
                    <CatalogueWrite
                      label="Set availability"
                      title={`Set availability for ${v.code}`}
                      body="Availability in one city, with the date and where it was learnt."
                      method="PUT"
                      path={`/studio/catalogue/variants/${v.id}/availability/{city}`}
                      pathField="city"
                      response="product"
                      fields={[
                        {
                          name: 'city',
                          label: 'City (short name, e.g. gurugram)',
                          kind: 'text',
                          required: true,
                        },
                        {
                          name: 'status',
                          label: 'Availability',
                          kind: 'select',
                          required: true,
                          initial: 'available',
                          options: Object.entries(AVAILABILITY).map(([value, label]) => ({
                            value,
                            label,
                          })),
                        },
                        { name: 'as_of', label: 'As of', kind: 'date', required: true },
                        {
                          name: 'source',
                          label: 'Where it was learnt',
                          kind: 'text',
                          required: true,
                        },
                      ]}
                    />
                  </div>
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>

      <h2>Prices (staff only)</h2>
      {p.prices.length === 0 ? (
        <p>Price not available.</p>
      ) : (
        <ul>
          {p.prices.map((pr, i) => (
            <li key={`${pr.variant_id}-${i}`}>
              ₹{(pr.amount_paise / 100).toLocaleString('en-IN')}: {priceLine(pr)}
            </li>
          ))}
        </ul>
      )}

      <h2>Availability</h2>
      {p.availability.length === 0 ? (
        <p>No availability recorded.</p>
      ) : (
        <ul>
          {p.availability.map((a) => (
            <li key={`${a.variant_id}-${a.city}`}>
              {a.city}: {AVAILABILITY[a.status]}, as of {shortDate(a.as_of)} ({a.source})
            </li>
          ))}
        </ul>
      )}

      <h2>Images</h2>
      {p.images.length === 0 ? (
        <p>No image yet.</p>
      ) : (
        <ul>
          {p.images.map((img) => (
            <li key={img.id} className={styles.actions}>
              <span>{img.alt_text}</span>
              {canAct ? (
                <CatalogueWrite
                  label="Remove"
                  title="Remove this image"
                  body="The file is kept for the audit trail."
                  method="DELETE"
                  path={`${base}/images/${img.id}`}
                  response="productDetail"
                  destructive
                />
              ) : null}
            </li>
          ))}
        </ul>
      )}

      <h2>Possible duplicates</h2>
      {p.duplicates.length === 0 ? (
        <p>None found.</p>
      ) : (
        <ul>
          {p.duplicates.map((d) => (
            <li key={d.id} className={styles.actions}>
              <Link href={productPath(d.id)}>{d.name}</Link>
              <span className={styles.help}>
                {d.maker}. {DUPLICATE_REASON[d.reason]}
              </span>
              {canAct && !demo && p.status === 'active' ? (
                <CatalogueWrite
                  label="Merge into it"
                  title={`Merge ${p.name} into ${d.name}`}
                  body="This product's sizes and images move to the other one, and this one is retired. Saved plans keep working."
                  method="POST"
                  path={`${base}/merge`}
                  response="productDetail"
                  fixed={{ into_id: d.id }}
                  goTo={`/studio/catalogue/products/{id}`}
                />
              ) : null}
            </li>
          ))}
        </ul>
      )}

      <h2>History</h2>
      <ol>
        {p.events.map((e) => (
          <li key={e.id}>
            Version {e.version}: {EVENT_LABEL[e.kind]}, {shortDate(e.created_at)}
            {e.staff_name ? ` by ${e.staff_name}` : ''}
            {e.reason ? `. Reason: ${e.reason}` : ''}
          </li>
        ))}
      </ol>
    </>
  );
}
