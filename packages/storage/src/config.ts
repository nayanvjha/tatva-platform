import { z } from 'zod';

const bool = z
  .enum(['true', 'false'])
  .default('false')
  .transform((v) => v === 'true');

/**
 * Storage settings shared by the API and the worker (10 §6.1). Spread into each process's own
 * environment schema so boot validation stays in one place. Deployed environments use the
 * instance role; static keys and a custom endpoint exist only for the local S3 stand-in stand-in.
 */
export const storageEnvShape = {
  S3_REGION: z.string().min(1).default('ap-south-1'),
  /** S3-compatible endpoint (local S3 stand-in). Unset in AWS. */
  S3_ENDPOINT: z.string().url().optional(),
  /** Endpoint the app is given in presigned URLs when it differs (Android emulator: 10.0.2.2). */
  S3_PUBLIC_ENDPOINT: z.string().url().optional(),
  S3_FORCE_PATH_STYLE: bool,
  S3_PRIVATE_BUCKET: z.string().min(3).max(63),
  S3_MEDIA_BUCKET: z.string().min(3).max(63),
  S3_ACCESS_KEY_ID: z.string().min(3).optional(),
  S3_SECRET_ACCESS_KEY: z.string().min(8).optional(),
};

export interface StorageEnv {
  APP_ENV: 'local' | 'test' | 'staging' | 'production';
  S3_REGION: string;
  S3_ENDPOINT?: string;
  S3_PUBLIC_ENDPOINT?: string;
  S3_FORCE_PATH_STYLE: boolean;
  S3_PRIVATE_BUCKET: string;
  S3_MEDIA_BUCKET: string;
  S3_ACCESS_KEY_ID?: string;
  S3_SECRET_ACCESS_KEY?: string;
}

/** Cross-field rules; call from the process schema's superRefine. */
export function checkStorageEnv(env: StorageEnv, ctx: z.RefinementCtx): void {
  const deployed = env.APP_ENV === 'staging' || env.APP_ENV === 'production';
  if (deployed && (env.S3_ACCESS_KEY_ID || env.S3_SECRET_ACCESS_KEY || env.S3_ENDPOINT)) {
    ctx.addIssue({
      code: 'custom',
      path: ['S3_ACCESS_KEY_ID'],
      message: 'deployed environments use the instance role and AWS S3 only',
    });
  }
  if (Boolean(env.S3_ACCESS_KEY_ID) !== Boolean(env.S3_SECRET_ACCESS_KEY)) {
    ctx.addIssue({
      code: 'custom',
      path: ['S3_SECRET_ACCESS_KEY'],
      message: 'set both S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY, or neither',
    });
  }
}
