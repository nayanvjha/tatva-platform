import { Inject, Injectable } from '@nestjs/common';
import type { Device, RegisterDevice } from '@tatva/contracts';
import { type DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import { ApiError } from '../../common/errors/api-error';
import type { Tx } from '../../common/database/transaction';
import { DB } from '../../infra/infra.module';

interface DeviceRow {
  id: string;
  platform: 'android' | 'ios';
  has_push_token: boolean;
  os_permission: Device['os_permission'];
  app_version: string;
  last_seen_at: string;
  inserted: boolean;
}

const toDevice = (r: DeviceRow): Device => ({
  id: r.id,
  platform: r.platform,
  has_push_token: r.has_push_token,
  os_permission: r.os_permission,
  app_version: r.app_version,
  last_seen_at: r.last_seen_at,
});

/**
 * Devices (P11-PLAN §4, D-P11-22, D-P11-28): one row per installation of a member, on Android and
 * iPhone alike. The app registers on every launch and every return to the foreground, with or
 * without a token, so every installed version is known and can be told to update (D-P11-20).
 * The token is never returned, logged or audited: the member only sees whether one is held.
 */
@Injectable()
export class DevicesService {
  constructor(@Inject(DB) private readonly db: DbHandle) {}

  async register(
    userId: string,
    sessionId: string,
    body: RegisterDevice,
  ): Promise<{ device: Device; created: boolean }> {
    return this.db.db.transaction(async (tx) => {
      // A token belongs to one installation at a time: the phone moved to another installation or
      // another member signed in on it, so the old row loses the token before this one takes it.
      if (body.push_token) {
        await tx.execute(sql`
          UPDATE devices SET push_token = NULL
           WHERE push_token = ${body.push_token}
             AND NOT (user_id = ${userId} AND installation_id = ${body.installation_id})`);
      }
      const [row] = (await tx.execute(sql`
        INSERT INTO devices (user_id, session_id, installation_id, platform, push_token, os_permission,
                             app_version, build_number, os_version, locale)
        VALUES (${userId}, ${sessionId}, ${body.installation_id}, ${body.platform}::client_platform,
                ${body.push_token}, ${body.os_permission}::push_permission, ${body.app_version},
                ${body.build_number}, ${body.os_version}, ${body.locale})
        ON CONFLICT (user_id, installation_id) DO UPDATE
           SET session_id = EXCLUDED.session_id, platform = EXCLUDED.platform,
               push_token = EXCLUDED.push_token, os_permission = EXCLUDED.os_permission,
               app_version = EXCLUDED.app_version, build_number = EXCLUDED.build_number,
               os_version = EXCLUDED.os_version, locale = EXCLUDED.locale, last_seen_at = now()
        RETURNING id, platform, push_token IS NOT NULL AS has_push_token, os_permission, app_version,
                  to_char(last_seen_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS last_seen_at,
                  (xmax = 0) AS inserted`)) as unknown as DeviceRow[];
      return { device: toDevice(row!), created: row!.inserted };
    });
  }

  async list(userId: string): Promise<Device[]> {
    const rows = (await this.db.db.execute(sql`
      SELECT id, platform::text AS platform, push_token IS NOT NULL AS has_push_token,
             os_permission::text AS os_permission, app_version,
             to_char(last_seen_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS last_seen_at,
             false AS inserted
        FROM devices WHERE user_id = ${userId}
       ORDER BY last_seen_at DESC, id`)) as unknown as DeviceRow[];
    return rows.map(toDevice);
  }

  /** Own rows only: another member's id answers 404 like a missing one (no existence leak). */
  async remove(userId: string, id: string): Promise<void> {
    const rows = (await this.db.db.execute(sql`
      DELETE FROM devices WHERE id = ${id} AND user_id = ${userId} RETURNING id`)) as unknown as unknown[];
    if (rows.length === 0) throw new ApiError('NOT_FOUND');
  }

  /** The asking installation's own state for A-19, or null when it did not name itself. */
  async ownState(
    userId: string,
    installationId: string | undefined,
  ): Promise<{ os_permission: Device['os_permission']; has_push_token: boolean } | null> {
    if (!installationId) return null;
    const [row] = (await this.db.db.execute(sql`
      SELECT os_permission, push_token IS NOT NULL AS has_push_token
        FROM devices WHERE user_id = ${userId} AND installation_id = ${installationId}`)) as unknown as {
      os_permission: Device['os_permission'];
      has_push_token: boolean;
    }[];
    return row ?? null;
  }

  /** Any device of the member can receive a push: a token and permission (granted or provisional). */
  async pushAvailable(userId: string): Promise<boolean> {
    const rows = (await this.db.db.execute(sql`
      SELECT 1 FROM devices
       WHERE user_id = ${userId} AND push_token IS NOT NULL
         AND os_permission IN ('granted', 'provisional')
       LIMIT 1`)) as unknown as unknown[];
    return rows.length > 0;
  }
}

/** Sign-out of one session removes the devices it registered (P11-PLAN §5). */
export async function deleteSessionDevices(runner: Tx | DbHandle['db'], sessionId: string) {
  await runner.execute(sql`DELETE FROM devices WHERE session_id = ${sessionId}`);
}

/** Sign-out everywhere, a deletion request and erasure remove every device of the member. */
export async function deleteUserDevices(runner: Tx | DbHandle['db'], userId: string) {
  await runner.execute(sql`DELETE FROM devices WHERE user_id = ${userId}`);
}
