import { createHash, randomUUID } from 'node:crypto';
import type { Storage } from '@tatva/storage';
import type { Sql } from 'postgres';

/**
 * ARD 03A test helpers. `MemoryStorage` stands in for the S3 client in the worker logic tests
 * (local SeaweedFS writes hang since the drive disconnect, so the suites that write real objects time
 * out locally; those are recorded by name in the phase report). It keeps objects in memory and counts
 * `signedRead` calls, which is what the re-signing rule (debt 9) is measured by.
 */
export class MemoryStorage {
  readonly objects = new Map<string, Buffer>();
  readonly removed: string[] = [];
  readonly signed: string[] = [];
  failSign = false;

  write(key: string, body: Buffer): Promise<void> {
    this.objects.set(key, Buffer.from(body));
    return Promise.resolve();
  }

  /** ARD 06: reads an object back (the output checks read the input display). */
  read(key: string): Promise<Buffer> {
    const v = this.objects.get(key);
    return v ? Promise.resolve(Buffer.from(v)) : Promise.reject(new Error('not found'));
  }

  remove(key: string): Promise<void> {
    this.removed.push(key);
    this.objects.delete(key);
    return Promise.resolve();
  }

  signedRead(key: string): Promise<{ url: string; expiresAt: Date }> {
    if (this.failSign) return Promise.reject(new Error('storage unavailable'));
    this.signed.push(key);
    return Promise.resolve({
      url: `https://storage.test/${key}?sig=${this.signed.length}`,
      expiresAt: new Date(Date.now() + 300_000),
    });
  }

  asStorage(): Storage {
    return this as unknown as Storage;
  }
}

export async function newUser(sql: Sql, phone: string): Promise<string> {
  const [u] = await sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status, active_role)
    VALUES (${phone}, 'Member', 'active', 'homeowner') RETURNING id`;
  return u!.id;
}

/** A clean file row; `display` variant set so J-30 signs the display key. */
export async function newFile(
  sql: Sql,
  owner: string,
  purpose = 'ai_input',
  opts: { daysOld?: number; deleted?: boolean } = {},
): Promise<string> {
  const id = randomUUID();
  const key = `files/${id}/display.jpg`;
  const sha = createHash('sha256').update(id).digest('hex');
  const ai = purpose === 'ai_output' || purpose === 'ai_master';
  await sql`
    INSERT INTO files (id, owner_user_id, purpose, visibility, storage_key, mime, size_bytes, width, height, sha256,
                       variants, scan_status, moderation_status, exif_stripped, upload_completed_at, source_kind,
                       created_at, deleted_at)
    VALUES (${id}, ${owner}, ${purpose}::file_purpose, 'private', ${key}, 'image/jpeg', 100, 800, 600, ${sha},
            ${JSON.stringify({ display: key })}::jsonb, 'clean', 'pending', true, now(),
            ${ai ? 'ai_output' : 'user_upload'},
            now() - make_interval(days => ${opts.daysOld ?? 0}),
            ${opts.deleted ? new Date().toISOString() : null}::timestamptz)`;
  return id;
}

export async function newRun(
  sql: Sql,
  owner: string,
  capability: string,
  opts: {
    params?: Record<string, unknown>;
    inputs?: string[];
    status?: string;
    startedAt?: Date | null;
    updatedMinutesAgo?: number;
  } = {},
): Promise<string> {
  const hash = createHash('sha256').update(randomUUID()).digest('hex');
  const [r] = await sql<{ id: string }[]>`
    INSERT INTO ai_runs (user_id, capability, status, provider, model_id, region, prompt_version, input_hash,
                         input_file_ids, params, consent_version, data_left_india, started_at)
    VALUES (${owner}, ${capability}::ai_capability, ${opts.status ?? 'queued'}::ai_run_status, 'fake', 'fake-1',
            'local', '0.0.0-skeleton', ${hash}, ${`{${(opts.inputs ?? []).join(',')}}`}::uuid[],
            ${JSON.stringify(opts.params ?? {})}::jsonb, 'ai-processing-0', false,
            ${opts.startedAt ? opts.startedAt.toISOString() : null}::timestamptz)
    RETURNING id`;
  if (opts.updatedMinutesAgo !== undefined) {
    // The updated_at trigger sets now() on UPDATE, so back-date with the trigger off for this row.
    await sql.begin(async (tx) => {
      await tx`ALTER TABLE ai_runs DISABLE TRIGGER ai_runs_set_updated_at`;
      await tx`UPDATE ai_runs SET updated_at = now() - make_interval(mins => ${opts.updatedMinutesAgo!})
                WHERE id = ${r!.id}`;
      await tx`ALTER TABLE ai_runs ENABLE TRIGGER ai_runs_set_updated_at`;
    });
  }
  return r!.id;
}

export async function setting(sql: Sql, key: string, value: unknown): Promise<void> {
  await sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify(value)}::jsonb, 'test')
            ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
}

export async function fileDeleted(sql: Sql, id: string): Promise<boolean> {
  const [f] = await sql<
    { d: boolean }[]
  >`SELECT deleted_at IS NOT NULL AS d FROM files WHERE id = ${id}`;
  return f!.d;
}
