'use client';

import { AdminStyle } from '@tatva/contracts';
import { Plus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ReasonDialog } from '@/components/admin/ReasonDialog';
import { RoleLocked } from '@/components/admin/RoleLocked';
import styles from '@/components/admin/console.module.css';
import { Button } from '@/components/ui/Button';
import { Field, SelectField } from '@/components/ui/Field';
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

/** The line a retire shows when projects carry the style and no replacement is picked. */
export const REPLACEMENT_NEEDED = 'Pick the style these projects move to.';
export const SLUG_TAKEN = 'Another style uses this slug. Choose another.';
export const SLUG_FORMAT = 'Use lowercase letters and numbers joined by hyphens.';

/** What a retire does, with the number of projects that move. */
export function retireBody(s: Pick<AdminStyle, 'projects_count'>): string {
  const n = s.projects_count;
  if (n === 0) return 'It leaves the style pickers. No project carries it.';
  return `It leaves the style pickers. ${n} ${n === 1 ? 'project moves' : 'projects move'} to the replacement.`;
}

/** "Add style" (Operations and Super admin): a draft with name and slug; nobody sees it yet. */
export function AddStyle({ canAdd }: { canAdd: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const online = useOnline();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [slugError, setSlugError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const icon = <Plus size={16} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />;

  if (!canAdd) {
    return (
      <RoleLocked line="Requires Ops role">
        {(id) => (
          <Button size="sm" icon={icon} disabled aria-describedby={id}>
            Add style
          </Button>
        )}
      </RoleLocked>
    );
  }

  async function save(reason: string) {
    setSubmitting(true);
    setError(null);
    setSlugError(null);
    try {
      await adminSend('POST', '/taxonomy/styles', { name, slug }, AdminStyle, reason);
      toast(`${name.trim()} saved as a draft`);
      setOpen(false);
      router.refresh();
    } catch (err) {
      if (err instanceof AdminApiError && err.code === 'ALREADY_EXISTS') setSlugError(SLUG_TAKEN);
      else if (rejectedField(err) === 'slug') setSlugError(SLUG_FORMAT);
      else setError(writeError(err));
    } finally {
      setSubmitting(false);
    }
  }

  const ready = name.trim().length >= 2 && slug.length > 0;
  return (
    <>
      <Button
        size="sm"
        icon={icon}
        disabled={!online}
        onClick={() => {
          setName('');
          setSlug('');
          setSlugTouched(false);
          setError(null);
          setSlugError(null);
          setOpen(true);
        }}
      >
        Add style
      </Button>
      <ReasonDialog
        open={open}
        title="Add a style"
        body="It is saved as a draft. Nobody sees it until a Super admin publishes it."
        confirmLabel="Save draft"
        confirmLoadingLabel="Saving"
        level="R"
        submitting={submitting}
        error={!online ? OFFLINE_LINE : error}
        confirmDisabled={!ready || !online}
        onConfirm={(reason) => void save(reason)}
        onClose={() => setOpen(false)}
      >
        <Field
          label="Name"
          value={name}
          maxLength={40}
          onChange={(e) => {
            setName(e.target.value);
            if (!slugTouched) setSlug(slugify(e.target.value));
          }}
        />
        <Field
          label="Slug"
          value={slug}
          helper="Lowercase words joined by hyphens. Cannot change after publishing."
          error={slugError}
          onChange={(e) => {
            setSlugTouched(true);
            setSlug(e.target.value);
          }}
        />
      </ReasonDialog>
    </>
  );
}

/**
 * Row actions. A draft: "Publish" (Super admin, C1). An active style: "Retire" (Super admin,
 * C2) with the replacement picker, required while projects carry it. Operations see the
 * controls disabled with the role line.
 */
export function StyleRowActions({
  style,
  active,
  canPublish,
}: {
  style: AdminStyle;
  active: AdminStyle[];
  canPublish: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const online = useOnline();
  const [mode, setMode] = useState<'publish' | 'retire' | null>(null);
  const [replacement, setReplacement] = useState('');
  const [needReplacement, setNeedReplacement] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (style.status === 'inactive') return null;
  const publishing = style.status === 'draft';
  const label = publishing ? 'Publish' : 'Retire';

  if (!canPublish) {
    return (
      <RoleLocked>
        {(id) => (
          <button
            type="button"
            className={styles.linkButton}
            aria-disabled="true"
            aria-describedby={id}
            aria-label={`${label} ${style.name}`}
          >
            {label}
          </button>
        )}
      </RoleLocked>
    );
  }

  const choices = active.filter((s) => s.id !== style.id);
  const replacementRequired = !publishing && style.projects_count > 0;

  async function confirm(reason: string) {
    setSubmitting(true);
    setError(null);
    try {
      if (publishing) {
        await adminSend('POST', `/taxonomy/styles/${style.id}/publish`, {}, AdminStyle, reason);
        toast(`${style.name} published`);
      } else {
        await adminSend(
          'POST',
          `/taxonomy/styles/${style.id}/retire`,
          { replacement_id: replacement || null },
          AdminStyle,
          reason,
        );
        toast(`${style.name} retired`);
      }
      setMode(null);
      router.refresh();
    } catch (err) {
      if (err instanceof AdminApiError && err.code === 'STYLE_IN_USE') setNeedReplacement(true);
      else setError(writeError(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className={styles.linkButton}
        aria-label={`${label} ${style.name}`}
        aria-disabled={!online || undefined}
        onClick={() => {
          if (!online) return;
          setReplacement('');
          setNeedReplacement(false);
          setError(null);
          setMode(publishing ? 'publish' : 'retire');
        }}
      >
        {label}
      </button>
      <ReasonDialog
        open={mode !== null}
        title={publishing ? `Publish ${style.name}?` : `Retire ${style.name}?`}
        body={
          publishing
            ? 'It appears in the style pickers and the Ideas filters. A new taxonomy version is recorded.'
            : retireBody(style)
        }
        confirmLabel={publishing ? 'Publish style' : 'Retire style'}
        confirmLoadingLabel={publishing ? 'Publishing' : 'Retiring'}
        destructive={!publishing}
        level={publishing ? 'C1' : 'C2'}
        submitting={submitting}
        error={!online ? OFFLINE_LINE : error}
        confirmDisabled={!online || (replacementRequired && !replacement)}
        onConfirmBlocked={() => setNeedReplacement(true)}
        onConfirm={(reason) => void confirm(reason)}
        onClose={() => setMode(null)}
      >
        {publishing ? null : (
          <SelectField
            label={replacementRequired ? 'Replacement style' : 'Replacement style (optional)'}
            value={replacement}
            error={needReplacement && !replacement ? REPLACEMENT_NEEDED : null}
            onChange={(e) => setReplacement(e.target.value)}
          >
            <option value="">Choose a style</option>
            {choices.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </SelectField>
        )}
      </ReasonDialog>
    </>
  );
}
