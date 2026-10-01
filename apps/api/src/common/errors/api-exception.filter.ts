import {
  Catch,
  HttpException,
  Logger,
  NotFoundException,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import * as Sentry from '@sentry/node';
import type { Request, Response } from 'express';
import type { RouteCatalogue } from '../access/route-catalogue';
import { requestIdOf } from '../http/request-id';
import { ApiError } from './api-error';
import { writeError } from './write-error';

/**
 * The one place a failure becomes a response (08 §1.8). ApiError maps to its code;
 * unknown routes answer 404 NOT_FOUND or 405 METHOD_NOT_ALLOWED; anything else is a 500
 * INTERNAL_ERROR whose details stay in logs and Sentry, tagged with the request id the
 * user sees. Database errors never reach the client (V-5).
 */
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('Errors');

  constructor(private readonly routes: RouteCatalogue) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<Request>();
    const res = ctx.getResponse<Response>();
    const requestId = requestIdOf(req);
    if (res.headersSent) return;

    if (exception instanceof ApiError) {
      writeError(res, requestId, exception.code, {
        details: exception.details,
        message: exception.message,
        headers: exception.headers,
      });
      return;
    }

    if (exception instanceof NotFoundException) {
      const allowed = this.routes.methodsFor(req.path);
      if (allowed.length > 0 && !allowed.includes(req.method)) {
        writeError(res, requestId, 'METHOD_NOT_ALLOWED', {
          headers: { Allow: allowed.join(', ') },
        });
      } else {
        writeError(res, requestId, 'NOT_FOUND');
      }
      return;
    }

    if (exception instanceof HttpException && exception.getStatus() < 500) {
      // Framework-level 4xx (should not happen: application code throws ApiError).
      this.logger.warn({ status: exception.getStatus() }, 'framework http exception');
      writeError(
        res,
        requestId,
        exception.getStatus() === 413 ? 'PAYLOAD_TOO_LARGE' : 'VALIDATION_FAILED',
      );
      return;
    }

    this.logger.error({ err: exception }, 'unhandled error');
    Sentry.withScope((scope) => {
      scope.setTag('request_id', requestId);
      Sentry.captureException(exception);
    });
    writeError(res, requestId, 'INTERNAL_ERROR');
  }
}
