'use client';

import { AdminLocality, type UpdateLocality } from '@tatva/contracts';
import { Plus } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { ReasonDialog, REASON_MISSING, reasonHelp } from '@/components/admin/ReasonDialog';
import { RoleLocked } from '@/components/admin/RoleLocked';
import styles from '@/components/admin/console.module.css';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Field, SelectField, TextAreaField } from '@/components/ui/Field';
import { Switch } from '@/components/ui/Switch';
import { useToast } from '@/components/ui/Toast';
import { useOnline } from '@/components/ui/useOnline';
import {
  AdminApiError,
  adminSend,
  OFFLINE_LINE,
  rejectedField,
  slugify,
  writeError,
} from '@/lib/admin-client';
import local from './areas.module.css';

const PIN = /^[1-9][0-9]{5}$/;
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export interface LocalityForm {
  name: string;
  slug: string | null;
  zone: string;
  pincode: string;
  reason: string;
}

export interface LocalityErrors {
  name: string | null;
  slug: string | null;
  pincode: string | null;
  reason: string | null;
}

/** Field errors of the Add and Edit dialogs, as the sheet words them ("Edit dialog, field errors"). */
export function localityErrors(f: LocalityForm, isNew: boolean): LocalityErrors {
  const slug = f.slug ?? slugify(f.name);
  return {
    name: f.name.trim().length < 2 ? 'Enter a name.' : null,
    slug: isNew && !SLUG.test(slug) ? 'Use lower-case letters, numbers and hyphens.' : null,
    pincode:
      f.pincode && !PIN.test(f.pincode) ? 'Enter a 6-digit pincode, or leave it empty.' : null,
    reason: f.reason.trim() ? null : REASON_MISSING,
  };
}

const NO_ERRORS: LocalityErrors = { name: null, slug: null, pincode: null, reason: null };

/** Back on the list after a write: the row holds the subtle ground for the toast duration. */
function useShowChanged() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  return (id: string) => {
    const next = new URLSearchParams(params.toString());
    next.set('changed', id);
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
    router.refresh();
  };
}

/**
 * Add locality and Edit (admin shell 31.8, level R): Name, Slug (fills from the name; fixed after
 * the first save), Zone and "Pincode (optional)" side by side, and "Reason (required)". Below
 * 1024 the Edit dialog also holds the on or off switch, which asks for its own reason.
 */
export function LocalityDialog({
  open,
  locality,
  zones,
  withToggle = false,
  onToggle,
  onClose,
}: {
  open: boolean;
  /** null: Add locality. */
  locality: AdminLocality | null;
  zones: string[];
  withToggle?: boolean;
  onToggle?: () => void;
  onClose: () => void;
}) {
  const toast = useToast();
  const online = useOnline();
  const showChanged = useShowChanged();
  const blank = (): LocalityForm => ({
    name: locality?.name ?? '',
    slug: locality ? locality.slug : null,
    zone: locality?.zone ?? '',
    pincode: locality?.pincode ?? '',
    reason: '',
  });
  const [f, setF] = useState<LocalityForm>(blank);
  const [errors, setErrors] = useState<LocalityErrors>(NO_ERRORS);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setF(blank());
      setErrors(NO_ERRORS);
      setError(null);
    }
  }
  const isNew = locality === null;
  const slug = f.slug ?? slugify(f.name);
  const set = (k: keyof LocalityForm, v: string) => {
    setF((p) => ({ ...p, [k]: v }));
    setErrors((e) => ({ ...e, [k]: null }));
  };

  async function save() {
    const found = localityErrors(f, isNew);
    setErrors(found);
    if (Object.values(found).some(Boolean)) return;
    setSubmitting(true);
    setError(null);
    try {
      let saved: AdminLocality;
      if (isNew) {
        saved = await adminSend(
          'POST',
          '/locations',
          {
            name: f.name.trim(),
            slug,
            ...(f.zone ? { zone: f.zone } : {}),
            ...(f.pincode ? { pincode: f.pincode } : {}),
          },
          AdminLocality,
          f.reason.trim(),
        );
      } else {
        const body: UpdateLocality = {};
        if (f.name.trim() !== locality.name) body.name = f.name.trim();
        if ((f.zone || null) !== locality.zone) body.zone = f.zone || null;
        if ((f.pincode || null) !== locality.pincode) body.pincode = f.pincode || null;
        if (Object.keys(body).length === 0) {
          onClose();
          return;
        }
        saved = await adminSend(
          'PATCH',
          `/locations/${locality.id}`,
          body,
          AdminLocality,
          f.reason.trim(),
        );
      }
      onClose();
      toast(isNew ? 'Locality added' : 'Saved');
      showChanged(saved.id);
    } catch (err) {
      if (err instanceof AdminApiError && err.code === 'ALREADY_EXISTS')
        setErrors((e) => ({ ...e, slug: 'This slug is already used. Choose another.' }));
      else if (rejectedField(err) === 'pincode')
        setErrors((e) => ({ ...e, pincode: 'Enter a 6-digit pincode, or leave it empty.' }));
      else setError(writeError(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog
      open={open}
      title={isNew ? 'Add locality' : `Edit ${locality.name}`}
      confirmLabel={isNew ? 'Add locality' : 'Save'}
      confirmLoadingLabel={isNew ? 'Adding' : 'Saving'}
      submitting={submitting}
      confirmDisabled={!online}
      error={!online ? OFFLINE_LINE : error}
      onConfirm={() => void save()}
      onClose={onClose}
    >
      <Field
        label="Name"
        value={f.name}
        maxLength={80}
        readOnly={submitting}
        error={errors.name}
        onChange={(e) => set('name', e.target.value)}
      />
      <Field
        label="Slug"
        value={slug}
        maxLength={60}
        readOnly={!isNew || submitting}
        error={errors.slug}
        helper={isNew ? 'Fills from the name.' : 'Fixed after the first save.'}
        onChange={(e) => set('slug', e.target.value)}
      />
      <div className={styles.two}>
        <SelectField
          label="Zone"
          value={f.zone}
          disabled={submitting}
          onChange={(e) => set('zone', e.target.value)}
        >
          <option value="">Choose</option>
          {zones.map((z) => (
            <option key={z} value={z}>
              {z}
            </option>
          ))}
        </SelectField>
        <Field
          label="Pincode (optional)"
          inputMode="numeric"
          placeholder="6 digits"
          value={f.pincode}
          maxLength={6}
          readOnly={submitting}
          error={errors.pincode}
          onChange={(e) => set('pincode', e.target.value.replace(/\D/g, ''))}
        />
      </div>
      {withToggle && locality ? (
        <div className={local.toggleRow}>
          <span className={local.toggleText}>
            <span>Shown in area pickers</span>
            <span className={local.toggleSub}>Turning this off asks for its own reason.</span>
          </span>
          <Switch
            checked={locality.active}
            label={`${locality.name}, ${locality.active ? 'shown' : 'hidden'} in area pickers`}
            disabled={submitting || !online}
            onRequest={() => onToggle?.()}
          />
        </div>
      ) : null}
      <TextAreaField
        label="Reason (required)"
        value={f.reason}
        rows={2}
        maxLength={500}
        readOnly={submitting}
        error={errors.reason}
        helper={reasonHelp('R')}
        onChange={(e) => set('reason', e.target.value)}
      />
    </Dialog>
  );
}

/** "Add locality" in the header: Super admin; Operations sees it disabled with the role line. */
export function AddLocality({ canAdd, zones }: { canAdd: boolean; zones: string[] }) {
  const online = useOnline();
  const [open, setOpen] = useState(false);
  const icon = <Plus size={16} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />;
  if (!canAdd) {
    return (
      <RoleLocked>
        {(id) => (
          <Button size="sm" icon={icon} disabled aria-describedby={id}>
            Add locality
          </Button>
        )}
      </RoleLocked>
    );
  }
  return (
    <>
      <Button size="sm" icon={icon} disabled={!online} onClick={() => setOpen(true)}>
        Add locality
      </Button>
      <LocalityDialog open={open} locality={null} zones={zones} onClose={() => setOpen(false)} />
    </>
  );
}

/** "It leaves the area pickers ..." with the count of professionals who keep it. */
export function turnOffBody(l: Pick<AdminLocality, 'verified_professionals'>) {
  const n = l.verified_professionals;
  return `It leaves the area pickers and filters for new choices. ${n} ${n === 1 ? 'professional who serves' : 'professionals who serve'} it keep it until they edit their areas.`;
}

/**
 * Row actions (Super admin): "Edit" and "Turn off" or "Turn on" as text controls named with the
 * locality; below 1024 one "Edit" whose dialog holds the on or off switch.
 */
export function AreaRowActions({ locality, zones }: { locality: AdminLocality; zones: string[] }) {
  const toast = useToast();
  const online = useOnline();
  const showChanged = useShowChanged();
  const [mode, setMode] = useState<'edit' | 'editNarrow' | 'toggle' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const turningOff = locality.active;

  async function toggle(reason: string) {
    setSubmitting(true);
    setError(null);
    try {
      await adminSend(
        'PATCH',
        `/locations/${locality.id}`,
        { active: !locality.active },
        AdminLocality,
        reason,
      );
      setMode(null);
      toast(`${locality.name} ${turningOff ? 'turned off' : 'turned on'}`);
      showChanged(locality.id);
    } catch (err) {
      setError(writeError(err));
    } finally {
      setSubmitting(false);
    }
  }

  const control = (label: string, aria: string, next: 'edit' | 'editNarrow' | 'toggle') => (
    <button
      type="button"
      className={styles.linkButton}
      aria-label={aria}
      aria-disabled={!online || undefined}
      onClick={() => {
        if (!online) return;
        setError(null);
        setMode(next);
      }}
    >
      {label}
    </button>
  );

  return (
    <>
      <span className={`${styles.rowActions} ${styles.wideOnly}`}>
        {control('Edit', `Edit ${locality.name}`, 'edit')}
        {control(
          turningOff ? 'Turn off' : 'Turn on',
          `${turningOff ? 'Turn off' : 'Turn on'} ${locality.name}`,
          'toggle',
        )}
      </span>
      <span className={`${styles.rowActions} ${styles.narrowOnly}`}>
        {control('Edit', `Edit ${locality.name}`, 'editNarrow')}
      </span>
      <LocalityDialog
        open={mode === 'edit' || mode === 'editNarrow'}
        locality={locality}
        zones={zones}
        withToggle={mode === 'editNarrow'}
        onToggle={() => {
          setError(null);
          setMode('toggle');
        }}
        onClose={() => setMode(null)}
      />
      <ReasonDialog
        open={mode === 'toggle'}
        title={`${turningOff ? 'Turn off' : 'Turn on'} ${locality.name}?`}
        body={
          turningOff ? turnOffBody(locality) : 'It appears in the area pickers within 60 seconds.'
        }
        confirmLabel={turningOff ? 'Turn off locality' : 'Turn on locality'}
        confirmLoadingLabel={turningOff ? 'Turning off' : 'Turning on'}
        level="C1"
        destructive={turningOff}
        submitting={submitting}
        error={!online ? OFFLINE_LINE : error}
        confirmDisabled={!online}
        onConfirm={(reason) => void toggle(reason)}
        onClose={() => setMode(null)}
      />
    </>
  );
}
