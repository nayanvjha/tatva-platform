import { Me, PersonName } from '@tatva/contracts';
import { router } from 'expo-router';
import { useState } from 'react';
import { Button } from '@/components/Button';
import { TaskScreen } from '@/components/TaskScreen';
import { TextField } from '@/components/TextField';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { messageFor } from '@/lib/errors';
import { routeFor } from '@/lib/routing';

/** A-05 Your name (REQ-AUTH-009): letters and spaces, 2 to 60 characters, any script. */
export default function NameScreen() {
  const { state, setMe } = useAuth();
  const [name, setName] = useState(state.kind === 'signed_in' ? (state.me.name ?? '') : '');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const clean = name.trim().replace(/\s+/g, ' ');
  const valid = PersonName.safeParse(clean).success;

  async function save() {
    if (!valid) {
      setError('Use letters and spaces only, at least 2 characters.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const me = await api.request('/me', { method: 'PATCH', body: { name: clean }, schema: Me });
      setMe(me);
      router.replace(routeFor(me.onboarding.role_done ? 'home' : 'role'));
    } catch (err) {
      setError(messageFor(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <TaskScreen
      title="What should we call you?"
      lede="Professionals see this name when you contact them."
      canGoBack={false}
      footer={
        <Button
          label="Continue"
          onPress={() => void save()}
          loading={saving}
          loadingLabel="Saving"
          disabled={clean.length < 2}
        />
      }
    >
      <TextField
        label="Your name"
        value={name}
        onChangeText={setName}
        error={error}
        helper="Letters and spaces only."
        autoComplete="name"
        textContentType="name"
        autoCapitalize="words"
        maxLength={60}
        returnKeyType="done"
        onSubmitEditing={() => void save()}
      />
    </TaskScreen>
  );
}
