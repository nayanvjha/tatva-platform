import { Redirect, router } from 'expo-router';
import { Compass, MapPin, ShieldCheck } from 'lucide-react-native';
import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { Screen } from '@/components/Screen';
import { useAuth } from '@/lib/auth';

/**
 * Home per role. Homeowner home (H-10, H-11) is built with discovery in P8 and asks for the
 * homeowner's area in context until it is answered (H-04); professional home
 * (P-10) with verification in P7. Until then each says what comes next, with no sample data;
 * the professional side leads into profile set-up (P-01) or editing (P-12).
 */
export default function HomeScreen() {
  const { state } = useAuth();
  if (state.kind !== 'signed_in' || !state.me.active_role) return <Redirect href="/" />;
  const first = state.me.name?.split(' ')[0];
  return state.me.active_role === 'homeowner' ? (
    <Screen eyebrow="Home" title={first ? `Hello, ${first}.` : 'Hello.'}>
      {state.me.onboarding.homeowner_done ? null : (
        // H-04 asked in context (MVP-D-119): once answered or skipped, it moves to Account.
        <EmptyState
          icon={MapPin}
          title="Where is your home?"
          body="Choose your Gurugram area so we can suggest professionals who work there."
          action={
            <Button
              label="Choose your area"
              onPress={() => router.push('/onboarding/homeowner/place')}
            />
          }
        />
      )}
      <EmptyState
        icon={Compass}
        title="Find someone for your home"
        body="Verified professionals in Gurugram appear here once discovery opens in a later build."
      />
    </Screen>
  ) : (
    <Screen eyebrow="Home" title={first ? `Hello, ${first}.` : 'Hello.'}>
      {state.me.onboarding.professional_done ? (
        <EmptyState
          icon={ShieldCheck}
          title="Your profile is set up"
          body="Adding your work and getting verified arrive in the next builds."
          action={
            <Button
              label="Edit profile"
              variant="secondary"
              onPress={() => router.push('/pro/profile')}
            />
          }
        />
      ) : (
        <EmptyState
          icon={ShieldCheck}
          title={
            state.me.professional ? 'Continue your profile' : 'Set up your professional profile'
          }
          body="Homeowners find verified professionals through their real work. Your progress is saved at every step."
          action={
            <Button
              label={state.me.professional ? 'Continue' : 'Start'}
              onPress={() => router.push('/onboarding/pro')}
            />
          }
        />
      )}
    </Screen>
  );
}
