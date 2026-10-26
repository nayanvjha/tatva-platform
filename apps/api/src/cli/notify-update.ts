import { compareAppVersions } from '@tatva/core';
import { createDb, type DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { AuditService } from '../common/audit/audit.service';
import { NTF } from '../modules/notifications/catalogue';
import { NotificationService } from '../modules/notifications/notification.service';

/**
 * The update notice (NTF-70, C-25, D-P11-20), by CLI only and never on a schedule. It reaches every
 * member with a device on the platform below a version, so an installed version is never left
 * without a way to hear that it must update (the Rapidry lesson). Dry run by default:
 *   notify-update:cli --by <staff email> --platform <android|ios|all> --below <version> [--send]
 * With --send it writes the NTF-70 notice through `emit` (in-app row and push rows), one per member
 * and version (dedupe `ntf70:{below}`), and one audit row for the run. Prints counts only.
 *
 * Installs from before 0.2.0 never registered a device, so they are not counted here: the floor for
 * them is the A-16 gate (`app.versions.min_supported`, see docs/phase-11-implementation.md).
 */
const Email = z.string().trim().toLowerCase().email().max(254);
const Platform = z.enum(['android', 'ios', 'all']);
const Version = z.string().regex(/^[0-9]{1,4}(\.[0-9]{1,4}){0,3}$/);

export type NotifyUpdateResult =
  | { ok: true; members: number; devices: number; sent: number; message: string }
  | { ok: false; code: 'STAFF_ROLE_REQUIRED'; message: string };

export async function notifyUpdate(
  handle: DbHandle,
  input: { by: string; platform: string; below: string; send: boolean },
): Promise<NotifyUpdateResult> {
  const by = Email.parse(input.by);
  const platform = Platform.parse(input.platform);
  const below = Version.parse(input.below);
  const [staff] = (await handle.db.execute(sql`
    SELECT id, role, status FROM staff WHERE email = ${by}`)) as unknown as {
    id: string;
    role: string;
    status: string;
  }[];
  if (!staff || staff.status !== 'active' || staff.role === 'support') {
    return {
      ok: false,
      code: 'STAFF_ROLE_REQUIRED',
      message: 'The --by staff member must be an active ops or super admin.',
    };
  }
  const rows = (await handle.db.execute(sql`
    SELECT d.user_id, d.app_version FROM devices d JOIN users u ON u.id = d.user_id
     WHERE u.status <> 'deleted'
       AND (${platform} = 'all' OR d.platform = ${platform}::client_platform)`)) as unknown as {
    user_id: string;
    app_version: string;
  }[];
  const old = rows.filter((r) => compareAppVersions(r.app_version, below) < 0);
  const members = [...new Set(old.map((r) => r.user_id))];
  const scope = `${platform} below ${below}`;
  if (!input.send) {
    return {
      ok: true,
      members: members.length,
      devices: old.length,
      sent: 0,
      message: `Dry run: ${members.length} members with ${old.length} devices on ${scope}. Add --send to notify them.`,
    };
  }
  const notifications = new NotificationService(handle);
  let sent = 0;
  for (const userId of members) {
    await handle.db.transaction(async (tx) => {
      const id = await notifications.emit(tx, {
        userId,
        copy: NTF.updateTatva(),
        dedupeKey: `ntf70:${below}`,
      });
      if (id) sent += 1;
    });
  }
  await handle.db.transaction((tx) =>
    new AuditService().write(tx, {
      actor: { actorType: 'staff', actorId: staff.id, reason: `update notice: ${scope}` },
      action: 'notification.update_notice',
      entityType: 'staff',
      entityId: staff.id,
      after: { platform, below, members: members.length, sent },
    }),
  );
  return {
    ok: true,
    members: members.length,
    devices: old.length,
    sent,
    message: `Sent the update notice to ${sent} of ${members.length} members on ${scope} (the rest already had it).`,
  };
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const value = (name: string) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? (argv[i + 1] ?? '') : '';
  };
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');
  const handle = createDb({ url, max: 1, applicationName: 'tatva-cli' });
  try {
    const result = await notifyUpdate(handle, {
      by: value('by'),
      platform: value('platform') || 'all',
      below: value('below'),
      send: argv.includes('--send'),
    });
    process.stdout.write(`${result.message}\n`);
    if (!result.ok) process.exitCode = 1;
  } finally {
    await handle.close();
  }
}

if (require.main === module) {
  main().catch((err: unknown) => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  });
}
