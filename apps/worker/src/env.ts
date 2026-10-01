import { z } from 'zod';

/** Worker environment. Same rules as the API: validated at boot, no fallback secrets. */
export const WorkerEnv = z.object({
  APP_ENV: z.enum(['local', 'test', 'staging', 'production']),
  DATABASE_URL: z.string().url(),
  VALKEY_URL: z.string().url(),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  SENTRY_DSN: z.string().url().optional(),
  RELEASE: z.string().min(1).max(64).default('dev'),
});
export type WorkerEnv = z.infer<typeof WorkerEnv>;

export function loadWorkerEnv(source: NodeJS.ProcessEnv = process.env): WorkerEnv {
  const result = WorkerEnv.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues
      .map((i) => `  - ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment:\n${problems}`);
  }
  return result.data;
}
