import type { NextStep } from '@tatva/contracts';
import type { Href } from 'expo-router';

/**
 * Where the app goes for the server's `next` step. Name (A-05) and role (A-06) are the next
 * slice of P3; until they exist, a signed-in account lands on the Account tab, which says so.
 */
export function routeFor(next: NextStep): Href {
  switch (next) {
    case 'consent':
      return '/onboarding/consent';
    default:
      return '/account';
  }
}
