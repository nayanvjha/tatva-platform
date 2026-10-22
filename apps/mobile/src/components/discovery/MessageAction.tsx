import { router } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { useAuth } from '@/lib/auth';
import { signInFlow } from '@/lib/sign-in-flow';
import { Dialog, useToast } from '../Overlays';
import { RoleSwitchSheet } from '../RoleSwitchSheet';
import { PROFILE } from './copy';

/**
 * "Message {first name}" before P9 (D-P8-34), the same on H-32 and H-34: a guest signs in and
 * comes back to `returnTo` (AUTH-014, D-P8-35b) where the action is offered again; a homeowner
 * reads that messaging opens in the next update; a professional is asked to switch to their
 * homeowner profile (V7) or to add one (V8), both through A-07.
 */
export function useMessageAction(
  first: string,
  returnTo: string,
): {
  onMessage: () => void;
  dialogs: ReactNode;
} {
  const { state } = useAuth();
  const me = state.kind === 'signed_in' ? state.me : null;
  const toast = useToast();
  const [open, setOpen] = useState<'switch' | 'add' | 'roles' | null>(null);
  const onMessage = () => {
    if (!me) {
      signInFlow.startGated(PROFILE.signInContext(first), returnTo);
      router.push('/sign-in');
    } else if (me.active_role === 'professional') {
      setOpen(me.roles.includes('homeowner') ? 'switch' : 'add');
    } else {
      toast(PROFILE.messagingSoon);
    }
  };
  const dialogs = (
    <>
      <Dialog
        visible={open === 'switch' || open === 'add'}
        title={open === 'add' ? PROFILE.addTitle : PROFILE.switchTitle}
        body={open === 'add' ? PROFILE.addBody : PROFILE.switchBody}
        confirmLabel={open === 'add' ? PROFILE.addAction : PROFILE.switchRole}
        cancelLabel={PROFILE.notNow}
        onConfirm={() => setOpen('roles')}
        onCancel={() => setOpen(null)}
      />
      {me ? (
        <RoleSwitchSheet visible={open === 'roles'} onClose={() => setOpen(null)} me={me} />
      ) : null}
    </>
  );
  return { onMessage, dialogs };
}
