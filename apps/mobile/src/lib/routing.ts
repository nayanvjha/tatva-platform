import type { NextStep } from '@tatva/contracts';
import type { Href } from 'expo-router';

/** Where the app goes for the server's `next` step (A-04, A-18, A-05, A-06). */
export function routeFor(next: NextStep): Href {
  switch (next) {
    case 'consent':
      return '/onboarding/consent';
    case 'name':
      return '/onboarding/name';
    case 'role':
      return '/onboarding/role';
    case 'home':
      return '/home';
    case 'restore':
      return '/account/delete';
    default:
      // The suspended screen (A-17) arrives later in P3.
      return '/account';
  }
}
