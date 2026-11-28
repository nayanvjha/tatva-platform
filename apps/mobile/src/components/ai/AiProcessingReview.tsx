import { useAiStatus } from '@/lib/ai';
import { AIConsentSheet } from './AIConsentSheet';
import { HUB, type AiRole } from './copy';
import { useAiConsent } from './useAiConsent';

/**
 * Account > "Tatva AI processing" (A-09, prompt 68.4 review mode): the AIConsentSheet on its own over
 * Account, with "Tatva AI processing is on since {date}" and "Turn off Tatva AI processing", or the first-use
 * actions when consent is not held. Mount it to open it; it calls `onClose` when done.
 */
export function AiProcessingReview({ role, onClose }: { role: AiRole; onClose: () => void }) {
  const { status, failed, reload } = useAiStatus();
  const consent = useAiConsent({ status, role, onChanged: reload, onSettled: onClose });
  return (
    <AIConsentSheet
      {...consent.sheet}
      visible={status !== null || failed}
      review
      error={consent.sheet.error ?? (failed ? HUB.statusFailed : null)}
      onClose={onClose}
    />
  );
}
