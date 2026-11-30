'use client';

import {
  AdminDesignAsset,
  CreateFileResult,
  DESIGN_ASSET_LIMITS,
  DESIGN_ASSET_MIME,
  DesignAssetKind,
} from '@tatva/contracts';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Field, SelectField } from '@/components/ui/Field';
import { useOnline } from '@/components/ui/useOnline';
import { adminSend, OFFLINE_LINE, writeError } from '@/lib/admin-client';
import {
  ACCEPT_BY_KIND,
  DESIGN_ASSET_KIND_LABEL,
  RIGHTS_START_NO,
} from '@/lib/design-assets-model';
import { sendPresigned, sha256Hex } from '@/lib/presigned-upload';

type Stage = { s: 'idle' } | { s: 'busy'; label: string } | { s: 'error'; message: string };

/**
 * Scenario 2 W0.06: the staff upload form. The file goes straight to private storage; the asset is
 * then registered with its content source and licence (or a catalogue permission). Without one it
 * is recorded as Awaiting permission and never shown. A 3D model is checked by the worker before it
 * can be published.
 */
export function DesignAssetUpload({ canAct }: { canAct: boolean }) {
  const router = useRouter();
  const online = useOnline();
  const [kind, setKind] = useState<DesignAssetKind>('material');
  const [file, setFile] = useState<File | null>(null);
  const [form, setForm] = useState({
    title: '',
    source_id: '',
    licence_id: '',
    permission_id: '',
    attribution_text: '',
    reason: '',
  });
  const [stage, setStage] = useState<Stage>({ s: 'idle' });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async () => {
    if (!file) return setStage({ s: 'error', message: 'Choose a file first.' });
    if (
      !DESIGN_ASSET_MIME[kind].includes(file.type || (kind === 'model' ? 'model/gltf-binary' : ''))
    )
      return setStage({ s: 'error', message: 'That file type does not suit this kind of asset.' });
    if (file.size > DESIGN_ASSET_LIMITS.max_bytes)
      return setStage({ s: 'error', message: 'The file is larger than the upload limit.' });
    if (form.reason.trim().length < 3)
      return setStage({ s: 'error', message: 'Give a reason for the audit record.' });
    try {
      setStage({ s: 'busy', label: 'Uploading' });
      const mime = file.type || 'model/gltf-binary';
      const created = await adminSend(
        'POST',
        '/design-assets/files',
        { kind, mime, size_bytes: file.size, sha256: await sha256Hex(file) },
        CreateFileResult,
        form.reason,
      );
      if (!(await sendPresigned(created.upload, file)))
        return setStage({ s: 'error', message: 'The upload did not finish. Try again.' });
      const opt = (v: string) => (v.trim() ? v.trim() : undefined);
      await adminSend(
        'POST',
        '/design-assets',
        {
          kind,
          file_id: created.file_id,
          title: form.title.trim(),
          source_id: opt(form.source_id),
          licence_id: opt(form.licence_id),
          permission_id: opt(form.permission_id),
          attribution_text: opt(form.attribution_text),
        },
        AdminDesignAsset,
        form.reason,
      );
      setStage({ s: 'idle' });
      router.refresh();
    } catch (err) {
      setStage({ s: 'error', message: writeError(err) });
    }
  };

  return (
    <section aria-labelledby="design-asset-upload">
      <h2 id="design-asset-upload">Upload a design asset</h2>
      <p>{RIGHTS_START_NO}</p>
      <SelectField
        label="Kind"
        value={kind}
        onChange={(e) => setKind(DesignAssetKind.parse(e.target.value))}
      >
        {DesignAssetKind.options.map((k) => (
          <option key={k} value={k}>
            {DESIGN_ASSET_KIND_LABEL[k]}
          </option>
        ))}
      </SelectField>
      <Field label="Title" value={form.title} onChange={set('title')} required />
      <Field
        label="File"
        type="file"
        accept={ACCEPT_BY_KIND[kind]}
        onChange={(e) => setFile(e.target.files?.[0] ?? null)}
      />
      <Field
        label="Content source id"
        helper="Needed with a licence."
        value={form.source_id}
        onChange={set('source_id')}
      />
      <Field label="Licence id" value={form.licence_id} onChange={set('licence_id')} />
      <Field
        label="Catalogue permission id"
        helper="Instead of a licence, for a supplier's or maker's asset."
        value={form.permission_id}
        onChange={set('permission_id')}
      />
      <Field
        label="Attribution"
        helper="When the licence asks for one."
        value={form.attribution_text}
        onChange={set('attribution_text')}
      />
      <Field label="Reason (for the audit record)" value={form.reason} onChange={set('reason')} />
      {stage.s === 'error' ? <p role="alert">{stage.message}</p> : null}
      {stage.s === 'busy' ? <p role="status">{stage.label}</p> : null}
      {!online ? <p role="status">{OFFLINE_LINE}</p> : null}
      <Button
        disabled={!canAct || !online || stage.s === 'busy'}
        loading={stage.s === 'busy'}
        onClick={() => void submit()}
      >
        Upload and register
      </Button>
    </section>
  );
}
