'use client';

import {
  AdminCategory,
  type AdminService,
  type CreateCategory,
  type UpdateCategory,
} from '@tatva/contracts';
import { ChevronDown, Copy, Info, Lock } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { ReasonDialog, type ReasonLevel } from '@/components/admin/ReasonDialog';
import { RoleLocked, SUPER_LINE } from '@/components/admin/RoleLocked';
import styles from '@/components/admin/console.module.css';
import { Button } from '@/components/ui/Button';
import { Field, SelectField, TextAreaField } from '@/components/ui/Field';
import { Stepper } from '@/components/ui/Stepper';
import { Banner } from '@/components/ui/Status';
import { useToast } from '@/components/ui/Toast';
import { useOnline } from '@/components/ui/useOnline';
import {
  AdminApiError,
  adminSend,
  changedSince,
  OFFLINE_LINE,
  rejectedField,
  slugify,
  writeError,
} from '@/lib/admin-client';
import { timeOfDay } from '@/lib/admin-list';
import { ServicesPanel } from './ServicesPanel';

type Role = 'ops' | 'support' | 'super_admin';
type Action = 'saveDraft' | 'publish' | 'save' | 'deactivate' | 'reactivate';
type Status = AdminCategory['status'];

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export const COA_LINE =
  'Professionals in this category must give a Council of Architecture registration number. The title appears on a profile only after the check passes.';
export const SUPPORT_LINE = 'You can view categories. Changes require the Super admin role.';
export const LIVE_READ_ONLY = `Fields are read-only on a live category. ${SUPER_LINE}.`;

/** Every ReasonDialog of the editor, as the admin shell sheet writes it. */
export function editorDialog(
  action: Action,
  name: string,
  version: number,
): {
  title: string;
  body: string;
  label: string;
  busy: string;
  level: ReasonLevel;
  danger?: boolean;
} {
  switch (action) {
    case 'saveDraft':
      return {
        title: 'Save this draft?',
        body: 'The draft is saved. Nothing changes in the apps.',
        label: 'Save draft',
        busy: 'Saving',
        level: 'R',
      };
    case 'publish':
      return {
        title: `Publish ${name}?`,
        body: 'This category appears in the apps within 60 seconds. Professionals can choose it straight away.',
        label: 'Publish category',
        busy: 'Publishing',
        level: 'C1',
      };
    case 'save':
      return {
        title: `Save changes to ${name}?`,
        body: `Changes are live in the apps within 60 seconds. This becomes version ${version + 1}.`,
        label: 'Save changes',
        busy: 'Saving',
        level: 'R',
      };
    case 'deactivate':
      return {
        title: `Deactivate ${name}?`,
        body: 'It leaves the category pickers within 60 seconds. Professionals who already use it keep it until they edit their profile.',
        label: 'Deactivate category',
        busy: 'Deactivating',
        level: 'C2',
        danger: true,
      };
    case 'reactivate':
      return {
        title: `Reactivate ${name}?`,
        body: 'It returns to the category pickers within 60 seconds.',
        label: 'Reactivate category',
        busy: 'Reactivating',
        level: 'C1',
      };
  }
}

/** "This category was changed by Ritu Malhotra at 3:05 pm. Reload to see the current version." */
export function conflictLine(by: string | null, at: string) {
  return `This category was changed${by ? ` by ${by}` : ''} at ${timeOfDay(at)}. Reload to see the current version.`;
}

/** Who may do what on the editor (12 §6.1 rows 19 to 23, admin shell 31.7). */
export function editorRights(role: Role, status: Status, isNew: boolean) {
  const isSuper = role === 'super_admin';
  return {
    readOnly: role === 'support' || (role === 'ops' && status !== 'draft'),
    showTarget: role !== 'support',
    targetEditable: isSuper,
    slugEditable: isNew,
    liveLine: role === 'ops' && status !== 'draft',
  };
}

/**
 * ADM-14 editor (admin shell 31.7): fields on the left (8 of 12), Services on the right (4 of
 * 12), stacked below 1280. Actions by status and role: a draft has Publish category and Save
 * draft (Operations: Save draft, with Publish disabled and the role line); a live category has
 * Save changes and, set apart, Deactivate category; an inactive one has Reactivate category.
 * Support reads, with one line instead of the actions. Every write asks for a reason; success is
 * a toast. If someone saved first, a warning names who and when, the action row is removed and
 * the typed reason is kept to copy.
 */
export function CategoryEditor({
  category,
  role,
  services,
  replacements,
}: {
  /** null: a new category that is not saved yet. */
  category: AdminCategory | null;
  role: Role;
  services: AdminService[] | null;
  replacements: { id: string; name: string }[];
}) {
  const router = useRouter();
  const toast = useToast();
  const online = useOnline();
  const isNew = category === null;
  const status: Status = category?.status ?? 'draft';
  const rights = editorRights(role, status, isNew);
  const isSuper = role === 'super_admin';
  const nameRef = useRef<HTMLInputElement>(null);
  const slugRef = useRef<HTMLInputElement>(null);

  const [name, setName] = useState(category?.name ?? '');
  const [slug, setSlug] = useState<string | null>(null);
  const [description, setDescription] = useState(category?.description ?? '');
  const [sortOrder, setSortOrder] = useState(category?.sort_order ?? 0);
  const [coa, setCoa] = useState(category?.requires_registration === 'coa');
  const [target, setTarget] = useState(
    category?.target_count == null ? '' : String(category.target_count),
  );
  const [nameError, setNameError] = useState<string | null>(null);
  const [slugError, setSlugError] = useState<string | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [inUse, setInUse] = useState<number | null>(null);
  const [replacement, setReplacement] = useState('');
  const [replacementError, setReplacementError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<{
    by: string | null;
    at: string;
    reason: string;
  } | null>(null);

  const effectiveSlug = slug ?? slugify(name);
  const frozen = conflict !== null;
  const readOnly = rights.readOnly || frozen;
  const off = !online;

  const changes: UpdateCategory = {};
  if (category) {
    if (name.trim() !== category.name) changes.name = name.trim();
    if ((description.trim() || null) !== category.description)
      changes.description = description.trim() || null;
    if (sortOrder !== category.sort_order) changes.sort_order = sortOrder;
    if (coa !== (category.requires_registration === 'coa'))
      changes.requires_registration = coa ? 'coa' : null;
    if (isSuper && target !== (category.target_count == null ? '' : String(category.target_count)))
      changes.target_count = target === '' ? null : Number(target);
  }
  const dirty = Object.keys(changes).length > 0;

  /** Field errors before any dialog opens; focus goes to the first field in error. */
  function validate(): boolean {
    const n = name.trim();
    const ne =
      n.length === 0 ? 'Enter a name.' : n.length < 2 ? 'Use at least 2 characters.' : null;
    const se =
      isNew && !SLUG.test(effectiveSlug)
        ? effectiveSlug
          ? 'Use lower-case letters, numbers and hyphens.'
          : 'Enter a slug.'
        : null;
    setNameError(ne);
    setSlugError(se);
    if (ne) nameRef.current?.focus();
    else if (se) slugRef.current?.focus();
    return !ne && !se;
  }

  function open(next: Action) {
    if ((next === 'saveDraft' || next === 'save' || next === 'publish') && !validate()) return;
    setError(null);
    setInUse(null);
    setReplacement('');
    setReplacementError(null);
    setAction(next);
  }

  async function run(reason: string) {
    if (!action) return;
    setSubmitting(true);
    setError(null);
    try {
      if (!category) {
        const body: CreateCategory = {
          name: name.trim(),
          slug: effectiveSlug,
          sort_order: sortOrder,
          ...(description.trim() ? { description: description.trim() } : {}),
          ...(coa ? { requires_registration: 'coa' as const } : {}),
          ...(isSuper && target !== '' ? { target_count: Number(target) } : {}),
        };
        const created = await adminSend(
          'POST',
          '/taxonomy/categories',
          body,
          AdminCategory,
          reason,
        );
        setAction(null);
        toast('Draft saved');
        router.push(`/categories/${created.id}`);
        return;
      }
      const ifUpdatedAt = category.updated_at;
      const patch = (body: UpdateCategory, at = ifUpdatedAt) =>
        adminSend(
          'PATCH',
          `/taxonomy/categories/${category.id}`,
          { ...body, if_updated_at: at },
          AdminCategory,
          reason,
        );
      let result: AdminCategory;
      if (action === 'publish') {
        // Unsaved edits are saved first, with the same reason, then the draft is published.
        const at = dirty ? (await patch(changes)).updated_at : ifUpdatedAt;
        result = await adminSend(
          'POST',
          `/taxonomy/categories/${category.id}/publish`,
          { if_updated_at: at },
          AdminCategory,
          reason,
        );
        toast(`Published. Version ${result.version} is live.`);
      } else if (action === 'saveDraft') {
        result = await patch(changes);
        toast('Draft saved');
      } else if (action === 'save') {
        result = await patch(changes);
        setAction(null);
        toast(`Saved. Version ${result.version} is live.`);
        router.push(`/categories?changed=${category.id}`);
        return;
      } else if (action === 'deactivate') {
        result = await patch({
          status: 'inactive',
          ...(replacement ? { replacement_id: replacement } : {}),
        });
        toast('Category deactivated');
      } else {
        result = await patch({ status: 'active' });
        toast('Category reactivated');
      }
      setAction(null);
      router.refresh();
    } catch (err) {
      const changed = changedSince(err);
      if (changed) {
        setAction(null);
        setConflict({ ...changed, reason });
      } else if (err instanceof AdminApiError && err.code === 'IN_USE') {
        setInUse(typeof err.details.primary_count === 'number' ? err.details.primary_count : 0);
      } else if (err instanceof AdminApiError && err.code === 'ALREADY_EXISTS') {
        setAction(null);
        setSlugError('This slug is already used. Choose another.');
        slugRef.current?.focus();
      } else if (rejectedField(err) === 'name') {
        setAction(null);
        setNameError('Enter a name.');
      } else {
        setError(writeError(err));
      }
    } finally {
      setSubmitting(false);
    }
  }

  const d = editorDialog(
    action ?? 'save',
    category?.name ?? (name.trim() || 'this category'),
    category?.version ?? 0,
  );
  const B = (
    label: string,
    act: Action,
    variant: 'primary' | 'secondary' | 'destructive',
    describedBy?: string,
  ) => (
    <Button
      size="sm"
      variant={variant}
      disabled={
        off ||
        describedBy !== undefined ||
        (act === 'saveDraft' && !isNew && !dirty) ||
        (act === 'save' && !dirty)
      }
      aria-describedby={describedBy}
      onClick={() => open(act)}
    >
      {label}
    </Button>
  );

  let actions = null;
  if (role === 'support') {
    actions = <Banner tone="neutral" icon={Lock} title={SUPPORT_LINE} />;
  } else if (isNew) {
    actions = <div className={styles.actions}>{B('Save draft', 'saveDraft', 'primary')}</div>;
  } else if (status === 'draft') {
    actions = isSuper ? (
      <div className={styles.actions}>
        {B('Publish category', 'publish', 'primary')}
        {B('Save draft', 'saveDraft', 'secondary')}
      </div>
    ) : (
      <div className={styles.actions}>
        {B('Save draft', 'saveDraft', 'primary')}
        <RoleLocked>{(id) => B('Publish category', 'publish', 'secondary', id)}</RoleLocked>
      </div>
    );
  } else if (status === 'active') {
    actions = isSuper ? (
      <div className={styles.actions}>
        {B('Save changes', 'save', 'primary')}
        <span className={styles.apart}>
          {B('Deactivate category', 'deactivate', 'destructive')}
        </span>
      </div>
    ) : (
      <div className={styles.actions}>
        <RoleLocked>{(id) => B('Save changes', 'save', 'primary', id)}</RoleLocked>
        <span className={styles.apart}>
          <RoleLocked>
            {(id) => B('Deactivate category', 'deactivate', 'destructive', id)}
          </RoleLocked>
        </span>
      </div>
    );
  } else {
    actions = isSuper ? (
      <div className={styles.actions}>{B('Reactivate category', 'reactivate', 'primary')}</div>
    ) : (
      <div className={styles.actions}>
        <RoleLocked>{(id) => B('Reactivate category', 'reactivate', 'primary', id)}</RoleLocked>
      </div>
    );
  }

  return (
    <>
      {conflict ? (
        <>
          <Banner
            tone="warning"
            urgent
            title={conflictLine(conflict.by, conflict.at)}
            action={
              <button
                type="button"
                className={styles.linkButton}
                onClick={() => window.location.reload()}
              >
                Reload
              </button>
            }
          />
          <details className={`${styles.region} ${styles.unsaved}`}>
            <summary>
              <ChevronDown size={16} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
              Your unsaved reason
            </summary>
            <p className={styles.unsavedText}>{conflict.reason}</p>
            <button
              type="button"
              className={styles.linkButton}
              onClick={() => void navigator.clipboard?.writeText(conflict.reason)}
            >
              <Copy size={16} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
              &nbsp;Copy
            </button>
          </details>
        </>
      ) : null}
      <div className={styles.cols}>
        <div className={styles.stack}>
          <section className={styles.region} aria-label="Category details">
            <div className={styles.two}>
              <Field
                ref={nameRef}
                label="Name"
                value={name}
                maxLength={60}
                readOnly={readOnly}
                disabled={off}
                error={nameError}
                onChange={(e) => {
                  setName(e.target.value);
                  if (nameError) setNameError(null);
                }}
              />
              <Field
                ref={slugRef}
                label="Slug"
                value={isNew ? effectiveSlug : (category?.slug ?? '')}
                maxLength={60}
                readOnly={!rights.slugEditable || readOnly}
                disabled={off}
                error={slugError}
                helper={
                  rights.slugEditable
                    ? 'Fills from the name until you edit it.'
                    : 'Fixed after the first save.'
                }
                onChange={(e) => {
                  setSlug(e.target.value);
                  if (slugError) setSlugError(null);
                }}
              />
            </div>
            <TextAreaField
              label="Description"
              value={description}
              maxLength={300}
              rows={2}
              readOnly={readOnly}
              disabled={off}
              onChange={(e) => setDescription(e.target.value)}
            />
            <div className={styles.two}>
              <Stepper
                label="Sort order"
                value={sortOrder}
                onChange={setSortOrder}
                readOnly={readOnly}
                disabled={off}
              />
              <SelectField
                label="Registration required"
                value={coa ? 'coa' : 'none'}
                disabled={off || readOnly}
                onChange={(e) => setCoa(e.target.value === 'coa')}
              >
                <option value="none">None</option>
                <option value="coa">Council of Architecture</option>
              </SelectField>
            </div>
            {coa ? <Banner tone="info" icon={Info} title={COA_LINE} /> : null}
            {rights.showTarget ? (
              <Field
                label="Internal target"
                inputMode="numeric"
                value={target}
                readOnly={frozen}
                disabled={off || !rights.targetEditable}
                helper={rights.targetEditable ? 'Internal. Never shown in the apps.' : SUPER_LINE}
                onChange={(e) => setTarget(e.target.value.replace(/\D/g, '').slice(0, 6))}
              />
            ) : null}
            {rights.liveLine ? <span className={styles.roleLine}>{LIVE_READ_ONLY}</span> : null}
          </section>
          {frozen ? null : actions}
        </div>
        <ServicesPanel
          categoryId={category?.id ?? null}
          categoryName={category?.name ?? name}
          categoryStatus={status}
          services={isNew ? [] : services}
          role={role}
          offline={off}
          frozen={frozen}
        />
      </div>
      {role === 'support' ? null : (
        <ReasonDialog
          open={action !== null}
          title={d.title}
          body={d.body}
          confirmLabel={d.label}
          confirmLoadingLabel={d.busy}
          level={d.level}
          destructive={d.danger}
          submitting={submitting}
          error={off ? OFFLINE_LINE : error}
          confirmDisabled={off || (action === 'deactivate' && inUse !== null && !replacement)}
          onConfirmBlocked={() => {
            if (action === 'deactivate' && inUse !== null && !replacement)
              setReplacementError(
                `Choose a replacement category. ${inUse} ${inUse === 1 ? 'professional uses' : 'professionals use'} this one.`,
              );
          }}
          onConfirm={(reason) => void run(reason)}
          onClose={() => setAction(null)}
        >
          {action === 'deactivate' && inUse !== null ? (
            <SelectField
              label="Replacement category"
              value={replacement}
              error={replacementError}
              helper={`${inUse} ${inUse === 1 ? 'professional uses' : 'professionals use'} this as their main category. Choose the category they will be asked to move to.`}
              onChange={(e) => {
                setReplacement(e.target.value);
                setReplacementError(null);
              }}
            >
              <option value="">Choose</option>
              {replacements.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </SelectField>
          ) : null}
        </ReasonDialog>
      )}
    </>
  );
}
