import type { GeometryExecutor, GeometryExecutorId, GeometryResult } from '@tatva/contracts';
import { executorAllowedIn } from '@tatva/contracts';
import { createFakeExecutor } from './fake';
import { createTsBoxExecutor } from './ts-box';

export * from './box-glb';
export * from './fake';
export * from './manifold-version';
export * from './ts-box';

export type GeometryEnv = 'local' | 'test' | 'staging' | 'production';

/**
 * The in-process executor registry (AHS-P02.1): `ts-box` and `fake`. The `manifold` executor
 * (D-AHS-02, recorded 11 Dec 2026) runs a child process, so it lives in the worker
 * (`apps/worker/src/geometry`, AHS-P02.4); only its version is here (`manifold-version.ts`).
 * `sculta-cli` is not adopted.
 */
export function createGeometryExecutor(
  id: GeometryExecutorId,
  env: GeometryEnv,
  opts: { fakeScript?: ReadonlyMap<string, GeometryResult> } = {},
): GeometryExecutor {
  if (!executorAllowedIn(id, env))
    throw new Error(`geometry executor ${id} is not allowed in ${env}`);
  if (id === 'ts-box') return createTsBoxExecutor();
  if (id === 'fake') return createFakeExecutor(opts.fakeScript ?? new Map());
  throw new Error(`geometry executor ${id} is not available yet`);
}
