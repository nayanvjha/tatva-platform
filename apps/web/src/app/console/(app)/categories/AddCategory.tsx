'use client';

import { AdminCategory } from '@tatva/contracts';
import { Plus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ReasonDialog } from '@/components/admin/ReasonDialog';
import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import { adminSend, AdminApiError, rejectedField, slugify, writeMessage } from '@/lib/admin-client';

/** "Add category": a draft; ops propose, a super admin publishes (12 §6.1 row 19). */
export function AddCategory({ role }: { role: 'ops' | 'super_admin' | 'support' }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [slugError, setSlugError] = useState<string | null>(null);

  const effectiveSlug = slugTouched ? slug : slugify(name);
  const valid = name.trim().length >= 2 && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(effectiveSlug);

  async function create(reason: string) {
    setSubmitting(true);
    setError(null);
    setSlugError(null);
    try {
      const created = await adminSend(
        'POST',
        '/taxonomy/categories',
        { name: name.trim(), slug: effectiveSlug },
        AdminCategory,
        reason,
      );
      setOpen(false);
      router.push(`/categories/${created.id}?saved=created`);
    } catch (err) {
      if (err instanceof AdminApiError && err.code === 'ALREADY_EXISTS')
        setSlugError('This slug is already used. Choose another.');
      else if (rejectedField(err) === 'slug')
        setSlugError('Use lower-case letters, numbers and hyphens.');
      else setError(writeMessage(err, name.trim() || 'the category'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <Button
        icon={<Plus size={20} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />}
        onClick={() => {
          setName('');
          setSlug('');
          setSlugTouched(false);
          setError(null);
          setSlugError(null);
          setOpen(true);
        }}
      >
        Add category
      </Button>
      <ReasonDialog
        open={open}
        title="Add a category"
        body={
          role === 'super_admin'
            ? 'It starts as a draft. Publish it when it is ready.'
            : 'It starts as a draft. A super admin must publish it.'
        }
        confirmLabel="Save draft"
        level="R"
        submitting={submitting}
        error={error}
        confirmDisabled={!valid}
        onConfirm={(reason) => void create(reason)}
        onClose={() => setOpen(false)}
      >
        <Field label="Name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
        <Field
          label="Slug"
          value={effectiveSlug}
          maxLength={60}
          helper="Used in links. Cannot be changed later."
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
