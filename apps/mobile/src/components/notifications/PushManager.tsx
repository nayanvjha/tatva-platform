import { Me } from '@tatva/contracts';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Linking } from 'react-native';
import { track } from '@/lib/analytics';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { bellRead, notificationsApi, refreshBell } from '@/lib/notifications';
import {
  a08Memory,
  installHandler,
  minutesSince,
  onPushPromptOffer,
  permission,
  planTap,
  registerDevice,
  rememberA08,
  requestPermission,
  setupChannels,
  shouldOfferA08,
  updateStoreUrl,
  type A08Trigger,
  type Side,
  type TapPlan,
} from '@/lib/push';
import { signInFlow } from '@/lib/sign-in-flow';
import { useToast } from '../Overlays';
import { ROLE_PROMPT } from './copy';
import { A08Sheet, RolePromptDialog } from './NotificationKit';

let started = false;
/** Channels and the foreground handler, once per process, before any notice can show. */
function startOnce() {
  if (started) return;
  started = true;
  void setupChannels();
  installHandler();
}

/**
 * The phone side of push (P11 6.6), mounted once under the auth and toast providers: it registers
 * this install on launch, on every return to the foreground and when the token changes; opens a
 * tapped notice from a cold or a warm start; and shows A-08 when a screen offers it.
 */
export function PushManager() {
  const { state, setMe } = useAuth();
  const toast = useToast();
  const me = state.kind === 'signed_in' ? state.me : null;
  const registered = Boolean(me && me.status !== 'pending_consent');
  const ctx = useRef(me);
  useEffect(() => {
    ctx.current = me;
  }, [me]);

  const [a08, setA08] = useState<{ side: Side; trigger: A08Trigger; denied: boolean } | null>(null);
  const [allowing, setAllowing] = useState(false);
  const [rolePrompt, setRolePrompt] = useState<Extract<TapPlan, { kind: 'switch_role' }> | null>(
    null,
  );
  const [switching, setSwitching] = useState(false);

  startOnce();

  // Registration: every launch, every foreground, every new token (C-27).
  useEffect(() => {
    if (!registered) return undefined;
    void registerDevice();
    const app = AppState.addEventListener('change', (s) => {
      if (s === 'active') void registerDevice();
    });
    const token = Notifications.addPushTokenListener((t) => void registerDevice(String(t.data)));
    const received = Notifications.addNotificationReceivedListener(() => void refreshBell());
    return () => {
      app.remove();
      token.remove();
      received.remove();
    };
  }, [registered, me?.id]);

  const open = useCallback((plan: TapPlan, sentAt?: number) => {
    if (plan.kind === 'update') {
      const url = updateStoreUrl();
      if (url) void Linking.openURL(url);
      else router.push('/app/update');
      return;
    }
    if (plan.kind === 'sign_in') {
      signInFlow.startGated('Sign in', plan.returnTo);
      router.push('/sign-in');
      return;
    }
    if (plan.kind === 'gated') return;
    if (plan.kind === 'switch_role') {
      setRolePrompt(plan);
      return;
    }
    if (plan.notificationId) {
      void notificationsApi.markRead([plan.notificationId]).then(
        () => bellRead(1),
        () => undefined,
      );
      if (plan.code) {
        track('notification_opened', {
          notification_id: plan.notificationId,
          notification_key: plan.code,
          channel: 'push',
          minutes_since_sent: minutesSince(sentAt),
        });
      }
    }
    router.push(plan.path);
  }, []);

  const tap = useCallback(
    (response: Notifications.NotificationResponse) => {
      const m = ctx.current;
      const plan = planTap(response.notification.request.content.data, {
        signedIn: Boolean(m),
        status: m?.status ?? null,
        activeRole: m?.active_role ?? null,
        roles: m?.roles ?? [],
      });
      open(plan, response.notification.date);
    },
    [open],
  );

  // Warm taps, and a cold start's tap once the account is known (DL-3).
  useEffect(() => {
    const sub = Notifications.addNotificationResponseReceivedListener(tap);
    return () => sub.remove();
  }, [tap]);
  const coldDone = useRef(false);
  useEffect(() => {
    if (coldDone.current || state.kind === 'loading') return;
    coldDone.current = true;
    void Notifications.getLastNotificationResponseAsync().then((r) => {
      if (r) tap(r);
    });
  }, [state.kind, tap]);

  // A-08 offers from screens.
  useEffect(
    () =>
      onPushPromptOffer((side, trigger) => {
        void (async () => {
          const p = await permission();
          if (trigger === 'a19') {
            setA08({ side, trigger, denied: p.status === 'denied' || !p.canAskAgain });
            return;
          }
          if (!shouldOfferA08(side, p.status, p.canAskAgain, await a08Memory(side))) return;
          track('push_permission_prompted', { prompt_stage: 'soft', trigger_event: trigger });
          setA08({ side, trigger, denied: false });
        })();
      }),
    [],
  );

  const close = (notNow: boolean) => {
    if (a08 && a08.trigger !== 'a19') void rememberA08(a08.side, notNow);
    if (notNow)
      track('push_permission_result', { prompt_stage: 'soft', permission_result: 'dismissed' });
    setA08(null);
  };

  const allow = async () => {
    setAllowing(true);
    track('push_permission_prompted', {
      prompt_stage: 'system',
      trigger_event: a08?.trigger ?? 'a19',
    });
    const result = await requestPermission();
    setAllowing(false);
    close(false);
    track('push_permission_result', {
      prompt_stage: 'system',
      permission_result:
        result === 'granted' || result === 'provisional'
          ? 'granted'
          : result === 'denied'
            ? 'denied'
            : 'dismissed',
    });
  };

  const switchRole = async () => {
    if (!rolePrompt) return;
    setSwitching(true);
    try {
      setMe(
        await api.request('/me/active-role', {
          method: 'PATCH',
          body: { role: rolePrompt.to },
          schema: Me,
        }),
      );
      toast(ROLE_PROMPT.done(rolePrompt.to));
      const next = rolePrompt;
      setRolePrompt(null);
      open({
        kind: 'open',
        path: next.path,
        notificationId: next.notificationId,
        code: next.code,
      });
    } catch {
      setRolePrompt(null);
    } finally {
      setSwitching(false);
    }
  };

  return (
    <>
      <A08Sheet
        visible={a08 !== null}
        side={a08?.side ?? 'homeowner'}
        denied={a08?.denied ?? false}
        allowing={allowing}
        onAllow={() => void allow()}
        onNotNow={() => close(true)}
        onOpenSettings={() => {
          void Linking.openSettings();
          setA08(null);
        }}
      />
      <RolePromptDialog
        visible={rolePrompt !== null}
        to={rolePrompt?.to ?? 'professional'}
        switching={switching}
        onConfirm={() => void switchRole()}
        onCancel={() => setRolePrompt(null)}
      />
    </>
  );
}
