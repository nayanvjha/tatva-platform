'use client';

import {
  AdminCatalogueIngestJob,
  AdminCatalogueMaker,
  AdminCatalogueProduct,
  AdminCatalogueProductDetail,
  AdminCatalogueSource,
  AdminCatalogueSupplier,
  AdminDesignAsset,
  AdminSupplierMember,
  AdminSupplierProfile,
  CatalogueImagesRemoved,
} from '@tatva/contracts';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { ZodType } from 'zod';
import { ReasonDialog } from '@/components/admin/ReasonDialog';
import { Button } from '@/components/ui/Button';
import { CheckboxField, Field, SelectField, TextAreaField } from '@/components/ui/Field';
import { useOnline } from '@/components/ui/useOnline';
import { AdminApiError, adminSend, OFFLINE_LINE, writeError } from '@/lib/admin-client';

/** One field of a write dialog. Values are plain, so a server page can describe the form. */
export interface WriteField {
  name: string;
  label: string;
  kind: 'text' | 'textarea' | 'date' | 'number' | 'select' | 'checkbox' | 'list';
  options?: readonly { value: string; label: string }[];
  required?: boolean;
  helper?: string;
  initial?: string | boolean;
  /** Sent as null when left empty (clears the value) instead of being left out. */
  nullable?: boolean;
}

const RESPONSE = {
  product: AdminCatalogueProduct,
  productDetail: AdminCatalogueProductDetail,
  supplier: AdminCatalogueSupplier,
  source: AdminCatalogueSource,
  maker: AdminCatalogueMaker,
  ingestJob: AdminCatalogueIngestJob,
  imagesRemoved: CatalogueImagesRemoved,
  // EC-017: supplier members and profile changes.
  supplierMember: AdminSupplierMember,
  supplierProfile: AdminSupplierProfile,
  // Scenario 2 W0.06: design asset review, publish and licence attach.
  designAsset: AdminDesignAsset,
} as const satisfies Record<string, ZodType>;

/** Plain words for the EC-004 refusals; anything else uses the console's usual line. */
function refusal(err: unknown): string {
  if (err instanceof AdminApiError) {
    switch (err.code) {
      case 'CATALOGUE_PERMISSION_MISSING':
        return 'The source has no written permission on file. Record it on the Sources page first.';
      case 'CATALOGUE_VERSION_STALE':
        return 'Someone changed this product since you opened it. Reload the page and try again.';
      case 'CATALOGUE_SLUG_TAKEN':
        return 'That short name is already used. Choose another.';
      case 'CATALOGUE_DUPLICATE':
        return 'Another size already has that barcode or maker code.';
      case 'CATALOGUE_MERGE_REFUSED':
        return err.details.reason === 'variant_code_clash'
          ? 'Both products have a size with the same code. Rename one first.'
          : 'These two products cannot be merged.';
      case 'CATALOGUE_INGEST_NOT_PERMITTED':
        return ingestRefusal(err.details.reason);
      case 'CATALOGUE_INGEST_STATE':
        return 'This import cannot do that now. Reload the page to see where it stands.';
      case 'RIGHTS_REQUIRED':
        return 'Its licence or permission does not allow display, or is not in force. Attach a licence that allows display first.';
      case 'ASSET_REJECTED':
        return 'The model has not passed its check. Upload a model that passes before publishing.';
      case 'SUPPLIER_MEMBER_TAKEN':
        return 'That mobile number already belongs to a supplier member. Remove it there first.';
      case 'INVALID_STATE':
        return err.details.reason === 'permission_in_force'
          ? 'The permission is still in force. Revoke it first.'
          : err.details.reason === 'nothing_waiting'
            ? 'There is no profile change waiting. Reload the page.'
            : err.details.reason === 'supplier_ended'
              ? 'This supplier has ended. Members cannot be added.'
              : writeError(err);
      default:
        break;
    }
  }
  return writeError(err);
}

/** EC-005: why an import may not start, in words (D-EC-05). */
export function ingestRefusal(reason: unknown): string {
  switch (reason) {
    case 'no_permission':
      return 'The source has no written permission in force. Record it on the Sources page first.';
    case 'tatva_own':
      return "Tatva's own records are entered by hand, not imported.";
    case 'source_not_active':
      return 'The source or its supplier is paused or ended.';
    case 'no_fetch_use':
      return "The written permission does not allow Tatva's server to fetch from the supplier.";
    case 'no_fetch_address':
      return 'The source has no fetch address. Set it on the Sources page first.';
    case 'outside_fetch_address':
      return "The address is not under the source's fetch address.";
    default:
      return 'This import is not allowed for this source.';
  }
}

/** Turns the typed values into the request body (`shape: 'product'` nests one size). */
export function bodyOf(
  fields: readonly WriteField[],
  values: Record<string, string | boolean>,
  fixed: Record<string, unknown>,
  shape: 'flat' | 'product',
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...fixed };
  for (const f of fields) {
    const v = values[f.name];
    if (f.kind === 'checkbox') {
      out[f.name] = v === true;
      continue;
    }
    const text = typeof v === 'string' ? v.trim() : '';
    if (!text) {
      if (f.nullable) out[f.name] = null;
      continue;
    }
    out[f.name] =
      f.kind === 'number'
        ? Number(text)
        : f.kind === 'list'
          ? text
              .split(',')
              .map((x) => x.trim())
              .filter(Boolean)
          : text;
  }
  if (shape === 'product') {
    const keys = [
      'code',
      'label',
      'width_mm',
      'depth_mm',
      'height_mm',
      'front_access',
      'size_provenance',
      'size_evidence_ref',
      'maker_sku',
      'gtin',
    ];
    const variant: Record<string, unknown> = {};
    for (const k of keys)
      if (k in out) {
        variant[k] = out[k];
        delete out[k];
      }
    out.variants = [variant];
  }
  return out;
}

/**
 * EC-004 console writes (suppliers, sources, permissions, brands, review, merge, prices,
 * availability, images): a button that opens the reason dialog with the form's fields, sends the
 * write with the staff reason, then refreshes the page (or opens `goTo` with the new id).
 */
export function CatalogueWrite({
  label,
  title,
  body,
  method,
  path,
  response,
  fields = [],
  fixed = {},
  shape = 'flat',
  pathField,
  variant = 'secondary',
  destructive = false,
  goTo,
  canAct = true,
}: {
  label: string;
  title: string;
  body: string;
  method: 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  path: string;
  response: keyof typeof RESPONSE;
  fields?: readonly WriteField[];
  fixed?: Record<string, unknown>;
  shape?: 'flat' | 'product';
  /** A field whose value replaces `{field}` in the path and is not sent in the body. */
  pathField?: string;
  variant?: 'primary' | 'secondary';
  destructive?: boolean;
  /** After a create, open this path with `{id}` replaced by the new record's id. */
  goTo?: string;
  canAct?: boolean;
}) {
  const router = useRouter();
  const online = useOnline();
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const initial = () =>
    Object.fromEntries(
      fields.map((f) => [f.name, f.initial ?? (f.kind === 'checkbox' ? false : '')]),
    );
  const [values, setValues] = useState<Record<string, string | boolean>>(initial);
  if (!canAct) return null;
  const set = (name: string, v: string | boolean) => setValues((old) => ({ ...old, [name]: v }));
  const missing = fields.some(
    (f) => f.required && f.kind !== 'checkbox' && !String(values[f.name] ?? '').trim(),
  );
  const confirm = async (reason: string) => {
    setSubmitting(true);
    setError(null);
    try {
      const sent = bodyOf(fields, values, fixed, shape);
      let target = path;
      if (pathField) {
        const value = sent[pathField];
        target = path.replace(
          `{${pathField}}`,
          encodeURIComponent(typeof value === 'string' ? value : ''),
        );
        delete sent[pathField];
      }
      const out = await adminSend<{ id?: string }>(
        method,
        target,
        method === 'DELETE' ? undefined : sent,
        RESPONSE[response] as ZodType<{ id?: string }>,
        reason,
      );
      setOpen(false);
      if (goTo && out.id) router.push(goTo.replace('{id}', encodeURIComponent(out.id)));
      else router.refresh();
    } catch (err) {
      setError(refusal(err));
    } finally {
      setSubmitting(false);
    }
  };
  return (
    <>
      <Button
        size="sm"
        variant={variant}
        onClick={() => {
          setValues(initial());
          setError(null);
          setOpen(true);
        }}
      >
        {label}
      </Button>
      <ReasonDialog
        open={open}
        title={title}
        body={body}
        confirmLabel={label}
        confirmLoadingLabel="Saving"
        level="R"
        destructive={destructive}
        submitting={submitting}
        error={!online ? OFFLINE_LINE : error}
        confirmDisabled={!online || missing}
        onConfirm={(reason) => void confirm(reason)}
        onClose={() => setOpen(false)}
      >
        {fields.map((f) => {
          const label = f.required ? `${f.label} (required)` : f.label;
          const v = values[f.name];
          if (f.kind === 'checkbox')
            return (
              <CheckboxField
                key={f.name}
                label={f.label}
                helper={f.helper}
                checked={v === true}
                onChange={(e) => set(f.name, e.target.checked)}
              />
            );
          if (f.kind === 'select')
            return (
              <SelectField
                key={f.name}
                label={label}
                helper={f.helper}
                value={String(v ?? '')}
                onChange={(e) => set(f.name, e.target.value)}
              >
                {f.required ? null : <option value="">Not set</option>}
                {(f.options ?? []).map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </SelectField>
            );
          if (f.kind === 'textarea')
            return (
              <TextAreaField
                key={f.name}
                label={label}
                helper={f.helper}
                rows={3}
                value={String(v ?? '')}
                onChange={(e) => set(f.name, e.target.value)}
              />
            );
          return (
            <Field
              key={f.name}
              label={label}
              helper={f.helper}
              type={f.kind === 'date' ? 'date' : f.kind === 'number' ? 'number' : 'text'}
              value={String(v ?? '')}
              onChange={(e) => set(f.name, e.target.value)}
            />
          );
        })}
      </ReasonDialog>
    </>
  );
}
