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

/**
 * DS-002-A (D-DS-002): the two Plan Studio writes carry a whole plan scene, which the database
 * allows up to 2 MB (`home_plan_versions_scene_ck`, migration 0039). They get 2 MB plus room for
 * the envelope; every other route keeps 64 KB. `strict` stays on, and the `PlanScene` zod parse
 * with `PlanLimits` still rejects oversize arrays.
 * DS-006 (D-DS-019): a `plan-2` at every per-plan limit with realistic values measured 985,460
 * bytes (`packages/contracts/src/plan.test.ts`), so this limit already fits it with more than the
 * 25 percent margin; it is kept, not raised or lowered.
 */
export const PLAN_JSON_BODY_LIMIT_BYTES = 2_200_000;

/**
 * DS-032 (BF-092, D-DS-310): the staff catalogue import carries a CSV file as text, which
 * `limits.catalogue_import.max_bytes` (seed 044, 2 MiB) bounds; the route answers 413
 * `FILE_TOO_LARGE` itself above the setting. The body limit leaves room for JSON escaping of
 * quotes and line ends in that file (about double in the worst case) and is the setting's ceiling.
 */
export const CATALOGUE_IMPORT_BODY_LIMIT_BYTES = 4_500_000;

const parseJson = express.json({ limit: JSON_BODY_LIMIT_BYTES, strict: true });
const parsePlanJson = express.json({ limit: PLAN_JSON_BODY_LIMIT_BYTES, strict: true });
const parseImportJson = express.json({ limit: CATALOGUE_IMPORT_BODY_LIMIT_BYTES, strict: true });

/**
 * `POST /api/v1/admin/studio/catalogue/import`, EC-005's sheet preview and sheet import, and EC-017's
 * supplier sheet preview and upload (`/api/v1/supplier/imports`), whose
 * file comes as base64 (a third larger than the file; a 2 MiB sheet is about 2.8 MB of text).
 */
export function isCatalogueImport(method: string, path: string): boolean {
  return (
    method === 'POST' &&
    (/^\/api\/v1\/admin\/studio\/catalogue\/(import|ingest\/preview|ingest\/sheet)\/?$/.test(
      path,
    ) ||
      // EC-017 (D-EC-1704): a supplier member's sheet, the same file limits.
      /^\/api\/v1\/supplier\/imports(\/preview)?\/?$/.test(path))
  );
}

/** `POST /api/v1/plans` and `PUT /api/v1/plans/:id` only (not `/plans/generate`, a brief). */
export function isPlanWrite(method: string, path: string): boolean {
  if (method === 'POST') return /^\/api\/v1\/plans\/?$/.test(path);
  if (method === 'PUT') return /^\/api\/v1\/plans\/[^/]+\/?$/.test(path);
  return false;
}

/** express.json with its failures mapped onto the error envelope instead of an HTML page. */
export function jsonBodyParser(req: Request, res: Response, next: NextFunction): void {
  const plan = isPlanWrite(req.method, req.path);
  const importing = isCatalogueImport(req.method, req.path);
  const parse = plan ? parsePlanJson : importing ? parseImportJson : parseJson;
  parse(req, res, (err?: unknown) => {
    if (!err) return next();
    const type = (err as { type?: string }).type;
    if (type === 'entity.too.large') {
      writeError(res, requestIdOf(req), 'PAYLOAD_TOO_LARGE', {
        details: {
          max_bytes: plan
            ? PLAN_JSON_BODY_LIMIT_BYTES
            : importing
              ? CATALOGUE_IMPORT_BODY_LIMIT_BYTES
              : JSON_BODY_LIMIT_BYTES,
        },
      });
    } else if (type === 'entity.parse.failed') {
      writeError(res, requestIdOf(req), 'MALFORMED_JSON');
    } else {
      writeError(res, requestIdOf(req), 'VALIDATION_FAILED');
    }
  });
}
