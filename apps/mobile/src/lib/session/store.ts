import * as SecureStore from 'expo-secure-store';

/**
 * The member session token lives only in the device keychain / keystore (MVP-D-114,
 * security order 6: SecureStore, never AsyncStorage). It never leaves this device and is not
 * included in backups. P1 provides the storage; sign-in issues the token in P3.
 */
const KEY = 'tatva.session.v1';
const OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

export const sessionStore = {
  async get(): Promise<string | null> {
    return SecureStore.getItemAsync(KEY, OPTIONS);
  },
  async set(token: string): Promise<void> {
    await SecureStore.setItemAsync(KEY, token, OPTIONS);
  },
  async clear(): Promise<void> {
    await SecureStore.deleteItemAsync(KEY, OPTIONS);
  },
};

export type SessionStore = typeof sessionStore;
