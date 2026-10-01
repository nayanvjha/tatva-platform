/**
 * Build-time configuration. EXPO_PUBLIC_* values are inlined by Metro from EAS environment
 * variables or the local .env. Release builds refuse a non-HTTPS API (Rapidry agent-app rule).
 */
export class ConfigError extends Error {}

export function resolveApiBaseUrl(raw: string | undefined, isDev: boolean): string {
  if (!raw) throw new ConfigError('EXPO_PUBLIC_API_BASE_URL is not set');
  const url = new URL(raw);
  if (!isDev && url.protocol !== 'https:') {
    throw new ConfigError('Release builds must use an https API base URL');
  }
  return raw.replace(/\/+$/, '');
}

export const API_BASE_URL = resolveApiBaseUrl(
  process.env.EXPO_PUBLIC_API_BASE_URL as string | undefined,
  __DEV__,
);
