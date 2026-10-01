import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { API_BASE_URL } from '../config';
import { sessionStore } from '../session/store';
import { createApiClient } from './client';

export const api = createApiClient({
  baseUrl: API_BASE_URL,
  getToken: () => sessionStore.get(),
  appVersion: Constants.expoConfig?.version ?? '0.0.0',
  platform: Platform.OS === 'ios' ? 'ios' : Platform.OS === 'android' ? 'android' : 'web',
});

export { ApiError, NetworkError } from './client';
