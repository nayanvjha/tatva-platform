'use client';

import {
  AdminFileLink,
  CreateFileResult,
  LibraryAsset,
  LibraryImportStarted,
  LibraryLicence,
  LibrarySource,
  type AdminStudioCategory,
  type ContentChannel,
  type LibraryAssetStatus,
  INSPIRATION_LABEL,
  type LibraryContentKind,
  type LicenceId,
  type RoomType,
} from '@tatva/contracts';
import { ROOM_LABEL } from '@tatva/core';
import { Plus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { ReasonDialog, type ReasonLevel } from '@/components/admin/ReasonDialog';
import { RoleLocked, SUPER_LINE } from '@/components/admin/RoleLocked';
import styles from '@/components/admin/console.module.css';
import taxonomy from '@/components/admin/taxonomy.module.css';
import { Button } from '@/components/ui/Button';
import { CheckboxField, Field, SelectField, TextAreaField } from '@/components/ui/Field';
import { useToast } from '@/components/ui/Toast';
import { useOnline } from '@/components/ui/useOnline';
import { AdminApiError, adminSend, OFFLINE_LINE, writeError } from '@/lib/admin-client';
import {
  ASSET_KINDS,
  assetHref,
  CHANNEL_LABEL,
  DESTRUCTIVE_MOVES,
  importRefusalText,
  KIND_LABEL,
  LICENCE_LABEL,
  missingText,
  moveLabel,
  OPS_LINE,
  SOURCE_CHANNELS,
  STATUS_LABEL,
  staffMoves,
} from '@/lib/library-model';
import { ROOM_CHOICES } from '@/lib/studio-model';

/** The words a refused library write shows: each missing item as a line, never a code. */
export function refusalLines(err: unknown): string[] {
  if (err instanceof AdminApiError) {
    const missing = err.details.missing;
    if (Array.isArray(missing) && missing.length > 0)
      return missing.map((m) => missingText(String(m)));
    switch (err.code) {
      case 'LIBRARY_CHANNEL_REFUSED':
        return ['This channel or provider is not accepted.'];
      case 'LICENCE_EXPIRED':
        return [missingText('licence_expired')];
      case 'LICENCE_IMMUTABLE':
        return ['Licence terms never change. Add a new licence and re-link the asset.'];
      case 'LIBRARY_IMPORT_REFUSED':
        return [importRefusalText(err.details.reason)];
      case 'STUDIO_CATEGORY_NOT_ACTIVE':
        return [missingText('category_not_active')];
      case 'INVALID_STATE':
        return ['The asset has moved on. Refresh the page and try again.'];
      default:
        break;
    }
  }
  return [writeError(err)];
}

/** The refusal list inside a dialog, item by item (ADM-31 refusal state). */
export function RefusalList({ lines }: { lines: string[] | null }) {
  if (!lines || lines.length === 0) return null;
  return (
    <div role="alert">
      <p className="t-body-strong">This cannot happen yet:</p>
      <ul>
        {lines.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
    </div>
  );
}

/** A visible, disabled control with the role line under it. */
function Locked({ label, line = OPS_LINE }: { label: string; line?: string }) {
  return (
    <RoleLocked line={line}>
      {(id) => (
        <Button size="sm" variant="secondary" disabled aria-describedby={id}>
          {label}
        </Button>
      )}
    </RoleLocked>
  );
}

/** One write behind a reason: the shared state of every dialog on these pages. */
function useWrite() {
  const router = useRouter();
  const toast = useToast();
  const online = useOnline();
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [lines, setLines] = useState<string[] | null>(null);
  async function run(task: () => Promise<string | void>, after?: (msg: string | void) => void) {
    setSubmitting(true);
    setLines(null);
    try {
      const msg = await task();
      if (typeof msg === 'string') toast(msg);
      setOpen(false);
      if (after) after(msg);
      else router.refresh();
    } catch (err) {
      setLines(refusalLines(err));
    } finally {
      setSubmitting(false);
    }
  }
  return {
    router,
    online,
    open,
    submitting,
    lines,
    show: () => {
      setLines(null);
      setOpen(true);
    },
    close: () => setOpen(false),
    run,
  };
}

// ---------------------------------------------------------------------------------------------
// ADM-30: add an asset
// ---------------------------------------------------------------------------------------------

/**
 * Add an asset (Operations): a research reference (a URL kept as text, never fetched or shown as an
 * image, D-TC-57) or a licensed asset on a source and licence.
 */
export function AddAsset({
  canAct,
  sources,
  licences,
}: {
  canAct: boolean;
  sources: LibrarySource[];
  licences: LibraryLicence[];
}) {
  const w = useWrite();
  const [mode, setMode] = useState<'research_reference' | 'licensed'>('research_reference');
  const [url, setUrl] = useState('');
  const [notes, setNotes] = useState('');
  const [sourceId, setSourceId] = useState('');
  const [licenceId, setLicenceId] = useState('');
  const [kind, setKind] = useState<LibraryContentKind>('editorial');
  if (!canAct) return <Locked label="Add asset" />;
  const forSource = licences.filter((l) => l.source_id === sourceId);
  const ready = mode === 'research_reference' ? true : sourceId !== '' && licenceId !== '';
  const icon = <Plus size={16} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />;
  return (
    <>
      <Button size="sm" icon={icon} disabled={!w.online} onClick={w.show}>
        Add asset
      </Button>
      <ReasonDialog
        open={w.open}
        title="Add a library asset"
        body="A research reference keeps a link as text only; nothing is fetched. A licensed asset waits for its photo."
        confirmLabel="Add asset"
        confirmLoadingLabel="Adding"
        level="R"
        submitting={w.submitting}
        error={!w.online ? OFFLINE_LINE : null}
        confirmDisabled={!w.online || !ready}
        onConfirm={(reason) =>
          void w.run(
            async () => {
              const body =
                mode === 'research_reference'
                  ? {
                      status: mode,
                      ...(url.trim() ? { reference_url: url.trim() } : {}),
                      ...(notes.trim() ? { research_notes: notes.trim() } : {}),
                    }
                  : {
                      status: mode,
                      source_id: sourceId,
                      licence_id: licenceId,
                      content_kind: kind,
                    };
              const created = await adminSend(
                'POST',
                '/studio/library/assets',
                body,
                LibraryAsset,
                reason,
              );
              w.router.push(assetHref(created.id));
              return 'Asset added';
            },
            () => undefined,
          )
        }
        onClose={w.close}
      >
        <SelectField
          label="What are you adding?"
          value={mode}
          onChange={(e) => setMode(e.target.value as typeof mode)}
        >
          <option value="research_reference">Research reference</option>
          <option value="licensed">Licensed asset</option>
        </SelectField>
        {mode === 'research_reference' ? (
          <>
            <Field
              label="Reference link (optional)"
              value={url}
              maxLength={2000}
              helper="Kept as text only. Tatva never opens or loads it."
              onChange={(e) => setUrl(e.target.value)}
            />
            <TextAreaField
              label="Notes (optional)"
              value={notes}
              maxLength={2000}
              rows={3}
              onChange={(e) => setNotes(e.target.value)}
            />
          </>
        ) : (
          <>
            <SelectField
              label="Source"
              value={sourceId}
              onChange={(e) => {
                setSourceId(e.target.value);
                setLicenceId('');
              }}
            >
              <option value="">Choose a source</option>
              {sources
                .filter((s) => s.status === 'active')
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
            </SelectField>
            <SelectField
              label="Licence"
              value={licenceId}
              onChange={(e) => setLicenceId(e.target.value)}
            >
              <option value="">Choose a licence</option>
              {forSource.map((l) => (
                <option key={l.id} value={l.id}>
                  {`${LICENCE_LABEL[l.licence_type]}, ${l.rights_holder}`}
                </option>
              ))}
            </SelectField>
            <SelectField
              label="Kind"
              value={kind}
              onChange={(e) => setKind(e.target.value as LibraryContentKind)}
            >
              {ASSET_KINDS.map((k) => (
                <option key={k} value={k}>
                  {KIND_LABEL[k]}
                </option>
              ))}
            </SelectField>
          </>
        )}
        <RefusalList lines={w.lines} />
      </ReasonDialog>
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// ADM-31: moves, re-link, duplicate mark, details, upload, image
// ---------------------------------------------------------------------------------------------

const NO_CHECKLIST = {
  people_shown: false,
  model_release: false,
  no_watermark: false,
  interior: false,
  not_ai_stock: false,
};

/**
 * The moves the graph allows from the asset's status (one source of truth with the API). Each asks
 * for a reason (C1; C2 for reject and remove); approve carries the checklist. A refusal lists every
 * missing item in words.
 */
export function AssetMoves({ asset, canAct }: { asset: LibraryAsset; canAct: boolean }) {
  const w = useWrite();
  const [to, setTo] = useState<LibraryAssetStatus | null>(null);
  const [checklist, setChecklist] = useState(NO_CHECKLIST);
  const moves = staffMoves(asset.status);
  if (moves.length === 0) {
    return (
      <p className="t-body t-secondary">
        No staff move is open from {STATUS_LABEL[asset.status].toLowerCase()}.
      </p>
    );
  }
  if (!canAct) {
    return (
      <span className={styles.actions}>
        {moves.map((m) => (
          <Locked key={m} label={moveLabel(m)} />
        ))}
      </span>
    );
  }
  const destructive = to !== null && DESTRUCTIVE_MOVES.has(to);
  const level: ReasonLevel = destructive ? 'C2' : 'C1';
  const body: Record<string, string> = {
    published: 'Members see it in the Studio with its credit line.',
    approved: 'Answer each question about the photo. People shown need a model release.',
    rejected: 'It never reaches members. This cannot be undone.',
    removed: 'It leaves every member surface at once. This cannot be undone.',
  };
  return (
    <>
      <span className={styles.actions}>
        {moves.map((m) => (
          <Button
            key={m}
            size="sm"
            variant={
              DESTRUCTIVE_MOVES.has(m) ? 'destructive' : m === 'published' ? 'primary' : 'secondary'
            }
            disabled={!w.online}
            onClick={() => {
              setTo(m);
              setChecklist(NO_CHECKLIST);
              w.show();
            }}
          >
            {moveLabel(m)}
          </Button>
        ))}
      </span>
      <ReasonDialog
        open={w.open && to !== null}
        title={to ? `${moveLabel(to)}?` : ''}
        body={(to && body[to]) ?? `The asset moves to ${to ? STATUS_LABEL[to].toLowerCase() : ''}.`}
        confirmLabel={to ? moveLabel(to) : ''}
        confirmLoadingLabel="Saving"
        destructive={destructive}
        level={level}
        submitting={w.submitting}
        error={!w.online ? OFFLINE_LINE : null}
        confirmDisabled={!w.online}
        onConfirm={(reason) =>
          void w.run(async () => {
            await adminSend(
              'POST',
              `/studio/library/assets/${asset.id}/transition`,
              { to_status: to, ...(to === 'approved' ? { checklist } : {}) },
              LibraryAsset,
              reason,
            );
            return `Moved to ${STATUS_LABEL[to!].toLowerCase()}`;
          })
        }
        onClose={w.close}
      >
        {to === 'approved' ? (
          <fieldset className={styles.stack}>
            <legend className="t-caption t-secondary">Checklist</legend>
            <CheckboxField
              label="People are shown"
              checked={checklist.people_shown}
              onChange={(e) => setChecklist({ ...checklist, people_shown: e.target.checked })}
            />
            <CheckboxField
              label="A model release is on file"
              checked={checklist.model_release}
              onChange={(e) => setChecklist({ ...checklist, model_release: e.target.checked })}
            />
            <CheckboxField
              label="No watermark or logo"
              checked={checklist.no_watermark}
              onChange={(e) => setChecklist({ ...checklist, no_watermark: e.target.checked })}
            />
            <CheckboxField
              label="It is an interior"
              checked={checklist.interior}
              onChange={(e) => setChecklist({ ...checklist, interior: e.target.checked })}
            />
            <CheckboxField
              label="It is not AI-generated stock"
              checked={checklist.not_ai_stock}
              onChange={(e) => setChecklist({ ...checklist, not_ai_stock: e.target.checked })}
            />
          </fieldset>
        ) : null}
        <RefusalList lines={w.lines} />
      </ReasonDialog>
    </>
  );
}

/** Re-link to a new licence of the same source (D-TC-41): the asset goes back to review. */
export function Relink({
  asset,
  licences,
  canAct,
}: {
  asset: LibraryAsset;
  licences: LibraryLicence[];
  canAct: boolean;
}) {
  const w = useWrite();
  const [licenceId, setLicenceId] = useState('');
  const open = ['approved', 'published', 'expired'].includes(asset.status);
  if (!open) return null;
  if (!canAct) return <Locked label="Re-link licence" />;
  const choices = licences.filter(
    (l) => l.source_id === asset.source_id && l.id !== asset.licence_id,
  );
  return (
    <>
      <Button size="sm" variant="secondary" disabled={!w.online} onClick={w.show}>
        Re-link licence
      </Button>
      <ReasonDialog
        open={w.open}
        title="Re-link to a new licence?"
        body="The asset goes back to review and its design leaves the Studio until it is published again."
        confirmLabel="Re-link"
        confirmLoadingLabel="Re-linking"
        level="C1"
        submitting={w.submitting}
        error={!w.online ? OFFLINE_LINE : null}
        confirmDisabled={!w.online || licenceId === ''}
        onConfirm={(reason) =>
          void w.run(async () => {
            await adminSend(
              'POST',
              `/studio/library/assets/${asset.id}/relink`,
              { licence_id: licenceId },
              LibraryAsset,
              reason,
            );
            return 'Licence re-linked';
          })
        }
        onClose={w.close}
      >
        <SelectField
          label="New licence"
          value={licenceId}
          onChange={(e) => setLicenceId(e.target.value)}
        >
          <option value="">Choose a licence</option>
          {choices.map((l) => (
            <option key={l.id} value={l.id}>
              {`${LICENCE_LABEL[l.licence_type]}, ${l.rights_holder}`}
            </option>
          ))}
        </SelectField>
        <RefusalList lines={w.lines} />
      </ReasonDialog>
    </>
  );
}

/** Clear the duplicate mark that holds approval (C1). */
export function ClearDuplicate({ asset, canAct }: { asset: LibraryAsset; canAct: boolean }) {
  const w = useWrite();
  if (!canAct) return <Locked label="Clear duplicate mark" />;
  return (
    <>
      <Button size="sm" variant="secondary" disabled={!w.online} onClick={w.show}>
        Clear duplicate mark
      </Button>
      <ReasonDialog
        open={w.open}
        title="Clear the duplicate mark?"
        body="Do this only when the photo is not a copy of the match, or this is the copy to keep. Approval can then go on."
        confirmLabel="Clear mark"
        confirmLoadingLabel="Clearing"
        level="C1"
        submitting={w.submitting}
        error={!w.online ? OFFLINE_LINE : null}
        confirmDisabled={!w.online}
        onConfirm={(reason) =>
          void w.run(async () => {
            await adminSend(
              'POST',
              `/studio/library/assets/${asset.id}/clear-duplicate`,
              {},
              LibraryAsset,
              reason,
            );
            return 'Duplicate mark cleared';
          })
        }
        onClose={w.close}
      >
        <RefusalList lines={w.lines} />
      </ReasonDialog>
    </>
  );
}

/** The metadata form (R): title, summary, category, room and kind. */
export function EditDetails({
  asset,
  categories,
  canAct,
}: {
  asset: LibraryAsset;
  categories: AdminStudioCategory[];
  canAct: boolean;
}) {
  const w = useWrite();
  const current = categories.find((c) => c.id === asset.category_id)?.slug ?? '';
  const [title, setTitle] = useState(asset.title ?? '');
  const [summary, setSummary] = useState(asset.summary ?? '');
  const [slug, setSlug] = useState(current);
  const [room, setRoom] = useState<RoomType | ''>(asset.room_type ?? '');
  const [kind, setKind] = useState<LibraryContentKind>(asset.content_kind);
  // EC-007 (EC-A-07): inspiration tags; '' is "Not tagged" (never guessed by the filters).
  const [homeType, setHomeType] = useState<string>(asset.home_type_band ?? '');
  const [budget, setBudget] = useState<string>(asset.budget_band ?? '');
  const [roomSize, setRoomSize] = useState<string>(asset.room_size_band ?? '');
  if (asset.status === 'removed' || asset.status === 'rejected') return null;
  if (!canAct) return <Locked label="Edit details" />;
  const changes: Record<string, unknown> = {};
  if (title.trim() && title.trim() !== asset.title) changes.title = title.trim();
  if ((summary.trim() || null) !== asset.summary) changes.summary = summary.trim() || null;
  if (slug && slug !== current) changes.category_slug = slug;
  if ((room || null) !== asset.room_type) changes.room_type = room || null;
  if (kind !== asset.content_kind) changes.content_kind = kind;
  if ((homeType || null) !== asset.home_type_band) changes.home_type_band = homeType || null;
  if ((budget || null) !== asset.budget_band) changes.budget_band = budget || null;
  if ((roomSize || null) !== asset.room_size_band) changes.room_size_band = roomSize || null;
  return (
    <>
      <Button
        size="sm"
        variant="secondary"
        disabled={!w.online}
        onClick={() => {
          setTitle(asset.title ?? '');
          setSummary(asset.summary ?? '');
          setSlug(current);
          setRoom(asset.room_type ?? '');
          setKind(asset.content_kind);
          setHomeType(asset.home_type_band ?? '');
          setBudget(asset.budget_band ?? '');
          setRoomSize(asset.room_size_band ?? '');
          w.show();
        }}
      >
        Edit details
      </Button>
      <ReasonDialog
        open={w.open}
        title="Edit details"
        body={
          asset.status === 'published'
            ? 'Members see the change at once.'
            : 'Members see nothing until the asset is published.'
        }
        confirmLabel="Save changes"
        confirmLoadingLabel="Saving"
        level="R"
        submitting={w.submitting}
        error={!w.online ? OFFLINE_LINE : null}
        confirmDisabled={
          !w.online ||
          Object.keys(changes).length === 0 ||
          (title.trim().length > 0 && title.trim().length < 3)
        }
        onConfirm={(reason) =>
          void w.run(async () => {
            await adminSend(
              'PATCH',
              `/studio/library/assets/${asset.id}`,
              changes,
              LibraryAsset,
              reason,
            );
            return 'Details saved';
          })
        }
        onClose={w.close}
      >
        <Field
          label="Title"
          value={title}
          maxLength={80}
          helper="What members read on the card. 3 to 80 characters."
          onChange={(e) => setTitle(e.target.value)}
        />
        <TextAreaField
          label="Summary (optional)"
          value={summary}
          maxLength={280}
          rows={3}
          onChange={(e) => setSummary(e.target.value)}
        />
        <SelectField label="Category" value={slug} onChange={(e) => setSlug(e.target.value)}>
          <option value="">Choose a category</option>
          {categories
            .filter((c) => c.status !== 'inactive')
            .map((c) => (
              <option key={c.id} value={c.slug}>
                {c.status === 'draft' ? `${c.name} (draft)` : c.name}
              </option>
            ))}
        </SelectField>
        <SelectField
          label="Room"
          value={room}
          onChange={(e) => setRoom(e.target.value as RoomType | '')}
        >
          <option value="">Not set</option>
          {ROOM_CHOICES.map((r) => (
            <option key={r} value={r}>
              {ROOM_LABEL[r]}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Kind"
          value={kind}
          onChange={(e) => setKind(e.target.value as LibraryContentKind)}
        >
          {ASSET_KINDS.map((k) => (
            <option key={k} value={k}>
              {KIND_LABEL[k]}
            </option>
          ))}
        </SelectField>
        <BandSelect
          label="Home type"
          value={homeType}
          onChange={setHomeType}
          labels={INSPIRATION_LABEL.home_type}
        />
        <BandSelect
          label="Budget"
          value={budget}
          onChange={setBudget}
          labels={INSPIRATION_LABEL.budget}
        />
        <BandSelect
          label="Room size"
          value={roomSize}
          onChange={setRoomSize}
          labels={INSPIRATION_LABEL.room_size}
        />
        <RefusalList lines={w.lines} />
      </ReasonDialog>
    </>
  );
}

/** EC-007 (EC-A-07): one inspiration tag; "Not tagged" keeps the item out of that filter. */
function BandSelect({
  label,
  value,
  onChange,
  labels,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  labels: Record<string, string>;
}) {
  return (
    <SelectField label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Not tagged</option>
      {Object.entries(labels).map(([v, text]) => (
        <option key={v} value={v}>
          {text}
        </option>
      ))}
    </SelectField>
  );
}

async function sha256Hex(file: File): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Upload the photo of a licensed asset (R): a presigned upload of a holder-owned file with the
 * licence snapshot, then "complete", which queues J-12 and moves the asset to uploaded.
 */
export function UploadPhoto({ asset, canAct }: { asset: LibraryAsset; canAct: boolean }) {
  const w = useWrite();
  const [file, setFile] = useState<File | null>(null);
  if (asset.status !== 'licensed') return null;
  if (!canAct) return <Locked label="Upload photo" />;
  return (
    <>
      <Button size="sm" disabled={!w.online} onClick={w.show}>
        Upload photo
      </Button>
      <ReasonDialog
        open={w.open}
        title="Upload the photo"
        body="JPEG, PNG or WebP. It stays private until the asset is published."
        confirmLabel="Upload"
        confirmLoadingLabel="Uploading"
        level="R"
        submitting={w.submitting}
        error={!w.online ? OFFLINE_LINE : null}
        confirmDisabled={!w.online || file === null}
        onConfirm={(reason) =>
          void w.run(async () => {
            const f = file!;
            const created = await adminSend(
              'POST',
              `/studio/library/assets/${asset.id}/upload`,
              { mime: f.type, size_bytes: f.size, sha256: await sha256Hex(f) },
              CreateFileResult,
              reason,
            );
            const form = new FormData();
            for (const [k, v] of Object.entries(created.upload.fields)) form.append(k, v);
            form.append('file', f);
            const sent = await fetch(created.upload.url, { method: 'POST', body: form });
            if (!sent.ok) throw new AdminApiError('NETWORK');
            await adminSend(
              'POST',
              `/studio/library/assets/${asset.id}/upload/complete`,
              {},
              LibraryAsset,
              reason,
            );
            return 'Photo uploaded. It is checked next.';
          })
        }
        onClose={w.close}
      >
        <label className="t-caption t-secondary">
          Photo file
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
        </label>
        <RefusalList lines={w.lines} />
      </ReasonDialog>
    </>
  );
}

/** The private read is audited with this reason (08 §4.4.3, `X-Access-Reason`). */
const ACCESS_REASON = 'Library asset page: checking the photo';

/**
 * The asset's photo at display size, behind a button so each view is a deliberate, audited read
 * of a 5-minute signed link. Never an external URL.
 */
export function AssetImage({ fileId, title }: { fileId: string; title: string }) {
  const [link, setLink] = useState<AdminFileLink | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'error'>('idle');
  async function load() {
    setState('loading');
    try {
      const res = await fetch(`/api/v1/admin/files/${fileId}`, {
        credentials: 'same-origin',
        headers: {
          accept: 'application/json',
          'x-access-reason': encodeURIComponent(ACCESS_REASON),
        },
      });
      const parsed = res.ok ? AdminFileLink.safeParse(await res.json()) : null;
      if (parsed?.success) {
        setLink(parsed.data);
        setState('idle');
      } else setState('error');
    } catch {
      setState('error');
    }
  }
  if (link) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- short-lived signed link, not a static asset
      <img
        src={link.url}
        alt={`The photo for ${title}`}
        width={link.width ?? undefined}
        height={link.height ?? undefined}
        className={taxonomy.reviewImage}
      />
    );
  }
  return (
    <span className={styles.actions}>
      <Button
        size="sm"
        variant="secondary"
        loading={state === 'loading'}
        onClick={() => void load()}
      >
        Show photo
      </Button>
      {state === 'error' ? (
        <span className="t-caption t-secondary" role="alert">
          We couldn&apos;t load the photo. Try again.
        </span>
      ) : null}
    </span>
  );
}

// ---------------------------------------------------------------------------------------------
// ADM-32: sources, licences and the import form
// ---------------------------------------------------------------------------------------------

/** Add a source (Operations, R). Member and AI channels are not offered (D-TC-58). */
export function AddSource({ canAct }: { canAct: boolean }) {
  const w = useWrite();
  const [channel, setChannel] = useState<ContentChannel>('tatva_editorial');
  const [name, setName] = useState('');
  const [agreement, setAgreement] = useState('');
  if (!canAct) return <Locked label="Add source" />;
  return (
    <>
      <Button size="sm" variant="secondary" disabled={!w.online} onClick={w.show}>
        Add source
      </Button>
      <ReasonDialog
        open={w.open}
        title="Add a source"
        body="Where library photos come from. Pinterest, Instagram and Houzz are never accepted."
        confirmLabel="Add source"
        confirmLoadingLabel="Adding"
        level="R"
        submitting={w.submitting}
        error={!w.online ? OFFLINE_LINE : null}
        confirmDisabled={!w.online || name.trim().length < 2}
        onConfirm={(reason) =>
          void w.run(async () => {
            await adminSend(
              'POST',
              '/studio/library/sources',
              {
                channel,
                name: name.trim(),
                ...(agreement.trim() ? { agreement_ref: agreement.trim() } : {}),
              },
              LibrarySource,
              reason,
            );
            return `${name.trim()} added`;
          })
        }
        onClose={w.close}
      >
        <SelectField
          label="Channel"
          value={channel}
          onChange={(e) => setChannel(e.target.value as ContentChannel)}
        >
          {SOURCE_CHANNELS.map((c) => (
            <option key={c} value={c}>
              {CHANNEL_LABEL[c]}
            </option>
          ))}
        </SelectField>
        <Field
          label="Name"
          value={name}
          maxLength={120}
          onChange={(e) => setName(e.target.value)}
        />
        <Field
          label="Agreement reference (optional)"
          value={agreement}
          maxLength={200}
          helper="The signed agreement's number. Contact details stay in the agreement."
          onChange={(e) => setAgreement(e.target.value)}
        />
        <RefusalList lines={w.lines} />
      </ReasonDialog>
    </>
  );
}

const LICENCE_TYPES = Object.keys(LICENCE_LABEL) as LicenceId[];
const dayIso = (d: string) => (d ? new Date(`${d}T00:00:00.000Z`).toISOString() : undefined);

/** Add a licence (Operations, R). The terms never change once saved (D-TC-41). */
export function AddLicence({ canAct, sources }: { canAct: boolean; sources: LibrarySource[] }) {
  const w = useWrite();
  const [f, setF] = useState({
    source_id: '',
    licence_type: 'tatva-assignment' as LicenceId,
    rights_holder: '',
    creator_name: '',
    attribution_text: '',
    allowed_commercial: true,
    allowed_edit: false,
    attribution_required: true,
    hotlink_only: false,
    review_due: '',
    expires: '',
  });
  if (!canAct) return <Locked label="Add licence" />;
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF({ ...f, [k]: v });
  const ready =
    f.source_id !== '' &&
    f.rights_holder.trim().length >= 2 &&
    f.review_due !== '' &&
    (!f.attribution_required || f.attribution_text.trim() !== '');
  return (
    <>
      <Button size="sm" variant="secondary" disabled={!w.online} onClick={w.show}>
        Add licence
      </Button>
      <ReasonDialog
        open={w.open}
        title="Add a licence"
        body="Check every term against the signed agreement. Terms never change once saved; new terms are a new licence."
        confirmLabel="Add licence"
        confirmLoadingLabel="Adding"
        level="R"
        submitting={w.submitting}
        error={!w.online ? OFFLINE_LINE : null}
        confirmDisabled={!w.online || !ready}
        onConfirm={(reason) =>
          void w.run(async () => {
            await adminSend(
              'POST',
              '/studio/library/licences',
              {
                source_id: f.source_id,
                licence_type: f.licence_type,
                rights_holder: f.rights_holder.trim(),
                ...(f.creator_name.trim() ? { creator_name: f.creator_name.trim() } : {}),
                allowed_commercial: f.allowed_commercial,
                allowed_edit: f.allowed_edit,
                attribution_required: f.attribution_required,
                ...(f.attribution_text.trim()
                  ? { attribution_text: f.attribution_text.trim() }
                  : {}),
                hotlink_only: f.hotlink_only,
                review_due_at: dayIso(f.review_due),
                ...(f.expires ? { expires_at: dayIso(f.expires) } : {}),
              },
              LibraryLicence,
              reason,
            );
            return 'Licence added';
          })
        }
        onClose={w.close}
      >
        <SelectField
          label="Source"
          value={f.source_id}
          onChange={(e) => set('source_id', e.target.value)}
        >
          <option value="">Choose a source</option>
          {sources.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Licence type"
          value={f.licence_type}
          onChange={(e) => set('licence_type', e.target.value as LicenceId)}
        >
          {LICENCE_TYPES.map((t) => (
            <option key={t} value={t}>
              {LICENCE_LABEL[t]}
            </option>
          ))}
        </SelectField>
        <Field
          label="Rights holder"
          value={f.rights_holder}
          maxLength={200}
          onChange={(e) => set('rights_holder', e.target.value)}
        />
        <Field
          label="Creator (optional)"
          value={f.creator_name}
          maxLength={200}
          onChange={(e) => set('creator_name', e.target.value)}
        />
        <TextAreaField
          label="Attribution text"
          value={f.attribution_text}
          maxLength={500}
          rows={2}
          helper="Shown to members word for word under the photo."
          onChange={(e) => set('attribution_text', e.target.value)}
        />
        <CheckboxField
          label="Attribution is required"
          checked={f.attribution_required}
          onChange={(e) => set('attribution_required', e.target.checked)}
        />
        <CheckboxField
          label="Commercial use is allowed"
          checked={f.allowed_commercial}
          onChange={(e) => set('allowed_commercial', e.target.checked)}
        />
        <CheckboxField
          label="Edits are allowed"
          checked={f.allowed_edit}
          onChange={(e) => set('allowed_edit', e.target.checked)}
        />
        <CheckboxField
          label="Link only (no stored copy)"
          helper="An asset on a link-only licence can never be licensed or published."
          checked={f.hotlink_only}
          onChange={(e) => set('hotlink_only', e.target.checked)}
        />
        <Field
          label="Review due"
          type="date"
          value={f.review_due}
          onChange={(e) => set('review_due', e.target.value)}
        />
        <Field
          label="Ends (optional)"
          type="date"
          value={f.expires}
          onChange={(e) => set('expires', e.target.value)}
        />
        <RefusalList lines={w.lines} />
      </ReasonDialog>
    </>
  );
}

/** Edit a licence: only the end date (earlier), the review date and the takedown contact. */
export function EditLicence({ licence, canAct }: { licence: LibraryLicence; canAct: boolean }) {
  const w = useWrite();
  const [review, setReview] = useState(licence.review_due_at.slice(0, 10));
  const [expires, setExpires] = useState(licence.expires_at?.slice(0, 10) ?? '');
  const [contact, setContact] = useState(licence.takedown_contact ?? '');
  if (!canAct) return null;
  const changes: Record<string, unknown> = {};
  if (review !== licence.review_due_at.slice(0, 10)) changes.review_due_at = dayIso(review);
  if (expires && expires !== licence.expires_at?.slice(0, 10)) changes.expires_at = dayIso(expires);
  if ((contact.trim() || null) !== licence.takedown_contact)
    changes.takedown_contact = contact.trim() || null;
  return (
    <>
      <button
        type="button"
        className={styles.linkButton}
        aria-label={`Edit dates of ${LICENCE_LABEL[licence.licence_type]}, ${licence.rights_holder}`}
        aria-disabled={!w.online || undefined}
        onClick={() => {
          if (w.online) w.show();
        }}
      >
        Edit dates
      </button>
      <ReasonDialog
        open={w.open}
        title="Edit licence dates"
        body="Only these can change. The end date can only move earlier."
        confirmLabel="Save changes"
        confirmLoadingLabel="Saving"
        level="R"
        submitting={w.submitting}
        error={!w.online ? OFFLINE_LINE : null}
        confirmDisabled={!w.online || Object.keys(changes).length === 0}
        onConfirm={(reason) =>
          void w.run(async () => {
            await adminSend(
              'PATCH',
              `/studio/library/licences/${licence.id}`,
              changes,
              LibraryLicence,
              reason,
            );
            return 'Licence saved';
          })
        }
        onClose={w.close}
      >
        <Field
          label="Review due"
          type="date"
          value={review}
          onChange={(e) => setReview(e.target.value)}
        />
        <Field
          label="Ends"
          type="date"
          value={expires}
          onChange={(e) => setExpires(e.target.value)}
        />
        <Field
          label="Takedown contact (optional)"
          value={contact}
          maxLength={200}
          onChange={(e) => setContact(e.target.value)}
        />
        <RefusalList lines={w.lines} />
      </ReasonDialog>
    </>
  );
}

/**
 * Start an import (Super admin, J-36, D-TC-51). It is refused in production and while licensed
 * content is off; only a test adapter exists, so no provider is ever called.
 */
export function StartImport({
  canImport,
  sources,
  licences,
}: {
  canImport: boolean;
  sources: LibrarySource[];
  licences: LibraryLicence[];
}): ReactNode {
  const w = useWrite();
  const [sourceId, setSourceId] = useState('');
  const [licenceId, setLicenceId] = useState('');
  const [queries, setQueries] = useState('');
  if (!canImport) return <Locked label="Start import" line={SUPER_LINE} />;
  const providers = sources.filter((s) => s.channel === 'licensed_provider');
  const terms = queries
    .split('\n')
    .map((q) => q.trim())
    .filter((q) => q.length > 0);
  const ready =
    sourceId !== '' &&
    licenceId !== '' &&
    terms.length >= 1 &&
    terms.length <= 10 &&
    terms.every((t) => t.length <= 60);
  return (
    <>
      <Button size="sm" variant="secondary" disabled={!w.online} onClick={w.show}>
        Start import
      </Button>
      <ReasonDialog
        open={w.open}
        title="Start an import"
        body="Imports run from a licensed provider into Uploaded; nothing is published. They are refused while licensed content is off."
        confirmLabel="Start import"
        confirmLoadingLabel="Starting"
        level="R"
        submitting={w.submitting}
        error={!w.online ? OFFLINE_LINE : null}
        confirmDisabled={!w.online || !ready}
        onConfirm={(reason) =>
          void w.run(async () => {
            await adminSend(
              'POST',
              '/studio/library/import',
              { source_id: sourceId, licence_id: licenceId, queries: terms },
              LibraryImportStarted,
              reason,
            );
            return 'Import queued. Its result is in the audit log.';
          })
        }
        onClose={w.close}
      >
        <SelectField
          label="Provider source"
          value={sourceId}
          onChange={(e) => {
            setSourceId(e.target.value);
            setLicenceId('');
          }}
        >
          <option value="">Choose a source</option>
          {providers.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Licence"
          value={licenceId}
          onChange={(e) => setLicenceId(e.target.value)}
        >
          <option value="">Choose a licence</option>
          {licences
            .filter((l) => l.source_id === sourceId)
            .map((l) => (
              <option key={l.id} value={l.id}>
                {LICENCE_LABEL[l.licence_type]}
              </option>
            ))}
        </SelectField>
        <TextAreaField
          label="Search terms"
          value={queries}
          rows={4}
          helper="One per line, up to 10, each up to 60 characters."
          onChange={(e) => setQueries(e.target.value)}
        />
        <RefusalList lines={w.lines} />
      </ReasonDialog>
    </>
  );
}
