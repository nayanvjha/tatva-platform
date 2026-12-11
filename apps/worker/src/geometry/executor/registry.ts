import type { GeometryExecutor, GeometryExecutorId, GeometryResult } from '@tatva/contracts';
import { executorAllowedIn } from '@tatva/contracts';
import { createFakeExecutor, createTsBoxExecutor, type GeometryEnv } from '@tatva/design';
import { createManifoldExecutor, type ManifoldExecutorOptions } from './manifold';

/**
 * AHS-P02.4: the worker's executors. `manifold` is the recorded engine (D-AHS-02); `ts-box` is the
 * pure TypeScript fallback; `fake` is local and test only (`executorAllowedIn`). `sculta-cli` is not
 * adopted (D-AHS-11) and D-AHS-01 is not cleared, so it is refused here.
 */
export interface WorkerExecutors {
  get(id: GeometryExecutorId): GeometryExecutor;
}

export function createWorkerExecutors(
  env: GeometryEnv,
  opts: {
    manifold?: ManifoldExecutorOptions;
    fakeScript?: ReadonlyMap<string, GeometryResult>;
  } = {},
): WorkerExecutors {
  const made = new Map<GeometryExecutorId, GeometryExecutor>();
  return {
    get(id) {
      if (!executorAllowedIn(id, env))
        throw new Error(`geometry executor ${id} is not allowed in ${env}`);
      const hit = made.get(id);
      if (hit) return hit;
      let ex: GeometryExecutor;
      if (id === 'manifold') ex = createManifoldExecutor(opts.manifold);
      else if (id === 'ts-box') ex = createTsBoxExecutor();
      else if (id === 'fake') ex = createFakeExecutor(opts.fakeScript ?? new Map());
      else throw new Error(`geometry executor ${id} is not adopted`);
      made.set(id, ex);
      return ex;
    },
  };
}
