import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import type { NextFunction, Request, Response } from 'express';
import { RouteCatalogue } from './common/access/route-catalogue';
import { ApiExceptionFilter } from './common/errors/api-exception.filter';
import { jsonBodyParser, requireJsonBody } from './common/http/body';
import { requestIdMiddleware } from './common/http/request-id';
import { ENV, type Env } from './config/env';

/**
 * Applies the HTTP conventions to a Nest application. Used by main.ts and by every
 * integration test, so tests exercise exactly what production runs.
 */
export function configureApp(app: NestExpressApplication): NestExpressApplication {
  const env = app.get<Env>(ENV);
  app.useLogger(app.get(Logger));
  app.set('trust proxy', env.TRUST_PROXY_HOPS);
  app.disable('x-powered-by');
  app.setGlobalPrefix('api/v1');
  app.enableShutdownHooks();

  app.use(requestIdMiddleware);
  // The API serves JSON only: no framing, no MIME sniffing, strict referrer, HSTS behind TLS.
  app.use(
    helmet({
      contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
      crossOriginResourcePolicy: { policy: 'same-site' },
      frameguard: { action: 'deny' },
      hsts: env.APP_ENV === 'production' || env.APP_ENV === 'staging',
    }),
  );
  app.use((_req: Request, res: Response, next: NextFunction) => {
    // Default for every response; public cacheable endpoints override per route.
    res.setHeader('Cache-Control', 'no-store');
    // No API response is ever a search result page (SEO-008 rule 3).
    res.setHeader('X-Robots-Tag', 'noindex');
    next();
  });
  app.use('/api/v1/leads', leadsCors(env.WEBSITE_ORIGINS));
  app.use(requireJsonBody);
  app.use(jsonBodyParser);

  app.useGlobalFilters(new ApiExceptionFilter(app.get(RouteCatalogue)));
  return app;
}

/**
 * CORS for `POST /leads` only (08 §2.16, D-P8-25): the marketing website's origins, no
 * credentials, preflight cached 10 minutes. Every other route is same-origin (08 §1.1).
 */
function leadsCors(origins: readonly string[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    const origin = req.get('origin');
    const allowed = !!origin && origins.includes(origin);
    if (allowed) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    if (req.method !== 'OPTIONS') return next();
    if (!allowed) return void res.status(403).end();
    res.setHeader('Access-Control-Allow-Methods', 'POST');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Max-Age', '600');
    res.status(204).end();
  };
}
