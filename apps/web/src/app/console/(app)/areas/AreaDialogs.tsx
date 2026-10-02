'use client';

import { AdminLocality, type UpdateLocality } from '@tatva/contracts';
import { Plus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ReasonDialog } from '@/components/admin/ReasonDialog';
import { SUPER_ONLY } from '@/components/admin/taxonomy';
import styles from '@/components/admin/taxonomy.module.css';
import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import { AdminApiError, adminSend, rejectedField, slugify, writeMessage } from '@/lib/admin-client';

const PIN = /^[1-9][0-9]{5}$/;
const pinError = (pin: string) => (pin && !PIN.test(pin) ? 'Enter a 6-digit pincode.' : null);

function AreaFields({
  name,
  zone,
  pincode,
  set,
  slug,
  errors,
}: {
  name: string;
  zone: string;
  pincode: string;
  set: (field: 'name' | 'zone' | 'pincode', v: string) => void;
  slug?: { value: string; onChange: (v: string) => void; error: string | null };
  errors: { pincode: string | null };
}) {
  return (
    <>
      <Field
        label="Name"
        value={name}
        maxLength={80}
        onChange={(e) => set('name', e.target.value)}
      />
      {slug ? (
        <Field
          label="Slug"
          value={slug.value}
          maxLength={60}
          helper="Used in links. Cannot be changed later."
          error={slug.error}
          onChange={(e) => slug.onChange(e.target.value)}
        />
      ) : null}
      <Field
        label="Zone"
        value={zone}
        maxLength={80}
        onChange={(e) => set('zone', e.target.value)}
      />
      <Field
        label="Pincode"
        inputMode="numeric"
        value={pincode}
        maxLength={6}
        error={errors.pincode}
        onChange={(e) => set('pincode', e.target.value.replace(/\D/g, ''))}
      />
    </>
  );
}

/** "Add locality" (super admin; others see it disabled with the reason). */
export function AddArea({ canEdit }: { canEdit: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ name: '', zone: '', pincode: '' });
  const [slug, setSlug] = useState<string | null>(null);
  const [slugError, setSlugError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const effectiveSlug = slug ?? slugify(f.name);
  const valid =
    f.name.trim().length >= 2 &&
    /^[a-z0-9]+(-[a-z0-9]+)*$/.test(effectiveSlug) &&
    !pinError(f.pincode);

  async function create(reason: string) {
    setSubmitting(true);
    setError(null);
    setSlugError(null);
    try {
      await adminSend(
        'POST',
        '/locations',
        {
          name: f.name.trim(),
          slug: effectiveSlug,
          ...(f.zone.trim() ? { zone: f.zone.trim() } : {}),
          ...(f.pincode ? { pincode: f.pincode } : {}),
        },
        AdminLocality,
        reason,
      );
      setOpen(false);
      router.refresh();
    } catch (err) {
      if (err instanceof AdminApiError && err.code === 'ALREADY_EXISTS')
        setSlugError('A locality with this slug already exists.');
      else if (rejectedField(err) === 'slug')
        setSlugError('Use lower-case letters, numbers and hyphens.');
      else setError(writeMessage(err, f.name.trim() || 'the locality'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <Button
        disabled={!canEdit}
        title={canEdit ? undefined : SUPER_ONLY}
        icon={<Plus size={20} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />}
        onClick={() => {
          setF({ name: '', zone: '', pincode: '' });
          setSlug(null);
          setSlugError(null);
          setError(null);
          setOpen(true);
        }}
      >
        Add locality
      </Button>
      <ReasonDialog
        open={open}
        title="Add a Gurugram locality"
        body="Professionals can choose it on their service area within 60 seconds."
        confirmLabel="Add locality"
        level="R"
        submitting={submitting}
        error={error}
        confirmDisabled={!valid}
        onConfirm={(reason) => void create(reason)}
        onClose={() => setOpen(false)}
      >
        <AreaFields
          {...f}
          set={(k, v) => setF((p) => ({ ...p, [k]: v }))}
          slug={{ value: effectiveSlug, onChange: setSlug, error: slugError }}
          errors={{ pincode: pinError(f.pincode) }}
        />
      </ReasonDialog>
    </>
  );
}

/** Row actions: Edit and Turn off / Turn on (super admin). */
export function AreaActions({ locality, canEdit }: { locality: AdminLocality; canEdit: boolean }) {
  const router = useRouter();
  const [mode, setMode] = useState<'edit' | 'toggle' | null>(null);
  const [f, setF] = useState({ name: '', zone: '', pincode: '' });
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const changes: UpdateLocality = {};
  if (f.name.trim() !== locality.name) changes.name = f.name.trim();
  if ((f.zone.trim() || null) !== locality.zone) changes.zone = f.zone.trim() || null;
  if ((f.pincode || null) !== locality.pincode) changes.pincode = f.pincode || null;
  const editValid =
    Object.keys(changes).length > 0 && f.name.trim().length >= 2 && !pinError(f.pincode);

  async function run(reason: string) {
    setSubmitting(true);
    setError(null);
    try {
      const body: UpdateLocality = mode === 'toggle' ? { active: !locality.active } : changes;
      await adminSend('PATCH', `/locations/${locality.id}`, body, AdminLocality, reason);
      setMode(null);
      router.refresh();
    } catch (err) {
      setError(writeMessage(err, locality.name));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <span className={styles.actions}>
      <Button
        variant="tertiary"
        size="sm"
        disabled={!canEdit}
        aria-label={`Edit ${locality.name}`}
        onClick={() => {
          setF({ name: locality.name, zone: locality.zone ?? '', pincode: locality.pincode ?? '' });
          setError(null);
          setMode('edit');
        }}
      >
        Edit
      </Button>
      <Button
        variant="tertiary"
        size="sm"
        disabled={!canEdit}
        aria-label={`${locality.active ? 'Turn off' : 'Turn on'} ${locality.name}`}
        onClick={() => {
          setError(null);
          setMode('toggle');
        }}
      >
        {locality.active ? 'Turn off' : 'Turn on'}
      </Button>
      <ReasonDialog
        open={mode !== null}
        title={
          mode === 'edit'
            ? `Edit ${locality.name}`
            : `${locality.active ? 'Deactivate' : 'Reactivate'} ${locality.name}?`
        }
        body={
          mode === 'edit'
            ? 'The slug stays the same so links keep working.'
            : locality.active
              ? `It disappears from pickers and filters. ${locality.verified_professionals} verified professionals keep it on their profile.`
              : 'It returns to pickers and filters within 60 seconds.'
        }
        confirmLabel={mode === 'edit' ? 'Save' : locality.active ? 'Deactivate' : 'Reactivate'}
        level={mode === 'toggle' && locality.active ? 'C1' : 'R'}
        destructive={mode === 'toggle' && locality.active}
        submitting={submitting}
        error={error}
        confirmDisabled={mode === 'edit' && !editValid}
        onConfirm={(reason) => void run(reason)}
        onClose={() => setMode(null)}
      >
        {mode === 'edit' ? (
          <AreaFields
            {...f}
            set={(k, v) => setF((p) => ({ ...p, [k]: v }))}
            errors={{ pincode: pinError(f.pincode) }}
          />
        ) : null}
      </ReasonDialog>
    </span>
  );
}
