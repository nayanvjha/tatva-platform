import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Params } from 'nestjs-pino';
import type { Env } from '../../config/env';

type RoutedRequest = IncomingMessage & { id?: string; routeTemplate?: string; method?: string };

/**
 * Structured JSON logs (pino). 08 §1.17 P-3: record the route template, never the raw URL,
 * and never bodies, cookies, authorization, OTP codes, reason headers or search text.
 * Serializers are allow-lists, so a new header or field cannot leak by default.
 */
export function loggerParams(env: Env): Params {
  return {
    pinoHttp: {
      level: env.LOG_LEVEL,
      genReqId: (req) => (req as RoutedRequest).id ?? 'unknown',
      // Evaluated when the response finishes, after routing: the request serializer below runs
      // when the request starts, before the route is known.
      customProps: (req) => ({
        service: 'tatva-api',
        release: env.RELEASE,
        route: (req as RoutedRequest).routeTemplate ?? '<unmatched>',
      }),
      serializers: {
        req: (req: { id?: string; method?: string }) => ({ id: req.id, method: req.method }),
        res: (res: ServerResponse) => ({ status: res.statusCode }),
        err: serializeError,
      },
      customLogLevel: (_req, res, err) =>
        err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
      transport:
        env.APP_ENV === 'local'
          ? { target: 'pino-pretty', options: { singleLine: true } }
          : undefined,
    },
    // Every Nest Logger call goes through pino with the request id bound.
    forRoutes: ['*path'],
  };
}

/**
 * Keeps the error type, message, stack and database error code. Drops postgres.js `query`,
 * `parameters` and `detail`, which can contain submitted values and personal data.
 */
export function serializeError(err: unknown): Record<string, unknown> {
  if (!(err instanceof Error)) {
    // Some drivers throw plain objects; keep their code and message, nothing else.
    const o = (err ?? {}) as { code?: unknown; message?: unknown; constraint_name?: unknown };
    return {
      type: 'NonError',
      message: typeof o.message === 'string' ? o.message : String(err),
      code: typeof o.code === 'string' ? o.code : undefined,
      constraint: typeof o.constraint_name === 'string' ? o.constraint_name : undefined,
    };
  }
  const e = err as Error & { code?: unknown; constraint_name?: unknown };
  return {
    type: e.name,
    message: e.message,
    code: typeof e.code === 'string' ? e.code : undefined,
    constraint: typeof e.constraint_name === 'string' ? e.constraint_name : undefined,
    stack: e.stack,
  };
}
