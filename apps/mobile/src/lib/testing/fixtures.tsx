import { render } from '@testing-library/react-native';
import type { DeletionPreview, Me } from '@tatva/contracts';
import type { ReactElement } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ToastProvider } from '@/components/Overlays';

/** Shared test data for the account and system screens (not a test file itself). */
export const baseMe: Me = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'Priya Malhotra',
  phone_last2: '42',
  email: null,
  email_verified: false,
  email_pending: false,
  locale: 'en-IN',
  roles: ['homeowner'],
  active_role: 'homeowner',
  status: 'active',
  push_quiet_hours: true,
  contact_warning_seen: false,
  consent: { required: false, reason: null, notice_ids: [] },
  onboarding: {
    name_done: true,
    role_done: true,
    homeowner_done: true,
    professional_step: null,
    professional_done: null,
  },
  suspension: null,
  deletion: null,
  professional: null,
  created_at: '2026-10-01T00:00:00.000Z',
};

export const proMe: Me = {
  ...baseMe,
  name: 'Meera Khanna',
  phone_last2: '21',
  roles: ['homeowner', 'professional'],
  active_role: 'professional',
  onboarding: { ...baseMe.onboarding, professional_step: 'P-07', professional_done: true },
  professional: {
    id: '00000000-0000-4000-8000-0000000000b1',
    slug: 'khanna-design-studio',
    verification_status: 'pending',
  },
};

export const preview = (over: Partial<DeletionPreview> = {}): DeletionPreview => ({
  grace_days: 14,
  // 18:30 UTC on 17 Oct is Sun 18 Oct 2026 in India.
  execute_after_if_requested_now: '2026-10-17T18:30:00.000Z',
  open_conversations: 3,
  upcoming_consultations: 0,
  requested_consultations: 0,
  is_professional: false,
  published_projects: 0,
  has_verified_email: false,
  ...over,
});

const metrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};

export const show = (ui: ReactElement) =>
  render(
    <SafeAreaProvider initialMetrics={metrics}>
      <ToastProvider>{ui}</ToastProvider>
    </SafeAreaProvider>,
  );

/** Drive the NetInfo mock from jest.setup.ts. */
export function emitConnection(isConnected: boolean, isInternetReachable: boolean | null) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const netinfo = require('@react-native-community/netinfo') as {
    __emit: (s: object) => void;
  };
  netinfo.__emit({ isConnected, isInternetReachable });
}
