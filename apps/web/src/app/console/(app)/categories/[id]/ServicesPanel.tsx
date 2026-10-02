'use client';

import { AdminService } from '@tatva/contracts';
import { Plus } from 'lucide-react';
import { usePathname, useRouter } from 'next/navigation';
import { useState } from 'react';
import { ReasonDialog } from '@/components/admin/ReasonDialog';
import { ActiveStatus, SUPER_ONLY } from '@/components/admin/taxonomy';
import styles from '@/components/admin/taxonomy.module.css';
import { Button } from '@/components/ui/Button';
import { DataTable } from '@/components/ui/DataTable';
import { Field } from '@/components/ui/Field';
import { Banner } from '@/components/ui/Status';
import { AdminApiError, adminSend, slugify, writeMessage } from '@/lib/admin-client';

type Pending = { kind: 'add' } | { kind: 'toggle'; service: AdminService };

/**
 * Services of one category (ADM-14). Ops add services switched off; a super admin switches them
 * on or off (12 §6.1 row 23). Professionals choose from the active ones on P-04.
 */
export function ServicesPanel({
  categoryId,
  categoryName,
  services,
  role,
}: {
  categoryId: string;
  categoryName: string;
  services: AdminService[];
  role: 'ops' | 'super_admin' | 'support';
}) {
  const router = useRouter();
  const pathname = usePathname();
  const isSuper = role === 'super_admin';
  const [pending, setPending] = useState<Pending | null>(null);
  const [name, setName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const slug = slugify(name);
  async function run(reason: string) {
    if (!pending) return;
    setSubmitting(true);
    setError(null);
    setNameError(null);
    try {
      if (pending.kind === 'add') {
        const created = await adminSend(
          'POST',
          '/taxonomy/services',
          { category_id: categoryId, name: name.trim(), slug },
          AdminService,
          reason,
        );
        setDone(
          created.active
            ? `${created.name} added and active.`
            : `${created.name} added, switched off. A super admin must switch it on.`,
        );
      } else {
        const next = !pending.service.active;
        await adminSend(
          'PATCH',
          `/taxonomy/services/${pending.service.id}`,
          { active: next },
          AdminService,
          reason,
        );
        setDone(next ? `${pending.service.name} is on.` : `${pending.service.name} is off.`);
      }
      setPending(null);
      router.replace(pathname, { scroll: false });
    } catch (err) {
      if (err instanceof AdminApiError && err.code === 'ALREADY_EXISTS')
        setNameError('A service with this name already exists in this category.');
      else
        setError(
          writeMessage(
            err,
            pending.kind === 'add' ? name.trim() || 'the service' : pending.service.name,
          ),
        );
    } finally {
      setSubmitting(false);
    }
  }

  const toggling = pending?.kind === 'toggle' ? pending.service : null;
  return (
    <section className={styles.section} aria-labelledby="services-heading">
      <div className={styles.sectionHead}>
        <h2 id="services-heading" className="t-title-3">
          Services
        </h2>
        <Button
          variant="secondary"
          size="sm"
          icon={<Plus size={16} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />}
          onClick={() => {
            setName('');
            setError(null);
            setNameError(null);
            setPending({ kind: 'add' });
          }}
        >
          Add service
        </Button>
      </div>
      {done ? <Banner tone="success" title={done} urgent /> : null}
      {!isSuper ? (
        <p className={styles.note}>
          New services start switched off. Switching on or off: {SUPER_ONLY}
        </p>
      ) : null}
      <DataTable
        caption={`Services of ${categoryName}`}
        columns={[
          { key: 'name', label: 'Service', render: (s: AdminService) => s.name },
          {
            key: 'status',
            label: 'Status',
            render: (s: AdminService) => <ActiveStatus active={s.active} />,
          },
          {
            key: 'pros',
            label: 'Professionals',
            align: 'end',
            render: (s: AdminService) => s.professionals_count,
          },
          {
            key: 'action',
            label: 'Action',
            render: (s: AdminService) => (
              <Button
                variant="tertiary"
                size="sm"
                disabled={!isSuper}
                aria-label={`${s.active ? 'Switch off' : 'Switch on'} ${s.name}`}
                onClick={() => {
                  setError(null);
                  setPending({ kind: 'toggle', service: s });
                }}
              >
                {s.active ? 'Switch off' : 'Switch on'}
              </Button>
            ),
          },
        ]}
        rows={services}
        rowKey={(s) => s.id}
        empty={{
          title: 'No services yet',
          body: `Professionals in ${categoryName} can continue without choosing services until some are added.`,
        }}
      />
      <ReasonDialog
        open={pending !== null}
        title={
          toggling
            ? `${toggling.active ? 'Switch off' : 'Switch on'} ${toggling.name}?`
            : `Add a service to ${categoryName}`
        }
        body={
          toggling
            ? toggling.active
              ? `Professionals can no longer choose it. ${toggling.professionals_count} professionals have it now.`
              : 'Professionals can choose it within 60 seconds.'
            : isSuper
              ? 'It is active as soon as it is added.'
              : 'It starts switched off until a super admin switches it on.'
        }
        confirmLabel={toggling ? (toggling.active ? 'Switch off' : 'Switch on') : 'Add service'}
        level={toggling?.active ? 'C1' : 'R'}
        destructive={toggling?.active ?? false}
        submitting={submitting}
        error={error}
        confirmDisabled={!toggling && (name.trim().length < 2 || !slug)}
        onConfirm={(reason) => void run(reason)}
        onClose={() => setPending(null)}
      >
        {toggling ? null : (
          <Field
            label="Service name"
            value={name}
            maxLength={80}
            error={nameError}
            helper={slug ? `Slug: ${slug}` : undefined}
            onChange={(e) => setName(e.target.value)}
          />
        )}
      </ReasonDialog>
    </section>
  );
}
