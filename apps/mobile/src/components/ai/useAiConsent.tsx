import type { AiStatus } from '@tatva/contracts';
import { useState } from 'react';
import { setAiConsent } from '@/lib/ai';
import { NetworkError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useIsOffline } from '@/lib/connection';
import { formatDay } from '@/lib/dates';
import { messageFor } from '@/lib/errors';
import { CONSENT, type AiRole } from './copy';
import type { AIConsentSheet } from './AIConsentSheet';

type SheetProps = React.ComponentProps<typeof AIConsentSheet>;

/**
 * The AI processing consent for a host screen (AI-01, AI-10, Account): opens the AIConsentSheet in
 * first-use or review mode, records the choice on the `ai_processing` notice `GET /ai/status`
 * names, and tells the host to read the status again. "Not now" is remembered for the visit so the
 * host can show the declined state with its manual path.
 */
export function useAiConsent({
  status,
  role,
  onChanged,
  onSettled,
}: {
  status: AiStatus | null;
  role: AiRole;
  onChanged: () => void;
  /** After a decision or a close, for a host that shows only the sheet (Account). */
  onSettled?: () => void;
}) {
  const { setMe } = useAuth();
  const offline = useIsOffline();
  const [open, setOpen] = useState(false);
  const [review, setReview] = useState(false);
  const [declined, setDeclined] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const noticeId = status?.consent.notice_id ?? null;
  const givenAt = status?.consent.given_at ?? null;

  async function record(action: 'given' | 'withdrawn'): Promise<boolean> {
    if (!noticeId) {
      setError(CONSENT.failed);
      return false;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await setAiConsent(action, noticeId);
      setMe(result.me);
      onChanged();
      return true;
    } catch (err) {
      setError(err instanceof NetworkError ? messageFor(err) : CONSENT.failed);
      return false;
    } finally {
      setBusy(false);
    }
  }

  const sheet: SheetProps = {
    visible: open,
    role,
    review,
    givenOn: givenAt ? formatDay(givenAt) : null,
    busy,
    error,
    offline,
    onAgree: () => {
      void record('given').then((ok) => {
        if (!ok) return;
        setDeclined(false);
        setOpen(false);
        onSettled?.();
      });
    },
    onNotNow: () => {
      setOpen(false);
      setError(null);
      if (!givenAt) setDeclined(true);
      onSettled?.();
    },
    onClose: () => {
      setOpen(false);
      setError(null);
      onSettled?.();
    },
    onWithdraw: async () => {
      const ok = await record('withdrawn');
      if (ok) {
        setOpen(false);
        onSettled?.();
      }
      return ok;
    },
  };

  return {
    sheet,
    declined,
    given: givenAt !== null && status?.consent.required === false,
    openFirstUse: () => {
      setReview(false);
      setError(null);
      setOpen(true);
    },
    openReview: () => {
      setReview(true);
      setError(null);
      setOpen(true);
    },
  };
}
