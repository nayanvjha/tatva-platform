// W0.07 (FD-15): each Railway service's config file (infra/railway/<service>/railway.json) says
// what the "Service settings" table in docs/deploy.md says, so the two cannot drift apart.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const doc = readFileSync(join(root, 'docs/deploy.md'), 'utf8');

/** Rows of the table under "### Service settings": service, dockerfile, start, pre-deploy, health, restart. */
function settingsRows() {
  const section = doc.split('### Service settings')[1].split('\n## ')[0];
  return section
    .split('\n')
    .filter((l) => l.startsWith('| `'))
    .map((l) =>
      l
        .slice(1, -1)
        .split(/ \| /)
        .map((c) => c.trim()),
    );
}
const code = (cell) => [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1]);

describe('Railway service config files (FD-15)', () => {
  const rows = settingsRows();

  it('the docs table names the five services', () => {
    assert.deepEqual(rows.flatMap((r) => code(r[0])).sort(), [
      'api',
      'edge',
      'edge-admin',
      'web',
      'worker',
    ]);
  });

  for (const row of rows) {
    const [services, dockerfile, start, preDeploy, health, restart] = row;
    for (const service of code(services)) {
      it(`${service}: railway.json matches docs/deploy.md`, () => {
        const path = join(root, 'infra/railway', service, 'railway.json');
        assert.ok(existsSync(path), `${path} is missing`);
        const cfg = JSON.parse(readFileSync(path, 'utf8'));
        assert.equal(cfg.$schema, 'https://railway.com/railway.schema.json');
        assert.equal(cfg.build.builder, 'DOCKERFILE');
        assert.equal(cfg.build.dockerfilePath, code(dockerfile)[0]);
        assert.ok(existsSync(join(root, cfg.build.dockerfilePath)), cfg.build.dockerfilePath);
        assert.equal(cfg.deploy.startCommand, code(start)[0]);
        assert.deepEqual(
          cfg.deploy.preDeployCommand,
          code(preDeploy).length ? code(preDeploy) : undefined,
        );
        const [path_, secs] = [code(health)[0], /(\d+) s/.exec(health)?.[1]];
        assert.equal(cfg.deploy.healthcheckPath, path_);
        assert.equal(cfg.deploy.healthcheckTimeout, secs ? Number(secs) : undefined);
        const [kind, retries] = restart.split(',').map((s) => s.trim());
        assert.equal(cfg.deploy.restartPolicyType, kind === 'always' ? 'ALWAYS' : 'ON_FAILURE');
        assert.equal(cfg.deploy.restartPolicyMaxRetries, retries ? Number(retries) : undefined);
        assert.equal(cfg.deploy.numReplicas, 1);
      });
    }
  }
});
