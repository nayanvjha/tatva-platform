/** Queue names. One queue per concern keeps retries and concurrency independent. */
export const QUEUE = {
  maintenance: 'maintenance',
} as const;

/** Repeatable schedules (cron, UTC). */
export const SCHEDULE = {
  hourly: '5 * * * *',
  every15min: '*/15 * * * *',
} as const;
