import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { z } from 'zod';
import { api } from './api';

/**
 * RR-1: tell the API that one of the member's own pictures did not show, with the native error
 * text (a short system message, never an address). Fire and forget: a report never blocks or
 * changes the screen, and its own failure is ignored.
 */
export function reportImageFailure(
  fileId: string,
  report: {
    variant: 'display' | 'thumb';
    stage: 'load_error' | 'retry_exhausted' | 'link_failed';
    attempt: number;
    httpStatus?: number;
    error?: string;
  },
): void {
  api
    .request(`/files/${encodeURIComponent(fileId)}/render-report`, {
      method: 'POST',
      body: {
        variant: report.variant,
        stage: report.stage,
        attempt: Math.min(report.attempt, 20),
        ...(report.httpStatus !== undefined ? { http_status: report.httpStatus } : {}),
        ...(report.error ? { error: report.error.slice(0, 200) } : {}),
        platform: Platform.OS === 'ios' ? 'ios' : Platform.OS === 'android' ? 'android' : 'web',
        ...(Constants.expoConfig?.version ? { app_version: Constants.expoConfig.version } : {}),
      },
      schema: z.undefined(),
    })
    .catch(() => undefined);
}
