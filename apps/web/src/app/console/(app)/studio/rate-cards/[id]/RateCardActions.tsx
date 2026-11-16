'use client';

import { AdminRateCard } from '@tatva/contracts';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ReasonDialog } from '@/components/admin/ReasonDialog';
import { Button } from '@/components/ui/Button';
import { useOnline } from '@/components/ui/useOnline';
import { AdminApiError, adminSend, OFFLINE_LINE, writeError } from '@/lib/admin-client';
import { RATE_CARD_COPY } from '@/lib/rate-card-model';

/** Publish (a second staff member) or withdraw one rate card, with the staff reason. */
export function RateCardAction({
  id,
  title,
  action,
}: {
  id: string;
  title: string;
  action: 'publish' | 'withdraw';
}) {
  const router = useRouter();
  const online = useOnline();
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const publish = action === 'publish';
  const confirm = async (reason: string) => {
    setSubmitting(true);
    setError(null);
    try {
      await adminSend('POST', `/studio/rate-cards/${id}/${action}`, {}, AdminRateCard, reason);
      setOpen(false);
      router.refresh();
    } catch (err) {
      setError(
        err instanceof AdminApiError && err.details.reason === 'same_staff'
          ? RATE_CARD_COPY.twoPerson
          : writeError(err),
      );
    } finally {
      setSubmitting(false);
    }
  };
  return (
    <>
      <Button variant={publish ? 'primary' : 'secondary'} onClick={() => setOpen(true)}>
        {publish ? RATE_CARD_COPY.publish : RATE_CARD_COPY.withdraw}
      </Button>
      <ReasonDialog
        open={open}
        title={publish ? `Publish ${title}` : `Withdraw ${title}`}
        body={publish ? RATE_CARD_COPY.publishBody : RATE_CARD_COPY.withdrawBody}
        confirmLabel={publish ? RATE_CARD_COPY.publish : RATE_CARD_COPY.withdraw}
        confirmLoadingLabel={publish ? 'Publishing' : 'Withdrawing'}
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
