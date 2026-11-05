import type { ProfileViewer } from '@tatva/contracts';
import { router } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { useAuth } from '@/lib/auth';
import { discoveryApi } from '@/lib/discovery';
import { signInFlow } from '@/lib/sign-in-flow';
import { Dialog } from '../Overlays';
import { RoleSwitchSheet } from '../RoleSwitchSheet';
import { PROFILE } from './copy';

/** Where "Message {first}" leads for a homeowner, from the profile's viewer fields (P9). */
export function messageTarget(
  slug: string,
  viewer: ProfileViewer | null | undefined,
): string | null {
  if (viewer?.contact_disabled_reason === 'declined_wait') return null;
  if (
    viewer?.conversation_id &&
    (viewer.conversation_status === 'new' || viewer.conversation_status === 'active')
  ) {
    return `/messages/${viewer.conversation_id}`;
  }
  return `/messages/new/${slug}`;
}

/**
 * "Message {first}", the one place that decides what the contact action does (P8 hand-off), on
 * H-32 and H-34. A guest signs in and lands on M-03 for this professional (AUTH-014, G4 "M-03
 * after sign-up"). A homeowner opens the open conversation (M-02), or M-03 when there is none or
 * the re-enquiry wait has passed. A professional is offered the switch to their homeowner
 * profile (V7) or to add one (V8), both through A-07. H-34 has no viewer fields, so the profile
 * is read on the tap to find the conversation.
 */
export function useMessageAction(
  first: string,
  returnTo: string,
  target: {
    slug: string | null;
    viewer?: ProfileViewer | null;
    ideaId?: string;
    /** M-03 from ST-02 carries the design id (TC-2, D-TC-16). */
    designId?: string;
  } = { slug: null },
): {
  onMessage: () => void;
  dialogs: ReactNode;
} {
  const { state } = useAuth();
  const me = state.kind === 'signed_in' ? state.me : null;
  const [open, setOpen] = useState<'switch' | 'add' | 'roles' | null>(null);
  const slug = target.slug;
  /** M-03 from C-02 carries the idea id (D-A2-13); the sign-in return path stays a bare M-03. */
  const withIdea = (to: string) =>
    !to.startsWith('/messages/new/')
      ? to
      : target.designId
        ? `${to}?from=studio&design=${target.designId}`
        : target.ideaId
          ? `${to}?from=idea&idea=${target.ideaId}`
          : to;
  const onMessage = () => {
    if (!me) {
      signInFlow.startGated(
        PROFILE.signInContext(first),
        slug ? `/messages/new/${slug}` : returnTo,
      );
      router.push('/sign-in');
    } else if (me.active_role === 'professional') {
      setOpen(me.roles.includes('homeowner') ? 'switch' : 'add');
    } else if (slug) {
      if (target.viewer !== undefined) {
        const to = messageTarget(slug, target.viewer);
        if (to) router.push(withIdea(to));
        return;
      }
      void discoveryApi
        .profile(slug)
        .then((p) => messageTarget(slug, p.viewer))
        .catch(() => `/messages/new/${slug}`)
        .then((to) => {
          if (to) router.push(withIdea(to));
        });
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
