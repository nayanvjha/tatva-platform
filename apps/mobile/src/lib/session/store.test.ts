import * as SecureStore from 'expo-secure-store';
import { sessionStore } from './store';

describe('sessionStore', () => {
  it('keeps the token in SecureStore, device-only, and clears it', async () => {
    await sessionStore.set('opaque-token');
    expect(await sessionStore.get()).toBe('opaque-token');
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith('tatva.session.v1', 'opaque-token', {
      keychainAccessible: 'WHEN_UNLOCKED_THIS_DEVICE_ONLY',
    });
    await sessionStore.clear();
    expect(await sessionStore.get()).toBeNull();
  });
});
