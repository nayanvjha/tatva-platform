import { Redirect, router } from 'expo-router';
import { ShieldCheck } from 'lucide-react-native';
import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { HomeownerHome } from '@/components/home/HomeownerHome';
import { ProfessionalHome } from '@/components/home/ProfessionalHome';
import { Screen } from '@/components/Screen';
import { useScreenViewed } from '@/lib/analytics';
import { useAuth } from '@/lib/auth';

/**
 * Home per role. Homeowner home is the basic H-10 (P8 phase 3.8, `components/home/HomeownerHome`),
 * which asks for the homeowner's area in context until it is answered (H-04). Professional home is P-10 once the
 * profile is set up; before that it leads into profile set-up (P-01).
 */
export default function HomeScreen() {
  const { state } = useAuth();
  // One route, four screens (D-P15-07): a homeowner's H-10 or H-11 is recorded by HomeownerHome
  // once it knows which face it shows (A1); P-10 for a set-up professional, else the P-01 lead-in.
  const me = state.kind === 'signed_in' ? state.me : null;
  const screenId = !me?.active_role
    ? null
    : me.active_role === 'homeowner'
      ? null
      : me.onboarding.professional_done
        ? 'P-10'
        : 'P-01';
  useScreenViewed(screenId);
  if (state.kind !== 'signed_in' || !state.me.active_role) return <Redirect href="/" />;
  if (state.me.active_role === 'homeowner') return <HomeownerHome />;
  if (state.me.onboarding.professional_done) return <ProfessionalHome />;
  const first = state.me.name?.split(' ')[0];
  return (
    <Screen eyebrow="Home" title={first ? `Hello, ${first}.` : 'Hello.'}>
      <EmptyState
        icon={ShieldCheck}
        title={state.me.professional ? 'Continue your profile' : 'Set up your professional profile'}
        body="Homeowners find verified professionals through their real work. Your progress is saved at every step."
        action={
          <Button
            label={state.me.professional ? 'Continue' : 'Start'}
            onPress={() => router.push('/onboarding/pro')}
          />
        }
      />
    </Screen>
  );
}
