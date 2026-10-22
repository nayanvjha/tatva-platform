import type { NextStep } from '@tatva/contracts';
import type { Href } from 'expo-router';
import { signInFlow } from './sign-in-flow';

/**
 * Where the app goes for the server's `next` step (A-04, A-18, A-05, A-06). "home" ends on the
 * screen a guest's gated action came from, when there is one (AUTH-014, D-P8-35b).
 */
export function routeFor(next: NextStep): Href {
  switch (next) {
    case 'consent':
      return '/onboarding/consent';
    case 'name':
      return '/onboarding/name';
    case 'role':
      return '/onboarding/role';
    case 'home':
      return (signInFlow.takeReturn() as Href | null) ?? '/home';
    case 'restore':
      return '/account/delete';
    case 'suspended':
      return '/suspended';
  }
}
