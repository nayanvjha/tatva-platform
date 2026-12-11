import type { GeometryExecutor, GeometryExecutorId, GeometryResult } from '@tatva/contracts';
import { executorAllowedIn } from '@tatva/contracts';
import { createFakeExecutor } from './fake';
import { createTsBoxExecutor } from './ts-box';

export * from './box-glb';
export * from './fake';
export * from './ts-box';

export type GeometryEnv = 'local' | 'test' | 'staging' | 'production';

/**
 * The executor registry for AHS-P02.1. Only `ts-box` and `fake` exist yet. The `manifold` back end
 * (D-AHS-02, recorded 11 Dec 2026) compiles programs since AHS-P02.3 (`../backends/manifold.ts`);
 * its executor arrives with the runner in AHS-P02.4. `sculta-cli` is not adopted.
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
