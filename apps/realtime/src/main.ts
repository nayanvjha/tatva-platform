import * as Sentry from '@sentry/node';
import { pino } from 'pino';
import { z } from 'zod';
import { httpApi } from './api.js';
import { createRealtimeServer } from './server.js';

/**
 * G-16 (D-G-06): the realtime service entry. Local only until the founder approves the Railway
 * service (docs/deploy.md lists it as proposed, not created). Variables: names only in
 * `.env.example`; the secret is the API's REALTIME_SECRET.
 */
const Env = z.object({
  PORT: z.coerce.number().int().default(1234),
  API_INTERNAL_URL: z.string().url(),
  REALTIME_SECRET: z
    .string()
    .refine((v) => Buffer.from(v, 'base64').length === 32, 'must be 32 bytes, base64'),
  PUBLIC_ORIGINS: z.string().optional(),
  SENTRY_DSN: z.string().url().optional(),
  REALTIME_MAX_MESSAGE_BYTES: z.coerce.number().int().default(1_048_576),
  REALTIME_MAX_CONNECTIONS_PER_DOCUMENT: z.coerce.number().int().default(20),
  REALTIME_IDLE_DISCONNECT_SECONDS: z.coerce.number().int().default(600),
});

const env = Env.parse(process.env);
const log = pino({ name: 'realtime', redact: ['req.headers.authorization', 'token'] });
if (env.SENTRY_DSN) {
  Sentry.init({
    dsn: env.SENTRY_DSN,
    sendDefaultPii: false,
    beforeSend(event) {
      delete event.request;
      delete event.user;
      return event;
    },
  });
}
const { server } = createRealtimeServer({
  secret: env.REALTIME_SECRET,
  api: httpApi(env.API_INTERNAL_URL, env.REALTIME_SECRET),
  config: {
    maxMessageBytes: env.REALTIME_MAX_MESSAGE_BYTES,
    maxConnectionsPerDocument: env.REALTIME_MAX_CONNECTIONS_PER_DOCUMENT,
    idleDisconnectSeconds: env.REALTIME_IDLE_DISCONNECT_SECONDS,
    origins: (env.PUBLIC_ORIGINS ?? '')
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean),
  },
  log,
  port: env.PORT,
});
await server.listen();
log.info({ port: env.PORT }, 'realtime started');
const stop = async () => {
  await server.destroy();
  process.exit(0);
};
process.on('SIGTERM', () => void stop());
process.on('SIGINT', () => void stop());
