/** Queue names. One queue per concern keeps retries and concurrency independent. */
export const QUEUE = {
  maintenance: 'maintenance',
} as const;

/** Repeatable schedules (cron, UTC). */
export const SCHEDULE = {
  hourly: '5 * * * *',
  every15min: '*/15 * * * *',
  /** 03:30 UTC (09:00 IST), a quiet hour: J-16 portfolio purge. */
  daily: '30 3 * * *',
} as const;
