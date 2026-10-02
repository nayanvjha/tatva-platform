'use client';

import { AdminCategory, type UpdateCategory } from '@tatva/contracts';
import { usePathname, useRouter } from 'next/navigation';
import { useState } from 'react';
import { ReasonDialog, type ReasonLevel } from '@/components/admin/ReasonDialog';
import { SUPER_ONLY } from '@/components/admin/taxonomy';
import styles from '@/components/admin/taxonomy.module.css';
import { Button } from '@/components/ui/Button';
import { CheckboxField, Field, SelectField, TextAreaField } from '@/components/ui/Field';
import { Banner } from '@/components/ui/Status';
import { AdminApiError, adminSend, writeMessage } from '@/lib/admin-client';

type Role = 'ops' | 'support' | 'super_admin';
type Action = 'save' | 'publish' | 'deactivate' | 'reactivate';

/**
 * ADM-14 editor (04 §ADM-14). Ops edit a draft's descriptive fields only; publish, deactivate,
 * reactivate and the internal target are super admin (12 §6.1 rows 19 to 22). Support reads.
 * Every change asks for a reason, at the level 12 §6.1 sets.
 */
export function CategoryEditor({
  category,
  role,
  replacements,
}: {
  category: AdminCategory;
  role: Role;
  replacements: { id: string; name: string }[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const isSuper = role === 'super_admin';
  const canEditFields = isSuper || (role === 'ops' && category.status === 'draft');

  const [name, setName] = useState(category.name);
  const [description, setDescription] = useState(category.description ?? '');
  const [sortOrder, setSortOrder] = useState(String(category.sort_order));
  const [coa, setCoa] = useState(category.requires_registration === 'coa');
  const [target, setTarget] = useState(
    category.target_count === null ? '' : String(category.target_count),
  );
  const [action, setAction] = useState<Action | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [inUse, setInUse] = useState<number | null>(null);
  const [replacement, setReplacement] = useState('');
  const [done, setDone] = useState<string | null>(null);

  const changes: UpdateCategory = {};
  if (name.trim() !== category.name) changes.name = name.trim();
  if ((description.trim() || null) !== category.description)
    changes.description = description.trim() || null;
  if (sortOrder !== String(category.sort_order) && /^\d+$/.test(sortOrder))
    changes.sort_order = Number(sortOrder);
  if (coa !== (category.requires_registration === 'coa'))
    changes.requires_registration = coa ? 'coa' : null;
  if (isSuper && target !== (category.target_count === null ? '' : String(category.target_count))) {
    if (target === '') changes.target_count = null;
    else if (/^\d+$/.test(target)) changes.target_count = Number(target);
  }
  const dirty = Object.keys(changes).length > 0;
  const nameError = name.trim().length < 2 ? 'Enter a name of at least 2 characters.' : null;

  function open(next: Action) {
    setError(null);
    setInUse(null);
    setReplacement('');
    setAction(next);
  }

  async function run(reason: string) {
    if (!action) return;
    setSubmitting(true);
    setError(null);
    try {
      let result: AdminCategory;
      if (action === 'publish') {
        result = await adminSend(
          'POST',
          `/taxonomy/categories/${category.id}/publish`,
          {},
          AdminCategory,
          reason,
        );
        setDone(`Published version ${result.version}. The apps show it within 60 seconds.`);
      } else {
        const body: UpdateCategory =
          action === 'save'
            ? changes
            : action === 'reactivate'
              ? { status: 'active' }
              : { status: 'inactive', ...(replacement ? { replacement_id: replacement } : {}) };
        result = await adminSend(
          'PATCH',
          `/taxonomy/categories/${category.id}`,
          body,
          AdminCategory,
          reason,
        );
        setDone(
          action === 'save'
            ? 'Saved.'
            : action === 'reactivate'
              ? `Reactivated. Version ${result.version}.`
              : `Deactivated. ${result.affected?.primary_count ?? 0} professionals had it as their main category.`,
        );
      }
      setAction(null);
      router.replace(pathname, { scroll: false });
    } catch (err) {
      if (err instanceof AdminApiError && err.code === 'IN_USE') {
        setInUse(typeof err.details.primary_count === 'number' ? err.details.primary_count : 0);
        setError(null);
      } else {
        setError(writeMessage(err, category.name));
      }
    } finally {
      setSubmitting(false);
    }
  }

  const dialog: Record<Action, { title: string; body: string; label: string; level: ReasonLevel }> =
    {
      save: {
        title: `Save ${category.name}?`,
        body:
          category.status === 'active'
            ? 'This category is live. The apps show the change within 60 seconds.'
            : 'The draft is updated. Nothing is published.',
        label: 'Save',
        level: 'R',
      },
      publish: {
        title: `Publish ${category.name}?`,
        body: `The apps show this change within 60 seconds. ${category.verified_count} verified professionals use this category.`,
        label: 'Publish',
        level: 'C1',
      },
      deactivate: {
        title: `Deactivate ${category.name}?`,
        body:
          inUse !== null
            ? `${inUse} professionals use ${category.name} as their main category. Choose the category to suggest to them before deactivating; they are asked to pick a new main category.`
            : 'It disappears from the apps within 60 seconds. Professionals who use it stay listed under their other active categories.',
        label: 'Deactivate',
        level: 'C2',
      },
      reactivate: {
        title: `Reactivate ${category.name}?`,
        body: 'It returns to the apps within 60 seconds.',
        label: 'Reactivate',
        level: 'C1',
      },
    };
  const d = action ? dialog[action] : dialog.save;

  return (
    <section className={styles.section} aria-labelledby="details-heading">
      <div className={styles.sectionHead}>
        <h2 id="details-heading" className="t-title-3">
          Details
        </h2>
      </div>
      {done ? <Banner tone="success" title={done} urgent /> : null}
      {role === 'support' ? (
        <p className={styles.note}>Read only: editing requires the Ops or Super admin role.</p>
      ) : !canEditFields ? (
        <p className={styles.note}>
          This category is live. Only a super admin can edit it. {SUPER_ONLY}
        </p>
      ) : null}
      <div className={styles.form}>
        <Field
          label="Name"
          value={name}
          maxLength={60}
          disabled={!canEditFields}
          error={canEditFields ? nameError : null}
          onChange={(e) => setName(e.target.value)}
        />
        <Field
          label="Sort order"
          inputMode="numeric"
          value={sortOrder}
          disabled={!canEditFields}
          helper="Lower numbers come first in the apps."
          onChange={(e) => setSortOrder(e.target.value.replace(/\D/g, ''))}
        />
        {role === 'support' ? null : (
          <Field
            label="Onboarding target (internal)"
            inputMode="numeric"
            value={target}
            disabled={!isSuper}
            helper={isSuper ? 'Never shown publicly.' : SUPER_ONLY}
            onChange={(e) => setTarget(e.target.value.replace(/\D/g, ''))}
          />
        )}
        <div className={styles.wide}>
          <TextAreaField
            label="Description"
            value={description}
            maxLength={300}
            disabled={!canEditFields}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>
        <div className={styles.wide}>
          <CheckboxField
            label="Requires Council of Architecture registration"
            helper="Professionals in this category must give a COA number."
            checked={coa}
            disabled={!canEditFields}
            onChange={(e) => setCoa(e.target.checked)}
          />
        </div>
      </div>
      {role === 'support' ? null : (
        <div className={styles.actions}>
          <Button
            variant="secondary"
            disabled={!canEditFields || !dirty || nameError !== null}
            onClick={() => open('save')}
          >
            {category.status === 'draft' ? 'Save draft' : 'Save'}
          </Button>
          {category.status === 'draft' ? (
            <Button disabled={!isSuper || dirty} onClick={() => open('publish')}>
              Publish
            </Button>
          ) : null}
          {category.status === 'active' ? (
            <Button variant="destructive" disabled={!isSuper} onClick={() => open('deactivate')}>
              Deactivate
            </Button>
          ) : null}
          {category.status === 'inactive' ? (
            <Button disabled={!isSuper} onClick={() => open('reactivate')}>
              Reactivate
            </Button>
          ) : null}
          {!isSuper ? (
            <span className={styles.note}>Publish and deactivate: {SUPER_ONLY}</span>
          ) : null}
          {isSuper && dirty && category.status === 'draft' ? (
            <span className={styles.note}>Save the draft before publishing.</span>
          ) : null}
        </div>
      )}
      <ReasonDialog
        open={action !== null}
        title={d.title}
        body={d.body}
        confirmLabel={d.label}
        level={d.level}
        destructive={action === 'deactivate'}
        submitting={submitting}
        error={error}
        confirmDisabled={action === 'deactivate' && inUse !== null && !replacement}
        onConfirm={(reason) => void run(reason)}
        onClose={() => setAction(null)}
      >
        {action === 'deactivate' && inUse !== null ? (
          <SelectField
            label="Suggested replacement"
            value={replacement}
            onChange={(e) => setReplacement(e.target.value)}
          >
            <option value="">Choose a category</option>
            {replacements.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </SelectField>
        ) : null}
      </ReasonDialog>
    </section>
  );
}
