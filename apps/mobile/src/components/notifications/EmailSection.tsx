import type { NotificationPreferences, PreferenceGroup } from '@tatva/contracts';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { ApiError } from '@/lib/api';
import { notificationsApi } from '@/lib/notifications';
import { space } from '@/theme';
import { Button } from '../Button';
import { Switch } from '../Choice';
import { Banner } from '../States';
import { Text } from '../Text';
import { TextField } from '../TextField';
import { A19 } from './copy';

const E = A19.email;

function addressError(e: unknown): string {
  if (e instanceof ApiError && e.status === 429) return E.tooMany;
  if (e instanceof ApiError && e.code === 'VALIDATION_FAILED') return E.badAddress;
  return E.failed;
}

function codeError(e: unknown): string {
  if (e instanceof ApiError && e.status === 429) return E.tooMany;
  if (e instanceof ApiError && e.code === 'VALIDATION_FAILED') return E.badCode;
  return E.failed;
}

/**
 * A-19 email (Scenario 2 W4.05): the address and its state (none, pending, expired, verified,
 * problem), Add or Change, the code field with Verify and Send a new code, and one switch per group
 * that can carry email ("Email for Messages"). A locked group would show on and greyed. Rendered only
 * when the server answers with `email` (email notices on); a push-only answer leaves A-19 as it was.
 */
export function EmailSection({
  prefs,
  blocked,
  blockedReason,
  saving,
  onToggle,
  onChanged,
  toast,
}: {
  prefs: NotificationPreferences;
  /** Suspended or offline: nothing here can change. */
  blocked: boolean;
  blockedReason?: string;
  saving: string | null;
  onToggle: (group: PreferenceGroup['group'], enabled: boolean) => void;
  /** After the address or its state changed on the server: read A-19 again. */
  onChanged: () => Promise<void>;
  toast: (m: string) => void;
}) {
  const email = prefs.email;
  const [editing, setEditing] = useState(false);
  const [address, setAddress] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<'set' | 'verify' | 'resend' | null>(null);
  const [error, setError] = useState<{ field: 'address' | 'code'; message: string } | null>(null);
  if (!email) return null;

  const groups = prefs.groups.filter((g) => g.channel === 'email');
  const verified = email.status === 'verified';
  const showAddress = email.status === 'none' || editing;

  const submitAddress = async (value: string, kind: 'set' | 'resend') => {
    setBusy(kind);
    setError(null);
    try {
      await notificationsApi.setEmail(value);
      setEditing(false);
      setAddress('');
      setCode('');
      toast(E.sent);
      await onChanged();
    } catch (e) {
      setError({ field: kind === 'set' ? 'address' : 'code', message: addressError(e) });
    } finally {
      setBusy(null);
    }
  };

  const submitCode = async () => {
    setBusy('verify');
    setError(null);
    try {
      await notificationsApi.verifyEmail(code);
      setCode('');
      toast(E.verifiedToast);
      await onChanged();
    } catch (e) {
      setError({ field: 'code', message: codeError(e) });
    } finally {
      setBusy(null);
    }
  };

  let state;
  if (showAddress) {
    state = (
      <>
        {email.status === 'none' ? (
          <Text variant="small" tone="secondary">
            {E.noneLine}
          </Text>
        ) : null}
        <TextField
          label={E.addressLabel}
          value={address}
          onChangeText={setAddress}
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="email"
          textContentType="emailAddress"
          maxLength={254}
          editable={!blocked}
          error={error?.field === 'address' ? error.message : null}
        />
        <Button
          label={email.status === 'none' ? E.add : E.send}
          onPress={() => void submitAddress(address.trim(), 'set')}
          loading={busy === 'set'}
          disabled={blocked || address.trim().length === 0}
          reason={blocked ? blockedReason : undefined}
        />
        {editing ? (
          <Button label={E.cancel} variant="tertiary" onPress={() => setEditing(false)} />
        ) : null}
      </>
    );
  } else {
    const addr = email.address ?? '';
    const waiting = email.status === 'pending';
    state = (
      <>
        {email.status === 'problem' ? (
          <Banner tone="danger" title={E.problemTitle} message={E.problemLine(addr)} />
        ) : (
          <Text variant="small" tone="secondary">
            {verified ? E.verifiedLine(addr) : waiting ? E.pendingLine(addr) : E.expiredLine(addr)}
          </Text>
        )}
        {verified ? (
          <Text variant="caption" tone="tertiary">
            {E.verified}
          </Text>
        ) : null}
        {waiting ? (
          <>
            <TextField
              label={E.codeLabel}
              value={code}
              onChangeText={setCode}
              autoCapitalize="characters"
              autoCorrect={false}
              autoComplete="one-time-code"
              textContentType="oneTimeCode"
              maxLength={32}
              editable={!blocked}
              error={error?.field === 'code' ? error.message : null}
            />
            <Button
              label={E.verify}
              onPress={() => void submitCode()}
              loading={busy === 'verify'}
              disabled={blocked || code.trim().length === 0}
              reason={blocked ? blockedReason : undefined}
            />
          </>
        ) : error?.field === 'code' ? (
          <Text variant="small" tone="danger" accessibilityLiveRegion="polite">
            {error.message}
          </Text>
        ) : null}
        {!verified && addr ? (
          <Button
            label={E.resend}
            variant="secondary"
            onPress={() => void submitAddress(addr, 'resend')}
            loading={busy === 'resend'}
            disabled={blocked}
          />
        ) : null}
        <Button
          label={E.change}
          variant="tertiary"
          onPress={() => {
            setError(null);
            setEditing(true);
          }}
          disabled={blocked}
        />
      </>
    );
  }

  return (
    <View style={styles.section}>
      <Text variant="eyebrow" tone="tertiary" accessibilityRole="header">
        {E.heading}
      </Text>
      {state}
      {groups.map((g) => {
        const label = E.rowLabel(E.groups[g.group] ?? g.group);
        return (
          <Switch
            key={g.group}
            label={label}
            value={g.enabled}
            locked={g.locked}
            onChange={(v) => onToggle(g.group, v)}
            saving={saving === g.group}
            disabled={blocked || !verified}
            disabledReason={blocked ? blockedReason : verified ? undefined : E.verifyFirst}
          />
        );
      })}
      {groups.length > 0 ? (
        <Text variant="small" tone="secondary">
          {E.help}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: space[12] },
});
