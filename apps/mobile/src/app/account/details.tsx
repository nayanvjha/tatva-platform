import { Me, PersonName } from '@tatva/contracts';
import { CircleCheck } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { PushedScreen } from '@/components/PushedScreen';
import { Banner } from '@/components/States';
import { Text } from '@/components/Text';
import { TextField } from '@/components/TextField';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useIsOffline } from '@/lib/connection';
import { useUnsavedChanges } from '@/lib/unsaved';
import { color, FONT, size, space } from '@/theme';

const clean = (v: string) => v.trim().replace(/\s+/g, ' ');

/**
 * A-09 section: Your details (account sheet). One field, "Your name", 2 to 60 characters, the
 * name professionals see. "Save name" is enabled once the name differs; while saving the field is
 * read-only; success is the inline "Saved"; a failure keeps the typed value under a banner;
 * offline the field and button are off with "Connect to make changes.".
 */
export default function YourDetailsScreen() {
  const { state, setMe } = useAuth();
  const offline = useIsOffline();
  const [saved, setSaved] = useState(state.kind === 'signed_in' ? (state.me.name ?? '') : '');
  const [name, setName] = useState(saved);
  const [error, setError] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const changed = clean(name) !== saved;
  useUnsavedChanges(changed, "The name you typed hasn't been saved.");

  async function save() {
    const value = clean(name);
    if (!PersonName.safeParse(value).success) {
      setError('Enter your name using 2 to 60 characters.');
      return;
    }
    setSaving(true);
    setError(null);
    setFailed(false);
    try {
      const me = await api.request('/me', { method: 'PATCH', body: { name: value }, schema: Me });
      setMe(me);
      setSaved(me.name ?? value);
      setName(me.name ?? value);
      setDone(true);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  return (
    <PushedScreen
      title="Your details"
      footer={
        <Button
          label="Save name"
          loading={saving}
          loadingLabel="Saving"
          disabled={!changed || offline}
          reason={offline ? 'Connect to make changes.' : undefined}
          onPress={() => void save()}
        />
      }
    >
      <TextField
        label="Your name"
        value={name}
        onChangeText={(v) => {
          setName(v);
          setDone(false);
          setError(null);
        }}
        helper="This is the name professionals see in messages."
        error={error}
        maxLength={60}
        showCounter
        readOnly={saving}
        disabled={offline}
        autoComplete="name"
        textContentType="name"
        autoCapitalize="words"
        returnKeyType="done"
        onSubmitEditing={() => changed && !offline && void save()}
      />
      {done && !changed ? (
        <View style={styles.saved} accessibilityRole="text" accessibilityLiveRegion="polite">
          <CircleCheck
            size={size.iconSm}
            strokeWidth={size.iconStroke}
            absoluteStrokeWidth
            color={color.successText}
          />
          <Text variant="small" style={styles.savedText}>
            Saved
          </Text>
        </View>
      ) : null}
      {failed ? (
        <Banner tone="danger" title="We couldn't save your name. Try again." urgent />
      ) : null}
    </PushedScreen>
  );
}

const styles = StyleSheet.create({
  saved: { flexDirection: 'row', alignItems: 'center', gap: space[8] },
  savedText: { color: color.successText, fontFamily: FONT.textMedium },
});
