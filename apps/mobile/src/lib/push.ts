import { readPushData } from '@tatva/contracts';
import { routeForLink } from '@tatva/core';
import * as Application from 'expo-application';
import Constants from 'expo-constants';
import * as Crypto from 'expo-crypto';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { z } from 'zod';
import { api } from './api';
import { notificationsApi, refreshBell } from './notifications';

/**
 * Push on the phone (P11 6.6), the same code on Android and iPhone (D-P11-18). Every install
 * registers on every launch and every return to the foreground, with or without a token
 * (D-P11-22), so the server always knows which version each phone runs and can tell it to update
 * (D-P11-20). Nothing here logs a token, a title or a body.
 */

export type OsPermission = 'granted' | 'denied' | 'undetermined' | 'provisional';
export type Side = 'homeowner' | 'professional';

const KEY = {
  installation: 'tatva.push.installation',
  device: 'tatva.push.device',
  a08: (side: Side) => `tatva.push.a08.${side}`,
};

// -----------------------------------------------------------------------------------------------
// Android channels (D-P11-23): made before anything is shown. iOS has none.

export async function setupChannels(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync('messages', {
    name: 'Messages',
    importance: Notifications.AndroidImportance.HIGH,
  });
  await Notifications.setNotificationChannelAsync('account', {
    name: 'Account',
    importance: Notifications.AndroidImportance.DEFAULT,
  });
  await Notifications.setNotificationChannelAsync('general', {
    name: 'General',
    importance: Notifications.AndroidImportance.DEFAULT,
  });
}

/** One id per install, kept in secure storage; a reinstall gets a new one. */
export async function installationId(): Promise<string> {
  const saved = await SecureStore.getItemAsync(KEY.installation);
  if (saved) return saved;
  const id = Crypto.randomUUID();
  await SecureStore.setItemAsync(KEY.installation, id);
  return id;
}

/** Android 12 and earlier have no permission dialog: notifications are on by default. */
export function needsAsking(): boolean {
  if (Platform.OS === 'ios') return true;
  return Number(Platform.Version) >= 33;
}

function toPermission(p: Notifications.NotificationPermissionsStatus): OsPermission {
  if (p.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL) return 'provisional';
  if (p.status === Notifications.PermissionStatus.GRANTED) return 'granted';
  if (p.status === Notifications.PermissionStatus.DENIED) return 'denied';
  return 'undetermined';
}

export async function permission(): Promise<{ status: OsPermission; canAskAgain: boolean }> {
  const p = await Notifications.getPermissionsAsync();
  return { status: toPermission(p), canAskAgain: p.canAskAgain };
}

async function pushToken(status: OsPermission): Promise<string | null> {
  if (status !== 'granted' && status !== 'provisional') return null;
  if (!Device.isDevice) return null;
  const projectId = (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)
    ?.eas?.projectId;
  try {
    const t = await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined);
    return t.data;
  } catch {
    // No Firebase file on Android, or no APNs key yet: the device still registers (C-22).
    return null;
  }
}

/** The state A-19 and A-13 draw from: this phone's permission and whether it holds a token. */
export interface DeviceState {
  installationId: string;
  permission: OsPermission;
  hasToken: boolean;
}

let lastState: DeviceState | null = null;
export const deviceState = () => lastState;

/**
 * POST /me/devices with the version and, when allowed, the token. Failures are quiet: the next
 * launch or return to the foreground tries again.
 */
export async function registerDevice(tokenOverride?: string | null): Promise<DeviceState | null> {
  try {
    const id = await installationId();
    const p = await permission();
    const token = tokenOverride !== undefined ? tokenOverride : await pushToken(p.status);
    const device = await notificationsApi.registerDevice({
      installation_id: id,
      platform: Platform.OS === 'ios' ? 'ios' : 'android',
      push_token: token,
      os_permission: p.status,
      app_version: Application.nativeApplicationVersion ?? Constants.expoConfig?.version ?? '0.0.0',
      build_number: Application.nativeBuildVersion ?? null,
      os_version: Device.osVersion ? String(Device.osVersion).slice(0, 32) : null,
      locale: 'en-IN',
    });
    await SecureStore.setItemAsync(KEY.device, device.id);
    lastState = { installationId: id, permission: p.status, hasToken: device.has_push_token };
    return lastState;
  } catch {
    return null;
  }
}

/** Asks the phone (the system dialog), then registers whatever the person chose. */
export async function requestPermission(): Promise<OsPermission> {
  const r = await Notifications.requestPermissionsAsync({
    ios: { allowAlert: true, allowBadge: false, allowSound: true },
  });
  const status = toPermission(r);
  await registerDevice();
  return status;
}

/** Before sign-out: this phone stops getting pushes even if the logout call fails. */
export async function unregisterDevice(): Promise<void> {
  const id = await SecureStore.getItemAsync(KEY.device);
  if (!id) return;
  try {
    await api.request(`/me/devices/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      schema: z.undefined(),
    });
  } catch {
    // The server deletes the session's devices on logout anyway.
  }
  await SecureStore.deleteItemAsync(KEY.device);
  lastState = null;
}

// -----------------------------------------------------------------------------------------------
// A-08 timing (PART-6/03): homeowner once "Enquiry sent" shows, not again for 7 days after
// "Not now"; professional after the verification submit and once more on the first enquiry
// opened, never a third time. Never once the phone's own dialog has been answered.

export interface A08Memory {
  shown: number;
  lastNotNow: string | null;
}
const WEEK_MS = 7 * 86_400_000;

export function shouldOfferA08(
  side: Side,
  status: OsPermission,
  canAskAgain: boolean,
  memory: A08Memory,
  now: Date = new Date(),
): boolean {
  if (!needsAsking() || status !== 'undetermined' || !canAskAgain) return false;
  if (side === 'professional') return memory.shown < 2;
  if (!memory.lastNotNow) return true;
  return now.getTime() - Date.parse(memory.lastNotNow) >= WEEK_MS;
}

export async function a08Memory(side: Side): Promise<A08Memory> {
  const raw = await SecureStore.getItemAsync(KEY.a08(side));
  if (!raw) return { shown: 0, lastNotNow: null };
  try {
    const m = JSON.parse(raw) as A08Memory;
    return { shown: Number(m.shown) || 0, lastNotNow: m.lastNotNow ?? null };
  } catch {
    return { shown: 0, lastNotNow: null };
  }
}

export async function rememberA08(side: Side, notNow: boolean, now: Date = new Date()) {
  const m = await a08Memory(side);
  await SecureStore.setItemAsync(
    KEY.a08(side),
    JSON.stringify({
      shown: m.shown + 1,
      lastNotNow: notNow ? now.toISOString() : m.lastNotNow,
    }),
  );
}

// -----------------------------------------------------------------------------------------------
// Receiving: no banner for the thread the person is reading (P11.8-1); the bell refreshes.

let openThread: string | null = null;
/** M-02 calls this while a thread is on screen, and null when it leaves. */
export function setOpenThread(conversationId: string | null): void {
  openThread = conversationId;
}

export function bannerFor(data: unknown): boolean {
  const p = readPushData(data);
  if (!openThread) return true;
  return p.link !== `/messages/${openThread}`;
}

export function installHandler(): void {
  Notifications.setNotificationHandler({
    handleNotification: (n) => {
      void refreshBell();
      const show = bannerFor(n.request.content.data);
      return Promise.resolve({
        shouldShowBanner: show,
        shouldShowList: show,
        shouldPlaySound: show,
        shouldSetBadge: false,
      });
    },
  });
}

// -----------------------------------------------------------------------------------------------
// Tapping (P11.8-2 and 3, DL-3, DL-6, DL-8): the same plan on both platforms, from a cold or a
// warm start. Unknown or future payloads open A-13 (D-P11-14, D-P11-24).

export type TapPlan =
  | { kind: 'open'; path: string; notificationId: string | null; code: string | null }
  | { kind: 'sign_in'; returnTo: string }
  | {
      kind: 'switch_role';
      to: Side;
      path: string;
      notificationId: string | null;
      code: string | null;
    }
  | { kind: 'update'; notificationId: string | null }
  | { kind: 'gated' };

/** Which role a pushed code belongs to; message codes either side (D-P11-17). */
export function sideOfCode(code: string | null, link: string | null): Side | null {
  if (!code) return null;
  if (
    [
      'NTF-10',
      'NTF-11',
      'NTF-12',
      'NTF-13',
      'NTF-15',
      'NTF-16',
      'NTF-49',
      'NTF-50',
      'NTF-51',
    ].includes(code)
  )
    return 'professional';
  if (link?.startsWith('/pro/')) return 'professional';
  if (code === 'NTF-18') return 'homeowner';
  return null;
}

export function planTap(
  data: unknown,
  ctx: {
    signedIn: boolean;
    status: 'pending_consent' | 'active' | 'suspended' | 'deletion_pending' | 'deleted' | null;
    activeRole: Side | null;
    roles: Side[];
  },
): TapPlan {
  const p = readPushData(data);
  const path = p.link && routeForLink(p.link) ? p.link : '/notifications';
  if (p.code === 'NTF-70') return { kind: 'update', notificationId: p.notificationId };
  if (!ctx.signedIn) return { kind: 'sign_in', returnTo: path };
  // Pending consent and deletion pending: the app's own gates decide (DL-8).
  if (ctx.status !== 'active' && ctx.status !== 'suspended') return { kind: 'gated' };
  const side = sideOfCode(p.code, p.link);
  if (side && ctx.activeRole && side !== ctx.activeRole && ctx.roles.includes(side)) {
    return { kind: 'switch_role', to: side, path, notificationId: p.notificationId, code: p.code };
  }
  return { kind: 'open', path, notificationId: p.notificationId, code: p.code };
}

/** Minutes between the push and the tap, for `notification_opened`. */
export function minutesSince(date: number | undefined, now: number = Date.now()): number {
  if (!date) return 0;
  return Math.max(0, Math.round((now - date) / 60_000));
}

// -----------------------------------------------------------------------------------------------
// A-08 offers: a screen says a moment happened; PushManager decides whether to show the sheet.

export type A08Trigger = 'enquiry_sent' | 'verification_submitted' | 'first_enquiry_opened' | 'a19';
type OfferListener = (side: Side, trigger: A08Trigger) => void;
const offerListeners = new Set<OfferListener>();

export function offerPushPrompt(side: Side, trigger: A08Trigger): void {
  offerListeners.forEach((l) => l(side, trigger));
}

export function onPushPromptOffer(l: OfferListener): () => void {
  offerListeners.add(l);
  return () => offerListeners.delete(l);
}

/** Where NTF-70 sends the phone: the store page when it is known, else the update screen. */
export function updateStoreUrl(): string | null {
  if (Platform.OS === 'android') {
    const pkg = Constants.expoConfig?.android?.package;
    return pkg ? `market://details?id=${pkg}` : null;
  }
  const id = process.env.EXPO_PUBLIC_IOS_APP_STORE_ID;
  return id ? `itms-apps://apps.apple.com/app/id${id}` : null;
}
