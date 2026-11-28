import { createDb } from './client';
import { migrate, seed, status } from './migrator';
import { ensureLoginRoles, runtimeRolesFromEnv } from './roles';
import { applyStagingFeatures, sampleContentMode } from './sample-content/staging';

/**
 * `node dist/cli.js migrate|seed|status|roles|library-pilot`. `roles` creates or updates the runtime logins
 * from TATVA_API_DB_PASSWORD and TATVA_WORKER_DB_PASSWORD (D-RW-05). Reads DATABASE_URL (the migration owner in
 * deployed environments; CI runs `migrate` before the application deploys).
 *
 * `seed` also runs the staging-only steps (first-open, D-FO-04, D-FO-05) after the reference seeds,
 * on `APP_ENV=staging` only: `STAGING_FEATURES` switches the listed `features.*` settings on
 * (`features.ai` and `ai.capabilities.*` only while every AI route is fake, D-TB-17), and `SAMPLE_CONTENT=on` writes the labelled sample professionals (idempotent, safe
 * on every deploy) or `SAMPLE_CONTENT=remove` removes them. Anywhere else both variables are ignored
 * with a warning, so a stray variable can never write samples into development or production.
 *
 * `library-pilot` (TC3.5, D-TC-56) publishes the one Tatva-owned test design on staging. Run it on
 * the staging api service as the migration owner, as the pre-deploy command does
 * (`railway ssh --service api --environment staging -- 'DATABASE_URL="$MIGRATE_DATABASE_URL"
 * node node_modules/@tatva/db/dist/cli.js library-pilot'`, one quoted string, see docs/deploy.md); everywhere else it refuses before any
 * write. It prints row ids and counts only.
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
      await stagingSteps(handle.sql);
    } else if (command === 'roles') {
      const done = await ensureLoginRoles(handle.sql, runtimeRolesFromEnv(process.env));
      process.stdout.write(`roles: ${done.join(', ')}\n`);
    } else if (command === 'library-pilot') {
      // TC3.5 (D-TC-56): staging only; the guard refuses every other environment and host.
      const { Storage, readStorageEnv } = await import('@tatva/storage');
      const { runLibraryPilot } = await import('./sample-content/library-pilot.js');
      const r = await runLibraryPilot(handle.sql, new Storage(readStorageEnv(process.env)));
      process.stdout.write(
        `library pilot: asset ${r.assetId} ${r.status}${r.designId ? `, design ${r.designId}` : ''}; ${r.created ? 'created' : 'already there'}, ${r.moves.length} moves\n`,
      );
    } else if (command === 'ai-catalogue') {
      // D-AIC-01: staging only; publishes Tatva-generated images from the directory given.
      const dir = process.argv[3];
      if (!dir) throw new Error('usage: cli.js ai-catalogue <dir with manifest.json>');
      const { Storage, readStorageEnv } = await import('@tatva/storage');
      const { runAiCatalogue } = await import('./sample-content/ai-catalogue.js');
      const r = await runAiCatalogue(handle.sql, new Storage(readStorageEnv(process.env)), dir);
      process.stdout.write(
        `ai catalogue: ${r.published} published, ${r.skipped} already there, ${r.collections} collections\n`,
      );
    } else if (command === 'status') {
      for (const m of await status(handle.sql)) {
        process.stdout.write(`${m.applied ? 'applied' : 'pending'}  ${m.version}_${m.name}\n`);
      }
    } else {
      throw new Error('usage: cli.js migrate|seed|status|roles|library-pilot|ai-catalogue');
    }
  } finally {
    await handle.close();
  }
}

async function stagingSteps(sql: Parameters<typeof applyStagingFeatures>[0]): Promise<void> {
  const env = process.env;
  const mode = sampleContentMode(env.SAMPLE_CONTENT);
  const features = env.STAGING_FEATURES?.trim() ?? '';
  if (env.APP_ENV !== 'staging') {
    if (mode !== 'off' || features !== '') {
      process.stderr.write(
        `ignored SAMPLE_CONTENT and STAGING_FEATURES: APP_ENV is ${env.APP_ENV ?? 'unset'}, not staging\n`,
      );
    }
    return;
  }
  if (features !== '') {
    const on = await applyStagingFeatures(sql, features, { appEnv: env.APP_ENV });
    process.stdout.write(`staging features on: ${on.join(', ') || 'none changed'}\n`);
  }
  if (mode === 'off') return;
  // Loaded only here: sharp and the S3 client are not needed by any other command.
  const { Storage, readStorageEnv } = await import('@tatva/storage');
  const sample = await import('./sample-content/index.js');
  const storage = new Storage(readStorageEnv(env));
  if (mode === 'on') {
    const r = await sample.seedSampleContent(sql, storage, { appEnv: env.APP_ENV });
    process.stdout.write(
      `sample content: ${r.professionals} professionals (${r.created} new), ${r.projects} new projects, ${r.images} new photos\n`,
    );
    // Design Studio seed designs over the sample photos (DS-07), marked `is_seed`.
    const studio = await import('./sample-content/studio.js');
    const d = await studio.seedStudioDesigns(sql, { appEnv: env.APP_ENV });
    process.stdout.write(
      `studio seed designs: ${d.created} new of ${d.candidates} sample photos\n`,
    );
  } else {
    const studio = await import('./sample-content/studio.js');
    const removed = await studio.removeStudioSeed(sql, { appEnv: env.APP_ENV });
    process.stdout.write(`studio seed designs removed: ${removed}\n`);
    const r = await sample.removeSampleContent(sql, storage, { appEnv: env.APP_ENV });
    process.stdout.write(
      `sample content removed: ${r.professionals} professionals, ${r.files} files, ${r.objects} objects\n`,
    );
  }
}

main().catch((err: unknown) => {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
