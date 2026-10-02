import { RoleAddResult } from '@tatva/contracts';
import { router } from 'expo-router';
import { Hammer, House } from 'lucide-react-native';
import { useState } from 'react';
import { Button } from '@/components/Button';
import { ChoiceCard } from '@/components/Choice';
import { FieldMessage } from '@/components/FieldMessage';
import { Stack } from '@/components/Layout';
import { TaskScreen } from '@/components/TaskScreen';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { messageFor } from '@/lib/errors';
import { color, size } from '@/theme';

type Role = 'homeowner' | 'professional';

/** A-06 Choose role (REQ-ROLE-001). The other role can be added later from Account. */
export default function RoleScreen() {
  const { signIn } = useAuth();
  const [role, setRole] = useState<Role | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function save() {
    if (!role) return;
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
      // A professional continues to the profile set-up (P-01); a homeowner goes home.
      router.replace(role === 'professional' ? '/onboarding/pro' : '/home');
    } catch (err) {
      setError(messageFor(err));
    } finally {
      setSaving(false);
    }
  }

  const icon = (Icon: typeof House) => (
    <Icon
      size={size.iconLg}
      strokeWidth={size.iconStroke}
      absoluteStrokeWidth
      color={color.textSecondary}
    />
  );
  return (
    <TaskScreen
      title="How will you use Tatva?"
      lede="You can add the other role later from your account."
      canGoBack={false}
      footer={
        <Button
          label="Continue"
          onPress={() => void save()}
          loading={saving}
          loadingLabel="Saving"
          disabled={!role}
          reason={role ? undefined : 'Choose one to continue.'}
        />
      }
    >
      <Stack gap={12} accessibilityRole="radiogroup">
        <ChoiceCard
          title="I am a homeowner"
          description="Find verified professionals and see their real work."
          selected={role === 'homeowner'}
          onSelect={() => setRole('homeowner')}
          icon={icon(House)}
        />
        <ChoiceCard
          title="I am a professional"
          description="Show your verified work to homeowners in Gurugram."
          selected={role === 'professional'}
          onSelect={() => setRole('professional')}
          icon={icon(Hammer)}
        />
        {error ? <FieldMessage message={error} /> : null}
      </Stack>
    </TaskScreen>
  );
}
