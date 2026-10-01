import express, { type NextFunction, type Request, type Response } from 'express';
import { writeError } from '../errors/write-error';
import { requestIdOf } from './request-id';

/** 08 §1.1: JSON bodies only, 64 KB maximum. */
export const JSON_BODY_LIMIT_BYTES = 64 * 1024;

function hasBody(req: Request): boolean {
  const length = req.headers['content-length'];
  return (length !== undefined && length !== '0') || req.headers['transfer-encoding'] !== undefined;
}

/** Rejects any request body that is not application/json with 415 (blocks classic form CSRF too). */
export function requireJsonBody(req: Request, res: Response, next: NextFunction): void {
  if (req.method === 'GET' || req.method === 'HEAD' || !hasBody(req)) return next();
  if (!req.is('application/json')) {
    writeError(res, requestIdOf(req), 'UNSUPPORTED_MEDIA_TYPE');
    return;
  }
  next();
}

const parseJson = express.json({ limit: JSON_BODY_LIMIT_BYTES, strict: true });

/** express.json with its failures mapped onto the error envelope instead of an HTML page. */
export function jsonBodyParser(req: Request, res: Response, next: NextFunction): void {
  parseJson(req, res, (err?: unknown) => {
    if (!err) return next();
    const type = (err as { type?: string }).type;
    if (type === 'entity.too.large') {
      writeError(res, requestIdOf(req), 'PAYLOAD_TOO_LARGE', {
        details: { max_bytes: JSON_BODY_LIMIT_BYTES },
      });
    } else if (type === 'entity.parse.failed') {
      writeError(res, requestIdOf(req), 'MALFORMED_JSON');
    } else {
      writeError(res, requestIdOf(req), 'VALIDATION_FAILED');
    }
  });
}
