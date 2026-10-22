import { Me, RoleAddResult } from '@tatva/contracts';
import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { FieldMessage } from '@/components/FieldMessage';
import { ProgressSteps } from '@/components/ProgressSteps';
import { RolePanel, ScreenOfflineBanner } from '@/components/SignInParts';
import { TaskScreen } from '@/components/TaskScreen';
import { Text } from '@/components/Text';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { routeFor } from '@/lib/routing';
import { useScreenOffline } from '@/lib/screen-offline';
import { space } from '@/theme';
import homeownerPhoto from '../../../assets/role-homeowner.jpg';
import professionalPhoto from '../../../assets/role-professional.jpg';

type Role = 'homeowner' | 'professional';

/**
 * A-06 Choose role (prompt 06.6, REQ-ROLE-001): Step 3 of 3 with a back arrow, two photographic
 * panels of equal weight (one radio each, nothing pre-selected). "Continue" validates on tap.
 * Saving locks both panels; a reply that the role is already held counts as success.
 */
export default function RoleScreen() {
  const { signIn, setMe } = useAuth();
  const offline = useScreenOffline();
  const [role, setRole] = useState<Role | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [photosFailed, setPhotosFailed] = useState(false);

  function next(chosen: Role) {
    // A professional continues to the profile set-up (P-01); a homeowner goes home.
    if (chosen === 'professional') router.replace('/onboarding/pro');
    else {
      // H-10 "First arrival after sign-up": the welcome greeting, once (unless a gated action
      // returns the person to the screen it came from).
      const to = routeFor('home');
      router.replace(to === '/home' ? '/home?welcome=1' : to);
    }
  }

  async function save() {
    if (saving || offline) return;
    if (!role) {
      setError('Choose one to continue.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const result = await api.request('/me/roles', {
        method: 'PATCH',
        body: { add: role },
        schema: RoleAddResult,
      });
      // Adding a role rotates the session: keep the new token.
      await signIn(result.session.token, result.user);
      next(role);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ROLE_ALREADY_HELD') {
        try {
          setMe(await api.request('/me', { schema: Me }));
          next(role);
          return;
        } catch {
          // Fall through to the save failed line.
        }
      }
      setError("We couldn't save your choice. Try again.");
    } finally {
      setSaving(false);
    }
  }

  const select = (r: Role) => {
    setRole(r);
    if (error === 'Choose one to continue.') setError(null);
  };

  return (
    <TaskScreen
      title="How will you use Tatva?"
      lead={<ProgressSteps step={3} total={3} />}
      onBack={() => router.replace('/onboarding/name')}
      fill
      banner={offline ? <ScreenOfflineBanner message="Your choice is kept." /> : null}
      footer={
        <>
          <Text variant="caption" tone="tertiary">
            You can add the other role later from Account.
          </Text>
          {error ? <FieldMessage message={error} /> : null}
          <Button
            label="Continue"
            onPress={() => void save()}
            loading={saving}
            loadingLabel="Saving"
            disabled={offline}
            reason={offline ? 'Connect to continue.' : undefined}
          />
        </>
      }
    >
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel="How will you use Tatva?"
        style={styles.panels}
      >
        <RolePanel
          title="I'm planning work on my home"
          line="Find verified professionals, see their work and message them."
          image={homeownerPhoto}
          selected={role === 'homeowner'}
          onSelect={() => select('homeowner')}
          disabled={saving}
          imageFailed={photosFailed}
          onImageError={() => setPhotosFailed(true)}
        />
        <RolePanel
          title="I'm a home professional"
          line="Build a verified profile with your portfolio and receive enquiries from homeowners."
          image={professionalPhoto}
          selected={role === 'professional'}
          onSelect={() => select('professional')}
          disabled={saving}
          imageFailed={photosFailed}
          onImageError={() => setPhotosFailed(true)}
        />
      </View>
    </TaskScreen>
  );
}

const styles = StyleSheet.create({
  panels: { flex: 1, gap: space[12] },
});
