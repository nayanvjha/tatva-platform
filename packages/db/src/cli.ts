import { createDb } from './client';
import { migrate, seed, status } from './migrator';
import { ensureLoginRoles, runtimeRolesFromEnv } from './roles';

/**
 * `node dist/cli.js migrate|seed|status|roles`. `roles` creates or updates the runtime logins
 * from TATVA_API_DB_PASSWORD and TATVA_WORKER_DB_PASSWORD (D-RW-05). Reads DATABASE_URL (the migration owner in
 * deployed environments; CI runs `migrate` before the application deploys).
 */
async function main(): Promise<void> {
  const command = process.argv[2];
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');
  const handle = createDb({
    url,
    max: 1,
    applicationName: 'tatva-migrator',
    statementTimeoutMs: 0,
  });
  try {
    if (command === 'migrate') {
      const r = await migrate(handle.sql);
      process.stdout.write(`applied: ${r.applied.join(', ') || 'none'}\n`);
    } else if (command === 'seed') {
      const files = await seed(handle.sql);
      process.stdout.write(`seeded: ${files.join(', ')}\n`);
    } else if (command === 'roles') {
      const done = await ensureLoginRoles(handle.sql, runtimeRolesFromEnv(process.env));
      process.stdout.write(`roles: ${done.join(', ')}\n`);
    } else if (command === 'status') {
      for (const m of await status(handle.sql)) {
        process.stdout.write(`${m.applied ? 'applied' : 'pending'}  ${m.version}_${m.name}\n`);
      }
    } else {
      throw new Error('usage: cli.js migrate|seed|status|roles');
    }
  } finally {
    await handle.close();
  }
}

main().catch((err: unknown) => {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
