import { router } from 'expo-router';
import { useCallback } from 'react';
import { useAuth } from '@/lib/auth';
import { signInFlow } from '@/lib/sign-in-flow';
import { Button } from '../Button';
import { Banner } from '../States';
import { BOARDS } from './copy';

/**
 * The boards' RestrictedNotice (tatva-boards "B-01 / Suspended, read-only" and "B-02 /
 * Suspended, read-only"): a warning Banner with the frame's one line and "See why", which opens
 * A-17. `title` is the screen's line ("your boards" on B-01, "this board" on B-02).
 */
export function SuspendedBoardsNotice({ title }: { title: string }) {
  return (
    <Banner
      tone="warning"
      title={title}
      action={
        <Button
          label={BOARDS.seeWhy}
          variant="tertiary"
          size="sm"
          fullWidth={false}
          onPress={() => router.push('/suspended')}
        />
      }
    />
  );
}

/**
 * Matrix "Unauthorized: standard return" (A3 T-G01): when the API says the session is gone in the
 * middle of a board task, the session is forgotten and A-03 opens with the frame's line, then
 * returns to `returnTo` (a board, or the Canvas tab for a new board) after sign-in.
 */
export function useSignedOutReturn(): (context: string, returnTo: string) => void {
  const { forget } = useAuth();
  return useCallback(
    (context: string, returnTo: string) => {
      signInFlow.startGated(context, returnTo);
      signInFlow.set({ sessionExpired: true });
      void forget().then(() => router.push('/sign-in'));
    },
    [forget],
  );
}
