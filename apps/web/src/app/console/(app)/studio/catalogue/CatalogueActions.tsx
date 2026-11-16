'use client';

import { AdminCatalogueProduct } from '@tatva/contracts';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ReasonDialog } from '@/components/admin/ReasonDialog';
import { Button } from '@/components/ui/Button';
import { useOnline } from '@/components/ui/useOnline';
import { adminSend, OFFLINE_LINE, writeError } from '@/lib/admin-client';

/** Retire or restore one catalogue product (DS-032 task 12), with the staff reason. */
export function RetireButton({
  id,
  name,
  status,
  canAct,
}: {
  id: string;
  name: string;
  status: 'active' | 'retired';
  canAct: boolean;
}) {
  const router = useRouter();
  const online = useOnline();
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!canAct) return <span>Operations only</span>;
  const retire = status === 'active';
  const confirm = async (reason: string) => {
    setSubmitting(true);
    setError(null);
    try {
      await adminSend(
        'POST',
        `/studio/catalogue/products/${id}/${retire ? 'retire' : 'restore'}`,
        {},
        AdminCatalogueProduct,
        reason,
      );
      setOpen(false);
      router.refresh();
    } catch (err) {
      setError(writeError(err));
    } finally {
      setSubmitting(false);
    }
  };
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
        {retire ? 'Retire' : 'Restore'}
      </Button>
      <ReasonDialog
        open={open}
        title={retire ? `Retire ${name}` : `Restore ${name}`}
        body={
          retire
            ? 'Members stop seeing it at once. Plans that use it keep their stored size.'
            : 'Members see it again.'
        }
        confirmLabel={retire ? 'Retire' : 'Restore'}
        confirmLoadingLabel={retire ? 'Retiring' : 'Restoring'}
        level="R"
        submitting={submitting}
        error={!online ? OFFLINE_LINE : error}
        confirmDisabled={!online}
        onConfirm={(reason) => void confirm(reason)}
        onClose={() => setOpen(false)}
      />
    </>
  );
}
