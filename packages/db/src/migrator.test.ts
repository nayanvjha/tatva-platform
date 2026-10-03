import { cpSync, mkdtempSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getTableColumns, getTableName, is } from 'drizzle-orm';
import { PgTable } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MIGRATIONS_DIR, migrate, seed, status } from './migrator';
import * as schema from './schema';
import { createTempDatabase } from './testing/temp-database';

type Temp = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: Temp;

beforeAll(async () => {
  temp = await createTempDatabase();
});
afterAll(async () => {
  await temp?.drop();
});

describe('migrations', () => {
  it('applies batch M1 once and skips it on the next run', async () => {
    const again = await migrate(temp.sql);
    expect(again.applied).toEqual([]);
    expect(again.skipped).toEqual(['0001', '0002', '0003', '0004', '0005', '0006']);
    expect((await status(temp.sql)).every((m) => m.applied)).toBe(true);
  });

  it('creates exactly the migrated tables', async () => {
    const rows = await temp.sql<{ table_name: string }[]>`
      SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name <> 'schema_migrations'`;
    expect(rows.map((r) => r.table_name).sort()).toEqual([...schema.ALL_TABLES].sort());
  });

  it('refuses to run when an applied migration was edited', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tatva-mig-'));
    cpSync(MIGRATIONS_DIR, dir, { recursive: true });
    appendFileSync(join(dir, '0001_foundation.sql'), '\n-- edited\n');
    await expect(migrate(temp.sql, dir)).rejects.toThrow(/changed after it was applied/);
  });

  it('keeps the Drizzle mirror in step with the database columns', async () => {
    const exported: unknown[] = Object.values(schema);
    const tables = exported.filter((v): v is PgTable => is(v, PgTable));
    expect(tables.length).toBe(schema.ALL_TABLES.length);
    for (const table of tables) {
      const name = getTableName(table);
      const rows = await temp.sql<{ column_name: string }[]>`
        SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = ${name}`;
      const dbColumns = rows.map((r) => r.column_name).sort();
      const drizzleColumns = Object.values(getTableColumns(table))
        .map((c) => c.name)
        .sort();
      expect({ table: name, columns: drizzleColumns }).toEqual({ table: name, columns: dbColumns });
    }
  });
});

describe('seeds', () => {
  it('are idempotent', async () => {
    await seed(temp.sql);
    const [settingsCount] = await temp.sql<
      { n: number }[]
    >`SELECT count(*)::int AS n FROM settings`;
    const [noticeCount] = await temp.sql<
      { n: number }[]
    >`SELECT count(*)::int AS n FROM legal_notices`;
    expect(settingsCount?.n).toBe(25);
    expect(noticeCount?.n).toBe(2);
    const [categories] = await temp.sql<{ active: number; total: number }[]>`
      SELECT count(*) FILTER (WHERE status = 'active')::int AS active, count(*)::int AS total FROM categories`;
    expect(categories).toEqual({ active: 15, total: 16 });
    const [localities] = await temp.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM localities`;
    expect(localities?.n).toBe(26);
  });

  it('seed maintenance switched off', async () => {
    const [row] = await temp.sql<
      { value: unknown }[]
    >`SELECT value FROM settings WHERE key = 'maintenance'`;
    expect(row?.value).toEqual({
      enabled: false,
      message_key: null,
      starts_at: null,
      ends_at: null,
    });
  });
});

describe('constraints that protect the data model', () => {
  it('makes audit_log append-only, even for the owner', async () => {
    await temp.sql`INSERT INTO audit_log (actor_type, action, entity_type) VALUES ('system', 'test.write', 'test')`;
    await expect(temp.sql`UPDATE audit_log SET action = 'x'`).rejects.toThrow(/append-only/);
    await expect(temp.sql`DELETE FROM audit_log`).rejects.toThrow(/append-only/);
  });

  it('requires a reason on staff audit rows', async () => {
    const [s] = await temp.sql<{ id: string }[]>`
      INSERT INTO staff (email, name, role) VALUES ('ops@example.test', 'Ops', 'ops') RETURNING id`;
    await expect(
      temp.sql`INSERT INTO audit_log (actor_type, actor_id, action, entity_type) VALUES ('staff', ${s!.id}, 'x.y', 'z')`,
    ).rejects.toThrow(/audit_reason_ck/);
  });

  it('keeps a pending_consent user free of profile data', async () => {
    await expect(
      temp.sql`INSERT INTO users (phone, name) VALUES ('+919812345670', 'Asha')`,
    ).rejects.toThrow(/users_pending_consent_ck/);
    await expect(temp.sql`INSERT INTO users (phone) VALUES ('9812345670')`).rejects.toThrow(
      /users_phone_e164_ck/,
    );
  });

  it('never activates staff without a password hash and TOTP', async () => {
    await expect(
      temp.sql`INSERT INTO staff (email, name, role, status) VALUES ('x@example.test', 'X', 'ops', 'active')`,
    ).rejects.toThrow(/staff_active_password_ck/);
  });

  it('bumps updated_at on update', async () => {
    // drizzle() switches postgres.js to raw strings for timestamp types; parse explicitly.
    const [before] = await temp.sql<{ updated_at: string }[]>`
      SELECT updated_at FROM settings WHERE key = 'maintenance'`;
    await temp.sql`SELECT pg_sleep(0.01)`;
    await temp.sql`UPDATE settings SET description = description WHERE key = 'maintenance'`;
    const [after] = await temp.sql<{ updated_at: string }[]>`
      SELECT updated_at FROM settings WHERE key = 'maintenance'`;
    expect(Date.parse(after!.updated_at)).toBeGreaterThan(Date.parse(before!.updated_at));
  });

  it('validates settings keys and idempotency hashes', async () => {
    await expect(
      temp.sql`INSERT INTO settings (key, value) VALUES ('Bad Key', '1')`,
    ).rejects.toThrow(/settings_key_ck/);
    const [u] = await temp.sql<
      { id: string }[]
    >`INSERT INTO users (phone) VALUES ('+919812345671') RETURNING id`;
    await expect(
      temp.sql`INSERT INTO idempotency_keys (user_id, scope, key, request_hash)
               VALUES (${u!.id}, 'POST /x', gen_random_uuid(), 'nothex')`,
    ).rejects.toThrow(/idem_hash_ck/);
  });

  it('allows one open deletion per user and requires a future execute_after', async () => {
    const [u] = await temp.sql<
      { id: string }[]
    >`INSERT INTO users (phone) VALUES ('+919812345672') RETURNING id`;
    await expect(
      temp.sql`INSERT INTO data_requests (user_id, kind, status) VALUES (${u!.id}, 'deletion', 'pending')`,
    ).rejects.toThrow(/data_requests_deletion_ck/);
    await expect(
      temp.sql`INSERT INTO data_requests (user_id, kind, status, execute_after)
               VALUES (${u!.id}, 'deletion', 'requested', now() + interval '14 days')`,
    ).rejects.toThrow(/data_requests_status_kind_ck/);
    await temp.sql`INSERT INTO data_requests (user_id, kind, status, execute_after)
                   VALUES (${u!.id}, 'deletion', 'pending', now() + interval '14 days')`;
    await expect(
      temp.sql`INSERT INTO data_requests (user_id, kind, status, execute_after)
               VALUES (${u!.id}, 'deletion', 'pending', now() + interval '14 days')`,
    ).rejects.toThrow(/data_requests_open_uq/);
    await expect(
      temp.sql`UPDATE data_requests SET status = 'cancelled' WHERE user_id = ${u!.id}`,
    ).rejects.toThrow(/data_requests_cancelled_ck/);
  });

  it('keeps notifications to one recipient and preferences off locked groups', async () => {
    const [u] = await temp.sql<
      { id: string }[]
    >`INSERT INTO users (phone) VALUES ('+919812345673') RETURNING id`;
    await expect(
      temp.sql`INSERT INTO notifications (event_code, event_group, title)
               VALUES ('NTF-37', 'security', 'x')`,
    ).rejects.toThrow(/notifications_one_recipient_ck/);
    const [n] = await temp.sql<{ id: string }[]>`
      INSERT INTO notifications (user_id, event_code, event_group, title, dedupe_key)
      VALUES (${u!.id}, 'NTF-37', 'security', 'x', 'ntf37:a') RETURNING id`;
    await expect(
      temp.sql`INSERT INTO notifications (user_id, event_code, event_group, title, dedupe_key)
               VALUES (${u!.id}, 'NTF-37', 'security', 'x', 'ntf37:a')`,
    ).rejects.toThrow(/notifications_dedupe_uq/);
    await expect(
      temp.sql`INSERT INTO notification_deliveries (notification_id, channel) VALUES (${n!.id}, 'in_app')`,
    ).rejects.toThrow(/deliveries_channel_ck/);
    await expect(
      temp.sql`INSERT INTO notification_preferences (user_id, event_group, channel, enabled)
               VALUES (${u!.id}, 'security', 'push', false)`,
    ).rejects.toThrow(/prefs_locked_ck/);
  });

  it('keeps unprocessed and private-only files out of the public bucket', async () => {
    const [u] = await temp.sql<
      { id: string }[]
    >`INSERT INTO users (phone) VALUES ('+919812345674') RETURNING id`;
    const file = (purpose: string, key: string) => temp.sql<{ id: string }[]>`
      INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes)
      VALUES (${u!.id}, ${purpose}::file_purpose, ${key}, 'image/jpeg', 1000) RETURNING id`;
    const [cover] = await file('cover', 'incoming/a');
    await expect(
      temp.sql`UPDATE files SET visibility = 'public' WHERE id = ${cover!.id}`,
    ).rejects.toThrow(/files_public_clean_ck/);
    await temp.sql`UPDATE files SET scan_status = 'clean', moderation_status = 'approved',
      exif_stripped = true, visibility = 'public' WHERE id = ${cover!.id}`;
    const [doc] = await file('verification', 'incoming/b');
    await expect(
      temp.sql`UPDATE files SET scan_status = 'clean', moderation_status = 'approved',
        exif_stripped = true, visibility = 'public' WHERE id = ${doc!.id}`,
    ).rejects.toThrow(/files_private_ck/);
    await expect(
      temp.sql`UPDATE files SET moderation_status = 'not_applicable' WHERE id = ${cover!.id}`,
    ).rejects.toThrow(/files_not_moderated_ck/);
    await expect(file('cover', 'incoming/a')).rejects.toThrow(/files_storage_key_uq/);
    await expect(
      temp.sql`INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes)
               VALUES (${u!.id}, 'cover', 'incoming/c', 'image/jpeg', 15728641)`,
    ).rejects.toThrow(/files_size_ck/);
  });
});
