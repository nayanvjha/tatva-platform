import type { NotificationPreferences, PreferenceGroup } from '@tatva/contracts';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth } from '@/lib/auth';
import { notificationsApi } from '@/lib/notifications';
import {
  deviceState,
  installationId,
  offerPushPrompt,
  permission,
  type OsPermission,
} from '@/lib/push';
import { color, size, space } from '@/theme';
import { AppBar } from '../AppBar';
import { useToast } from '../Overlays';
import { ErrorState, Skeleton, useOffline } from '../States';
import { Text } from '../Text';
import { A19 } from './copy';
import { EmailSection } from './EmailSection';
import { SmsSection } from './SmsSection';
import {
  AlwaysOnRow,
  alwaysOnLabels,
  ChoiceRow,
  PushStatusRow,
  type ChoiceDisabled,
  type PushStatus,
} from './NotificationKit';

/** The status row's state from this phone's permission and whether the server holds its token. */
export function pushStatus(p: OsPermission, hasToken: boolean): PushStatus {
  if (p === 'denied') return 'blocked';
  if ((p === 'granted' || p === 'provisional') && hasToken) return 'on';
  return 'off';
}

/**
 * A-19 Notification preferences (tatva-notifications A-19): this phone's status, the one group
 * the member chooses ("Messages and enquiries", saved at once), the "Always on" rows with a lock
 * and no switch (C-11), and the closing line. Suspended members read it but cannot change it.
 * W4.05 adds the Email section when the server has email notices on; the link in the verification
 * email opens this screen with `email_token`, which is checked once, as if typed. W4.06 adds the
 * Text messages section when the server has SMS notices on.
 */
export function PreferencesScreen() {
  const { state } = useAuth();
  const me = state.kind === 'signed_in' ? state.me : null;
  const toast = useToast();
  const offline = useOffline();
  const [prefs, setPrefs] = useState<NotificationPreferences | null>(null);
  const [failed, setFailed] = useState(false);
  const [phone, setPhone] = useState<{ permission: OsPermission; canAskAgain: boolean } | null>(
    null,
  );
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const savedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [emailSaving, setEmailSaving] = useState<string | null>(null);
  const [smsSaving, setSmsSaving] = useState<string | null>(null);
  const { email_token: linkToken } = useLocalSearchParams<{ email_token?: string }>();
  const linkTried = useRef<string | null>(null);

  const load = useCallback(async () => {
    try {
      const id = deviceState()?.installationId ?? (await installationId());
      const [p, perm] = await Promise.all([notificationsApi.preferences(id), permission()]);
      setFailed(false);
      setPrefs(p);
      setPhone({ permission: perm.status, canAskAgain: perm.canAskAgain });
    } catch {
      setFailed(true);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );
  useEffect(() => {
    // Back from the phone's settings: read the permission again.
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void load();
    });
    return () => {
      sub.remove();
      if (savedTimer.current) clearTimeout(savedTimer.current);
    };
  }, [load]);

  const side = me?.active_role === 'professional' ? 'professional' : 'homeowner';
  const roles = {
    homeowner: me?.roles.includes('homeowner') ?? true,
    professional: me?.roles.includes('professional') ?? false,
  };
  const messages = prefs?.groups.find((g) => g.group === 'messages' && g.channel === 'push');
  const status = phone
    ? pushStatus(phone.permission, prefs?.device?.has_push_token ?? false)
    : 'off';
  const disabled: ChoiceDisabled =
    me?.status === 'suspended'
      ? 'suspended'
      : offline
        ? 'offline'
        : phone?.permission === 'undetermined'
          ? 'never_asked'
          : status !== 'on'
            ? 'push_off'
            : null;

  const change = async (enabled: boolean) => {
    if (!prefs) return;
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const id = deviceState()?.installationId ?? (await installationId());
      setPrefs(
        await notificationsApi.updatePreferences({ groups: [{ group: 'messages', enabled }] }, id),
      );
      setSaved(true);
      savedTimer.current = setTimeout(() => setSaved(false), 2000);
    } catch {
      setError(A19.saveFailed);
      toast(A19.saveFailed);
    } finally {
      setSaving(false);
    }
  };

  const changeChannel = async (
    channel: 'email' | 'sms',
    group: PreferenceGroup['group'],
    enabled: boolean,
  ) => {
    const setBusy = channel === 'email' ? setEmailSaving : setSmsSaving;
    setBusy(group);
    try {
      const id = deviceState()?.installationId ?? (await installationId());
      setPrefs(
        await notificationsApi.updatePreferences({ groups: [{ group, channel, enabled }] }, id),
      );
    } catch {
      toast(A19.saveFailed);
    } finally {
      setBusy(null);
    }
  };

  // The link in the verification email: check its code once, when A-19 knows email is on.
  // Already verified (the code was typed first, or the link opened twice): nothing to check.
  const linkCheckable = prefs?.email != null && prefs.email.status !== 'verified';
  useEffect(() => {
    if (!linkToken || !linkCheckable || linkTried.current === linkToken) return;
    linkTried.current = linkToken;
    notificationsApi
      .verifyEmail(linkToken)
      .then(() => {
        toast(A19.email.verifiedToast);
        return load();
      })
      .catch(() => toast(A19.email.badCode));
  }, [linkToken, linkCheckable, load, toast]);

  let body;
  if (failed && !prefs) {
    body = <ErrorState title={A19.saveFailed} message={A19.offline} onRetry={() => void load()} />;
  } else if (!prefs) {
    body = <Skeleton preset="row" lines={4} />;
  } else {
    body = (
      <>
        <PushStatusRow status={status} onTurnOn={() => offerPushPrompt(side, 'a19')} />
        <Text variant="eyebrow" tone="tertiary" accessibilityRole="header">
          {A19.youChoose}
        </Text>
        <ChoiceRow
          side={side}
          enabled={messages?.enabled ?? true}
          onChange={(v) => void change(v)}
          saving={saving}
          saved={saved}
          error={error}
          disabled={disabled}
        />
        <Text variant="eyebrow" tone="tertiary" accessibilityRole="header">
          {A19.alwaysOn}
        </Text>
        {alwaysOnLabels(roles).map((l) => (
          <AlwaysOnRow key={l} label={l} onPress={() => toast(A19.lockedToast)} />
        ))}
        <Text variant="small" tone="secondary">
          {A19.lockedReason(side)}
        </Text>
        <EmailSection
          prefs={prefs}
          blocked={me?.status === 'suspended' || offline}
          blockedReason={me?.status === 'suspended' ? A19.suspended : A19.offline}
          saving={emailSaving}
          onToggle={(g, v) => void changeChannel('email', g, v)}
          onChanged={load}
          toast={toast}
        />
        <SmsSection
          prefs={prefs}
          blocked={me?.status === 'suspended' || offline}
          blockedReason={me?.status === 'suspended' ? A19.suspended : A19.offline}
          saving={smsSaving}
          onToggle={(g, v) => void changeChannel('sms', g, v)}
        />
        <Text variant="small" tone="secondary" style={styles.closing}>
          {A19.closing}
        </Text>
      </>
    );
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
      <AppBar variant="back" title={A19.title} />
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.column}>{body}</View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: color.bgPage },
  scroll: { flexGrow: 1, paddingHorizontal: size.gutter, paddingVertical: space[16] },
  column: { gap: space[12] },
  closing: { marginTop: space[16] },
});
