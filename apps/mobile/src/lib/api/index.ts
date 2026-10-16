import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { API_BASE_URL } from '../config';
import { sessionStore } from '../session/store';
import { createApiClient, type ApiError } from './client';

const errorListeners = new Set<(err: ApiError) => void>();

/**
 * Listen to every error response from any screen's request. The app uses it for the states that
 * replace the screen wherever they happen: a 503 MAINTENANCE opens A-23, a 403 ACCOUNT_SUSPENDED
 * opens A-17. Returns the unsubscribe function.
 */
export function onApiError(listener: (err: ApiError) => void): () => void {
  errorListeners.add(listener);
  return () => {
    errorListeners.delete(listener);
  };
}

export const api = createApiClient({
  baseUrl: API_BASE_URL,
  getToken: () => sessionStore.get(),
  appVersion: Constants.expoConfig?.version ?? '0.0.0',
  platform: Platform.OS === 'ios' ? 'ios' : Platform.OS === 'android' ? 'android' : 'web',
  onError: (err) => errorListeners.forEach((l) => l(err)),
});

export { ApiError, NetworkError } from './client';
