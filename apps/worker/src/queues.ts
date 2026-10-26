import { MAINTENANCE_QUEUE } from '@tatva/storage';

/** Queue names. One queue per concern keeps retries and concurrency independent. */
export const QUEUE = {
  /** Shared with the API, which produces J-08 on it (`@tatva/storage`). */
  maintenance: MAINTENANCE_QUEUE,
  /** P11 push: one job per delivery row, plus the receipts and sweeper schedules. */
  notifications: 'notifications',
} as const;

/** Repeatable schedules (cron, UTC). */
export const SCHEDULE = {
  everyMinute: '* * * * *',
  hourly: '5 * * * *',
  every15min: '*/15 * * * *',
  /** 03:30 UTC (09:00 IST), a quiet hour: J-16 portfolio purge. */
  daily: '30 3 * * *',
} as const;
