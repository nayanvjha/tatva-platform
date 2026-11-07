import { router } from 'expo-router';
import { Ban, Flag } from 'lucide-react-native';
import { useState, type ReactElement } from 'react';
import { useAuth } from '@/lib/auth';
import { signInFlow } from '@/lib/sign-in-flow';
import { AFTER } from '../safety/copy';
import { OverflowButton, OverflowMenu, type MenuItem } from '../safety/OverflowMenu';
import { useBlockReport } from '../safety/useBlockReport';
import { STUDIO } from './copy';

/** What ST-02 hands the safety menu (TC-15, D-EV-01). */
export type DesignSafetyTarget =
  | {
      kind: 'idea';
      designId: string;
      title: string;
      thumbUri: string | null;
      /** The source photo: an idea design is reported as its photo (one moderation path). */
      imageId: string;
      professionalId: string;
      first: string;
      /** An AI concept is credited to no person, so it offers Report only (D-TC-79). */
      ai: boolean;
      own: boolean;
    }
  | { kind: 'library'; designId: string; title: string; thumbUri: string | null };

/**
 * ST-02 Report and Block (TC-15, D-EV-01): the "More options" button and its menu. An idea design
 * offers "Report this design" (its photo, with the professional to "Also block") and "Block or
 * report {first}" (A-22 on the person). A library design has no member author: Report only, and
 * the sheet leaves out "The person won't know who reported them." Nothing on one's own design. A
 * guest signs in first and comes back to this design (AUTH-014).
 */
export function useDesignSafety(
  target: DesignSafetyTarget | null,
  onDone: () => void,
): { button: ReactElement | null; sheets: ReactElement } {
  const { state } = useAuth();
  const signedIn = state.kind === 'signed_in';
  const safety = useBlockReport('ST-02');
  const [menu, setMenu] = useState(false);

  const returnTo = target
    ? target.kind === 'library'
      ? `/studio/library/${target.designId}`
      : `/studio/${target.designId}`
    : '/studio';
  const gate = (fn: () => void) => () => {
    if (!signedIn) {
      signInFlow.startGated(AFTER.signIn, returnTo);
      router.push('/sign-in');
      return;
    }
    fn();
  };

  const items: MenuItem[] = [];
  if (target && !(target.kind === 'idea' && target.own)) {
    items.push({
      label: STUDIO.reportDesign,
      icon: Flag,
      onPress: gate(() =>
        target.kind === 'library'
          ? safety.open({
              target: {
                kind: 'library_design',
                first: '',
                title: target.title,
                thumbUri: target.thumbUri,
              },
              report: { target_type: 'library_design', target_id: target.designId },
              promise: null,
              thanks: STUDIO.reportThanks,
              onDone,
            })
          : safety.open({
              target: {
                kind: 'portfolio_image',
                first: target.first,
                caption: target.title,
                thumbUri: target.thumbUri,
              },
              report: { target_type: 'portfolio_image', target_id: target.imageId },
              ...(target.ai ? { promise: null } : {}),
              thanks: STUDIO.reportThanks,
              onDone,
            }),
      ),
    });
    if (target.kind === 'idea' && !target.ai) {
      items.push({
        label: STUDIO.blockOrReport(target.first),
        icon: Ban,
        destructive: true,
        onPress: gate(() =>
          safety.open({
            target: { kind: 'user', first: target.first },
            report: { target_type: 'user', professional_id: target.professionalId },
            block: { professional_id: target.professionalId },
            onDone,
          }),
        ),
      });
    }
  }

  const button =
    items.length > 0 ? (
      <OverflowButton label={STUDIO.moreOptions} onPress={() => setMenu(true)} />
    ) : null;
  const sheets = (
    <>
      <OverflowMenu
        visible={menu}
        title={STUDIO.moreOptions}
        items={items}
        onClose={() => setMenu(false)}
      />
      {safety.sheet}
    </>
  );
  return { button, sheets };
}
