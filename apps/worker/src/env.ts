import { parseSmsTemplates } from '@tatva/core';
import { checkStorageEnv, storageEnvShape } from '@tatva/storage';
import { z } from 'zod';

/** Worker environment. Same rules as the API: validated at boot, no fallback secrets. */
export const WorkerEnv = z
  .object({
    APP_ENV: z.enum(['local', 'test', 'staging', 'production']),
    DATABASE_URL: z.string().url(),
    /**
     * MB-8: the `tatva_ai` login for the AI jobs (prompt 09 section 7, "the worker's AI jobs run as
     * tatva_ai"). Optional: without it the AI jobs use DATABASE_URL (local and test).
     */
    DATABASE_URL_AI: z.string().url().optional(),
    /** EC-009a: the Claude key (Railway variable); with it the `anthropic` adapter registers. */
    ANTHROPIC_API_KEY: z.string().min(1).optional(),
    /** AI3-01: Claude capabilities that use native structured output (comma list or `all`). */
    ANTHROPIC_NATIVE_SCHEMA: z.string().max(2000).optional(),
    /** Wall Studio: the Gemini key (Railway variable); with it the `gemini` image adapter registers. */
    GEMINI_API_KEY: z.string().min(1).optional(),
    /**
     * ARD 03B: the OpenAI key (Railway variable); with it the `openai-image` adapter registers (mask
     * edits, image fallback). GPT Image may also need OpenAI Organization Verification first.
     */
    OPENAI_API_KEY: z.string().min(1).optional(),
    /**
     * ARD 03B: the fal key (Railway variable); with it the `fal` SAM 3 segmentation adapter registers.
     * Member photos still never go to it while its terms allow training on inputs.
     */
    FAL_KEY: z.string().min(1).optional(),
    VALKEY_URL: z.string().url(),
    /**
     * Public website origin for live profile links in board PDFs (A4, D-A4-48). The production
     * domain is not decided (OD-12); until it is set the PDF links name tatva.in, as the design does.
     */
    PUBLIC_WEB_URL: z.string().url().default('https://tatva.in'),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    SENTRY_DSN: z.string().url().optional(),
    /** G-26 (TD-12): the internal health listener's port; unset means no listener (tests, local runs). */
    WORKER_HEALTH_PORT: z.coerce.number().int().min(1).max(65535).optional(),
    RELEASE: z.string().min(1).max(64).default('dev'),
    /**
     * Image moderation (10 §6.2 step 7, MVP-D-097). `staff_review` leaves every public-bound
     * image pending until staff approve it in the console (D-RW-04, the launch default on
     * Railway). `rekognition` asks Amazon Rekognition in `REKOGNITION_REGION`. `dev_approve`
     * approves every image and is refused outside local and test, like the dev SMS logger.
     * `dev_marker` flags an image whose top-left 16 by 16 pixels are pure magenta and approves the
     * rest (D-P6-17); also local and test only.
     */
    MODERATION_PROVIDER: z
      .enum(['staff_review', 'rekognition', 'dev_approve', 'dev_marker'])
      .default('staff_review'),
    REKOGNITION_REGION: z.string().min(1).default('ap-south-1'),
    /**
     * Push (P11, D-P11-01): `expo` sends through the Expo push service, which carries FCM for
     * Android and APNs for iPhone. `fake` records messages in memory and is refused outside local
     * and test, like `dev_approve`. `disabled` ends every push row `suppressed` (nothing sent).
     */
    PUSH_PROVIDER: z.enum(['expo', 'fake', 'disabled']).default('disabled'),
    /** Optional (D-P11-02): only needed once "enhanced push security" is turned on in Expo. */
    EXPO_ACCESS_TOKEN: z.string().min(1).optional(),
    /**
     * Email notices (Scenario 2 W4.05). The provider is not chosen yet (D-RM-10), so there is no
     * real one: `fake` records in memory and is refused outside local and test, like PUSH_PROVIDER's
     * `fake`; `disabled` (the default) sends nothing and ends every queued email row `suppressed`.
     * The API reads the same variable (D-S2-4502): set both alike. A real provider's credentials
     * will come from env only.
     */
    EMAIL_PROVIDER: z.enum(['disabled', 'fake']).default('disabled'),
    /**
     * SMS notices (Scenario 2 W4.06, D-S2-4601). `msg91` sends DLT templates through MSG91 and needs
     * MSG91_AUTH_KEY and MSG91_NOTICE_TEMPLATES; real sending waits on D-RM-10. `fake` records in
     * memory and is refused outside local and test. `disabled` (the default) sends nothing and ends
     * every queued SMS row `suppressed`. The API reads the same variable and template map: set both
     * alike. Credentials come from env only, never settings, logs or the database.
     */
    SMS_NOTICE_PROVIDER: z.enum(['disabled', 'fake', 'msg91']).default('disabled'),
    /** W4.06: the MSG91 auth key for notice SMS (the API's OTP sender keeps its own variable). */
    MSG91_AUTH_KEY: z.string().min(10).optional(),
    /** W4.06: JSON object of NTF code to DLT template id; a code without one never sends. */
    MSG91_NOTICE_TEMPLATES: z.string().max(4000).optional(),
    ...storageEnvShape,
  })
  .superRefine((env, ctx) => {
    checkStorageEnv(env, ctx);
    if (
      (env.MODERATION_PROVIDER === 'dev_approve' || env.MODERATION_PROVIDER === 'dev_marker') &&
      env.APP_ENV !== 'local' &&
      env.APP_ENV !== 'test'
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['MODERATION_PROVIDER'],
        message: `${env.MODERATION_PROVIDER} is allowed only in local and test`,
      });
    }
    if (env.PUSH_PROVIDER === 'fake' && env.APP_ENV !== 'local' && env.APP_ENV !== 'test') {
      ctx.addIssue({
        code: 'custom',
        path: ['PUSH_PROVIDER'],
        message: 'fake is allowed only in local and test',
      });
    }
    if (env.SMS_NOTICE_PROVIDER === 'fake' && env.APP_ENV !== 'local' && env.APP_ENV !== 'test') {
      ctx.addIssue({
        code: 'custom',
        path: ['SMS_NOTICE_PROVIDER'],
        message: 'fake is allowed only in local and test',
      });
    }
    const smsTemplates = parseSmsTemplates(env.MSG91_NOTICE_TEMPLATES);
    if (!smsTemplates.ok) {
      ctx.addIssue({
        code: 'custom',
        path: ['MSG91_NOTICE_TEMPLATES'],
        message: smsTemplates.reason,
      });
    }
    if (
      env.SMS_NOTICE_PROVIDER === 'msg91' &&
      (!env.MSG91_AUTH_KEY || !env.MSG91_NOTICE_TEMPLATES)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['SMS_NOTICE_PROVIDER'],
        message: 'msg91 needs MSG91_AUTH_KEY and MSG91_NOTICE_TEMPLATES',
      });
    }
    if (env.EMAIL_PROVIDER === 'fake' && env.APP_ENV !== 'local' && env.APP_ENV !== 'test') {
      ctx.addIssue({
        code: 'custom',
        path: ['EMAIL_PROVIDER'],
        message: 'fake is allowed only in local and test',
      });
    }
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
