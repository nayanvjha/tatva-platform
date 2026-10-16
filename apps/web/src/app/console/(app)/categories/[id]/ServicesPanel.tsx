'use client';

import { AdminService } from '@tatva/contracts';
import { Plus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { Fragment, useId, useState } from 'react';
import { ReasonDialog } from '@/components/admin/ReasonDialog';
import { SUPER_LINE } from '@/components/admin/RoleLocked';
import styles from '@/components/admin/console.module.css';
import { ActiveStatus } from '@/components/admin/taxonomy';
import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import { Switch } from '@/components/ui/Switch';
import { useToast } from '@/components/ui/Toast';
import { AdminApiError, adminSend, slugify, writeError } from '@/lib/admin-client';
import local from './editor.module.css';

type Role = 'ops' | 'support' | 'super_admin';
type Pending = { kind: 'add' } | { kind: 'toggle'; service: AdminService; next: boolean };

/** "3 active, 1 off", or "None". */
export const servicesSummary = (list: AdminService[]) =>
  list.length === 0
    ? 'None'
    : `${list.filter((s) => s.active).length} active, ${list.filter((s) => !s.active).length} off`;

/**
 * The Services region of the ADM-14 editor (admin shell 31.7): one dense row per service with its
 * pill and a switch. Support sees the rows and pills only. Operations sees the switches disabled
 * with the role line, and adds services (not on an inactive category). Every service is created
 * switched off; a super admin turns it on. The switch moves only after its dialog is confirmed.
 */
export function ServicesPanel({
  categoryId,
  categoryName,
  categoryStatus,
  services,
  role,
  offline,
  frozen,
}: {
  categoryId: string | null;
  categoryName: string;
  categoryStatus: 'draft' | 'active' | 'inactive';
  /** null: the services could not be read. */
  services: AdminService[] | null;
  role: Role;
  offline: boolean;
  /** After a conflict on save: nothing can be changed until the page is reloaded. */
  frozen: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const lineId = useId();
  const isSuper = role === 'super_admin';
  const [pending, setPending] = useState<Pending | null>(null);
  const [name, setName] = useState('');
  const [nameError, setNameError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const list = services ?? [];
  const showSwitch = role !== 'support';
  const switchOff = !isSuper || offline || frozen;
  const canAdd =
    categoryId !== null &&
    role !== 'support' &&
    !frozen &&
    !(role === 'ops' && categoryStatus === 'inactive');

  async function run(reason: string) {
    if (!pending || !categoryId) return;
    setSubmitting(true);
    setError(null);
    try {
      if (pending.kind === 'add') {
        await adminSend(
          'POST',
          '/taxonomy/services',
          { category_id: categoryId, name: name.trim(), slug: slugify(name), active: false },
          AdminService,
          reason,
        );
        toast('Service added');
      } else {
        await adminSend(
          'PATCH',
          `/taxonomy/services/${pending.service.id}`,
          { active: pending.next },
          AdminService,
          reason,
        );
        toast(pending.next ? 'Service turned on' : 'Service turned off');
      }
      setPending(null);
      router.refresh();
    } catch (err) {
      if (err instanceof AdminApiError && err.code === 'ALREADY_EXISTS') {
        setNameError('A service with this name already exists in this category.');
      } else setError(writeError(err));
    } finally {
      setSubmitting(false);
    }
  }

  const toggling = pending?.kind === 'toggle' ? pending : null;
  return (
    <section className={styles.region} aria-labelledby="services-heading">
      <div className={styles.regionHead}>
        <h2 id="services-heading" className="t-title-3">
          Services
        </h2>
        <span className="t-caption t-tertiary">{services ? servicesSummary(list) : ''}</span>
      </div>
      {services === null ? (
        <p className={local.small}>
          We couldn&apos;t load the services. Reload the page to try again.
        </p>
      ) : list.length === 0 ? (
        <p className={local.small}>
          No services yet. Professionals in this category skip the services step until you add some.
        </p>
      ) : (
        <div>
          {list.map((s, i) => (
            <Fragment key={s.id}>
              {i > 0 ? <hr className={local.rule} /> : null}
              <div className={local.serviceRow}>
                <span className={local.serviceName}>{s.name}</span>
                <ActiveStatus active={s.active} />
                {showSwitch ? (
                  <Switch
                    checked={s.active}
                    label={`${s.name}, ${s.active ? 'active' : 'off'}`}
                    disabled={switchOff}
                    describedBy={!isSuper ? lineId : undefined}
                    onRequest={(next) => {
                      setError(null);
                      setPending({ kind: 'toggle', service: s, next });
                    }}
                  />
                ) : null}
              </div>
            </Fragment>
          ))}
        </div>
      )}
      {showSwitch && !isSuper && list.length > 0 ? (
        <span id={lineId} className={styles.roleLine}>
          Switches: {SUPER_LINE}
        </span>
      ) : null}
      {canAdd ? (
        <div>
          <Button
            variant="secondary"
            size="sm"
            disabled={offline}
            icon={<Plus size={16} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />}
            onClick={() => {
              setName('');
              setNameError(null);
              setError(null);
              setPending({ kind: 'add' });
            }}
          >
            Add service
          </Button>
        </div>
      ) : null}
      {role === 'support' ? null : (
        <ReasonDialog
          open={pending !== null}
          title={
            toggling
              ? `${toggling.next ? 'Turn on' : 'Turn off'} ${toggling.service.name}?`
              : `Add a service to ${categoryName}`
          }
          body={
            toggling
              ? toggling.next
                ? 'It appears in the service picker within 60 seconds.'
                : 'It leaves the service picker within 60 seconds.'
              : 'The service is created switched off. A super admin turns it on.'
          }
          confirmLabel={
            toggling ? (toggling.next ? 'Turn on service' : 'Turn off service') : 'Add service'
          }
          confirmLoadingLabel={toggling ? (toggling.next ? 'Turning on' : 'Turning off') : 'Adding'}
          level={toggling && !toggling.next ? 'C1' : 'R'}
          destructive={toggling ? !toggling.next : false}
          submitting={submitting}
          error={offline ? "You're offline. Actions are disabled until you reconnect." : error}
          confirmDisabled={offline || (!toggling && name.trim().length < 2)}
          onConfirmBlocked={() => {
            if (!toggling && name.trim().length < 2) setNameError('Enter a service name.');
          }}
          onConfirm={(reason) => void run(reason)}
          onClose={() => setPending(null)}
        >
          {toggling ? null : (
            <Field
              label="Service name"
              value={name}
              maxLength={80}
              error={nameError}
              onChange={(e) => {
                setName(e.target.value);
                if (nameError) setNameError(null);
              }}
            />
          )}
        </ReasonDialog>
      )}
    </section>
  );
}
