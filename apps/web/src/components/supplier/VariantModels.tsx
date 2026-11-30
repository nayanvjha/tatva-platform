'use client';

import {
  DESIGN_ASSET_LIMITS,
  DesignAssetRejectReason,
  GLB_MIME,
  type SupplierProductAssets,
  type SupplierVariantAsset,
} from '@tatva/contracts';
import { useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import { SUPPLIER_ASSET_STATE_LABEL as STATE } from '@/lib/design-assets-model';
import { sendPresigned, sha256Hex } from '@/lib/presigned-upload';
import {
  completeVariantModel,
  openVariantModel,
  supplierError,
  supplierProductAssets,
  variantModelStatus,
} from './supplier-client';
import styles from './supplier.module.css';

/** How often the page asks whether the model check is done (an estimate; the check is quick). */
const POLL_MS = 3_000;
const fmt = (n: number) => n.toLocaleString('en-IN');

type Slot =
  | { kind: 'idle'; asset: SupplierVariantAsset | null }
  | { kind: 'busy'; label: string }
  | { kind: 'error'; message: string; asset: SupplierVariantAsset | null };

function Reasons({ reasons }: { reasons: readonly DesignAssetRejectReason[] }) {
  if (reasons.length === 0) return null;
  return (
    <ul className={styles.meta} aria-label="Why the model was rejected">
      {reasons.map((r) => (
        <li key={r.code}>{r.message}</li>
      ))}
    </ul>
  );
}

function SlotLine({ asset }: { asset: SupplierVariantAsset | null }) {
  if (!asset) return <span className={styles.meta}>No 3D model yet</span>;
  return (
    <>
      <span className={styles.badge} role="status">
        {STATE[asset.state]}
      </span>
      {asset.state === 'ready' && asset.bbox_mm ? (
        <span className={styles.meta}>
          {fmt(asset.bbox_mm.width_mm)} x {fmt(asset.bbox_mm.depth_mm)} x{' '}
          {fmt(asset.bbox_mm.height_mm)} mm, {fmt(asset.polygon_count ?? 0)} triangles
        </span>
      ) : null}
      {asset.state === 'rejected' ? <Reasons reasons={asset.reasons} /> : null}
    </>
  );
}

/**
 * Scenario 2 W0.06: one variant's GLB upload. The supplier picks the permission the model was
 * given under and a .glb file; the page sends it straight to storage, asks Tatva to check it and
 * then shows Checking the model, Ready (with the measured size) or Rejected with the reasons.
 */
export function VariantModelUpload({
  productId,
  variant,
  permissions,
  limits,
  fetcher,
}: {
  productId: string;
  variant: SupplierProductAssets['variants'][number];
  permissions: SupplierProductAssets['permissions'];
  limits: SupplierProductAssets['limits'];
  fetcher?: typeof fetch;
}) {
  const [slot, setSlot] = useState<Slot>({ kind: 'idle', asset: variant.model_glb });
  const [permission, setPermission] = useState(permissions[0]?.id ?? '');
  const fileRef = useRef<HTMLInputElement>(null);
  const [tick, setTick] = useState(0);
  const checking = slot.kind === 'idle' && slot.asset?.state === 'checking';

  // While the model is being checked, ask again every few seconds until Ready or Rejected.
  useEffect(() => {
    if (!checking) return;
    const timer = setTimeout(() => {
      void variantModelStatus(productId, variant.id, fetcher).then((r) => {
        if (r.ok) {
          setSlot({ kind: 'idle', asset: r.data });
          if (r.data.state === 'checking') setTick((n) => n + 1);
        } else if (r.code === 'ASSET_REJECTED') {
          const reasons = z.array(DesignAssetRejectReason).safeParse(r.details.reasons);
          setSlot((prev) => ({
            kind: 'idle',
            asset: {
              id: prev.kind === 'busy' ? '' : (prev.asset?.id ?? ''),
              variant_id: variant.id,
              slot: 'model_glb',
              bbox_mm: null,
              polygon_count: null,
              updated_at: new Date().toISOString(),
              state: 'rejected',
              reasons: reasons.success ? reasons.data : [],
            },
          }));
        } else {
          setSlot({ kind: 'error', message: supplierError(r), asset: null });
        }
      });
    }, POLL_MS);
    return () => clearTimeout(timer);
  }, [checking, tick, fetcher, productId, variant.id]);

  const upload = async () => {
    const file = fileRef.current?.files?.[0];
    if (!file) return;
    if (file.size > limits.max_bytes) {
      setSlot({
        kind: 'error',
        message: `The file is ${fmt(file.size)} bytes; the limit is ${fmt(limits.max_bytes)}.`,
        asset: null,
      });
      return;
    }
    setSlot({ kind: 'busy', label: STATE.uploading });
    const opened = await openVariantModel(
      productId,
      variant.id,
      {
        slot: 'model_glb',
        permission_id: permission,
        mime: GLB_MIME,
        size_bytes: file.size,
        sha256: await sha256Hex(file),
      },
      fetcher,
    );
    if (!opened.ok) {
      setSlot({ kind: 'error', message: supplierError(opened), asset: null });
      return;
    }
    if (!(await sendPresigned(opened.data.upload, file, fetcher))) {
      setSlot({ kind: 'error', message: 'The upload did not finish. Try again.', asset: null });
      return;
    }
    const done = await completeVariantModel(productId, variant.id, fetcher);
    if (!done.ok) {
      setSlot({ kind: 'error', message: supplierError(done), asset: null });
      return;
    }
    setSlot({ kind: 'idle', asset: done.data });
  };

  const asset = slot.kind === 'busy' ? null : slot.asset;
  const canUpload = !asset || asset.state === 'rejected';
  return (
    <div className={styles.row}>
      <div className={styles.rowTop}>
        <strong>{variant.label}</strong>
        {slot.kind === 'busy' ? (
          <span className={styles.badge} role="status">
            {slot.label}
          </span>
        ) : (
          <SlotLine asset={asset} />
        )}
      </div>
      {slot.kind === 'error' ? <p role="alert">{slot.message}</p> : null}
      {canUpload && slot.kind !== 'busy' ? (
        permissions.length === 0 ? (
          <span className={styles.meta}>
            Tatva has no permission of yours in force for 3D models. Ask your Tatva contact.
          </span>
        ) : (
          <div className={styles.section}>
            <label>
              <span>Permission it was given under</span>
              <select value={permission} onChange={(e) => setPermission(e.target.value)}>
                {permissions.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.source_name}, given {p.granted_on}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>3D model (.glb, Y up, in metres)</span>
              <input ref={fileRef} type="file" accept=".glb,model/gltf-binary" />
            </label>
            <span className={styles.meta}>
              At most {fmt(limits.max_triangles)} triangles, {fmt(limits.max_textures)} textures of{' '}
              {fmt(limits.max_texture_px)} pixels.
            </span>
            <button type="button" onClick={() => void upload()}>
              Upload the model
            </button>
          </div>
        )
      ) : null}
    </div>
  );
}

/** Scenario 2 W0.06: the 3D models of one product's sizes, read when the supplier opens it. */
export function ProductModels({
  productId,
  fetcher,
}: {
  productId: string;
  fetcher?: typeof fetch;
}) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<SupplierProductAssets | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open || data) return;
    void supplierProductAssets(productId, fetcher).then((r) => {
      if (r.ok) setData(r.data);
      else setError(supplierError(r));
    });
  }, [open, data, productId, fetcher]);
  return (
    <details onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary>3D models</summary>
      {error ? <p role="alert">{error}</p> : null}
      {!data && !error ? <p className={styles.meta}>Loading the sizes</p> : null}
      {data
        ? data.variants.map((v) => (
            <VariantModelUpload
              key={v.id}
              productId={productId}
              variant={v}
              permissions={data.permissions}
              limits={data.limits ?? DESIGN_ASSET_LIMITS}
              fetcher={fetcher}
            />
          ))
        : null}
    </details>
  );
}
