import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { Compass, ShieldCheck } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { Card } from '@/components/Display';
import { EmptyState } from '@/components/EmptyState';
import { ProfessionalHome } from '@/components/home/ProfessionalHome';
import { Dialog } from '@/components/Overlays';
import { Screen } from '@/components/Screen';
import { Text } from '@/components/Text';
import { useAuth } from '@/lib/auth';
import { P10_COPY } from '@/lib/dashboard';
import { useProfessionalRole } from '@/lib/pro-onboarding';
import { useSignInFlow } from '@/lib/sign-in-flow';
import { space } from '@/theme';

/**
 * Home per role. Homeowner home (H-10, H-11) is built with discovery in P8 and asks for the
 * homeowner's area in context until it is answered (H-04). Professional home is P-10 once the
 * profile is set up; before that it leads into profile set-up (P-01).
 */
export default function HomeScreen() {
  const { state } = useAuth();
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

function HomeownerHome() {
  const { state } = useAuth();
  const { areaPromptHidden } = useSignInFlow();
  const params = useLocalSearchParams<{ as?: string }>();
  const [stayed, setStayed] = useState(false);
  if (state.kind !== 'signed_in') return null;
  const me = state.me;
  const first = me.name?.split(' ')[0];
  // P-10 "Active role is homeowner": a link to the professional home asks before switching,
  // never a silent switch (D-P7-112).
  const askSwitch = params.as === 'professional' && me.roles.includes('professional') && !stayed;
  return (
    <Screen eyebrow="Home" title={first ? `Hello, ${first}.` : 'Hello.'}>
      {me.onboarding.homeowner_done || areaPromptHidden ? null : (
        // H-10 area prompt card: H-04 asked in context (MVP-D-119); once saved it moves to Account.
        <Card style={styles.areaCard}>
          <Text variant="title3">Where is your home?</Text>
          <Text variant="small" tone="secondary">
            Tell us your area to see professionals who work there first.
          </Text>
          <View style={styles.start}>
            <Button
              label="Choose your area"
              variant="secondary"
              size="sm"
              fullWidth={false}
              onPress={() => router.push('/locality')}
            />
          </View>
        </Card>
      )}
      <EmptyState
        icon={Compass}
        title="Find someone for your home"
        body="Verified professionals in Gurugram appear here once discovery opens in a later build."
      />
      {askSwitch ? <RoleSwitchPrompt onStay={() => setStayed(true)} /> : null}
    </Screen>
  );
}

function RoleSwitchPrompt({ onStay }: { onStay: () => void }) {
  const role = useProfessionalRole();
  return (
    <Dialog
      visible
      title={P10_COPY.roleTitle}
      body={P10_COPY.roleBody}
      confirmLabel={P10_COPY.roleConfirm}
      submittingLabel="Switching"
      cancelLabel={P10_COPY.roleStay}
      submitting={role.switching}
      error={role.error}
      onConfirm={() => void role.switchToProfessional()}
      onCancel={onStay}
    />
  );
}

const styles = StyleSheet.create({
  areaCard: { gap: space[8] },
  start: { alignSelf: 'flex-start', marginTop: space[4] },
});
