import Constants from 'expo-constants';
import * as Updates from 'expo-updates';
import { Platform } from 'react-native';
import { z } from 'zod';
import { api } from './api';

/** The EAS update this app is running (null on the bundle built into the store app). */
function runningUpdateId(): string | null {
  try {
    return Updates.updateId ?? null;
  } catch {
    return null;
  }
}

/** Pictures already reported as drawn in this app session (one report each). */
const drawn = new Set<string>();

/** RR-1: report once per picture and variant per app session that it was drawn on the device. */
export function reportImageDrawn(
  fileId: string,
  variant: 'display' | 'thumb',
  facts: { attempt: number; durationMs?: number; width?: number; height?: number },
): void {
  const key = `${fileId}:${variant}`;
  if (drawn.has(key)) return;
  drawn.add(key);
  reportImageFailure(fileId, { variant, stage: 'rendered', ...facts });
}

/**
 * RR-1: tell the API that one of the member's own pictures did not show, with the native error
 * text (a short system message, never an address). Fire and forget: a report never blocks or
 * changes the screen, and its own failure is ignored.
 */
export function reportImageFailure(
  fileId: string,
  report: {
    variant: 'display' | 'thumb';
    stage: 'load_error' | 'retry_exhausted' | 'link_failed' | 'rendered';
    attempt: number;
    httpStatus?: number;
    error?: string;
    durationMs?: number;
    width?: number;
    height?: number;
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
        ...(report.durationMs !== undefined
          ? { duration_ms: Math.max(0, Math.min(600_000, Math.round(report.durationMs))) }
          : {}),
        ...(report.width ? { width: Math.round(report.width) } : {}),
        ...(report.height ? { height: Math.round(report.height) } : {}),
        update_id: runningUpdateId(),
        platform: Platform.OS === 'ios' ? 'ios' : Platform.OS === 'android' ? 'android' : 'web',
        ...(Constants.expoConfig?.version ? { app_version: Constants.expoConfig.version } : {}),
      },
      schema: z.undefined(),
    })
    .catch(() => undefined);
}
