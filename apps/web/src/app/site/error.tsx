'use client';

import { ServerErrorState } from '@/components/states/ErrorStates';

/** G-03 task 10: a failure anywhere on the public host keeps the navigation and offers Try again. */
export default function SiteError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return <ServerErrorState error={error} reset={reset} />;
}
