import { Me, PersonName } from '@tatva/contracts';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Button } from '@/components/Button';
import { ProgressSteps } from '@/components/ProgressSteps';
import { ScreenOfflineBanner } from '@/components/SignInParts';
import { TaskScreen } from '@/components/TaskScreen';
import { TextField } from '@/components/TextField';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { routeFor } from '@/lib/routing';
import { useScreenOffline } from '@/lib/screen-offline';

const MAX = 60;
/** The counter appears only past 50 characters (sheet, PROPOSED). */
const COUNTER_FROM = 50;
const INVALID = 'Enter your name using 2 to 60 characters.';

/**
 * A-05 Your name (prompt 06.5, REQ-AUTH-009): Step 2 of 3, no back arrow, one field. Validated on
 * tap with neutral wording, so either character rule can ship. A person who left after the
 * notice and comes back sees one quiet caption above the title.
 */
export default function NameScreen() {
  const { state, setMe } = useAuth();
  const offline = useScreenOffline();
  const me = state.kind === 'signed_in' ? state.me : null;
  // Resumed: the app reopened here (A-02 session check) after the person left before saving.
  const resumed = useLocalSearchParams<{ resumed?: string }>().resumed === '1';
  const [name, setName] = useState(me?.name ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const clean = name.trim().replace(/\s+/g, ' ');

  async function save() {
    if (saving || offline) return;
    if (!PersonName.safeParse(clean).success) {
      setError(INVALID);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const updated = await api.request('/me', {
        method: 'PATCH',
        body: { name: clean },
        schema: Me,
      });
      setMe(updated);
      router.replace(routeFor(updated.onboarding.role_done ? 'home' : 'role'));
    } catch {
      setError("We couldn't save your name. Try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <TaskScreen
      title="What should we call you?"
      lede="Professionals and homeowners see this name in messages. Please use your real name."
      appBar={false}
      lead={<ProgressSteps step={2} total={3} />}
      caption={resumed ? 'Pick up where you left off.' : undefined}
      banner={
        offline ? <ScreenOfflineBanner message="Saving your name needs a connection." /> : null
      }
      footer={
        <Button
          label="Continue"
          onPress={() => void save()}
          loading={saving}
          loadingLabel="Saving"
          disabled={offline}
          reason={offline ? "You're offline. Connect to continue." : undefined}
        />
      }
    >
      <TextField
        label="Your name"
        value={name}
        onChangeText={(v) => {
          setName(v);
          if (error) setError(null);
        }}
        error={error}
        readOnly={saving}
        autoFocus
        autoComplete="name"
        textContentType="name"
        autoCapitalize="words"
        autoCorrect={false}
        maxLength={MAX}
        showCounter={name.length > COUNTER_FROM}
        counterStyle="of"
        returnKeyType="done"
        onSubmitEditing={() => void save()}
      />
    </TaskScreen>
  );
}
