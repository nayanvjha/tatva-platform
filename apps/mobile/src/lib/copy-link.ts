import * as Clipboard from 'expo-clipboard';
import { useCallback } from 'react';
import { useToast } from '@/components/Overlays';

/** The copy Toasts (account sheet "link copied", pro-profile P-07 "copy failed"). */
export const COPY_LINK = {
  copied: 'Link copied',
  failed: "Couldn't copy the link. Try again.",
  retry: 'Try again',
} as const;

/**
 * Copies a public link and confirms with a Toast, never an icon swap alone. A refused or missing
 * clipboard shows the failure Toast, which carries the retry (pro-profile "Verified, copy
 * failed"). expo-clipboard is already in the binary (messaging copy), so no new store build.
 */
export function useCopyLink(): (url: string) => Promise<void> {
  const toast = useToast();
  return useCallback(
    (url: string) => {
      const run = async (): Promise<void> => {
        let ok = false;
        try {
          ok = await Clipboard.setStringAsync(url);
        } catch {
          ok = false;
        }
        if (ok) toast(COPY_LINK.copied);
        else toast(COPY_LINK.failed, { label: COPY_LINK.retry, onPress: () => void run() });
      };
      return run();
    },
    [toast],
  );
}
