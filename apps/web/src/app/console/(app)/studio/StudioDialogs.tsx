'use client';

import {
  AdminStudioCategory,
  AdminStudioDesign,
  type AdminStudioCandidate,
  type RoomType,
} from '@tatva/contracts';
import { ROOM_LABEL } from '@tatva/core';
import { Plus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { ReasonDialog } from '@/components/admin/ReasonDialog';
import { RoleLocked } from '@/components/admin/RoleLocked';
import styles from '@/components/admin/console.module.css';
import { Button } from '@/components/ui/Button';
import { CheckboxField, Field, SelectField, TextAreaField } from '@/components/ui/Field';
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
import { ROOM_CHOICES, STUDIO_LINES } from '@/lib/studio-model';
import local from './studio.module.css';

const OPS_LINE = 'Requires Ops role';

/** The line a refused Studio write shows (never the raw code). */
function studioLine(err: unknown): string {
  if (err instanceof AdminApiError) {
    switch (err.code) {
      case 'STUDIO_DESIGN_EXISTS':
        return STUDIO_LINES.designExists;
      case 'STUDIO_IDEA_NOT_ELIGIBLE':
        return STUDIO_LINES.notEligible;
      case 'STUDIO_CATEGORY_NOT_ACTIVE':
        return STUDIO_LINES.categoryNotActive;
      case 'STUDIO_CATEGORY_IN_USE':
        return STUDIO_LINES.inUse;
      case 'STAFF_ROLE_REQUIRED':
        return STUDIO_LINES.renameLocked;
      default:
        break;
    }
  }
  return writeError(err);
}

/** A row control a role may not use: visible, disabled, with the role line under it. */
function LockedControls({ labels, line }: { labels: [string, string][]; line: string }) {
  return (
    <RoleLocked line={line}>
      {(id) =>
        labels.map(([text, aria]) => (
          <button
            key={aria}
            type="button"
            className={styles.linkButton}
            aria-disabled="true"
            aria-describedby={id}
            aria-label={aria}
          >
            {text}
          </button>
        ))
      }
    </RoleLocked>
  );
}

/** A row control that opens a dialog; inert while offline. */
function RowButton({
  label,
  aria,
  online,
  onOpen,
}: {
  label: string;
  aria: string;
  online: boolean;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      className={styles.linkButton}
      aria-label={aria}
      aria-disabled={!online || undefined}
      onClick={() => {
        if (online) onOpen();
      }}
    >
      {label}
    </button>
  );
}

/** The title, summary and category fields shared by "Make a design" and "Edit". */
function DesignFields({
  title,
  summary,
  slug,
  categories,
  onTitle,
  onSummary,
  onSlug,
}: {
  title: string;
  summary: string;
  slug: string;
  categories: AdminStudioCategory[];
  onTitle: (v: string) => void;
  onSummary: (v: string) => void;
  onSlug: (v: string) => void;
}) {
  return (
    <>
      <Field
        label="Title"
        value={title}
        maxLength={80}
        helper="What members read on the card. 3 to 80 characters."
        onChange={(e) => onTitle(e.target.value)}
      />
      <TextAreaField
        label="Summary (optional)"
        value={summary}
        maxLength={280}
        rows={3}
        onChange={(e) => onSummary(e.target.value)}
      />
      <SelectField label="Category" value={slug} onChange={(e) => onSlug(e.target.value)}>
        <option value="">Choose a category</option>
        {categories.map((c) => (
          <option key={c.id} value={c.slug}>
            {c.status === 'draft' ? `${c.name} (draft)` : c.name}
          </option>
        ))}
      </SelectField>
    </>
  );
}

const titleReady = (t: string) => t.trim().length >= 3;

/**
 * Design row actions (Operations and Super admin). Edit (R) always; Publish (C1) on a draft or
 * hidden design whose photo is in Ideas and whose category is published; Hide (C2) on a published
 * one. Support sees the controls locked with the role line.
 */
export function DesignRowActions({
  design,
  categories,
  canAct,
}: {
  design: AdminStudioDesign;
  categories: AdminStudioCategory[];
  canAct: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const online = useOnline();
  const [mode, setMode] = useState<'edit' | 'publish' | 'hide' | null>(null);
  const [title, setTitle] = useState(design.title);
  const [summary, setSummary] = useState(design.summary ?? '');
  const [slug, setSlug] = useState(design.category.slug);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const live = design.status === 'published';
  const second = live ? 'Hide' : 'Publish';

  if (!canAct) {
    return (
      <LockedControls
        line={OPS_LINE}
        labels={[
          ['Edit', `Edit ${design.title}`],
          [second, `${second} ${design.title}`],
        ]}
      />
    );
  }

  // A published design stays in a published category; drafts may sit in a draft one.
  const choices = categories.filter((c) =>
    live ? c.status === 'active' : c.status !== 'inactive',
  );
  const changes: Record<string, string | null> = {};
  if (title.trim() !== design.title) changes.title = title.trim();
  if ((summary.trim() || null) !== design.summary) changes.summary = summary.trim() || null;
  if (slug !== design.category.slug) changes.category_slug = slug;

  async function confirm(reason: string) {
    setSubmitting(true);
    setError(null);
    try {
      if (mode === 'edit') {
        await adminSend(
          'PATCH',
          `/studio/designs/${design.id}`,
          changes,
          AdminStudioDesign,
          reason,
        );
        toast('Design saved');
      } else {
        const action = mode === 'publish' ? 'publish' : 'hide';
        await adminSend(
          'POST',
          `/studio/designs/${design.id}/${action}`,
          {},
          AdminStudioDesign,
          reason,
        );
        toast(mode === 'publish' ? `${design.title} published` : `${design.title} hidden`);
      }
      setMode(null);
      router.refresh();
    } catch (err) {
      setError(studioLine(err));
    } finally {
      setSubmitting(false);
    }
  }

  const open = (m: 'edit' | 'publish' | 'hide') => {
    setTitle(design.title);
    setSummary(design.summary ?? '');
    setSlug(design.category.slug);
    setError(null);
    setMode(m);
  };

  let secondControl: ReactNode;
  if (live) {
    secondControl = (
      <RowButton
        label="Hide"
        aria={`Hide ${design.title}`}
        online={online}
        onOpen={() => open('hide')}
      />
    );
  } else if (!design.eligible) {
    secondControl = <span className={styles.roleLine}>Photo left Ideas</span>;
  } else if (design.category.status !== 'active') {
    secondControl = <span className={styles.roleLine}>Category not published</span>;
  } else {
    secondControl = (
      <RowButton
        label="Publish"
        aria={`Publish ${design.title}`}
        online={online}
        onOpen={() => open('publish')}
      />
    );
  }

  const copy = {
    edit: {
      title: `Edit ${design.title}`,
      body: live
        ? 'Members see the change at once. The photo and the maker stay as they are.'
        : 'It stays a draft until it is published.',
      confirm: 'Save changes',
      loading: 'Saving',
    },
    publish: {
      title: `Publish ${design.title}?`,
      body:
        design.published_at === null
          ? 'Members see it in the Studio, in search and in the Canvas feed.'
          : 'It comes back in its first place in the Studio, search and the Canvas feed.',
      confirm: 'Publish design',
      loading: 'Publishing',
    },
    hide: {
      title: `Hide ${design.title}?`,
      body: 'It leaves the Studio, search and the Canvas feed at once. The photo stays in Ideas.',
      confirm: 'Hide design',
      loading: 'Hiding',
    },
  } as const;
  const c = mode ? copy[mode] : copy.edit;

  return (
    <>
      <RowButton
        label="Edit"
        aria={`Edit ${design.title}`}
        online={online}
        onOpen={() => open('edit')}
      />
      {secondControl}
      <ReasonDialog
        open={mode !== null}
        title={c.title}
        body={c.body}
        confirmLabel={c.confirm}
        confirmLoadingLabel={c.loading}
        destructive={mode === 'hide'}
        level={mode === 'publish' ? 'C1' : mode === 'hide' ? 'C2' : 'R'}
        submitting={submitting}
        error={!online ? OFFLINE_LINE : error}
        confirmDisabled={
          !online ||
          (mode === 'edit' && (Object.keys(changes).length === 0 || !titleReady(title) || !slug))
        }
        onConfirm={(reason) => void confirm(reason)}
        onClose={() => setMode(null)}
      >
        {mode === 'edit' ? (
          <DesignFields
            title={title}
            summary={summary}
            slug={slug}
            categories={choices}
            onTitle={setTitle}
            onSummary={setSummary}
            onSlug={setSlug}
          />
        ) : null}
      </ReasonDialog>
    </>
  );
}

/**
 * "Make a design" on a photo in Ideas (Operations, R): a draft with a title, an optional summary
 * and a category. The category whose rooms include the photo's room is picked first.
 */
export function MakeDesign({
  candidate,
  categories,
  canAct,
}: {
  candidate: AdminStudioCandidate;
  categories: AdminStudioCategory[];
  canAct: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const online = useOnline();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [slug, setSlug] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const aria = `Make a design from ${candidate.project_title}`;

  if (!canAct) return <LockedControls line={OPS_LINE} labels={[['Make a design', aria]]} />;

  const choices = categories.filter((c) => c.status !== 'inactive');
  const suggested =
    choices.find(
      (c) =>
        c.status === 'active' && candidate.room_type && c.room_types.includes(candidate.room_type),
    )?.slug ?? '';

  async function save(reason: string) {
    setSubmitting(true);
    setError(null);
    try {
      const body = {
        portfolio_image_id: candidate.portfolio_image_id,
        title: title.trim(),
        summary: summary.trim() || null,
        category_slug: slug,
      };
      await adminSend('POST', '/studio/designs', body, AdminStudioDesign, reason);
      toast(`${title.trim()} saved as a draft`);
      setOpen(false);
      router.refresh();
    } catch (err) {
      setError(studioLine(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <RowButton
        label="Make a design"
        aria={aria}
        online={online}
        onOpen={() => {
          setTitle('');
          setSummary(candidate.caption ?? '');
          setSlug(suggested);
          setError(null);
          setOpen(true);
        }}
      />
      <ReasonDialog
        open={open}
        title="Make a design"
        body={`From a photo in ${candidate.project_title}. It is saved as a draft. Members see it once it is published.`}
        confirmLabel="Save draft"
        confirmLoadingLabel="Saving"
        level="R"
        submitting={submitting}
        error={!online ? OFFLINE_LINE : error}
        confirmDisabled={!online || !titleReady(title) || !slug}
        onConfirm={(reason) => void save(reason)}
        onClose={() => setOpen(false)}
      >
        <DesignFields
          title={title}
          summary={summary}
          slug={slug}
          categories={choices}
          onTitle={setTitle}
          onSummary={setSummary}
          onSlug={setSlug}
        />
      </ReasonDialog>
    </>
  );
}

/** The room checkboxes a category gathers; none means any room. */
function RoomPicker({
  rooms,
  onChange,
}: {
  rooms: RoomType[];
  onChange: (rooms: RoomType[]) => void;
}) {
  return (
    <fieldset className={local.fieldset}>
      <legend className={local.legend}>Rooms (optional)</legend>
      {ROOM_CHOICES.map((r) => (
        <CheckboxField
          key={r}
          label={ROOM_LABEL[r]}
          checked={rooms.includes(r)}
          onChange={(e) =>
            onChange(
              e.target.checked
                ? ROOM_CHOICES.filter((x) => x === r || rooms.includes(x))
                : rooms.filter((x) => x !== r),
            )
          }
        />
      ))}
    </fieldset>
  );
}

/** "Add category" (Operations and Super admin): a draft; members see it once it is published. */
export function AddCategory({ canAdd }: { canAdd: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const online = useOnline();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [descriptor, setDescriptor] = useState('');
  const [rooms, setRooms] = useState<RoomType[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [slugError, setSlugError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const icon = <Plus size={16} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />;

  if (!canAdd) {
    return (
      <RoleLocked line={OPS_LINE}>
        {(id) => (
          <Button size="sm" icon={icon} disabled aria-describedby={id}>
            Add category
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
      const body = {
        slug,
        name: name.trim(),
        descriptor: descriptor.trim() || null,
        room_types: rooms,
      };
      await adminSend('POST', '/studio/categories', body, AdminStudioCategory, reason);
      toast(`${name.trim()} saved as a draft`);
      setOpen(false);
      router.refresh();
    } catch (err) {
      if (err instanceof AdminApiError && err.code === 'STUDIO_CATEGORY_EXISTS') {
        setSlugError(STUDIO_LINES.categoryExists);
      } else if (rejectedField(err) === 'slug') setSlugError(STUDIO_LINES.slugFormat);
      else setError(studioLine(err));
    } finally {
      setSubmitting(false);
    }
  }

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
          setDescriptor('');
          setRooms([]);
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
        body="It is saved as a draft. Members see it once a Super admin publishes it."
        confirmLabel="Save draft"
        confirmLoadingLabel="Saving"
        level="R"
        submitting={submitting}
        error={!online ? OFFLINE_LINE : error}
        confirmDisabled={!online || name.trim().length < 2 || slug.length === 0}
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
          maxLength={60}
          helper="Lowercase words joined by hyphens. Cannot change later."
          error={slugError}
          onChange={(e) => {
            setSlugTouched(true);
            setSlug(e.target.value);
          }}
        />
        <TextAreaField
          label="Description (optional)"
          value={descriptor}
          maxLength={200}
          rows={2}
          onChange={(e) => setDescriptor(e.target.value)}
        />
        <RoomPicker rooms={rooms} onChange={setRooms} />
      </ReasonDialog>
    </>
  );
}

/** What a retire does, or what blocks it. */
export function retireCategoryBody(c: Pick<AdminStudioCategory, 'published_count'>): string {
  const n = c.published_count;
  if (n === 0) {
    return 'It leaves the Studio chips. Its draft and hidden designs stay in it and cannot be published there.';
  }
  return `It cannot be retired yet. Hide or move its ${n} published ${n === 1 ? 'design' : 'designs'} first.`;
}

/**
 * Category row actions. Edit (Operations, R): a draft fully; a published category's description,
 * rooms and order, its name only for a Super admin (D-TC-25). Publish (C1) on a draft and Retire
 * (C2) on a published one are Super admin controls; Operations see them locked.
 */
export function CategoryRowActions({
  category,
  canAct,
  canPublish,
}: {
  category: AdminStudioCategory;
  canAct: boolean;
  canPublish: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const online = useOnline();
  const [mode, setMode] = useState<'edit' | 'publish' | 'retire' | null>(null);
  const [name, setName] = useState(category.name);
  const [descriptor, setDescriptor] = useState(category.descriptor ?? '');
  const [rooms, setRooms] = useState<RoomType[]>(category.room_types);
  const [order, setOrder] = useState(String(category.sort_order));
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (category.status === 'inactive') return null;
  const drafting = category.status === 'draft';
  const second = drafting ? 'Publish' : 'Retire';
  const nameLocked = !drafting && !canPublish;

  const changes: Record<string, unknown> = {};
  if (name.trim() !== category.name) changes.name = name.trim();
  if ((descriptor.trim() || null) !== category.descriptor) {
    changes.descriptor = descriptor.trim() || null;
  }
  if (rooms.join(',') !== category.room_types.join(',')) changes.room_types = rooms;
  const orderNo = Number(order);
  const orderOk = Number.isInteger(orderNo) && orderNo >= 0 && orderNo <= 10_000;
  if (orderOk && orderNo !== category.sort_order) changes.sort_order = orderNo;

  async function confirm(reason: string) {
    setSubmitting(true);
    setError(null);
    try {
      if (mode === 'edit') {
        await adminSend(
          'PATCH',
          `/studio/categories/${category.id}`,
          changes,
          AdminStudioCategory,
          reason,
        );
        toast(`${name.trim()} saved`);
      } else {
        await adminSend(
          'POST',
          `/studio/categories/${category.id}/${mode === 'publish' ? 'publish' : 'retire'}`,
          {},
          AdminStudioCategory,
          reason,
        );
        toast(mode === 'publish' ? `${category.name} published` : `${category.name} retired`);
      }
      setMode(null);
      router.refresh();
    } catch (err) {
      setError(studioLine(err));
    } finally {
      setSubmitting(false);
    }
  }

  const open = (m: 'edit' | 'publish' | 'retire') => {
    setName(category.name);
    setDescriptor(category.descriptor ?? '');
    setRooms(category.room_types);
    setOrder(String(category.sort_order));
    setError(null);
    setMode(m);
  };

  const edit = canAct ? (
    <RowButton
      label="Edit"
      aria={`Edit ${category.name}`}
      online={online}
      onOpen={() => open('edit')}
    />
  ) : null;
  const stateControl = canPublish ? (
    <RowButton
      label={second}
      aria={`${second} ${category.name}`}
      online={online}
      onOpen={() => open(drafting ? 'publish' : 'retire')}
    />
  ) : (
    <LockedControls
      line="Requires Super admin role"
      labels={[[second, `${second} ${category.name}`]]}
    />
  );

  const copy = {
    edit: {
      title: `Edit ${category.name}`,
      body: drafting
        ? 'It stays a draft until a Super admin publishes it.'
        : 'Members see the change in the Studio chips at once.',
      confirm: 'Save changes',
      loading: 'Saving',
    },
    publish: {
      title: `Publish ${category.name}?`,
      body: 'It appears in the Studio chips and its designs can be published.',
      confirm: 'Publish category',
      loading: 'Publishing',
    },
    retire: {
      title: `Retire ${category.name}?`,
      body: retireCategoryBody(category),
      confirm: 'Retire category',
      loading: 'Retiring',
    },
  } as const;
  const c = mode ? copy[mode] : copy.edit;

  return (
    <>
      {edit}
      {stateControl}
      <ReasonDialog
        open={mode !== null}
        title={c.title}
        body={c.body}
        confirmLabel={c.confirm}
        confirmLoadingLabel={c.loading}
        destructive={mode === 'retire'}
        level={mode === 'publish' ? 'C1' : mode === 'retire' ? 'C2' : 'R'}
        submitting={submitting}
        error={!online ? OFFLINE_LINE : error}
        confirmDisabled={
          !online ||
          (mode === 'retire' && category.published_count > 0) ||
          (mode === 'edit' &&
            (Object.keys(changes).length === 0 || name.trim().length < 2 || !orderOk))
        }
        onConfirm={(reason) => void confirm(reason)}
        onClose={() => setMode(null)}
      >
        {mode === 'edit' ? (
          <>
            <Field
              label="Name"
              value={name}
              maxLength={40}
              disabled={nameLocked}
              helper={nameLocked ? STUDIO_LINES.renameLocked : undefined}
              onChange={(e) => setName(e.target.value)}
            />
            <TextAreaField
              label="Description (optional)"
              value={descriptor}
              maxLength={200}
              rows={2}
              onChange={(e) => setDescriptor(e.target.value)}
            />
            <RoomPicker rooms={rooms} onChange={setRooms} />
            <Field
              label="Order"
              type="number"
              inputMode="numeric"
              min={0}
              max={10_000}
              value={order}
              helper="Lower numbers come first in the chips."
              error={orderOk ? null : 'Use a whole number from 0 to 10000.'}
              onChange={(e) => setOrder(e.target.value)}
            />
          </>
        ) : null}
      </ReasonDialog>
    </>
  );
}
